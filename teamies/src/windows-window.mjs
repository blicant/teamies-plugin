// In which Codex window is this chat, on Windows? Of each program only its
// number, its parent's number, its name and its start time are read, on this
// computer, and none of it is written down except for the window itself.
//
// Windows gives the number of a program that ended to the next one, and a
// parent's number stays as it was. So a number counts only together with its
// start time, and a parent is one only if it started first.
//
// Since 0.180 one Codex server in the background runs the hooks of all open
// windows, unless Codex was started with --no-daemon or as administrator. Then
// nothing leads from a hook to its window. So for now a window is certain only
// while it is the only one that is open, however it was started.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { powershellPath } from "./windows-command.mjs";

const SHELL = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
const FIELDS = "ProcessId,ParentProcessId,Name,CreationDate";
// Written for PowerShell 5, which every Windows has. No method is called, so
// it also works where a company allows only the simple language.
const ROWS = `foreach($p in Get-WmiObject -Query 'select ${FIELDS} from Win32_Process'){"$($p.ProcessId) $($p.ParentProcessId) $($p.CreationDate) $($p.Name)"}`;
const LIST = `$ErrorActionPreference='Stop'; ${ROWS}; 'end'`;

/** Windows' own way to write a time, in microseconds since 1970. */
export function startedAt(text) {
  const [, y, mo, d, h, mi, s, us, zone] =
    /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.(\d{6})([+-]\d{3})$/.exec(text ?? "") ?? [];
  if (!y) return null;
  return (Date.UTC(y, mo - 1, d, h, mi, s) - Number(zone) * 60_000) * 1_000 + Number(us);
}

/** Null when the list isn't whole: one missing window could hide a second. */
export function parseList(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.pop() !== "end") return null;
  const rows = new Map();
  for (const line of lines) {
    const [, pid, parent, time, name] = /^(\d+) (\d+) (\S*) (.+)$/.exec(line) ?? [];
    if (!pid) return null;
    // Windows' own first programs have no start time. Nothing of ours is there.
    rows.set(Number(pid), { pid: Number(pid), parent: Number(parent), started: startedAt(time), name: name.toLowerCase() });
  }
  return rows.size ? rows : null;
}

export function readList({ signal, timeout = 8_000, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(powershellPath(env), [...SHELL, LIST], {
      cwd: os.homedir(), timeout, signal, windowsHide: true, maxBuffer: 2 ** 22,
    }, (error, stdout) => {
      const rows = error ? null : parseList(stdout);
      if (rows) resolve(rows);
      else reject(error ?? new Error("Incomplete list"));
    });
  });
}

const CODEX = "codex.exe";
const isLauncher = (row) => /^(node|bun)\.exe$/.test(row.name);
const isShell = (row) => /^(powershell|pwsh|cmd|bash|zsh|fish|nu|sh)\.exe$/.test(row.name);
const isTerminal = (row) =>
  /^(windowsterminal(preview)?|wt|openconsole|conhost|conemuc?(64)?|wezterm-gui|alacritty|hyper|tabby|warp|mintty)\.exe$/.test(row.name);
const isEditor = (row) =>
  /^(code( - insiders)?|vscodium|cursor|windsurf|(idea|webstorm|phpstorm|pycharm|rider|goland|clion|rubymine|rustrover)(64)?)\.exe$/.test(row.name);

/** What can be told from the list, for one list. */
function family(rows) {
  const parentOf = (row) => {
    const parent = rows.get(row.parent);
    return parent && parent !== row && parent.started !== null && row.started !== null &&
      parent.started <= row.started ? parent : null;
  };
  /** A program without a window of its own, started by another one. */
  const hasOwnConsole = (row) =>
    [...rows.values()].some((other) => other.name === "conhost.exe" && parentOf(other) === row);
  return { parentOf, hasOwnConsole };
}

/** Whether a person opened it: in a shell, in a terminal we know. */
function isPersons(row, { parentOf, hasOwnConsole }) {
  let above = parentOf(row);
  // npm's "codex" is Node, which starts the real one.
  if (above && isLauncher(above)) above = parentOf(above);
  if (!above) return false;
  if (isTerminal(above)) return true;
  let shell = null;
  while (above && isShell(above)) {
    shell = above;
    above = parentOf(above);
  }
  if (!shell || !above) return false;
  if (isTerminal(above) || above.name === "explorer.exe") return true;
  // An editor gives a hidden program a console of its own, and a terminal not.
  return isEditor(above) && !hasOwnConsole(shell);
}

/** Something that Codex, a hook or a waiting program started on the side. */
function isBeside(row, { parentOf }, known) {
  for (let above = parentOf(row); above; above = parentOf(above)) {
    if (above.name === CODEX || known(above)) return true;
    if (!isLauncher(above) && !isShell(above)) return false;
  }
  return false;
}

/** Every Codex that may be a window somebody works in. */
function openWindows(rows, kin, { recorded = () => false, ours = () => false, server = null }) {
  return [...rows.values()].filter((row) =>
    row.name === CODEX && row !== server && !recorded(row) && !isBeside(row, kin, ours) &&
    // The server of an editor's extension: started by the editor itself.
    !(isEditor(kin.parentOf(row) ?? { name: "" }) && kin.hasOwnConsole(row)));
}

/**
 * The chat's window, or why there is none that is certain:
 *   unlinked  no Codex above the hook, or one whose start can't be explained
 *   program   another program or a script opened this Codex, not a person
 *   several   more than one Codex is open, so nothing starts by itself
 */
