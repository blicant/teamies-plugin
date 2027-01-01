// What happens in a chat, told to Teamies in as few calls as possible. A
// folder for each chat holds:
//   turn        "busy" or "idle"
//   h-<id>      one file for each helper (sub-agent) that runs now
//   e-<time>…   what Teamies hasn't been told yet, one file for each thing
//   lock/       one hook sends for all that came in the same moment
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { patiently, remove } from "./files.mjs";
import { rememberSetting } from "./rate-limits.mjs";
import { closeReceipt } from "./restart.mjs";
import { keep, placeHeader, windowNote } from "./window-note.mjs";
import { call, pauseMs } from "./api.mjs";
import {
  chatDir,
  dropKey,
  listFiles,
  readJson,
  readKey,
  shortHash,
  writeJson,
} from "./state.mjs";

/** Hooks of helpers that start together come within this time. */
const TOGETHER_MS = 400;
const LOCK_OLD_MS = 60_000;
const PER_CALL = 50;

export function setTurn(dir, chat, turn) {
  const folder = chatDir(dir, chat);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  patiently(() => fs.writeFileSync(path.join(folder, "turn"), turn, { mode: 0o600 }));
}
export function readTurn(dir, chat) {
  const file = path.join(chatDir(dir, chat), "turn");
  try {
    const busy = patiently(() => fs.readFileSync(file, "utf8")) === "busy";
    return { busy, at: fs.statSync(file).mtimeMs };
  } catch {
    return { busy: false, at: 0 };
  }
}

/** An open chat keeps its folder (see tidy), also when nothing happens in it. */
export function touch(dir, chat) {
  try {
    fs.utimesSync(chatDir(dir, chat), new Date(), new Date());
  } catch {
    // The chat has ended.
  }
}

export const helpersRunning = (dir, chat) =>
  listFiles(chatDir(dir, chat), "h-").length;

// A helper may finish just before its final work log reaches this window.
export function helperJustFinished(dir, chat) {
  const last = readJson(path.join(chatDir(dir, chat), "helper-finished"));
  const elapsed = Date.now() - last?.at;
  return elapsed >= 0 && elapsed < 5 * 60_000;
}

/**
 * Notes one thing. `event`: { works, place } | { helper } | { done } |
 * { reason } | {}. `place`: Teamies asked where the chat is open.
 */
export function note(dir, chat, event) {
  const folder = chatDir(dir, chat);
  const { helper, done } = event;
  if (helper) writeJson(path.join(folder, `h-${shortHash(helper.id)}`), {});
  if (done) {
    const file = path.join(folder, `h-${shortHash(done)}`);
    // Claude Code also ends helpers of its own that never began for us.
    if (!fs.existsSync(file)) return false;
    writeJson(path.join(folder, "helper-finished"), { at: Date.now() });
    remove(file);
  }
  const time = String(Date.now()).padStart(15, "0");
  const name = `e-${time}-${randomBytes(4).toString("hex")}.json`;
  writeJson(path.join(folder, name), event);
  return true;
}

/** Many things as one report. A helper that began and ended is in both. */
export function merge(events) {
  return {
    works: [...new Set(events.flatMap((e) => e.works ?? []))],
    helpers: events.flatMap((e) => (e.helper ? [e.helper] : [])),
    helpersDone: events.flatMap((e) => (e.done ? [e.done] : [])),
  };
}

function lock(folder) {
  const file = path.join(folder, "lock");
  try {
    fs.mkdirSync(file);
    return () => remove(file);
  } catch {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > LOCK_OLD_MS) {
        remove(file);
      }
    } catch {
      // Let go this very moment.
    }
    return null;
  }
}

const waiting = (folder) =>
  listFiles(folder, "e-").filter((name) => name.endsWith(".json"));

const pauseFile = (dir) => path.join(dir, "pause.json");
const paused = (dir) => (readJson(pauseFile(dir))?.until ?? 0) > Date.now();

