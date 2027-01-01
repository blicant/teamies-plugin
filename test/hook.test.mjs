import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import "./own-places.mjs";
import {
  chatDir,
  dropKey,
  fingerprintOf,
  keyFor,
  mayOffer,
  originOf,
  readKey,
  startApp,
  tidy,
} from "../teamies/src/state.mjs";
import { readTurn } from "../teamies/src/report.mjs";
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
    const child = spawn(process.execPath, [HOOK, app], {
      env: {
        ...process.env,
        CLAUDE_PID: "",
        CLAUDE_PLUGIN_DATA: dir,
        PLUGIN_DATA: dir,
        CLAUDE_PLUGIN_OPTION_ADDRESS: address,
        ...env,
      },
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
/** Teamies refuses the fingerprint; Claude Code calls that a failure. */
const refused = (code, as = {}) =>
  hook({
    hook_event_name: "PostToolUseFailure",
    tool_name: "mcp__plugin_teamies_teamies__connect_helper",
    tool_input: { fingerprint: fingerprintOf(readKey(dir).key) },
    error: JSON.stringify({ error: code, message: "Five computers wait." }),
    ...as,
  });
async function connected() {
  await hook(START);
  await handOver();
  teamies.calls.length = 0;
}

test("gives the AI a fingerprint, never the key, until it is known", async () => {
  const { out, err, code } = await hook(START);
  const { key } = readKey(dir);
  assert.equal(code, 0);
  assert.equal(err, "");
  assert.ok(out.includes(fingerprintOf(key)));
  assert.ok(!out.includes(key));
  assert.equal(teamies.calls.length, 0);
  await handOver();
  assert.equal((await hook(START)).out, "");
});

test("uses a new key at once, also where no program waits", async () => {
  // Teamies ends one that nothing has used within a day.
  await hook(START);
  const { key } = readKey(dir);
  await handOver();
  const [first, ...more] = teamies.reports();
  assert.deepEqual(more, []);
  assert.equal(first.key, `Bearer ${key}`);
  assert.deepEqual(first.body, { chat: CHAT, works: [], helpers: [], helpersDone: [] });
});

test("a first use that didn't get through is made up for at the end of the chat", async () => {
  await hook(START);
  teamies.reported = 503;
  await handOver();
  teamies.reported = 204;
  await hook({ hook_event_name: "SessionEnd", reason: "other" });
  assert.deepEqual(teamies.reports().at(-1).body, { chat: CHAT, ended: true });
  assert.equal(readKey(dir).connected, true);
});

test("a key that ended is noticed at the end of a chat too", async () => {
  await connected();
  const before = readKey(dir).key;
  teamies.reported = 401;
  await hook(START);
  await hook({ hook_event_name: "SessionEnd", reason: "other" });
  assert.equal(readKey(dir), null);
  const { out } = await hook(START);
  assert.notEqual(readKey(dir).key, before);
  assert.ok(out.includes(fingerprintOf(readKey(dir).key)));
});

test("a broken key file is replaced, not offered again and again", async () => {
  fs.writeFileSync(path.join(dir, "key.json"), "");
  const { out } = await hook(START);
  assert.ok(out.includes(fingerprintOf(readKey(dir).key)));
});

test("tidies up after a week, but not a window that is still open", () => {
  startApp(dir, process.pid, "open-chat");
  startApp(dir, 2 ** 30, "closed-chat");
  tidy(dir, Date.now() + 8 * 24 * 60 * 60_000);
  assert.deepEqual(fs.readdirSync(path.join(dir, "apps")), [`${process.pid}.json`]);
});

test("keeps the key readable for its owner only", {
  skip: process.platform === "win32" && "Windows has no such mode, windows-real.test.mjs looks at the rights",
}, async () => {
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

test("keeps a key that works for almost a year", () => {
  const day = 24 * 60 * 60_000;
  const { key } = keyFor(dir, teamies.origin, 0);
  assert.equal(keyFor(dir, teamies.origin, 357 * day).key, key);
  assert.notEqual(keyFor(dir, teamies.origin, 358 * day).key, key);
});

test("chats that open together offer one key", async () => {
  const started = await Promise.all(Array.from({ length: 6 }, () => hook(START)));
  const print = fingerprintOf(readKey(dir).key);
  for (const { out } of started) assert.ok(out.includes(print), out);
});

test("a key that ended is never offered again", async () => {
  await connected();
  const before = readKey(dir).key;
  teamies.reported = 401;
  await hook({ hook_event_name: "SubagentStart", agent_id: "helper-00001", agent_type: "Plan" });
  assert.equal(readKey(dir), null);
  const { out } = await hook(START);
  assert.ok(!out.includes(fingerprintOf(before)));
  assert.ok(out.includes(fingerprintOf(readKey(dir).key)));
  // Somebody else's fingerprint.
  await refused("conflict");
  assert.equal(readKey(dir), null);
});

test("too many computers: the person is told once, and no chat keeps trying", async () => {
  assert.match((await hook(START)).out, /tell the person/);
  await refused("ai_computers_full");
  const key = readKey(dir);
  assert.equal(key.connected, false);
  assert.equal((await hook(START)).out, "");
  // An hour later once more, without a word.
  assert.equal(mayOffer(key, Date.now() + 59 * 60_000), false);
  assert.equal(mayOffer(key, Date.now() + 61 * 60_000), true);
  fs.writeFileSync(path.join(dir, "key.json"), JSON.stringify({ ...key, refusedAt: 1 }));
  const { out } = await hook(START);
  assert.ok(out.includes(fingerprintOf(key.key)));
  assert.doesNotMatch(out, /tell the person/);
});

test("reads a refusal the way Codex gives it, and any other one", async () => {
  await hook(START);
  const said = [{ type: "text", text: '{"error":"ai_computers_full","message":"x"}' }];
  await refused("", { hook_event_name: "PostToolUse", error: undefined, tool_response: said });
  assert.equal(readKey(dir).told, true);
  dropKey(dir, readKey(dir).key);
  await hook(START);
  await refused("", { error: "Error: something else" });
  assert.ok(!readKey(dir).told);
  assert.equal((await hook(START)).out, "");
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

test("a turn of a helper isn't a turn of the chat", async () => {
  await connected();
  const agent_id = "helper-00001";
  await hook({ hook_event_name: "UserPromptSubmit", agent_id });
  assert.equal(readTurn(dir, CHAT).busy, false);
  await hook({ hook_event_name: "UserPromptSubmit" });
  await hook({ hook_event_name: "Stop", agent_id });
  assert.equal(readTurn(dir, CHAT).busy, true);
  await hook({ hook_event_name: "Stop" });
  assert.equal(readTurn(dir, CHAT).busy, false);
});

test("an end of a helper that never began is nothing", async () => {
  await connected();
  await hook({ hook_event_name: "SubagentStop", agent_id: "inner-000001", agent_type: "" });
  assert.equal(teamies.calls.length, 0);
});

test("too many reports: waits a minute and keeps them", async () => {
  await connected();
  teamies.reported = 429;
  const begin = (agent_id) =>
    hook({ hook_event_name: "SubagentStart", agent_id, agent_type: "Plan" });
  await begin("helper-00001");
  teamies.reported = 204;
  await begin("helper-00002");
  assert.equal(teamies.reports().length, 1);
  fs.rmSync(path.join(dir, "pause.json"));
  await begin("helper-00003");
  assert.equal(teamies.reports().at(-1).body.helpers.length, 3);
  assert.equal(readKey(dir).connected, true);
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

for (const app of ["claude", "codex"]) {
  test(app + " only reports the latest start when the window closes", async () => {
    await connected();
    const sessionId = "a".repeat(24);
    for (const entryId of ["b".repeat(24), "c".repeat(24)]) {
      await hook({
        hook_event_name: "PostToolUse",
        tool_name: "mcp__teamies__start_work",
        tool_response: answered({ work: { sessionId, entryId } }),
      }, { app });
    }
    for (const reason of ["clear", "resume", "compact"]) {
      await hook({ hook_event_name: "SessionEnd", reason }, { app });
    }
    await hook({ hook_event_name: "SessionEnd", agent_id: "helper" }, { app });
    assert.ok(teamies.reports().every(({ body }) => !body.ended && !body.closedStarts));
    await hook({ hook_event_name: "SessionEnd", reason: "other" }, { app });
    assert.deepEqual(teamies.reports().at(-1).body, {
      chat: CHAT, ended: true, closedStarts: ["c".repeat(24)],
    });
  });
}

for (const app of ["claude", "codex"]) {
  test(app + " retries a lost close on the next window and never on idle startup", async () => {
    await connected();
    const env = { TEAMIES_ADDRESS: teamies.origin };
    const sessionId = "7".repeat(24), entryId = "8".repeat(24);
    await hook({
      hook_event_name: "PostToolUse",
      tool_name: "mcp__teamies__start_work",
      tool_response: answered({ work: { sessionId, entryId } }),
    }, { app, env });
    teamies.reported = 503;
    await hook({ hook_event_name: "SessionEnd" }, { app, env });
    teamies.reported = 204;
    await hook({ ...START, session_id: "new-window" }, { app, env });
    await hook({ ...START, session_id: "third-window" }, { app, env });
    assert.deepEqual(teamies.reports().map((r) => r.body), [
      { chat: CHAT, works: [sessionId], helpers: [], helpersDone: [] },
      { chat: CHAT, ended: true, closedStarts: [entryId] },
      { chat: CHAT, ended: true, closedStarts: [entryId] },
    ]);
  });
}
