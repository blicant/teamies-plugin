// The same as codex.test.mjs with the programs of a real Windows: its shells,
// its list of programs, and copies of Node that play a terminal and Codex.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { SENTENCE, waiterOf } from "../teamies/src/codex.mjs";
import { chatDir, fingerprintOf, isAlive, keyConnected, readJson, readKey } from "../teamies/src/state.mjs";
import { status } from "../teamies/src/status.mjs";
import { readList, watchWindow, windowName } from "../teamies/src/windows-window.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const real = { skip: process.platform !== "win32" && "these are the programs of Windows" };
const here = path.dirname(fileURLToPath(import.meta.url));
const ACTOR = path.join(here, "windows", "actor.mjs");
const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
const other = (letter) => CHAT.replace(/.$/, letter);

let programs, plugin;
let teamies, dir, data, queued, open;

/** A folder that Windows may hold for a moment after its programs ended. */
const clear = (folder) => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });

before(() => {
  if (real.skip) return;
  programs = fs.mkdtempSync(path.join(os.tmpdir(), "teamies programs "));
  for (const name of ["WindowsTerminal.exe", "codex.exe"]) {
    try {
      fs.linkSync(process.execPath, path.join(programs, name));
    } catch {
      fs.copyFileSync(process.execPath, path.join(programs, name));
    }
  }
  // Installed in a folder with a space, as in "First Last".
  plugin = path.join(programs, "the plugin");
  fs.cpSync(path.join(here, "..", "teamies"), plugin, { recursive: true });
});
after(() => programs && clear(programs));

beforeEach(async () => {
  if (real.skip) return;
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies codex "));
  data = path.join(dir, "data");
  queued = path.join(dir, "queued");
  open = [];
  fs.mkdirSync(path.join(dir, "project"));
  standIn();
});
afterEach(async () => {
  if (real.skip) return;
  const waiters = [CHAT, other("d"), other("e")].map((chat) => waiterOf(data, chat)).filter(Boolean);
  for (const codex of open) await codex.close(1);
  for (const pid of waiters) await until(() => !isAlive(pid), "the end of a waiting program", 10_000);
  await teamies.stop();
  clear(dir);
});

/** `codex` answers its connector's address and writes down what is queued. */
function standIn({ batch = "npm", queue = true } = {}) {
  const folder = path.join(dir, "some tools");
  const script = path.join(folder, "node_modules", "@openai", "codex", "bin", "codex.js");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(path.join(folder, "node_modules", "package.json"), '{"type":"commonjs"}');
  fs.writeFileSync(script, `
    const fs = require("fs"), args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(path.join(dir, "ran-in"))}, process.cwd() + "\\n");
    if (args[0] === "mcp") console.log(JSON.stringify({ transport: { url: ${JSON.stringify(`${teamies.origin}/mcp`)} } }));
    else if (!${queue}) process.exit(2);
    else if (args[1] === "--help") console.log("--thread --message");
    else fs.appendFileSync(${JSON.stringify(queued)}, args.join("\\n") + "\\n");
  `);
  const line = batch === "npm"
    ? '"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'
    : `"${process.execPath}" "${script}" %*`;
  const head = '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n';
  fs.writeFileSync(path.join(folder, "codex.cmd"), `${head}${line}\r\n`);
}

