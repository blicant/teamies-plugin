// The part for Codex, with a stand-in for its command.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { SENTENCE, waiterOf } from "../teamies/src/codex.mjs";
import { fingerprintOf, isAlive, keyConnected, readKey } from "../teamies/src/state.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
const skip = process.platform === "win32" && "the stand-in is a shell script";

let teamies, dir, data, queued, windows;
/** A program that stands for an open Codex window in this folder. */
function openWindow() {
  const child = spawn("sleep", ["60"], { cwd: dir, stdio: "ignore" });
  windows.push(child);
  const ps = windows.map(({ pid }) => `echo "${pid} pts/1 codex codex"`);
  ps.push('echo "1 ? codex codex app-server"', 'echo "2 pts/2 codex codex exec hello"');
  fs.writeFileSync(path.join(dir, "ps"), ["#!/bin/sh", ...ps].join("\n"), { mode: 0o755 });
  return child;
}
beforeEach(async () => {
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies codex "));
  data = path.join(dir, "data");
  queued = path.join(dir, "queued");
  windows = [];
});
afterEach(async () => {
  await hook("SessionEnd");
  for (const child of windows) child.kill();
  await teamies.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** `codex` answers its connector's address and writes down what is queued. */
function standIn({ queue }) {
  const url = `${teamies.origin}/mcp`;
  const lines = [
    "#!/bin/sh",
    `pwd >> "${dir}/ran-in"`,
    `[ "$1" = mcp ] && { echo '{"transport":{"url":"${url}"}}'; exit; }`,
    queue ? '[ "$2" = --help ] && { echo "--thread --message"; exit; }' : "exit 2",
    `for word in "$@"; do echo "$word"; done >> "${queued}"`,
  ];
  fs.writeFileSync(path.join(dir, "codex"), lines.join("\n"), { mode: 0o755 });
}

function hook(name, more = {}, session_id = CHAT) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, "codex"], {
      env: {
        ...process.env,
        PLUGIN_DATA: data,
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      },
    });
    let out = "";
    child.stdout.on("data", (part) => (out += part));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(JSON.stringify({ hook_event_name: name, session_id, cwd: dir, ...more }));
  });
}

test("starts one waiting program, which puts one fixed sentence in this chat", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  const { out } = await hook("SessionStart", { source: "startup" });
  const { key } = readKey(data);
  assert.ok(out.includes(fingerprintOf(key)));
  const pid = waiterOf(data, CHAT);
  assert.ok(isAlive(pid));
  await hook("SessionStart", { source: "resume" });
  assert.equal(waiterOf(data, CHAT), pid);
  teamies.answers = [{ waiting: "task", title: "$(touch /tmp/x)" }, {}];
  keyConnected(data, key);
  await until(() => fs.existsSync(queued), "a sentence", 8_000);
  const words = ["queue", "--thread", CHAT, "--message", SENTENCE, ""];
  assert.equal(fs.readFileSync(queued, "utf8"), words.join("\n"));
  await hook("SessionEnd");
  await until(() => !isAlive(pid), "the end of the program");
  // Never in the project's folder, which others may have filled.
  const places = fs.readFileSync(path.join(dir, "ran-in"), "utf8").trim().split("\n");
  assert.deepEqual([...new Set(places)], [fs.realpathSync(os.homedir())]);
  assert.deepEqual(teamies.reports().at(-1).body, { chat: CHAT, ended: true });
});

test("a chat whose window was closed is not woken", { skip }, async () => {
  standIn({ queue: true });
  const window = openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  await until(() => teamies.lines.size === 1, "a line", 8_000);
  window.kill();
  await until(() => !isAlive(window.pid), "the end of the window");
  teamies.answers = [{ waiting: "task" }];
  teamies.look();
  await until(() => teamies.lines.size === 0, "the end of the line");
  assert.ok(!fs.existsSync(queued));
  await until(() => teamies.reports().at(-1)?.body.ended, "its end told");
});

test("a new chat in the same window takes over, and two windows are kept apart", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  const [second, third] = ["d", "e"].map((letter) => CHAT.replace(/.$/, letter));
  await hook("SessionStart", { source: "startup" });
  const first = waiterOf(data, CHAT);
  await hook("SessionStart", { source: "clear" }, second);
  assert.ok(waiterOf(data, second));
  await until(() => !isAlive(first), "the end of the first");
  // Which of two windows has it isn't certain unless one of them is new.
  openWindow();
  await hook("SessionStart", { source: "resume" }, third);
  assert.equal(waiterOf(data, third), undefined);
  await hook("SessionStart", { source: "startup" }, third);
  assert.ok(waiterOf(data, third));
  for (const chat of [second, third]) await hook("SessionEnd", {}, chat);
});

test("without that command nothing waits, and nothing fails", { skip }, async () => {
  standIn({ queue: false });
  openWindow();
  const { code, out } = await hook("SessionStart", { source: "startup" });
  assert.equal(code, 0);
  assert.ok(out.includes("connect_helper"));
  assert.equal(waiterOf(data, CHAT), undefined);
});
