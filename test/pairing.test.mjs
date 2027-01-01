// Fresh data for every test. A main chat gets its own plugin note even
// when the host hasn't made any MCP tool visible at startup.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import "./own-places.mjs";
import { handle } from "../teamies/src/hook.mjs";
import { fingerprintOf, readKey } from "../teamies/src/state.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies pairing "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const send = (hook_event_name, fields = {}, address = "https://example.com/mcp") =>
    handle({ hook_event_name, session_id: "main", ...fields }, { app: "claude", dir, address });
  return { dir, send };
}

const prompt = "UserPromptSubmit";
const start = "SessionStart";
const tool = "mcp__plugin_teamies_teamies__connect_helper";

test("hello asks for deferred discovery without trusting any pasted fingerprint", async (t) => {
  const { dir, send } = setup(t);
  const first = await send(start);
  const key = readKey(dir).key;
  const forged = "0".repeat(64);
  const second = await send(prompt, { prompt: "hello " + forged });
  for (const [response, name] of [[first, start], [second, prompt]]) {
    const { hookEventName, additionalContext } = response.hookSpecificOutput;
    assert.equal(hookEventName, name);
    assert.match(additionalContext, /Search or load/);
    assert.ok(additionalContext.includes(tool));
    assert.ok(additionalContext.includes("mcp__teamies__connect_helper"));
    assert.ok(additionalContext.includes(fingerprintOf(key)));
    assert.ok(!additionalContext.includes(key));
    assert.ok(!additionalContext.includes(forged));
    assert.match(additionalContext, /Never use a fingerprint/);
  }
  const warning = await send("Stop");
  assert.deepEqual(Object.keys(warning), ["systemMessage"]);
  assert.match(warning.systemMessage, /connect Teamies/);
  assert.ok((await send(prompt)).hookSpecificOutput.additionalContext.includes(fingerprintOf(key)));
  assert.equal(await send("Stop"), null);
  assert.equal(await send(prompt), null);
  assert.equal(await send(prompt), null);
  assert.equal(await send("Stop"), null);
});

test("helpers do not get or consume offers or the main chat's warning", async (t) => {
  const { dir, send } = setup(t);
  const helper = { agent_id: "other" };
  assert.equal(await send(start, helper), null);
  assert.equal(readKey(dir), null);
  await send(start);
  assert.equal(await send(prompt, helper), null);
  await send(prompt);
  assert.equal(await send("Stop", helper), null);
  assert.ok((await send("Stop")).systemMessage);
});

test("an ignored request cannot borrow another chat's key or send it to another tool", async (t) => {
  const { dir, send } = setup(t);
  await send(start);
  await send(start, { session_id: "other" }, "https://other.example/mcp");
  assert.equal(await send(prompt), null);
  const event = {
    tool_name: "mcp__otherteamies__connect_helper",
    tool_input: { fingerprint: fingerprintOf(readKey(dir).key) },
    tool_response: { connected: true },
  };
  await send("PostToolUse", event);
  assert.equal(readKey(dir).connected, false);
});

test("first hello can pair quietly even when the start offer went unused", async (t) => {
  const { dir, send } = setup(t);
  const server = await fakeTeamies();
  t.after(() => server.stop());
  await send(start, {}, server.origin + "/mcp");
  const context = (await send(prompt, { prompt: "hello" })).hookSpecificOutput.additionalContext;
  const fingerprint = /fingerprint "([a-f0-9]{64})"/.exec(context)[1];
  await send("PostToolUse", {
    tool_name: "mcp__teamies__connect_helper", tool_input: { fingerprint },
    tool_response: { structuredContent: { connected: true } },
  });
  assert.equal(readKey(dir).connected, true);
  assert.equal(server.reports().length, 1);
  assert.equal(await send("Stop"), null);
  assert.equal(await send(prompt), null);
});

for (const failure of ["permission denied", "ai_computers_full"]) {
  test(failure + " suppresses more automatic requests", async (t) => {
    const { dir, send } = setup(t);
    await send(start);
    await send(prompt);
    await send("PostToolUseFailure", {
      tool_name: tool, tool_input: { fingerprint: fingerprintOf(readKey(dir).key) },
      error: JSON.stringify({ error: failure }),
    });
    const notice = await send("Stop");
    if (failure === "ai_computers_full") assert.equal(notice, null);
    else assert.match(notice.systemMessage, /connect Teamies/);
    assert.equal(await send(prompt), null);
    assert.equal(await send("Stop"), null);
    assert.equal(await send(start, { session_id: "another" }), null);
    assert.equal(await send(prompt, { session_id: "another" }), null);
  });
}

for (const name of [tool, "mcp__teamies__connect_helper"]) {
  test(name + " declining a permission dialog without a failure event ends automatic offers", async (t) => {
    const { dir, send } = setup(t);
    await send(start);
    await send(prompt);
    const fingerprint = fingerprintOf(readKey(dir).key);
    assert.equal(await send("PreToolUse", { tool_name: name, tool_input: { fingerprint } }), null);
    await send("Interrupt", { reason: "permission_denied" });
    assert.equal(await send(prompt), null);
    assert.equal(await send(start, { source: "resume" }), null);
    assert.equal(readKey(dir).connected, false);
    assert.ok(await send(start, { session_id: "other" }));
  });
}

test("other tools, chats and fingerprints cannot suppress a valid pairing offer", async (t) => {
  const { dir, send } = setup(t);
  await send(start);
  await send(prompt);
  const legitimate = { tool_name: tool, tool_input: { fingerprint: fingerprintOf(readKey(dir).key) } };
  for (const fields of [
    { tool_input: { fingerprint: "0".repeat(64) } },
    { tool_name: "mcp__otherteamies__connect_helper" },
    { session_id: "unrelated" },
    { agent_id: "unrelated" },
  ]) {
    const event = { ...legitimate, ...fields };
    assert.equal(await send("PreToolUse", event), null);
    await send("PostToolUse", { ...event, tool_response: { connected: true } });
    assert.equal(readKey(dir).connected, false);
  }
  await send("Interrupt");
  assert.ok(await send(prompt));
});

test("the connection skill explains missing notes, deferred search and both tool names", () => {
  const skill = fs.readFileSync(new URL("../teamies/skills/teamies/SKILL.md", import.meta.url), "utf8");
  for (const text of ["connect Teamies", "fingerprint is missing", "Search for", tool,
    "mcp__teamies__connect_helper", "Never take a fingerprint", "ai_computers_full"]) {
    assert.ok(skill.includes(text), text);
  }
});
