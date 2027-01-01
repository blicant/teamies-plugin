// The same as codex.test.mjs with the programs of a real Windows: its shells,
// its list of programs, and copies of Node that play a terminal and Codex.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import "./own-places.mjs";
import { SENTENCE, waiterOf } from "../teamies/src/codex.mjs";
import { chatDir, chatOfWindow, fingerprintOf, isAlive, keyConnected, readJson, readKey } from "../teamies/src/state.mjs";
import { status } from "../teamies/src/status.mjs";
import { literal, powershell } from "../teamies/src/windows-powershell.mjs";
import { readList, watchWindow, windowName } from "../teamies/src/windows-window.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const real = { skip: process.platform !== "win32" && "these are the programs of Windows" };
const here = path.dirname(fileURLToPath(import.meta.url));
const ACTOR = path.join(here, "windows", "actor.mjs");
const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
const other = (letter) => CHAT.replace(/.$/, letter);

let programs, plugin;
let teamies, dir, data, queued, open, looking;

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
  looking = null;
  fs.mkdirSync(path.join(dir, "project"));
  standIn();
});
afterEach(async () => {
  if (real.skip) return;
  const waiters = [CHAT, other("d"), other("e")].map((chat) => waiterOf(data, chat)).filter(Boolean);
  looking?.kill();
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
/** Counts windows that appear from now on, until the count is asked for. */
async function watchScreen() {
  const enough = path.join(dir, "enough");
  looking = spawn("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "windows", "windows.ps1"), enough,
  ], { windowsHide: true });
  let seen = "";
  looking.stdout.on("data", (part) => (seen += part));
  await until(() => seen.includes("ready"), "a look at the screen", 30_000);
  return async () => {
    fs.writeFileSync(enough, "");
    return Number(await until(() => /new (\d+)/.exec(seen)?.[1], "the count of windows", 10_000));
  };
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
      // Of several hooks after a tool, the one that notes the work.
      const all = hooks[name].flatMap((group) => group.hooks.map((hook) => hook.commandWindows));
      const line = (all.find((words) => words.endsWith(" record")) ?? all[0]).replaceAll("${PLUGIN_ROOT}", plugin);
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
    const appeared = await watchScreen();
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
    assert.equal(await appeared(), 0);
  });
}

test("a black window that flashes up would be seen", real, async () => {
  const appeared = await watchScreen();
  // Exactly the mistake: a program without a console starts one that wants one.
  const careless = 'require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 700)"])';
  spawn(process.execPath, ["-e", careless], { detached: true, stdio: "ignore", windowsHide: true });
  await sleep(2_500);
  assert.ok(await appeared() > 0);
});

const LINE = "Several Codex windows are open. Write check Teamies here, or keep only one open.";

test("with the server and two windows nothing starts by itself, and each says so once", real, async () => {
  const [left, right] = [await openCodex(), await openCodex({ shell: "cmd" })];
  // One server runs the hooks of both.
  const server = await left.server();
  const both = [CHAT, other("d")];
  for (const chat of both) {
    await server.hook("SessionStart", start, { chat });
    assert.deepEqual([reason(chat).status, waiterOf(data, chat)], ["several", undefined]);
  }
  keyConnected(data, readKey(data).key);
  for (const chat of both) {
    const { out, ms } = await server.hook("UserPromptSubmit", { prompt: "hello" }, { chat });
    assert.ok(out.includes(LINE));
    assert.ok(ms < 5_000);
    assert.equal((await server.hook("UserPromptSubmit", { prompt: "again" }, { chat })).out, "");
  }
  const shown = status(data).join("\n");
  assert.match(shown, /several Codex windows are open/);
  for (const secret of [dir, os.userInfo().username, os.hostname(), CHAT, teamies.origin, readKey(data).key]) {
    assert.ok(!shown.includes(secret));
  }
  // With only one left, its next prompt is enough.
  await right.close(0);
  await server.hook("UserPromptSubmit", { prompt: "later" });
  assert.equal(reason().status, "ready");
  assert.ok(isAlive(waiterOf(data, CHAT)));
});

