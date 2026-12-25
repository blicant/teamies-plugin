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

import { call } from "./api.mjs";
import {
  chatDir,
  listFiles,
  readJson,
  readKey,
  setConnected,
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
  fs.writeFileSync(path.join(folder, "turn"), turn, { mode: 0o600 });
}
export function readTurn(dir, chat) {
  const file = path.join(chatDir(dir, chat), "turn");
  try {
    const busy = fs.readFileSync(file, "utf8") === "busy";
    return { busy, at: fs.statSync(file).mtimeMs };
  } catch {
    return { busy: false, at: 0 };
  }
}

export const helpersRunning = (dir, chat) =>
  listFiles(chatDir(dir, chat), "h-").length;

/** Notes one thing. `event`: { works } | { helper } | { done }. */
export function note(dir, chat, event) {
  const folder = chatDir(dir, chat);
  const { helper, done } = event;
  if (helper) writeJson(path.join(folder, `h-${shortHash(helper.id)}`), {});
  if (done) {
    const file = path.join(folder, `h-${shortHash(done)}`);
    // Claude Code also ends helpers of its own that never began for us.
    if (!fs.existsSync(file)) return false;
    fs.rmSync(file, { force: true });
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
    return () => fs.rmSync(file, { recursive: true, force: true });
  } catch {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > LOCK_OLD_MS) {
        fs.rmSync(file, { recursive: true, force: true });
      }
    } catch {
      // Let go this very moment.
    }
    return null;
  }
}

const waiting = (folder) =>
  listFiles(folder, "e-").filter((name) => name.endsWith(".json"));

/** Sends what waits, for every hook that noted something meanwhile too. */
export async function flush(dir, chat, together = TOGETHER_MS) {
  const folder = chatDir(dir, chat);
  while (waiting(folder).length > 0) {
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

async function sendSome(dir, chat, folder) {
  const names = waiting(folder).slice(0, PER_CALL);
  const forget = () => {
    for (const name of names) fs.rmSync(path.join(folder, name), { force: true });
  };
  const key = readKey(dir);
  if (!key?.connected) {
    // Nobody to tell. Nothing is kept for later: it would be old by then.
    forget();
    return false;
  }
  const events = names.map((name) => readJson(path.join(folder, name)));
  const report = merge(events.filter(Boolean));
  const { status } = await call(key, "chat", { chat, ...report });
  if (status === 401) setConnected(dir, key.key, false);
  // A refusal is the same the second time; the rest goes with the next hook.
  if (status >= 500 || status === 429) return false;
  forget();
  return true;
}

/** The chat has ended: its helpers go with it. */
export async function end(dir, chat) {
  const folder = chatDir(dir, chat);
  const known = fs.existsSync(folder);
  fs.rmSync(folder, { recursive: true, force: true });
  const key = readKey(dir);
  if (known && key?.connected) {
    await call(key, "chat", { chat, ended: true }, 1_000);
  }
}