/** A terminal with a Codex in it. `server`: it starts the one server of all. */
async function openCodex({ shell = "powershell", exe = "codex.exe" } = {}) {
  const folder = path.join(dir, `codex ${open.length}`);
  const terminal = spawn(path.join(programs, "WindowsTerminal.exe"), [ACTOR, "terminal", shell, path.join(programs, exe), folder], {
    stdio: "ignore", windowsHide: true,
  });
  const { pid } = await until(() => readJson(path.join(folder, "open.done")), "an open Codex", 20_000);
  const codex = actor(folder, pid);
  codex.close = async (code) => {
    if (isAlive(pid)) codex.order({ exit: code });
    await until(() => !isAlive(pid), "a closed Codex");
    terminal.kill();
  };
  open.push(codex);
  return codex;
}
let orders = 0;
function actor(folder, pid) {
  const order = (what) => {
    const name = path.join(folder, `${++orders}.do`);
    fs.writeFileSync(`${name}.part`, JSON.stringify(what));
    fs.renameSync(`${name}.part`, name);
    return `${name}.done`;
  };
  return {
    pid,
    order,
    async hook(name, more = {}, { chat = CHAT, shell = "powershell", env } = {}) {
      const { hooks } = readJson(path.join(plugin, "hooks", "codex.json"));
      const line = hooks[name].at(-1).hooks[0].commandWindows.replaceAll("${PLUGIN_ROOT}", plugin);
      const file = order({
        shell, line,
        event: { hook_event_name: name, session_id: chat, cwd: path.join(dir, "project"), ...more },
        env: {
          PLUGIN_ROOT: plugin, PLUGIN_DATA: data, CODEX_HOME: dir,
          PATH: [path.join(dir, "some tools"), path.dirname(process.execPath), path.join(process.env.SystemRoot, "System32")].join(";"),
          ...env,
        },
      });
      return until(() => readJson(file), name, 30_000);
    },
    async server() {
      const folder = path.join(dir, `server ${open.length}`);
      order({ server: folder });
      const { pid } = await until(() => readJson(path.join(folder, "open.done")), "a server", 20_000);
      const server = actor(folder, pid);
      server.close = async (code) => {
        if (isAlive(pid)) server.order({ exit: code });
        await until(() => !isAlive(pid), "a closed server");
      };
      open.push(server);
      return server;
    },
  };
}
/** The turn is over, for so long that Codex would have ended by itself. */
function settle(chat = CHAT) {
  const turn = path.join(chatDir(data, chat), "turn");
  const then = new Date(Date.now() - 20_000);
  fs.writeFileSync(turn, "idle");
  fs.utimesSync(turn, then, then);
}
const reason = (chat = CHAT) => readJson(path.join(chatDir(data, chat), "start.json"));
const start = { source: "startup" };

for (const shell of ["powershell", "cmd"]) {
  test(`a hook runs through ${shell} from a folder with a space, and starts the waiting program`, real, async (t) => {
    const codex = await openCodex({ shell });
    const { code, out, err, ms } = await codex.hook("SessionStart", start, { shell });
    t.diagnostic(`start of a chat through ${shell}: ${ms} ms`);
    assert.deepEqual([code, err], [0, ""]);
    assert.ok(out.includes(fingerprintOf(readKey(data).key)));
    assert.equal(reason().status, "ready");
    assert.ok(isAlive(waiterOf(data, CHAT)));
    const prompt = await codex.hook("UserPromptSubmit", { prompt: "hello" }, { shell });
    t.diagnostic(`a prompt through ${shell}: ${prompt.ms} ms`);
    assert.equal(prompt.code, 0);
    assert.ok(prompt.ms < 5_000);
  });
}

for (const batch of ["npm", "another"]) {
  test(`a task starts in this chat, and closing leaves nothing behind (${batch} batch file)`, real, async () => {
    standIn({ batch });
    const until1 = path.join(dir, "enough");
    const windows = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "windows", "windows.ps1"), until1], { windowsHide: true });
    let seen = "";
    windows.stdout.on("data", (part) => (seen += part));
    await until(() => seen.includes("ready"), "a look at the windows", 30_000);

    const codex = await openCodex();
    await codex.hook("SessionStart", start);
    const waiter = waiterOf(data, CHAT);
    teamies.answers = [{ waiting: "task", title: "$(calc)" }, {}];
    keyConnected(data, readKey(data).key);
    settle();
    await until(() => fs.existsSync(queued), "a sentence", 15_000);
    assert.equal(fs.readFileSync(queued, "utf8"), ["queue", "--thread", CHAT, "--message", SENTENCE, ""].join("\n"));
    // Never in the project's folder, which others may have filled.
    const places = fs.readFileSync(path.join(dir, "ran-in"), "utf8").trim().split("\n");
    assert.deepEqual([...new Set(places)].map((place) => place.toLowerCase()), [os.homedir().toLowerCase()]);
    await until(() => status(data).some((line) => line.includes("worked")), "a note of it");

    // Everything that belongs to the waiting program, as Windows lists it.
    const family = (rows) => [...rows.values()].filter((row) => {
      for (let at = row, i = 0; at && i < 9; at = rows.get(at.parent), i++) if (at.pid === waiter) return true;
      return false;
    });
    const ours = family(await readList()).map(windowName);
    assert.ok(ours.length >= 2, "the program and its look at the window");
    await codex.close(1);
    await until(() => !isAlive(waiter), "the end of the program", 30_000);
    await until(() => teamies.reports().at(-1)?.body.ended, "its end told");
    await sleep(500);
    const left = [...(await readList()).values()].map(windowName).filter((name) => ours.includes(name));
    assert.deepEqual(left, []);
    fs.writeFileSync(until1, "");
    await until(() => /new \d+/.test(seen), "the count of windows", 10_000);
    assert.match(seen, /new 0/);
  });
}

