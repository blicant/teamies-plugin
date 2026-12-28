// Match the hook to a terminal locally. No process list, arguments, terminal
// name or project path goes into plugin data or a request to Teamies.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { chatOfWindow } from "./state.mjs";

const run = promisify(execFile);
const options = { cwd: os.homedir(), timeout: 2_000, maxBuffer: 2 ** 22 };
const notInteractive = /\s(app-server|exec|queue|mcp|plugin|login|review)\b/;
const terminal = (tty) => tty && !tty.startsWith("?") && tty !== "-";

// Never turn a failed lookup into "not in this folder". Losing a single
// candidate could make a different open chat look uniquely eligible.
export async function folderOf(pid, platform = process.platform, command = run, signal) {
  if (platform === "linux") return fs.readlinkSync(`/proc/${pid}/cwd`);
  const args = ["-a", "-d", "cwd", "-p", String(pid), "-Fn"];
  const { stdout } = await command("lsof", args, { ...options, signal });
  const folder = /^n(.+)$/m.exec(stdout)?.[1];
  if (!folder) throw new Error("Incomplete terminal directory");
  return folder;
}

// macOS comm can be a path with spaces. Keep it as the final column.
// Avoid reading other programs' arguments, including the user's prompts.
async function interactive(pid, executable, signal) {
  const { stdout } = await run("ps", ["-ww", "-p", String(pid), "-o", "args="], { ...options, signal });
  const command = stdout.trim();
  const args = command.startsWith(executable) ? command.slice(executable.length) : command;
  if (!command) throw new Error("Incomplete terminal command");
  return !notInteractive.test(args);
}

export async function selectWindow(list, parent, matches, available, source) {
  const rows = new Map();
  for (const line of list.split("\n")) {
    const [, id, ppid, tty, file] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line) ?? [];
    if (!id) continue;
    const executable = file.trim();
    const codex = /^codex(?:-tui|-(?:aarch64|x86_64)-[\w-]+)?$/.test(path.basename(executable));
    rows.set(Number(id), { pid: Number(id), parent: Number(ppid), tty, codex, executable });
  }
  // A shell may sit between the hook and Codex. Prefer this direct link,
  // even when two integrated VS Code terminals opened in the same folder.
  const seen = new Set();
  let tty;
  for (let row = rows.get(parent); row && !seen.has(row.pid); row = rows.get(row.parent)) {
    seen.add(row.pid);
    if (!terminal(row.tty)) continue;
    tty ??= row.tty;
    if (row.tty !== tty) break;
    if (row.codex) return await matches(row.pid, row.executable) ? row.pid : null;
  }
  // A detached app server may leave no ancestry link. Only consider a
  // single compatible terminal. A startup may use a uniquely free one.
  const candidates = [...rows.values()].filter((row) =>
    row.codex && terminal(row.tty) && (!tty || tty === row.tty));
  const matching = (await Promise.all(candidates.map(async (row) =>
    await matches(row.pid, row.executable) ? row : null))).filter(Boolean);
  // A Node launcher normally has comm=node. If its process title also
  // reads codex, count only its interactive child on that same terminal.
  // A noninteractive app-server child must never hide a real TUI.
  const wrappers = new Set(matching
    .filter((row) => rows.get(row.parent)?.tty === row.tty)
    .map((row) => row.parent));
  const open = matching.map((row) => row.pid).filter((pid) => !wrappers.has(pid));
  if (open.length === 1) {
    // An unrelated resume with no terminal evidence must not displace
    // a chat just because its terminal happens to be the only visible one.
    if (!tty && source === "resume" && !available(open[0])) return null;
    return open[0];
  }
  const free = open.filter(available);
  return source === "startup" && free.length === 1 ? free[0] : null;
}

export async function windowOf(dir, { cwd, source }, chat, signal) {
  const folder = fs.realpathSync(cwd);
  // macOS truncates a middle comm field even with -ww. Keep comm last
  // and request arguments separately by PID, also in the last column.
  const { stdout } = await run("ps", ["-ax", "-ww", "-o", "pid=,ppid=,tty=,comm="], { ...options, signal });
  if (!stdout.trim()) return undefined;
  return selectWindow(stdout, process.ppid,
    async (pid, executable) => {
      const location = await folderOf(pid, process.platform, run, signal);
      return location === folder && await interactive(pid, executable, signal);
    },
    (pid) => {
      const owner = chatOfWindow(dir, pid);
      return !owner || owner === chat;
    }, source);
}