test("windows without the server start their own tasks beside each other and the server", real, async () => {
  const [left, right] = [await openCodex(), await openCodex({ shell: "cmd" })];
  const chats = [[left, CHAT], [right, other("d")]];
  await Promise.all(chats.map(([codex, chat]) => codex.hook("SessionStart", start, { chat })));
  for (const [codex, chat] of chats) {
    const { status: found, window, server } = reason(chat);
    assert.deepEqual([found, parseInt(window, 10), server], ["ready", codex.pid, "none"]);
  }
  // A third one with the server. Nothing starts there, and the two go on.
  const third = await openCodex();
  const server = await third.server();
  await server.hook("SessionStart", start, { chat: other("e") });
  assert.equal(reason(other("e")).status, "several");
  const waiters = chats.map(([, chat]) => waiterOf(data, chat));
  keyConnected(data, readKey(data).key);
  const tasks = new Set([CHAT, other("d"), other("e")]);
  teamies.answerTo = ({ chat }) => tasks.delete(chat) ? { waiting: "task" } : null;
  for (const [, chat] of chats) settle(chat);
  const sent = () => fs.existsSync(queued) ? fs.readFileSync(queued, "utf8").match(/^[0-9a-f-]{36}$/gm) : [];
  await until(() => sent().length === 2, "both tasks", 30_000);
  assert.deepEqual(sent().sort(), [CHAT, other("d")].sort());
  assert.deepEqual([...tasks], [other("e")]);

  // One closes: its program ends, and the other one never notices.
  await right.close(0);
  await until(() => !isAlive(waiters[1]), "the end of one", 30_000);
  assert.ok(isAlive(waiters[0]));
  assert.ok(!status(data).some((line) => line.includes("starts nothing while")));

  // "/new" in the other one, and then back by "/resume".
  for (const [source, chat] of [["startup", other("d")], ["resume", CHAT]]) {
    await left.hook("SessionStart", { source }, { chat });
    assert.equal(parseInt(reason(chat).window, 10), left.pid);
    assert.equal(chatOfWindow(data, reason(chat).window), chat);
    await until(() => status(data).filter((line) => line.includes("waiting program: running")).length === 1, "one program", 40_000);
  }
});

test("a second window holds the program that already waits, until it is closed", real, async (t) => {
  const window = await openCodex();
  const server = await window.server();
  await server.hook("SessionStart", start);
  const { status: found, window: name, server: its } = reason();
  assert.deepEqual([found, parseInt(name, 10), parseInt(its, 10)], ["ready", window.pid, server.pid]);
  const waiter = waiterOf(data, CHAT);
  keyConnected(data, readKey(data).key);
  await until(() => teamies.lines.size, "the line", 20_000);
  const asked = teamies.asked().length;

  const second = await openCodex();
  teamies.answers = [{ waiting: "task" }, {}];
  // Before the program's own look: it is seen right before the start.
  teamies.look();
  await until(() => teamies.asked().length > asked, "a question");
  await until(() => status(data).some((line) => line.includes("starts nothing while several")), "the hold", 10_000);
  await until(() => teamies.lines.size === 0, "the end of the line", 10_000);
  assert.ok(!fs.existsSync(queued));
  const { out } = await server.hook("UserPromptSubmit", { prompt: "hello" });
  assert.ok(out.includes(LINE));
  await server.hook("Stop");
  await sleep(5_000);
  assert.ok(!fs.existsSync(queued));
  assert.ok(isAlive(waiter));

  await second.close(0);
  const at = Date.now();
  await until(() => fs.existsSync(queued), "the task", 60_000);
  t.diagnostic(`goes on ${Math.round((Date.now() - at) / 1_000)} s after the second window closed`);
  assert.equal(waiterOf(data, CHAT), waiter);
});

test("the only window belongs to the chat its person writes in", real, async () => {
  const window = await openCodex();
  const server = await window.server();
  await server.hook("SessionStart", start);
  const first = waiterOf(data, CHAT);
  // "/new", "/clear" and "/resume", and then back to the first one.
  for (const source of ["startup", "clear", "resume"]) {
    await server.hook("SessionStart", { source }, { chat: other("d") });
    assert.equal(chatOfWindow(data, reason(other("d")).window), other("d"));
  }
  await until(() => !isAlive(first), "the end of the first", 40_000);
  await server.hook("UserPromptSubmit", { prompt: "back" });
  assert.equal(chatOfWindow(data, reason().window), CHAT);
  assert.ok(isAlive(waiterOf(data, CHAT)));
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
      listed: () => resolve("here"), closed: (clean) => resolve(`closed ${clean}`), lost: () => resolve("lost"),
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
  const able = await powershell(
    `(Get-Acl -LiteralPath ${literal(path.join(data, "key.json"))}).Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }`,
    { timeout: 30_000 });
  t.diagnostic(`rights on the key: ${able.trim().split(/\s+/).map((sid) => sid.replace(/^S-1-5-21-.*-/, "person ")).join(", ")}`);
  for (const sid of ["S-1-1-0", "S-1-5-11", "S-1-5-32-545"]) assert.ok(!able.split(/\s+/).includes(sid));
});