test("the look at the windows does see one that flashes up", real, async () => {
  const enough = path.join(dir, "enough");
  const windows = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "windows", "windows.ps1"), enough], { windowsHide: true });
  let seen = "";
  windows.stdout.on("data", (part) => (seen += part));
  await until(() => seen.includes("ready"), "a look at the windows", 30_000);
  spawn(process.execPath, ["-e", "setTimeout(() => {}, 700)"], { detached: true, stdio: "ignore" });
  await sleep(2_000);
  fs.writeFileSync(enough, "");
  await until(() => /new \d+/.test(seen), "the count of windows", 10_000);
  assert.doesNotMatch(seen, /new 0/);
});

test("without the server two windows in one folder keep their own chats", real, async () => {
  const [left, right] = [await openCodex(), await openCodex({ shell: "cmd" })];
  await Promise.all([left.hook("SessionStart", start), right.hook("SessionStart", start, { chat: other("d") })]);
  assert.equal(parseInt(reason().window, 10), left.pid);
  assert.equal(parseInt(reason(other("d")).window, 10), right.pid);
});

test("one window with the server starts by itself, a second one makes both uncertain", real, async () => {
  const window = await openCodex();
  const server = await window.server();
  await server.hook("SessionStart", start);
  assert.deepEqual([reason().status, parseInt(reason().window, 10), reason().direct], ["ready", window.pid, false]);
  keyConnected(data, readKey(data).key);
  await openCodex();
  await server.hook("SessionStart", start, { chat: other("d") });
  assert.deepEqual([reason(other("d")).status, reason(other("d")).why], ["window", "several"]);
  assert.equal(waiterOf(data, other("d")), undefined);
  const { out, ms } = await server.hook("UserPromptSubmit", { prompt: "hello" }, { chat: other("d") });
  assert.match(out, /which Codex window.*check Teamies/);
  assert.ok(ms < 5_000);
  // The first chat goes on: its window is still the one it was.
  assert.ok(isAlive(waiterOf(data, CHAT)));
  const shown = status(data).join("\n");
  assert.match(shown, /more than one Codex is open/);
  for (const secret of [dir, os.userInfo().username, os.hostname(), CHAT, teamies.origin, readKey(data).key]) {
    assert.ok(!shown.includes(secret));
  }
});

test("a cleared chat's window goes to the next chat, a resumed one doesn't push it out", real, async () => {
  const window = await openCodex();
  const server = await window.server();
  await server.hook("SessionStart", start);
  const first = waiterOf(data, CHAT);
  await server.hook("SessionStart", { source: "resume" }, { chat: other("e") });
  assert.equal(reason(other("e")).why, "taken");
  await server.hook("SessionStart", { source: "clear" }, { chat: other("d") });
  assert.equal(reason(other("d")).status, "ready");
  await until(() => !isAlive(first), "the end of the first", 35_000);
  assert.ok(isAlive(waiterOf(data, other("d"))));
});

for (const [name, code, busy] of [["clean", 0, false], ["crash", 1, false], ["busy", 0, true]]) {
  test(`a window that closes without a word: ${name}`, real, async () => {
    const window = await openCodex();
    const server = await window.server();
    await server.hook("SessionStart", start);
    keyConnected(data, readKey(data).key);
    await until(() => teamies.lines.size, "the line", 15_000);
    const entryId = "f".repeat(24);
    await server.hook("PostToolUse", {
      tool_name: "mcp__teamies__start_work",
      tool_response: { work: { sessionId: "d".repeat(24), entryId } },
    });
    if (busy) await server.hook("UserPromptSubmit", { prompt: "hello" });
    const at = Date.now();
    await window.close(code);
    await until(() => teamies.reports().at(-1)?.body.ended, "its end told", 30_000);
    assert.ok(Date.now() - at < 30_000);
    assert.deepEqual(teamies.reports().at(-1).body.closedStarts, !code && !busy ? [entryId] : undefined);
  });
}

