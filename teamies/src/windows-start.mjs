// The start of the waiting program on Windows: which window the chat has is
// looked up once, when the chat starts, and noted in the chat's own folder
// with the reason when nothing can start by itself (status.mjs shows it).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { chatDir, chatOfWindow, claimApp, listFiles, readJson, writeJson } from "./state.mjs";
import { findCodex, safeEnv } from "./windows-command.mjs";
import { chooseWindow, isUnderServer, near, readList, recordedServers, windowName } from "./windows-window.mjs";

export const startFile = (dir, chat) => path.join(chatDir(dir, chat), "start.json");
/** The looks at a prompt, after one at the start that gave no answer. */
const TRIES = 2;
/** A waiting program touches its file every 30 seconds (windows-wait.mjs). */
const FRESH_MS = 95_000;

/** Its number alone could be another program's by now. */
export function waiterIsFresh(file, now = Date.now()) {
  try {
    return now - fs.statSync(file).mtimeMs < FRESH_MS;
  } catch {
    return false;
  }
}

/** Whether a program is a waiting program of any chat of ours. */
function ourWaiters(dir) {
  const folder = path.join(dir, "chats");
  const known = listFiles(folder, "").map((name) => readJson(path.join(folder, name, "waiter.json"))).filter(Boolean);
  return (row) => known.some(({ pid, at }) => pid === row.pid && near(row.started, at * 1_000, 5_000_000));
}

async function lookUp(dir, chat, event, signal, hasQueue) {
  if (!findCodex(process.env, event.cwd)) return { status: "codex" };
  const [supported, rows] = await Promise.all([
    hasQueue(signal, event.cwd),
    readList({ signal }).catch(() => undefined),
  ]);
  if (supported === false) return { status: "queue" };
  if (supported === undefined || !rows || signal?.aborted) return { why: rows ? "slow" : "search" };
  const isFree = (row) => [null, chat].includes(chatOfWindow(dir, windowName(row)));
  const { window, direct, why } = chooseWindow(rows, {
    self: process.pid,
    source: event.source,
    server: isUnderServer(),
    recorded: recordedServers(),
    ours: ourWaiters(dir),
    isFree,
  });
  if (!window) return { status: "window", why };
  const name = windowName(window);
  if (!claimApp(dir, name, chat, event.source)) return { status: "window", why: "taken" };
  return { status: "ready", window: name, direct };
}

export async function startOnWindows(dir, chat, event, signal, { hasQueue, program, waiterFile }) {
  const file = startFile(dir, chat);
  let start = event.hook_event_name === "SessionStart" ? null : readJson(file);
  if (!start?.status) {
    const tries = (start?.tries ?? 0) + 1;
    start = { tries, ...(await lookUp(dir, chat, event, signal, hasQueue)) };
    // The first prompts wait for it in vain: no later one shall.
    if (!start.status && tries > TRIES) start.status = "window";
    writeJson(file, start);
  }
  if (start.status !== "ready") return start.status;
  // Another chat has this window since.
  if (chatOfWindow(dir, start.window) !== chat) {
    writeJson(file, { status: "window", why: "taken" });
    return "window";
  }
  const child = spawn(process.execPath, [program, dir, "codex", chat, start.window, start.direct ? "direct" : "server"], {
    cwd: dir,
    // On its own it outlives the hook. It has no console then, so whatever it
    // starts must say that it wants none that shows.
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: safeEnv(process.env, event.cwd),
  });
  child.on("error", () => {});
  if (child.pid) writeJson(waiterFile(dir, chat), { pid: child.pid, at: Date.now() });
  child.unref();
  return child.pid ? "ready" : undefined;
}
