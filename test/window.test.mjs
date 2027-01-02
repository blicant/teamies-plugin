// What a chat says about the repository it is open in: the AI and the
// waiting program the same, and nobody anything else.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import "./own-places.mjs";
import { markOf } from "../teamies/src/repository.mjs";
import { chatDir, keyConnected, keyFor } from "../teamies/src/state.mjs";
import { status } from "../teamies/src/status.mjs";
import { TIMES, startWaiting } from "../teamies/src/wait.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const CHAT = "55555555-aaaa-bbbb-cccc-666666666666";
const NAME = / Teamies plugin repository name: "([^"]*)"/;
const VALUE = /window value: "([\w-]{16}(?:\.[\w-]{12})*~?)"/;

let teamies, dir, project, program;
beforeEach(async () => {
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies plugin "));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "secret project "));
  program = null;
});
afterEach(async () => {
  program?.stop();
  await teamies.stop();
  for (const folder of [dir, project]) fs.rmSync(folder, { recursive: true, force: true });
});

const cloned = (address) => {
  execFileSync("git", ["init", "-q"], { cwd: project });
  execFileSync("git", ["remote", "add", "origin", address], { cwd: project });
};
const connected = () => keyConnected(dir, keyFor(dir, teamies.origin).key);
function hook(event, { address = `${teamies.origin}/mcp` } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK, "claude"], {
      env: { ...process.env, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: dir, CLAUDE_PLUGIN_OPTION_ADDRESS: address },
    });
    let out = "";
    child.stdout.on("data", (part) => (out += part));
    child.on("error", reject);
    child.on("close", () => resolve(out ? JSON.parse(out).hookSpecificOutput : null));
    child.stdin.end(JSON.stringify({ session_id: CHAT, cwd: project, ...event }));
  });
}
const START = { hook_event_name: "SessionStart", source: "startup" };
const wait = (times = {}) => {
  program = startWaiting({ dir, chat: CHAT, say: () => {}, times: { ...TIMES, ...times } });
};

test("the AI and the waiting program say the same about the folder", async () => {
  cloned("git@github.com:northline/site.git");
  connected();
  const { hookEventName, additionalContext } = await hook(START);
  assert.equal(hookEventName, "SessionStart");
  const [, value] = VALUE.exec(additionalContext);
  const [salt, mark] = value.split(".");
  assert.equal(mark, markOf(salt, "github.com/northline/site"));
  wait();
  await until(() => teamies.asked().length, "a question");
  assert.equal(teamies.asked()[0].window, value);
  // After a compaction the AI gets the same note again, with no new look.
  const again = await hook({ ...START, source: "compact" });
  assert.equal(VALUE.exec(again.additionalContext)[1], value);
  // A new start in the same chat looks anew.
  const next = await hook({ ...START, source: "resume" });
  assert.notEqual(VALUE.exec(next.additionalContext)[1], value);
});

test("the name goes to the AI alone, and no address, folder or branch to anybody", async () => {
  cloned("https://sara:password1@github.com/northline/site.git");
  execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/secret-branch"], { cwd: project });
  connected();
  const { additionalContext } = await hook(START);
  const [, name] = NAME.exec(additionalContext);
  assert.equal(name, "github.com/northline/site");
  const note = additionalContext.replace(NAME, "");
  wait();
  await until(() => teamies.asked().length, "a question");
  const files = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"));
  const calls = JSON.stringify(teamies.calls);
  const all = [note, calls, ...files].join("\n");
  for (const word of ["sara", "password1", "secret-branch", "secret project", path.basename(project)])
    assert.ok(!all.includes(word), word);
  // The plugin's own calls never have the name, and it is kept in one file.
  for (const word of ["northline", "github.com"]) assert.ok(!(note + calls).includes(word), word);
  assert.equal(files.filter((text) => text.includes("northline")).length, 1);
});

test("a folder without git says so, and one with a remote only ssh knows says that alone", async () => {
  connected();
  const { additionalContext } = await hook(START);
  assert.match(VALUE.exec(additionalContext)[1], /^[\w-]{16}$/);
  assert.doesNotMatch(additionalContext, NAME);
  cloned("git@github.com-work:northline/site.git");
  const unread = (await hook(START)).additionalContext;
  const [, value] = VALUE.exec(unread);
  assert.match(value, /^[\w-]{16}~$/);
  assert.doesNotMatch(unread, NAME);
  // The same for both, unchanged, and after a compaction as well.
  wait();
  await until(() => teamies.asked().length, "a question");
  assert.equal(teamies.asked()[0].window, value);
  assert.equal(VALUE.exec((await hook({ ...START, source: "compact" })).additionalContext)[1], value);
  // Which remote it is, nobody hears: not the AI, Teamies or a person who
  // looks with status.mjs, and nothing is kept of it.
  const kept = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"));
  const text = status(dir).join("\n");
  assert.match(text, /a remote the plugin can’t read/);
  const all = [unread, JSON.stringify(teamies.calls), text, ...kept].join("\n");
  for (const word of ["github.com-work", "northline", "-work"]) assert.ok(!all.includes(word), word);
});

test("a repository that can't be read says nothing", async () => {
  connected();
  fs.writeFileSync(path.join(project, ".git"), "gitdir: /nowhere/at/all\n");
  assert.equal(await hook(START), null);
  wait();
  await until(() => teamies.asked().length, "a question");
  assert.equal(teamies.asked()[0].window, undefined);
});

test("goes with the pairing note, and with no note at all without a connector", async () => {
  cloned("https://github.com/northline/site");
  const { additionalContext } = await hook(START);
  assert.match(additionalContext, /fingerprint/);
  assert.match(additionalContext, VALUE);
  assert.equal(await hook({ ...START, session_id: "77777777-aaaa" }, { address: "" }), null);
});

test("the waiting program gives a new chat's hook a moment, and then asks", async () => {
  connected();
  wait({ window: 500 });
  await sleep(200);
  assert.equal(teamies.asked().length, 0);
  fs.mkdirSync(chatDir(dir, CHAT), { recursive: true });
  fs.writeFileSync(path.join(chatDir(dir, CHAT), "window.json"), JSON.stringify({ window: "A".repeat(16) }));
  await until(() => teamies.asked().length, "a question");
  assert.equal(teamies.asked()[0].window, "A".repeat(16));
  program.stop();
  // A question that was on its way still arrives.
  await sleep(200);
  teamies.calls.length = 0;
  fs.rmSync(path.join(chatDir(dir, CHAT), "window.json"));
  wait({ window: 100 });
  await until(() => teamies.asked().length, "a question without it");
  assert.equal(teamies.asked()[0].window, undefined);
});

test("a server from before recovery is asked again with the same value", async () => {
  cloned("https://github.com/northline/site");
  connected();
  await hook(START);
  teamies.answers = [{ status: 400 }, { waiting: null }];
  wait();
  await until(() => teamies.asked().length >= 2, "the older question");
  const [first, second] = teamies.asked();
  assert.deepEqual(second.body, { chat: CHAT, pass: true });
  assert.ok(first.window);
  assert.equal(second.window, first.window);
});