test("a Codex that runs one turn and ends is never given a task", real, async () => {
  const codex = await openCodex();
  await codex.hook("SessionStart", start);
  const waiter = waiterOf(data, CHAT);
  teamies.answers = [{ waiting: "task" }];
  keyConnected(data, readKey(data).key);
  await codex.hook("UserPromptSubmit", { prompt: "hello" });
  await codex.hook("Stop");
  await sleep(2_500);
  await codex.close(0);
  await until(() => !isAlive(waiter), "the end of the program", 30_000);
  assert.equal(teamies.asked().length, 0);
  assert.ok(!fs.existsSync(queued));
});

test("a waiting program that was ended leaves nothing, and the next prompt starts another", real, async () => {
  const codex = await openCodex();
  await codex.hook("SessionStart", start);
  const waiter = waiterOf(data, CHAT);
  const looks = async () => [...(await readList()).values()].filter((row) => row.parent === waiter);
  await until(() => status(data).some((line) => line.includes("running")), "the program");
  await sleep(1_500);
  const before = (await looks()).map(windowName);
  assert.ok(before.length);
  process.kill(waiter);
  await until(() => !isAlive(waiter), "its end");
  await sleep(7_000);
  const now = new Set([...(await readList()).values()].map(windowName));
  assert.deepEqual(before.filter((name) => now.has(name)), []);
  await codex.hook("UserPromptSubmit", { prompt: "hello" });
  assert.notEqual(waiterOf(data, CHAT), waiter);
  assert.ok(isAlive(waiterOf(data, CHAT)));
});

test("a number with another start, or another name, is not the window", real, async () => {
  const codex = await openCodex();
  const row = (await readList()).get(codex.pid);
  const look = (window) => new Promise((resolve) => {
    const watch = watchWindow(window, {
      here: () => resolve("here"), closed: (clean) => resolve(`closed ${clean}`), lost: () => resolve("lost"),
    });
    setTimeout(() => watch.stop(), 20_000).unref();
  });
  assert.equal(await look(windowName(row)), "here");
  assert.equal(await look(windowName({ ...row, started: row.started + 1 })), "closed false");
  const node = (await readList()).get(process.pid);
  assert.equal(await look(windowName(node)), "closed false");
});

test("without the command codex the first prompt says so, at each start", real, async () => {
  const codex = await openCodex();
  const env = { PATH: `${path.dirname(process.execPath)};${path.join(process.env.SystemRoot, "System32")}` };
  for (const source of ["startup", "resume"]) {
    await codex.hook("SessionStart", { source }, { env });
    const { out } = await codex.hook("UserPromptSubmit", { prompt: "hello" }, { env });
    assert.match(out, /couldn’t find the command “codex”/);
    assert.equal((await codex.hook("UserPromptSubmit", { prompt: "again" }, { env })).out, "");
  }
});

test("a codex without a queue gives the same reason as elsewhere", real, async () => {
  standIn({ queue: false });
  const codex = await openCodex();
  await codex.hook("SessionStart", start);
  keyConnected(data, readKey(data).key);
  assert.match((await codex.hook("UserPromptSubmit", { prompt: "hello" })).out, /can’t queue tasks/);
});

test("how long the search takes", real, async (t) => {
  const times = [];
  for (let i = 0; i < 5; i++) {
    const at = performance.now();
    const rows = await readList();
    times.push(`${Math.round(performance.now() - at)} ms (${rows.size})`);
  }
  t.diagnostic(`the list of programs: ${times.join(", ")}`);
});

test("only the person, administrators and Windows can read the key", real, async (t) => {
  const codex = await openCodex();
  await codex.hook("SessionStart", start);
  const rights = execFileSync(path.join(process.env.SystemRoot, "System32", "icacls.exe"), [path.join(data, "key.json"), "/findsid", "*S-1-1-0"], { encoding: "utf8" });
  const everyone = execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `(Get-Acl -LiteralPath '${path.join(data, "key.json")}').Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }`], { encoding: "utf8" });
  t.diagnostic(`rights on the key: ${everyone.trim().split(/\s+/).map((sid) => sid.replace(/^S-1-5-21-.*-/, "person ")).join(", ")}`);
  assert.ok(rights);
  for (const sid of ["S-1-1-0", "S-1-5-11", "S-1-5-32-545"]) assert.ok(!everyone.split(/\s+/).includes(sid));
});
