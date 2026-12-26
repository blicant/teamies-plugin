// What is different in Codex. It has no plugin settings, so the address is
// that of its connector called "teamies". And it has no program beside a
// chat, so the hook starts the waiting program itself, which puts one fixed
// sentence in the chat's own queue ("codex queue"). That command isn't
// documented: without it, everything else works the same.
import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { chatDir, isAlive, readJson, writeJson } from "./state.mjs";

const run = promisify(execFile);
const windows = process.platform === "win32";
export const SENTENCE =
  "Teamies: something waits for you. Call next_task or check_messages.";
const THREAD = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WAIT = fileURLToPath(new URL("wait.mjs", import.meta.url));

// On Windows "codex" may be a script, which only a shell can start. Every
// argument here is a fixed word or an id that was checked.
const codex = (args) =>
  run("codex", windows ? args.map((arg) => `"${arg}"`) : args, {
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
export const queue = (chat) =>
  codex(["queue", "--thread", chat, "--message", SENTENCE]);

/** The Codex process above this hook; null where that can't be seen. */
async function codexPid() {
  if (windows) return null;
  try {
    let pid = process.ppid;
    for (let i = 0; i < 4 && pid > 1; i += 1) {
      const args = ["-o", "ppid=,comm=", "-p", String(pid)];
      const { stdout } = await run("ps", args, { timeout: 2_000 });
      const [, parent, name] = /^\s*(\d+)\s+(.+?)\s*$/.exec(stdout) ?? [];
      if (path.basename(name ?? "").startsWith("codex")) return pid;
      pid = Number(parent);
    }
  } catch {
    // No "ps" here: the end of the chat ends the program too.
  }
  return null;
}

const waiterFile = (dir, chat) => path.join(chatDir(dir, chat), "waiter.json");
export const waiterOf = (dir, chat) => readJson(waiterFile(dir, chat))?.pid;

/** One waiting program for this chat, if this Codex can be woken at all. */
export async function startWaiter(dir, chat) {
  const running = waiterOf(dir, chat);
  if (running && isAlive(running)) return;
  if (!THREAD.test(chat) || !(await hasQueue())) return;
  const pid = await codexPid();
  const args = [WAIT, dir, "codex", chat, String(pid ?? "")];
  const child = spawn(process.execPath, args, {
    cwd: dir,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => {});
  if (child.pid) writeJson(waiterFile(dir, chat), { pid: child.pid });
  child.unref();
}
