import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chatDir, fingerprintOf, originOf, readKey, startApp } from "../teamies/src/state.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const CHAT = "33333333-aaaa-bbbb-cccc-444444444444";

let teamies, dir;
beforeEach(async () => {
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies plugin "));
});
afterEach(async () => {
  await teamies.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Runs the hook as the app does. */
function hook(event, { app = "claude", address = `${teamies.origin}/mcp`, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK, app, dir, address], {
      env: { ...process.env, CLAUDE_PID: "", ...env },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (part) => (out += part));
    child.stderr.on("data", (part) => (err += part));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    child.stdin.end(
      typeof event === "string" ? event : JSON.stringify({ session_id: CHAT, ...event }),
    );
  });
}
const START = { hook_event_name: "SessionStart", source: "startup" };
const answered = (value) => [{ type: "text", text: JSON.stringify(value) }];
const handOver = () =>
  hook({
    hook_event_name: "PostToolUse",
    tool_name: "mcp__plugin_teamies_teamies__connect_helper",
    tool_input: { fingerprint: fingerprintOf(readKey(dir).key) },
    tool_response: answered({ connected: true }),
  });
async function connected() {
  await hook(START);
  await handOver();
}

test("gives the AI a fingerprint, never the key, until it is known", async () => {
  const { out, err, code } = await hook(START);
  const { key } = readKey(dir);
  assert.equal(code, 0);
  assert.equal(err, "");
  assert.ok(out.includes(fingerprintOf(key)));
  assert.ok(!out.includes(key));
  await handOver();
  assert.equal((await hook(START)).out, "");
  assert.equal(teamies.calls.length, 0);
});

test("keeps the key readable for its owner only", { skip: process.platform === "win32" }, async () => {
  await hook(START);
  assert.equal(fs.statSync(path.join(dir, "key.json")).mode & 0o777, 0o600);
});

test("takes nobody's word for another fingerprint", async () => {
  await hook(START);
  await hook({
    hook_event_name: "PostToolUse",
    tool_name: "mcp__plugin_teamies_teamies__connect_helper",
    tool_input: { fingerprint: "0".repeat(64) },
    tool_response: answered({ connected: true }),
  });
  assert.equal(readKey(dir).connected, false);
});

test("another address gets another key, and an unsafe one none", async () => {
  await connected();
  const before = readKey(dir).key;
  await hook(START, { address: "https://other.example/mcp" });
  assert.notEqual(readKey(dir).key, before);
  assert.equal(readKey(dir).connected, false);
  for (const bad of ["http://teamies.example/mcp", "https://me:pw@x.example", "file:///x", "", "${user_config.address}"]) {
    assert.equal(originOf(bad), null, bad);
  }
});

test("ten helpers at once are few calls, without prompt or answer", async () => {
  await connected();
  const ids = Array.from({ length: 10 }, (_, i) => `helper-0000${i}`);
  await Promise.all(
    ids.map((agent_id) =>
      hook({ hook_event_name: "SubagentStart", agent_id, agent_type: "Explore", prompt: "SECRET" }),
    ),
  );
  const sent = () => teamies.reports().flatMap(({ body }) => body.helpers);
  await until(() => sent().length === 10, "all helpers");
  assert.ok(teamies.reports().length <= 4, `${teamies.reports().length} calls`);
  assert.deepEqual(sent().map(({ id }) => id).sort(), ids);
  await hook({ hook_event_name: "SubagentStop", agent_id: ids[0], agent_type: "Explore", last_assistant_message: "SECRET" });
  assert.deepEqual(teamies.reports().at(-1).body.helpersDone, [ids[0]]);
  assert.ok(!JSON.stringify(teamies.calls).includes("SECRET"));
});

test("an end of a helper that never began is nothing", async () => {
  await connected();
  await hook({ hook_event_name: "SubagentStop", agent_id: "inner-000001", agent_type: "" });
  assert.equal(teamies.calls.length, 0);
});

test("tells which work a chat took", async () => {
  await connected();
  const sessionId = "a".repeat(24);
  const event = { hook_event_name: "PostToolUse", tool_name: "mcp__teamies__start_work" };
  await hook({ ...event, tool_response: { content: answered({ work: { sessionId } }) } });
  assert.deepEqual(teamies.reports()[0].body.works, [sessionId]);
  await hook({ ...event, tool_response: answered({ error: "conflict" }) });
  assert.equal(teamies.calls.length, 1);
});

test("a window keeps its chat after /clear, and ends with it", async () => {
  await connected();
  const pid = "4242";
  startApp(dir, pid, "first-chat-of-the-window");
  const env = { CLAUDE_PID: pid };
  await hook({ hook_event_name: "SessionEnd", reason: "clear" }, { env });
  await hook({ hook_event_name: "SubagentStart", agent_id: "helper-00001", agent_type: "Plan" }, { env });
  assert.equal(teamies.reports()[0].body.chat, "first-chat-of-the-window");
  await hook({ hook_event_name: "SessionEnd", reason: "other" }, { env });
  assert.deepEqual(teamies.reports().at(-1).body, { chat: "first-chat-of-the-window", ended: true });
  assert.ok(!fs.existsSync(chatDir(dir, "first-chat-of-the-window")));
});

test("never fails a chat: odd input, no Teamies, no folder", async () => {
  await connected();
  await teamies.stop();
  for (const event of ["", "[1]", "{", { hook_event_name: "New" }, { hook_event_name: "SubagentStart", agent_id: "helper-00001", agent_type: "Plan" }]) {
    const { code, out, err } = await hook(event);
    assert.deepEqual({ code, out, err }, { code: 0, out: "", err: "" });
  }
  teamies = await fakeTeamies();
});
