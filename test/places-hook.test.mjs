// A folder as a place through the real hook and waiting programs, in Claude
// Code and Codex: what Teamies hears and when, what the AI hears, and what is
// written after a Yes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { store } from "./own-places.mjs";
import { FILE, idIn, textOf } from "../teamies/src/place-file.mjs";
import { markOf } from "../teamies/src/repository.mjs";
import { keyConnected, keyFor } from "../teamies/src/state.mjs";
import { status } from "../teamies/src/status.mjs";
import { keep, windowNote } from "../teamies/src/window-note.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const WAIT = fileURLToPath(new URL("../teamies/src/wait.mjs", import.meta.url));
const CHAT = "66666666-aaaa-bbbb-cccc-777777777777";
const WORK = "b".repeat(24);
const FIRST = "3f".repeat(16);
const VALUE = /window value: "([\w-]{16}(?:\.[\w-]{12})*)"/;

let teamies, base, dir, dock, env, waiter;
beforeEach(async () => {
  teamies = await fakeTeamies();
  // Not among the temporary folders, where nothing is a place. Its own home
  // and temporary folder, so that nobody's real ones count.
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".teamies-plugin-test-")));
  for (const name of ["home", "temp", "plugin data", "work/my-game"]) fs.mkdirSync(path.join(base, name), { recursive: true });
  dir = path.join(base, "plugin data");
  dock = path.join(base, "work", "my-game");
  const home = path.join(base, "home");
  const temp = path.join(base, "temp");
  env = { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp };
  for (const name of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial", "XDG_CONFIG_HOME"]) delete env[name];
  fs.rmSync(store, { recursive: true, force: true });
  waiter = null;
  keyConnected(dir, keyFor(dir, teamies.origin).key);
});
afterEach(async () => {
  waiter?.kill("SIGKILL");
  await teamies.stop();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function hook(event, { app = "claude", cwd = dock, chat = CHAT, args = [] } = {}) {
  return new Promise((resolve, reject) => {
    const data = app === "claude" ? { CLAUDE_PLUGIN_DATA: dir } : { PLUGIN_DATA: dir };
    const child = spawn(process.execPath, [HOOK, app, ...args], {
      env: { ...env, ...data, CLAUDE_PID: "", CLAUDE_PLUGIN_OPTION_ADDRESS: `${teamies.origin}/mcp` },
    });
    let out = "";
    child.stdout.on("data", (part) => (out += part));
    child.on("error", reject);
    child.on("close", () => resolve(out ? JSON.parse(out) : null));
    child.stdin.end(JSON.stringify({ session_id: chat, cwd, ...event }));
  });
}
const START = { hook_event_name: "SessionStart", source: "startup" };
const started = (over = {}) => ({
  hook_event_name: "PostToolUse",
  tool_name: "mcp__teamies__start_work",
  tool_input: { taskId: "#7" },
  tool_response: {
    structuredContent: { work: { sessionId: WORK, entryId: "c".repeat(24) }, forPlugin: { place: true }, ...over },
  },
});
const record = { args: ["record"] };
const heard = () => {
  const [, id, file, name] = teamies.reports().at(-1).place.split(";");
  return { id, file, name: Buffer.from(name, "base64url").toString() };
};

test("says where the folder is only when Teamies asks, and never to the AI", async () => {
  const note = (await hook(START)).hookSpecificOutput.additionalContext;
  await hook(started({ forPlugin: undefined }), record);
  assert.equal(teamies.reports().at(-1).place, undefined);
  await hook(started(), record);
  const { id, ...said } = heard();
  assert.deepEqual(said, { file: "adds", name: "my-game" });
  // The coded value has it, for the AI and with the plugin's own calls.
  const [, value] = VALUE.exec(note);
  const [salt, ...marks] = value.split(".");
  assert.deepEqual(marks, [markOf(salt, `folder:${id}`)]);
  assert.equal(teamies.reports().at(-1).window, value);
  for (const word of [id, "my-game", base]) assert.ok(!note.includes(word), word);
  // The path goes nowhere.
  const calls = JSON.stringify(teamies.calls);
  for (const word of [base, "work", path.basename(base)]) assert.ok(!calls.includes(`${word}/`) && !calls.includes(base), word);
  assert.deepEqual(fs.readdirSync(dock), []);
});

test("Yes reaches the folder with the next call, and the chat says it once", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  teamies.keep = `keep ${id}:${id}:1000`;
  await hook(started({ forPlugin: undefined }), record);
  assert.equal(idIn(fs.readFileSync(path.join(dock, FILE), "utf8")), id);
  const stop = await hook({ hook_event_name: "Stop" });
  assert.match(stop.systemMessage, /^Teamies added teamies\.json to this folder/);
  assert.equal((await hook({ hook_event_name: "Stop" }))?.systemMessage, undefined);
  // The same Yes, heard with each later call, writes nothing again.
  fs.rmSync(path.join(dock, FILE));
  await hook(started({ forPlugin: undefined }), record);
  assert.deepEqual(fs.readdirSync(dock), []);
});

test("Codex and Claude Code call one folder the same, and hear of one file", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  const other = "77777777-aaaa-bbbb-cccc-888888888888";
  // Codex can't be found here, so the chat is opened without its connector.
  const data = path.join(base, "codex data");
  const before = dir;
  dir = data;
  keyConnected(dir, keyFor(dir, teamies.origin).key);
  env = { ...env, PATH: path.join(base, "nothing") };
  await hook({ ...START, session_id: other }, { app: "codex" });
  const { folder } = JSON.parse(fs.readFileSync(find(data, "window.json"), "utf8"));
  assert.equal(folder.id, id);
  dir = before;
});
const find = (from, name) =>
  fs.readdirSync(from, { recursive: true }).map((one) => path.join(from, String(one))).find((one) => one.endsWith(name));