/** Whether a report didn't get through and nobody sends it now. */
export const leftOver = (dir, chat) =>
  !paused(dir) && waiting(chatDir(dir, chat)).length > 0;

/** Sends what waits, for every hook that noted something meanwhile too. */
export async function flush(dir, chat, together = TOGETHER_MS) {
  const folder = chatDir(dir, chat);
  while (!paused(dir) && waiting(folder).length > 0) {
    const unlock = lock(folder);
    if (!unlock) return;
    try {
      await sleep(together);
      if (!(await sendSome(dir, chat, folder))) return;
    } finally {
      unlock();
    }
  }
}

/** One report. A key that has ended is dropped: the next chat makes another. */
export async function tell(dir, key, report, timeout, reason, { note = windowNote(dir, report.chat), place } = {}) {
  const answer = await call(key, "chat", report, timeout, reason, note?.window, place);
  if (answer.status === 401) dropKey(dir, key.key);
  if (answer.status === 204 && !report.ended && !report.permission) {
    rememberSetting(dir, report.chat, key, answer.rateLimits);
  }
  return answer;
}

async function sendSome(dir, chat, folder) {
  const names = waiting(folder).slice(0, PER_CALL);
  const forget = () => {
    for (const name of names) remove(path.join(folder, name));
  };
  const key = readKey(dir);
  if (!key?.connected) {
    // Nobody to tell. Nothing is kept for later: it would be old by then.
    forget();
    return false;
  }
  const events = names.map((name) => readJson(path.join(folder, name)));
  const report = merge(events.filter(Boolean));
  const reason = events.find((e) => e?.reason)?.reason;
  const note = windowNote(dir, chat);
  const place = events.some((e) => e?.place) ? placeHeader(note) : undefined;
  const { status, retryAfter, keep: tokens } = await tell(dir, key, { chat, ...report }, undefined, reason, { note, place })
    // Not reachable.
    .catch(() => ({ status: 503, retryAfter: 0 }));
  if (status >= 500 || status === 429) {
    // Later, with the next hook or from the waiting program.
    writeJson(pauseFile(dir), { until: Date.now() + pauseMs(retryAfter) });
    return false;
  }
  // Told (204), or a refusal that is the same the second time.
  forget();
  await keep(dir, chat, note, tokens).catch(() => {});
  return true;
}

// A later start on the same task keeps the work ID. The entry identifies
// this particular start, so a late close cannot release a newer window.
const startFile = (dir, chat, key, work) =>
  path.join(chatDir(dir, chat), "start-" + shortHash(key.key) + "-" + shortHash(work));

export function forgetStart(dir, chat, work) {
  const key = readKey(dir);
  if (key?.connected) remove(startFile(dir, chat, key, work));
}

export function rememberStart(dir, chat, work, entry) {
  const key = readKey(dir);
  if (!key?.connected || typeof entry !== "string" || !/^[a-f0-9]{24}$/.test(entry)) return;
  writeJson(startFile(dir, chat, key, work), { entry });
}

/** The chat has ended: its helpers go with it. */
export async function end(dir, chat, normal = true) {
  const folder = chatDir(dir, chat);
  const known = fs.existsSync(folder);
  const key = readKey(dir);
  const closedStarts = normal && key?.connected
    ? listFiles(folder, "start-" + shortHash(key.key) + "-")
        .map((file) => readJson(path.join(folder, file))?.entry)
        .filter((id) => typeof id === "string" && /^[a-f0-9]{24}$/.test(id))
        .sort().slice(-20)
    : [];
  const send = known && normal && key?.connected && closeReceipt(dir, key, chat, closedStarts);
  try {
    remove(folder);
  } catch {
    // Windows keeps a folder that a program still watches; its files are gone.
  }
  if (known && key?.connected) {
    if (!send) return tell(dir, key, { chat, ended: true }, 1_000);
    if (await send() === 401) dropKey(dir, key.key);
  }
}
