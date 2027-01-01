// The start of the waiting program on Windows. Which window the chat has is
// looked up when the chat starts, and noted in the chat's own folder with the
// reason when nothing can start by itself (status.mjs shows it).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { remove } from "./files.mjs";
import { chatDir, chatOfWindow, listFiles, readJson, startApp, writeJson } from "./state.mjs";
import { findCodex, safeEnv } from "./windows-command.mjs";
import { chooseWindow, isUnderServer, near, readList, recordedServers, windowName } from "./windows-window.mjs";

export const startFile = (dir, chat) => path.join(chatDir(dir, chat), "start.json");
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

/** What makes a program in Windows' list known, read afresh for each list. */
export const knownIn = (dir) => ({ recorded: recordedServers(), ours: ourWaiters(dir) });

async function lookUp(dir, event, signal, hasQueue) {
  if (!findCodex(process.env, event.cwd)) return { status: "codex" };
  const rows = await readList({ signal }).catch(() => null);
  if (!rows) return { why: "search" };
  const found = chooseWindow(rows, { self: process.pid, server: isUnderServer(), ...knownIn(dir) });
  if (!found.window) return { status: found.why === "several" ? "several" : "window", why: found.why };
  const supported = await hasQueue(signal, event.cwd);
  if (supported === false) return { status: "queue" };
  if (supported === undefined || signal?.aborted) return { why: "slow" };
  return {
    status: "ready",
    window: windowName(found.window),
    server: found.server ? windowName(found.server) : "none",
  };
}

/** The looks at a prompt, after one at the start that gave no answer. */
const TRIES = 2;

export function hasItsWindow(dir, chat) {
  const window = readJson(startFile(dir, chat))?.window;
  return Boolean(window) && chatOfWindow(dir, window) === chat;
}

export async function startOnWindows(dir, chat, event, signal, { hasQueue, program, waiterFile }) {
  const file = startFile(dir, chat);
  let start = event.hook_event_name === "SessionStart" ? null : readJson(file);
  // Looked up when the chat starts, and at a prompt only where that can have
  // changed: no answer yet, a second window that may be closed by now, or
  // another chat that the person wrote in meanwhile, in the same window.
  const again = !start?.status || start.status === "several" ||
    (start.status === "ready" && !hasItsWindow(dir, chat));
  if (again) {
    const tries = (start?.status ? 0 : start?.tries ?? 0) + 1;
    start = { tries, ...(await lookUp(dir, event, signal, hasQueue)) };
    // The first prompts wait for it in vain: no later one shall.
    if (!start.status && tries > TRIES) start.status = "window";
    writeJson(file, start);
  }
  if (start.status !== "ready") return start.status;
  // What an earlier program of this chat noted.
  remove(path.join(chatDir(dir, chat), "waiting.json"));
  // The only window shows the chat its person writes in. The program of the
  // one before sees that it lost the window, and ends.
  if (chatOfWindow(dir, start.window) !== chat) startApp(dir, start.window, chat);
  const child = spawn(process.execPath, [program, dir, "codex", chat, start.window, start.server], {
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

/** A chat that waits already, and a second window has opened since. */
export const isHeld = (dir, chat) => readJson(path.join(chatDir(dir, chat), "waiting.json"))?.held === true;