test("the answer comes while the chat is closed: the next one there keeps it", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  await hook({ hook_event_name: "SessionEnd", reason: "other" });
  assert.deepEqual(fs.readdirSync(dock), []);
  const next = "88888888-aaaa-bbbb-cccc-999999999999";
  await hook(START, { chat: next });
  teamies.keep = `keep ${id}:${id}:2000`;
  waiter = spawn(process.execPath, [WAIT, dir], {
    env: { ...env, CLAUDE_CODE_SESSION_ID: next, CLAUDE_PID: String(process.pid) },
    stdio: "ignore",
  });
  await until(() => find(dir, `${path.sep}kept`), "the file, and what was done");
  assert.equal(idIn(fs.readFileSync(path.join(dock, FILE), "utf8")), id);
  assert.match((await hook({ hook_event_name: "Stop" }, { chat: next })).systemMessage, /added/);
});

test("a copied game gets its own id, and the AI a new value", async () => {
  await hook(START);
  fs.writeFileSync(path.join(dock, FILE), textOf(FIRST));
  await hook(START);
  const space = path.join(base, "work", "my-campaign");
  fs.cpSync(dock, space, { recursive: true });
  const at = { cwd: space };
  const first = VALUE.exec((await hook(START, at)).hookSpecificOutput.additionalContext)[1];
  assert.equal(first.split(".").length, 3);
  await hook(started(), { ...at, ...record });
  const { id, file } = heard();
  assert.equal(file, "changes");
  teamies.keep = `keep ${FIRST}:${FIRST}:1 ${id}:${id}:2`;
  await hook(started({ forPlugin: undefined }), { ...at, ...record });
  assert.equal(idIn(fs.readFileSync(path.join(space, FILE), "utf8")), id);
  assert.equal(idIn(fs.readFileSync(path.join(dock, FILE), "utf8")), FIRST);
  const prompt = { hook_event_name: "UserPromptSubmit", prompt: "hello" };
  const second = VALUE.exec((await hook(prompt, at)).hookSpecificOutput.additionalContext)[1];
  const [salt, ...marks] = second.split(".");
  assert.deepEqual(marks, [markOf(salt, `folder:${id}`)]);
  assert.equal(await hook(prompt, at), null);
});

test("a server from before says nothing of places, and nothing happens", async () => {
  await hook(START);
  await hook(started({ forPlugin: undefined }), record);
  teamies.keep = "keep everything";
  await hook(started({ forPlugin: undefined }), record);
  assert.deepEqual(fs.readdirSync(dock), []);
  assert.equal(teamies.reports().every((call) => call.place === undefined), true);
  assert.equal((await hook({ hook_event_name: "Stop" })).systemMessage, undefined);
});

test("a folder that is gone holds nothing up", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  fs.rmSync(dock, { recursive: true });
  teamies.keep = `keep ${id}:${id}:3000`;
  await hook(started({ forPlugin: undefined }), record);
  assert.ok(!fs.existsSync(dock));
  assert.equal(teamies.reports().length, 2);
});

test("status.mjs says what the folder is, without its name", async () => {
  await hook(START);
  const text = status(dir).join("\n");
  assert.match(text, /a folder without teamies\.json yet/);
  for (const word of ["my-game", base]) assert.ok(!text.includes(word));
});

