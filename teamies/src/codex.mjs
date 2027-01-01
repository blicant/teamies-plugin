// What is different in Codex. It has no plugin settings, so the address is
// that of its connector called "teamies". And it has no program beside a
// chat, so the hook starts the waiting program itself, which puts one fixed
// sentence in the chat's own queue ("codex queue"). That command is
// optional: without it, everything else works the same.
import { execFile, spawn } from "node:child_process";
import { windowOf } from "./terminal.mjs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  chatDir,
  isAlive,
  readJson,
  claimApp,
  writeJson,
} from "./state.mjs";
import { MISSING, findCodex, runCodex } from "./windows-command.mjs";
import { hasItsWindow, isHeld, startOnWindows, waiterIsFresh } from "./windows-start.mjs";

const run = promisify(execFile);
const windows = process.platform === "win32";
export const SENTENCE =
  "Teamies: call next_task with resume false, and your window value if you have one. Follow begin. If next is null, stop.";
export const wake = (kind) => {
  if (kind === "task") return SENTENCE;
  if (kind === "resume") return "Teamies: call next_task with resume true, and your window value if you have one. Follow begin. If next is null, stop.";
  if (kind === "legacy") return "Teamies: something waits for you. Call next_task or check_messages.";
  return "Teamies: call check_messages.";
};
const THREAD = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WAIT = fileURLToPath(new URL("wait.mjs", import.meta.url));

// It never runs in the project's folder: a project's own settings could name
// another address. `project` is that folder, for Windows, which could find a
// program in it (windows-command.mjs).
const codex = (args, signal, project) =>
  windows
    ? runCodex(args, { signal, project })
    : run("codex", args, { cwd: os.homedir(), timeout: 5_000, signal, windowsHide: true });

// An absent CLI or unsupported subcommand is conclusive. A timeout,
// interrupted command or malformed answer is not.
const unsupported = (error) => error.code === (windows ? MISSING : "ENOENT") || error.code === 2;

/** Windows alone says so in words of its own, with what to do. */
export const isCodexMissing = (project) => windows && !findCodex(process.env, project);

export async function codexAddress(signal, project) {
  if (process.env.TEAMIES_ADDRESS) return process.env.TEAMIES_ADDRESS;
  try {
    const { stdout } = await codex(["mcp", "get", "teamies", "--json"], signal, project);
    return JSON.parse(stdout)?.transport?.url ?? null;
  } catch (error) {
    const absent = error.code === 1 && /No MCP server named ['"]teamies['"] found/.test(error.stderr);
    return unsupported(error) || absent ? null : undefined;
  }
}

const hasQueue = (signal, project) =>
  codex(["queue", "--help"], signal, project).then(
    ({ stdout }) => stdout.trim() ? stdout.includes("--thread") && stdout.includes("--message") : undefined,
    (error) => unsupported(error) ? false : undefined,
  );

/** Starts a turn in this one chat, or puts it after the turn it has. */
export const queue = (chat, kind) =>
  codex([
    "queue", "--thread", chat, "--message",
    wake(kind),
  ]);

const waiterFile = (dir, chat) => path.join(chatDir(dir, chat), "waiter.json");
export const waiterOf = (dir, chat) => readJson(waiterFile(dir, chat))?.pid;
export function waiterRunsIn(folder) {
  const file = path.join(folder, "waiter.json");
  const pid = readJson(file)?.pid;
  return Boolean(pid) && isAlive(pid) && (!windows || waiterIsFresh(file));
}
export const waiterRuns = (dir, chat) => waiterRunsIn(chatDir(dir, chat));

/** A fixed status for this chat. An inconclusive probe returns undefined. */
export async function startWaiter(dir, chat, event, signal) {
  if (waiterRuns(dir, chat)) {
    if (!windows) return "ready";
    if (hasItsWindow(dir, chat)) return isHeld(dir, chat) ? "several" : "ready";
  }
  if (!THREAD.test(chat)) return "chat";
  if (windows) return startOnWindows(dir, chat, event, signal, { hasQueue, program: WAIT, waiterFile });
  const [supported, window] = await Promise.all([
    hasQueue(signal),
    windowOf(dir, event, chat, signal).catch(() => undefined),
  ]);
  if (signal?.aborted) return;
  if (supported === false) return "queue";
  if (supported === undefined || window === undefined) return;
  if (!window || !claimApp(dir, window, chat, event.source)) return "window";
  const child = spawn(process.execPath, [WAIT, dir, "codex", chat, String(window)], {
    cwd: dir,
    detached: true,
    stdio: "ignore",
  });
  child.on("error", () => {});
  if (child.pid) writeJson(waiterFile(dir, chat), { pid: child.pid });
  child.unref();
  return child.pid ? "ready" : undefined;
}
