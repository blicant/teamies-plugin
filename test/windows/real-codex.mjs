// The whole way with the real Codex on a real Windows, in a folder of its own:
// install the plugin, trust its hooks, open Codex in a terminal, hand it a
// task, see its turn begin, close it, and look at what is left. The model and
// Teamies are small stand-ins on this computer; no account is needed.
//   node real-codex.mjs [server]   needs "codex" in the search path
// Started as administrator, Codex runs without its server; otherwise with it,
// and "server" says that this is expected. First one window, and then several
// side by side: a task must begin in the program of its own window.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { SENTENCE, waiterRunsIn } from "../../teamies/src/codex.mjs";
import { isAlive, keyConnected, readJson, readKey, shortHash } from "../../teamies/src/state.mjs";
import { status } from "../../teamies/src/status.mjs";
import { findCodex } from "../../teamies/src/windows-command.mjs";
import { readList, windowName } from "../../teamies/src/windows-window.mjs";
import { fakeTeamies, until } from "../fake-teamies.mjs";

const repository = fileURLToPath(new URL("../..", import.meta.url));
const at = performance.now();
const say = (text) => console.log(`${((performance.now() - at) / 1_000).toFixed(1).padStart(6)} s  ${text}`);
const root = fs.mkdtempSync(path.join(os.homedir(), "teamies real codex "));
const home = path.join(root, "home");
const project = path.join(root, "project");
const data = path.join(home, "plugins", "data", "teamies-teamies");
for (const folder of [home, project]) fs.mkdirSync(folder, { recursive: true });