test("a Yes stays with the folder it was said for, when the chat is elsewhere by then", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  const space = path.join(base, "work", "my-campaign");
  fs.mkdirSync(space);
  // The answer to a call from my-game arrives after the chat began again in
  // my-campaign: first what it knew then, and then the new start.
  const asked = windowNote(dir, CHAT);
  await hook({ ...START, source: "resume" }, { cwd: space });
  const now = windowNote(dir, CHAT);
  assert.equal(now.folder.root, space);
  await keep(dir, CHAT, asked, [`${id}:${id}:4000`]);
  assert.deepEqual([fs.readdirSync(dock), fs.readdirSync(space)], [[], []]);
  assert.deepEqual(windowNote(dir, CHAT), now);
  // And a call from my-campaign that hears of my-game's id does nothing.
  teamies.keep = `keep ${id}:${id}:5000`;
  await hook(started({ forPlugin: undefined }), { cwd: space, ...record });
  assert.deepEqual([fs.readdirSync(dock), fs.readdirSync(space)], [[], []]);
});

test("a new start while an id is kept: its note is what counts", async () => {
  await hook(START);
  await hook(started(), record);
  const { id } = heard();
  const space = path.join(base, "work", "my-campaign");
  fs.mkdirSync(space);
  const asked = windowNote(dir, CHAT);
  // Both at the same moment, several times: which is first isn't up to us.
  for (let i = 0; i < 4; i++) {
    await hook(START);
    const note = windowNote(dir, CHAT);
    await Promise.all([
      keep(dir, CHAT, note, [`${id}:${id}:${6_000 + i}`]),
      hook({ ...START, source: "resume" }, { cwd: space }),
    ]);
    const after = windowNote(dir, CHAT);
    assert.equal(after.folder.root, space);
    assert.deepEqual(fs.readdirSync(space), []);
    fs.rmSync(path.join(dock, FILE), { force: true });
  }
  assert.ok(asked);
});

test("nothing is started when every Yes is done", async () => {
  await hook(START);
  const note = windowNote(dir, CHAT);
  const { id } = note.folder;
  const tokens = [`${id}:${id}:7000`];
  await keep(dir, CHAT, note, tokens);
  assert.ok(fs.existsSync(path.join(dock, FILE)));
  fs.rmSync(path.join(dock, FILE));
  // Without Node nothing could be started, and nothing would be missed.
  const node = process.execPath;
  process.execPath = path.join(base, "no node");
  try {
    const before = Date.now();
    await keep(dir, CHAT, windowNote(dir, CHAT), tokens);
    assert.ok(Date.now() - before < 100);
  } finally {
    process.execPath = node;
  }
  assert.deepEqual(fs.readdirSync(dock), []);
});

test("a file never appears without a Yes", async () => {
  const space = path.join(base, "work", "my-campaign");
  fs.mkdirSync(space);
  const everywhere = () =>
    fs.readdirSync(base, { recursive: true }).map(String).filter((one) => path.basename(one).startsWith(FILE));
  const day = async (why) => {
    for (const cwd of [dock, space, path.join(base, "work"), base]) {
      const at = { cwd };
      await hook(START, at);
      await hook({ hook_event_name: "UserPromptSubmit", prompt: "hello" }, at);
      await hook(started(), { ...at, ...record });
      await hook({ ...started(), tool_name: "mcp__teamies__next_task" }, { ...at, ...record });
      await hook({ hook_event_name: "Stop" }, at);
      await hook({ ...START, source: "compact" }, at);
    }
    await hook({ hook_event_name: "SessionEnd", reason: "other" });
    assert.deepEqual(everywhere(), [], why);
  };
  await day("nobody said anything");
  // Teamies says it only after a Yes, and for a folder this chat named. What
  // isn't exactly that says nothing.
  for (const said of [
    "keep",
    "folder",
    `keep ${FIRST}`,
    `keep ${FIRST}:1`,
    `keep ${FIRST}:${FIRST}:1`,
    `keep ${FIRST}:${FIRST}:1 ${"a1".repeat(16)}:${FIRST}:2`,
    `KEEP ${FIRST}:${FIRST}:1`,
  ]) {
    teamies.keep = said;
    await hook(START);
    await hook(started(), record);
    assert.deepEqual(everywhere(), [], said);
  }
  teamies.keep = null;
  // The waiting program as well, which asks by itself.
  waiter = spawn(process.execPath, [WAIT, dir], {
    env: { ...env, CLAUDE_CODE_SESSION_ID: CHAT, CLAUDE_PID: String(process.pid) },
    stdio: "ignore",
  });
  await until(() => teamies.asked().length, "a question");
  assert.deepEqual(everywhere(), []);
});
