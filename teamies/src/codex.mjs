// What is different in Codex. It has no plugin settings, so the address is
// that of its connector called "teamies". And it has no program beside a
// chat, so the hook starts the waiting program itself, which puts one fixed
// sentence in the chat's own queue ("codex queue"). That command is
// optional: without it, everything else works the same.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  chatDir,
  chatOfWindow,
  isAlive,
  readJson,
  startApp,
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
const codex = (args) =>
  run("codex", windows ? args.map((arg) => `"${arg}"`) : args, {
    cwd: os.homedir(),
    timeout: 5_000,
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
  codex(["queue", "--help"]).then(
    ({ stdout }) => stdout.includes("--thread") && stdout.includes("--message"),
    () => false,
  );

/** Starts a turn in this one chat, or puts it after the turn it has. */
export const queue = (chat, kind) =>
  codex([
    "queue", "--thread", chat, "--message",
    wake(kind),
  ]);

const NOT_A_WINDOW = /\s(app-server|exec|queue|mcp|plugin|login|review)\b/;

/** The folder a program runs in; null when it can't be seen. */
async function folderOf(pid) {
  try {
    if (process.platform === "linux") return fs.readlinkSync(`/proc/${pid}/cwd`);
    const args = ["-a", "-d", "cwd", "-p", String(pid), "-Fn"];
    const { stdout } = await run("lsof", args, { timeout: 2_000 });
    return /^n(.+)$/m.exec(stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The terminal window this chat is open in. Codex keeps a chat for half an
 * hour after its window was closed, and would work there unseen. So a chat is
 * woken only while its window is open, and never when that isn't certain.
 */
async function windowOf(dir, { cwd, source }) {
  const list = ["-eo", "pid=,tty=,comm=,args="];
  const { stdout } = await run("ps", list, { timeout: 2_000, maxBuffer: 2 ** 24 });
  const open = [];
  for (const line of stdout.split("\n")) {
    const [, pid, tty, rest] = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
    if (!pid || tty.startsWith("?") || NOT_A_WINDOW.test(rest)) continue;
    if (!path.basename(rest.split(/\s/)[0]).startsWith("codex")) continue;
    if ((await folderOf(pid)) === fs.realpathSync(cwd)) open.push(Number(pid));
  }
  if (open.length === 1) return open[0];
  const free = open.filter((pid) => !chatOfWindow(dir, pid));
  return source === "startup" && free.length === 1 ? free[0] : null;
}

const waiterFile = (dir, chat) => path.join(chatDir(dir, chat), "waiter.json");
export const waiterOf = (dir, chat) => readJson(waiterFile(dir, chat))?.pid;

/** One waiting program for this chat, if this Codex can be woken at all. */
export async function startWaiter(dir, chat, event) {
  const running = waiterOf(dir, chat);
  if (running && isAlive(running)) return true;
  if (windows || !THREAD.test(chat) || !(await hasQueue())) return;
  const window = await windowOf(dir, event).catch(() => null);
  if (!window) return;
  startApp(dir, window, chat);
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
