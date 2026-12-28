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

const run = promisify(execFile);
const windows = process.platform === "win32";
export const SENTENCE =
  "Teamies: call next_task with resume false. Follow begin. If next is null, stop.";
export const wake = (kind) => {
  if (kind === "task") return SENTENCE;
  if (kind === "resume") return "Teamies: call next_task with resume true. Follow begin. If next is null, stop.";
  if (kind === "legacy") return "Teamies: something waits for you. Call next_task or check_messages.";
  return "Teamies: call check_messages.";
};
const THREAD = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WAIT = fileURLToPath(new URL("wait.mjs", import.meta.url));

// On Windows "codex" may be a script, which only a shell can start. Every
// argument here is a fixed word or an id that was checked. It never runs in
// the project's folder: Windows would start a "codex" that lies there, and a
// project's own settings could name another address.
const codex = (args, timeout = 5_000) =>
  run("codex", windows ? args.map((arg) => `"${arg}"`) : args, {
    cwd: os.homedir(),
    timeout,
    shell: windows,
    windowsHide: true,
  });

export async function codexAddress() {
  if (process.env.TEAMIES_ADDRESS) return process.env.TEAMIES_ADDRESS;
  try {
    const { stdout } = await codex(["mcp", "get", "teamies", "--json"]);
    return JSON.parse(stdout)?.transport?.url;
  } catch {
    return undefined;
  }
}

const hasQueue = () =>
  codex(["queue", "--help"], 1_000).then(
    ({ stdout }) => stdout.includes("--thread") && stdout.includes("--message"),
    () => false,
  );

/** Starts a turn in this one chat, or puts it after the turn it has. */
export const queue = (chat, kind) =>
  codex([
    "queue", "--thread", chat, "--message",
    wake(kind),
  ]);

const waiterFile = (dir, chat) => path.join(chatDir(dir, chat), "waiter.json");
export const waiterOf = (dir, chat) => readJson(waiterFile(dir, chat))?.pid;

/** One waiting program for this chat, if this Codex can be woken at all. */
export async function startWaiter(dir, chat, event) {
  const running = waiterOf(dir, chat);
  if (running && isAlive(running)) return true;
  if (windows || !THREAD.test(chat) || !(await hasQueue())) return;
  const window = await windowOf(dir, event, chat).catch(() => null);
  if (!window) return;
  if (!claimApp(dir, window, chat, event.source)) return;
  const child = spawn(process.execPath, [WAIT, dir, "codex", chat, String(window)], {
    cwd: dir,
    detached: true,
    stdio: "ignore",
  });
  child.on("error", () => {});
  if (child.pid) writeJson(waiterFile(dir, chat), { pid: child.pid });
  child.unref();
  return Boolean(child.pid);
}
