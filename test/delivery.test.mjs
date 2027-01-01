import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import "./own-places.mjs";
import { wake } from "../teamies/src/codex.mjs";
import { outbox, pickup } from "../teamies/src/delivery.mjs";
import { reminder } from "../teamies/src/reminder.mjs";
import { readTurn, setTurn } from "../teamies/src/report.mjs";
import { chatDir, dropKey, keyConnected, keyFor, readKey, startApp, writeJson } from "../teamies/src/state.mjs";
import { LINES, TIMES, startWaiting } from "../teamies/src/wait.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const chat = "29f2b134-27ce-74d1-a160-640e2481986c";
const times = { ...TIMES, window: 0, beat: 50, pong: 200, begin: 80, retryFrom: 35, retryTo: 100 };
const tool = { session_id: chat, hook_event_name: "PostToolUse" };
let dir, server, lines, program;

beforeEach(async () => {
  server = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "delivery "));
  keyConnected(dir, keyFor(dir, server.origin).key);
  lines = [];
});
afterEach(async () => {
  await program?.stop();
  program = undefined;
  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function start(changes = {}) {
  const n = server.asked().length;
  program = startWaiting({ dir, chat, codex: true, say: (line) => lines.push(line), times, ...changes });
  await until(() => server.asked().length >= n + 2, "listener ready");
}

async function signal(waiting = "answers") {
  server.answers = [{ waiting, arbitrary: "never include this" }, {}];
  const n = server.asked().length;
  server.look();
  await until(() => server.asked().length > n, "answer noticed");
}

const inbox = () => fs.existsSync(path.join(outbox(dir, chat), "inbox.json"));

for (const app of ["claude", "codex"]) {
  test(`${app}: busy chat gets one local reminder per burst at the next tool`, async () => {
    const pid = app === "claude" ? 123 : undefined;
    if (pid) startApp(dir, pid, chat);
    const check = (extra = {}) => reminder({
      ...tool,
      session_id: pid ? "after-clear" : chat,
      tool_response: "never include this",
      ...extra,
    }, { dir, pid });
    setTurn(dir, chat, "busy");
    await start({ codex: !pid });
    await signal();
    await until(inbox, "local reminder");
    await signal("message");
    await sleep(40);
    const requests = server.calls.length;
    assert.equal(check({ agent_id: "helper" }), undefined);
    assert.equal(check({ hook_event_name: "Stop" }), undefined);
    assert.equal(check().hookSpecificOutput.additionalContext.includes("check_messages"), true);
    assert.equal(check(), undefined);
    assert.equal(server.calls.length, requests);
    await signal();
    await until(inbox, "a later answer");
    assert.doesNotMatch(JSON.stringify(check()), /never include/);
    assert.equal(check(), undefined);
    setTurn(dir, chat, "idle");
    await sleep(150);
    assert.deepEqual(lines, []);
  });
}

test("Codex: a turn older than 30 minutes cannot build a queue of reminders", async () => {
  setTurn(dir, chat, "busy");
  const earlier = new Date(Date.now() - 3 * 60 * 60_000);
  fs.utimesSync(path.join(chatDir(dir, chat), "turn"), earlier, earlier);
  await start();
  await signal();
  await until(() => lines.length, "queued fallback");
  for (let i = 0; i < 5; i++) await signal();
  await sleep(180);
  assert.equal(lines.length, 1);
  assert.ok(reminder(tool, { dir }));
  assert.equal(reminder(tool, { dir }), undefined);
  assert.ok(readTurn(dir, chat).at > earlier.getTime());
  await signal();
  await until(inbox, "another message");
  assert.ok(reminder(tool, { dir }));
  assert.equal(lines.length, 1);
});

test("Codex: idle line persists through watcher restart until its own prompt", async () => {
  await start();
  await signal("task");
  await until(() => lines.length, "one prompt");
  await program.stop();
  await start();
  pickup(dir, chat, "some other prompt");
  await signal();
  await until(inbox, "reply behind queued task");
  await sleep(150);
  assert.deepEqual(lines, [LINES.task]);
  setTurn(dir, chat, "busy");
  pickup(dir, chat, wake("task"));
  setTurn(dir, chat, "idle");
  await until(() => lines.length === 2, "queued reply");
  assert.deepEqual(lines, [LINES.task, LINES.answers]);
});

test("Codex: failed queue is retried even when the server counted the wake", async () => {
  let failures = 2;
  await start({ say: async (line) => {
    lines.push(line);
    if (failures-- > 0) throw new Error("command failed");
  } });
  await signal();
  await until(() => lines.length === 3, "third attempt");
  await sleep(180);
  assert.deepEqual(lines, Array(3).fill(LINES.answers));
  assert.equal(server.asked().length, 3);
});

test("a reply delivered while a tool is still waiting is ready when it returns", async () => {
  await start();
  setTurn(dir, chat, "busy");
  await signal();
  await until(inbox, "answer pending");
  assert.equal(lines.length, 0);
  setTurn(dir, chat, "idle");
  await until(() => lines.length, "queued when turn ends without a tool");
  assert.equal(lines.length, 1);
  setTurn(dir, chat, "busy");
  pickup(dir, chat, wake("message"));
  assert.equal(reminder(tool, { dir }), undefined);
});

test("pickup before a command timeout does not repeat a task", async () => {
  await start({ say: (line) => {
    lines.push(line);
    pickup(dir, chat, wake("task"));
    throw new Error("command timed out after acceptance");
  } });
  await signal("task");
  await until(() => lines.length, "accepted task");
  await sleep(220);
  assert.deepEqual(lines, [LINES.task]);
});

test("restart recovers a reservation abandoned before the queue command", async () => {
  const slot = path.join(outbox(dir, chat), "queued.json");
  writeJson(slot, { kind: "message", id: "expired", at: Date.now() - 60_000 });
  await start();
  await signal();
  await until(() => lines.length, "recovered wake");
  assert.deepEqual(lines, [LINES.answers]);
});

test("a different pairing cannot receive pending work or its reminders", async () => {
  setTurn(dir, chat, "busy");
  await start();
  await signal();
  await until(inbox, "reply pending");
  await signal("task");
  await sleep(40);
  await program.stop();
  dropKey(dir, readKey(dir).key);
  assert.equal(reminder(tool, { dir }), undefined);
  keyConnected(dir, keyFor(dir, server.origin).key);
  assert.equal(reminder(tool, { dir }), undefined);
  setTurn(dir, chat, "idle");
  await start();
  await sleep(120);
  assert.deepEqual(lines, []);
});

test("Claude retries a failed monitor write with its original wake", async () => {
  await start({ codex: false, say: async (line) => {
    lines.push(line);
    if (lines.length === 1) throw new Error("pipe closed");
  } });
  await signal();
  await until(() => lines.length > 1, "retried write");
  assert.deepEqual(lines, [LINES.answers, LINES.answers]);
});

test("both registered hook programs deliver fixed context and nothing else", async () => {
  const { spawnSync } = await import("node:child_process");
  const root = new URL("../teamies/", import.meta.url);
  setTurn(dir, chat, "busy");
  await start();
  for (const [name, host] of [["hooks", "claude"], ["codex", "codex"]]) {
    const manifest = JSON.parse(fs.readFileSync(new URL(`hooks/${name}.json`, root)));
    const group = manifest.hooks.PostToolUse.find((row) => row.matcher === ".*");
    const command = group.hooks[0];
    assert.match([command.command, ...(command.args ?? [])].join(" "), /reminder\.mjs/);
    assert.ok(!command.async);
    await signal();
    await until(inbox, "turn reminder");
    const run = () => spawnSync(process.execPath, ["teamies/src/reminder.mjs", host], {
      cwd: new URL("../", import.meta.url),
      env: { PLUGIN_DATA: dir, CLAUDE_PLUGIN_DATA: dir },
      input: JSON.stringify({ ...tool, tool_input: { command: "never include" }, tool_response: "never include" }),
      encoding: "utf8",
    });
    const first = run();
    assert.equal(first.status, 0);
    assert.equal(first.stderr, "");
    assert.doesNotMatch(first.stdout, /never include/);
    assert.match(JSON.parse(first.stdout).hookSpecificOutput.additionalContext, /check_messages/);
    assert.equal(run().stdout, "");
  }
});