const withServer = process.argv[2] === "server";
/** Which program holds the other end of a connection. */
function ownerOf(port) {
  const rows = execFileSync(path.join(process.env.SystemRoot, "System32", "NETSTAT.EXE"), ["-ano", "-p", "TCP"], { encoding: "utf8", windowsHide: true });
  return Number(rows.split("\n").map((row) => row.trim().split(/\s+/)).find(([, local]) => local?.endsWith(`:${port}`))?.at(-1));
}
/** Answers each request of Codex with one word, and keeps what was asked. */
const asked = [];
const model = http.createServer((request, response) => {
  let text = "";
  const pid = ownerOf(request.socket.remotePort);
  request.on("data", (part) => (text += part));
  request.on("end", () => {
    if (!request.url.endsWith("/responses")) return response.writeHead(404).end("{}");
    const { input = [], prompt_cache_key: chat } = JSON.parse(text);
    const said = input.filter(({ role }) => role === "user").map(({ content }) => content.map((part) => part.text).join("\n"));
    asked.push({ chat, pid, last: said.at(-1) ?? "" });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const id = `resp_${Date.now()}`;
    const event = (value) => response.write(`event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`);
    event({ type: "response.created", response: { id } });
    event({ type: "response.output_item.done", item: { type: "message", role: "assistant", id: "msg_1", content: [{ type: "output_text", text: "Done." }] } });
    event({ type: "response.completed", response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
    response.end();
  });
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
const teamies = await fakeTeamies();

process.env.CODEX_HOME = home;
const found = findCodex(process.env, project);
assert.ok(found, "a codex command");
const codex = (...args) => execFileSync(found.file, [...found.first, ...args], { encoding: "utf8", cwd: root, stdio: ["ignore", "pipe", "pipe"] });
say(codex("--version").trim());

const text = (value) => JSON.stringify(value);
fs.writeFileSync(path.join(home, "config.toml"), `
model = "fake"
model_provider = "fake"
approval_policy = "on-request"
[model_providers.fake]
name = "fake"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
[mcp_servers.teamies]
url = "${teamies.origin}/mcp"
[projects.${text(project)}]
trust_level = "trusted"
[windows]
sandbox = "unelevated"
`);
codex("plugin", "marketplace", "add", repository);
codex("plugin", "add", "teamies@teamies");
say("plugin installed");

/** What "Trust all" does in Codex, over the same calls. */
async function trust() {
  const server = spawn(found.file, [...found.first, "app-server"], { cwd: root, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const answers = new Map();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    answers.get(message.id)?.(message);
  });
  let id = 0;
  const ask = (method, params) => new Promise((resolve, reject) => {
    answers.set(++id, ({ result, error }) => error ? reject(new Error(text(error))) : resolve(result));
    server.stdin.write(`${text({ id, method, params })}\n`);
  });
  await ask("initialize", { clientInfo: { name: "test", version: "1" }, capabilities: { experimentalApi: true } });
  server.stdin.write(`${text({ method: "initialized" })}\n`);
  const { data: [{ hooks }] } = await ask("hooks/list", { cwds: [project] });
  const value = Object.fromEntries(hooks.map(({ key, currentHash }) => [key, { trusted_hash: currentHash }]));
  await ask("config/batchWrite", { edits: [{ keyPath: "hooks.state", value, mergeStrategy: "upsert" }], reloadUserConfig: true });
  server.stdin.end();
  server.kill();
  return hooks.length;
}
say(`hooks trusted: ${await trust()}`);

/** A terminal that a person opened, as far as Windows' list can tell. */
const terminalProgram = path.join(root, "WindowsTerminal.exe");
fs.copyFileSync(process.execPath, terminalProgram);
const shims = execFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), ["codex"], { encoding: "utf8" }).split(/\r?\n/);
const shim = shims.find((file) => /\.(cmd|exe)$/i.test(file));
function openCodex(...words) {
  const line = [shim, ...words].map((word) => `"${word}"`).join(" ");
  spawn(terminalProgram, ["-e", `
    require("child_process").spawn(process.env.ComSpec, ["/d", "/s", "/c", ${text(`"start "Codex" /wait cmd /d /s /c "${line}""`)}],
      { stdio: "ignore", windowsVerbatimArguments: true, cwd: ${text(project)} }).on("exit", () => process.exit());
  `], { stdio: "ignore", cwd: project });
}
/** The names of all programs above each one, as they were when it was seen. */
const family = new Map();
const namesIn = (rows) => function names(row) {
  const parent = rows.get(row.parent);
  return parent && parent.started <= row.started ? `${row.name} < ${names(parent)}` : row.name;
};
const show = async (title) => {
  say(title);
  for (const line of status(data)) console.log(`          ${line}`);
  const rows = await readList();
  const names = namesIn(rows);
  for (const row of rows.values()) {
    if (!before.has(windowName(row))) family.set(windowName(row), names(row).replace(/ < runner.*/, ""));
    if (row.name === "codex.exe") console.log(`          ${names(row).replace(/ < runner.*/, "")}`);
  }
};

for (const time of ["first", "second"]) {
  const from = performance.now();
  const size = await readList({ timeout: 60_000 }).then((rows) => rows.size);
  say(`the ${time} list of programs: ${Math.round(performance.now() - from)} ms, ${size} programs`);
}
const before = new Set([...(await readList()).values()].map(windowName));
const firstTurn = (words) => until(() => asked.find(({ last }) => last.includes(words) && !last.includes("title")), `the turn with "${words}"`, 90_000);
const folderOf = (chat) => path.join(data, "chats", shortHash(chat));
const startOf = (chat) => until(() => {
  const start = readJson(path.join(folderOf(chat), "start.json"));
  return start?.status ? start : null;
}, "a word on the start", 30_000);
const begun = (chat) => asked.filter((turn) => turn.chat === chat && turn.last.includes(SENTENCE));
const tasks = new Set();
teamies.answerTo = ({ chat }) => tasks.delete(chat) ? { waiting: "task" } : {};

/** A second task reaches the same program, whatever happened meanwhile. */
async function task(chat, window, what) {
  const before = begun(chat).length;
  tasks.add(chat);
  // Teamies says so to every line, and each chat asks for itself.
  const look = setInterval(() => teamies.look(), 1_000);
  try {
    await until(() => begun(chat).length > before, what, 90_000);
  } finally {
    clearInterval(look);
  }
  assert.equal(begun(chat).at(-1).pid, window, `${what}: in its own program`);
  say(what);
}

async function oneWindow() {
  openCodex("first words");
  const { chat } = await firstTurn("first words");
  say("the first turn began");
  const start = await startOf(chat);
  await show("after the first turn began");
  assert.equal(start.status, "ready");
  assert.equal(start.server !== "none", withServer);
  keyConnected(data, readKey(data).key);
  const window = parseInt(start.window, 10);
  const server = withServer ? parseInt(start.server, 10) : window;
  await task(chat, server, "the task's turn began by itself");
  await sleep(1_000);
  await show("with the task");
  assert.ok(isAlive(window));
  const closed = performance.now();
  process.kill(window);
  await until(() => !waiterRunsIn(folderOf(chat)), "the end of the waiting program", 35_000);
  await until(() => teamies.reports().at(-1)?.body.ended, "its end told", 10_000);
  say(`closed: ${Math.round(performance.now() - closed)} ms until nothing waits and Teamies knows`);
}

/** Every open window of Codex, without what Codex or a hook started. */
const windowsNow = async () => {
  const rows = await readList();
  const names = namesIn(rows);
  return [...rows.values()].filter((row) => !before.has(windowName(row)) &&
    /^codex\.exe < (node\.exe < )?(cmd\.exe < )+windowsterminal\.exe/.test(names(row))).map(({ pid }) => pid);
};

async function severalWindows() {
  const open = {};
  const words = { one: ["--no-daemon", "words of one"], two: [...(withServer ? ["--no-daemon"] : []), "words of two"] };
  if (withServer) words.three = ["words of three"];
  for (const [name, line] of Object.entries(words)) {
    openCodex(...line);
    const { chat, pid } = await firstTurn(line.at(-1));
    open[name] = { chat, pid, start: await startOf(chat) };
  }
  await show("several windows");
  const { one, two, three } = open;
  for (const { start, pid } of [one, two]) {
    assert.deepEqual([start.status, start.server, parseInt(start.window, 10)], ["ready", "none", pid]);
  }
  assert.notEqual(one.pid, two.pid);
  if (three) assert.equal(three.start.status, "several");
  if (three) tasks.add(three.chat);
  await task(one.chat, one.pid, "a task began in the first window");
  await task(two.chat, two.pid, "another one in the second");

  // The same chat once more, in a window of its own: Codex lets only one
  // program have a chat, and shows it there to read.
  const known = await windowsNow();
  openCodex("--no-daemon", "resume", one.chat, "words of the same chat");
  await sleep(15_000);
  const more = (await windowsNow()).filter((pid) => !known.includes(pid));
  const twice = asked.filter(({ chat, pid }) => chat === one.chat && pid !== one.pid);
  say(`the same chat in another window: ${more.length} more open, ${twice.length} turns there`);
  assert.equal(twice.length, 0);
  await task(one.chat, one.pid, "a task still begins in the chat's own window");
  for (const pid of more) if (isAlive(pid)) process.kill(pid);

  openCodex("exec", "--skip-git-repo-check", "words of a script");
  const script = await firstTurn("words of a script");
  await task(two.chat, two.pid, "and in the second, beside codex exec");
  assert.equal(begun(script.chat).length, 0);

  process.kill(one.pid);
  await until(() => !waiterRunsIn(folderOf(one.chat)), "the end of the first one's program", 35_000);
  await task(two.chat, two.pid, "and after the first window closed");
  if (three) {
    assert.ok(tasks.has(three.chat), "the chat with the server never asked");
    assert.equal(begun(three.chat).length, 0);
  }
  for (const pid of await windowsNow()) process.kill(pid);
  await until(() => !waiterRunsIn(folderOf(two.chat)), "the end of the second one's program", 35_000);
}

const servers = () => ["daemon", "daemon-updater"].map((name) => readJson(path.join(home, "app-server-daemon", `${name}.pid`))?.pid);
let failed;
try {
  await oneWindow();
  await sleep(2_000);
  await severalWindows();
} catch (error) {
  failed = error;
  await show(`FAILED: ${error.message}`).catch(() => {});
  for (const { chat, pid, last } of asked) console.log(`          ${chat?.slice(-4)} ${pid} ${last.slice(0, 60).replaceAll("\n", " ")}`);
  for (const pid of await windowsNow().catch(() => [])) if (isAlive(pid)) process.kill(pid);
}
await sleep(2_000);
const names = /^(node|codex|cmd|powershell|windowsterminal)\.exe$/;
const left = [...(await readList()).values()]
  // Not the program that makes this very list.
  .filter((row) => names.test(row.name) && !before.has(windowName(row)) && row.parent !== process.pid);
say(`left: ${left.map((row) => family.get(windowName(row)) ?? `${row.name}, new`).join("; ") || "nothing"}`);
const its = servers();
// Codex' own server goes on by design. Nothing else may.
const ours = left.filter(({ pid, parent }) => !its.includes(pid) && !its.includes(parent));
if (its.some(Boolean)) {
  say("Codex' own server runs, and is stopped now");
  try {
    codex("app-server", "daemon", "stop");
  } catch {}
  for (const pid of its) if (pid && isAlive(pid)) process.kill(pid);
  await sleep(1_000);
}
model.closeAllConnections();
model.close();
await teamies.stop();
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
if (failed) throw failed;
assert.deepEqual(ours.map(({ name }) => name), []);
say("done");
process.exit(0);