export function chooseWindow(rows, { self, server = false, ...known }) {
  const kin = family(rows);
  const { parentOf } = kin;
  const hook = rows.get(self);
  if (!hook || hook.started === null) return { why: "unlinked" };
  let above = parentOf(hook);
  while (above && above.name !== CODEX) above = parentOf(above);
  if (!above) return { why: "unlinked" };
  const persons = isPersons(above, kin);
  const inBackground = known.recorded?.(above) || parentOf(above)?.name === CODEX;
  const direct = !server && !inBackground;
  if (direct && !persons) return { why: "program" };
  // A Codex that only inherited the server's surroundings.
  if (!direct && persons && !inBackground) return { why: "unlinked" };
  const open = openWindows(rows, kin, { ...known, server: direct ? null : above });
  if (open.length > 1) return { why: "several" };
  if (!open.length || !isPersons(open[0], kin)) return { why: "program" };
  return { window: open[0], direct, server: direct ? null : above };
}

/** Whether this window is still there, and still the only one. */
export function isOnlyWindow(rows, window, { server, ...known }) {
  const named = [...rows.values()].find((row) => windowName(row) === server) ?? null;
  const open = openWindows(rows, family(rows), { ...known, server: named });
  return open.length === 1 && windowName(open[0]) === window;
}

/** Two notes of one start: from different clocks they differ by a little. */
export const near = (a, b, by) => a !== null && Math.abs(a - b) <= by;
/** From 1601, in tenths of a microsecond, which is how Codex writes it. */
const fromFileTime = (text) => Number(BigInt(text) / 10n) - 11_644_473_600_000_000;

/** The servers Codex itself wrote down, with their start: its own files. */
export function recordedServers(env = process.env, home = os.homedir()) {
  const folder = path.join(env.CODEX_HOME || path.join(home, ".codex"), "app-server-daemon");
  const known = ["daemon", "daemon-updater", "app-server", "app-server-updater"].flatMap((name) => {
    try {
      const { pid, processStartTime } = JSON.parse(fs.readFileSync(path.join(folder, `${name}.pid`), "utf8"));
      return [{ pid, started: fromFileTime(processStartTime) }];
    } catch {
      return [];
    }
  });
  return (row) => known.some(({ pid, started }) => pid === row.pid && near(row.started, started, 1_000));
}
export const isUnderServer = (env = process.env) => env.CODEX_DAEMON_SHUTDOWN_SOCKET !== undefined;

/** A window as one word: its number and its start. Nothing else has both. */
export const windowName = (row) => `${row.pid}-${row.started}`;
const partsOf = (window) => {
  const [, pid, started] = /^(\d+)-(\d+)$/.exec(window ?? "") ?? [];
  return pid ? { pid: Number(pid), started: Number(started) } : null;
};

/**
 * Stays with the window and waits in the system for its end. While it has the
 * window open, Windows can't give its number to another program, so "is this
 * number alive" stays a good question. Every 30 seconds it gives a whole list,
 * because a second Codex makes the first one uncertain.
 */
const watchScript = (pid, self, every) => `$ErrorActionPreference='Stop'
$w=Get-Process -Id ${pid}; $null=$w.Handle
$me=Get-Process -Id ${self}; $null=$me.Handle
$i=Get-WmiObject -Query 'select Name,CreationDate from Win32_Process where ProcessId=${pid}'
"is $($i.CreationDate) $($i.Name)"
$n=0
while(-not $w.HasExited){
if($n % ${every} -eq 0){ 'list'; ${ROWS}; 'end' }
$n++
Wait-Process -InputObject $w -Timeout 5 -ErrorAction SilentlyContinue
if($me.HasExited){ exit }
}
"ended $($w.ExitCode)"`;

/**
 * Calls `closed(clean)` when the window has ended or is another program,
 * `listed(rows)` with each list once it is certainly this window, and
 * `lost()` when the look itself ended.
 */
export function watchWindow(window, { listed, closed, lost }, { env = process.env, every = 6 } = {}) {
  const { pid, started } = partsOf(window);
  const child = spawn(powershellPath(env), [...SHELL, watchScript(pid, process.pid, every)], {
    cwd: os.homedir(), stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
  });
  let text = "";
  let known = false;
  let list = null;
  let over = false;
  const finish = (tell) => {
    if (over) return;
    over = true;
    child.kill();
    tell();
  };
  const hear = (line) => {
    if (list) {
      list.push(line);
      if (line !== "end") return;
      const rows = parseList(list.join("\n"));
      list = null;
      return rows ? listed(rows) : finish(lost);
    }
    if (line === "list" && known) list = [];
    const [, time, name] = /^is (\S+) (.+)$/.exec(line) ?? [];
    if (time) {
      known = startedAt(time) === started && name.toLowerCase() === CODEX;
      if (!known) finish(() => closed(false));
    }
    const code = /^ended (-?\d*)$/.exec(line)?.[1];
    if (code !== undefined) finish(() => closed(code === "0"));
  };
  child.stdout.on("data", (part) => {
    const lines = (text + part).split(/\r?\n/);
    text = lines.pop();
    for (const line of lines) if (!over) hear(line);
  });
  child.once("error", () => finish(lost));
  child.once("close", () => finish(lost));
  return { stop: () => finish(() => {}) };
}
