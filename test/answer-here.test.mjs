// An agent in the wrong place waits for its person: no reminder to ask once
// more, and Teamies hears that they wrote in the chat, never what.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { handle } from "../teamies/src/hook.mjs";
import { hasOpenWork } from "../teamies/src/unfinished.mjs";
import { chatDir, keyConnected, keyFor, listFiles } from "../teamies/src/state.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

const CHAT = "88888888-aaaa-bbbb-cccc-999999999999";
const WORK = "b".repeat(24);
const OTHER = "d".repeat(24);

let teamies, base, dir;
beforeEach(async () => {
  teamies = await fakeTeamies();
  base = fs.mkdtempSync(path.join(os.tmpdir(), "teamies-answer-"));
  dir = path.join(base, "data");
  keyConnected(dir, keyFor(dir, teamies.origin).key);
});
afterEach(async () => {
  await teamies.stop();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const event = (body, record = false) =>
  handle({ session_id: CHAT, cwd: base, ...body }, { app: "claude", dir, address: `${teamies.origin}/mcp`, record });
const tool = (name, over = {}, work = WORK) =>
  event({
    hook_event_name: "PostToolUse",
    tool_name: `mcp__teamies__${name}`,
    tool_input: { taskId: "#7" },
    tool_response: { structuredContent: { work: { sessionId: work, entryId: "c".repeat(24) }, ...over } },
  }, true);
const starts = (work) => tool("start_work", { forPlugin: { waits: true } }, work);
const writes = (prompt, over = {}) => event({ hook_event_name: "UserPromptSubmit", prompt, ...over });
const wrote = () => teamies.reports().map(({ place }) => place).filter((place) => place?.startsWith("wrote;"));
const marks = () => listFiles(chatDir(dir, CHAT), "waits-").length;

test("says once that its person wrote, and nothing of what", async () => {
  await starts();
  await writes("No, please open the shop instead");
  assert.deepEqual(wrote(), [`wrote;${WORK}`]);
  assert.ok(!JSON.stringify(teamies.calls).includes("shop"));
  await writes("And then?");
  assert.equal(wrote().length, 1);
});

test("isn't said for a helper, a reminder of ours or a command", async () => {
  await starts();
  await writes("yes", { agent_id: "a1" });
  for (const prompt of ["Teamies: call check_messages.", " \n", "<task-notification>done</task-notification>", "/compact", undefined]) await writes(prompt);
  assert.deepEqual(wrote(), []);
  await writes("<ide_opened_file>a.ts</ide_opened_file>\nyes");
  assert.equal(wrote().length, 1);
});

test("isn't said without a question, or after the work is over", async () => {
  await tool("start_work");
  await writes("yes");
  await starts();
  await tool("finish_work");
  await writes("yes");
  assert.deepEqual(wrote(), []);
});

test("is said for each task of the chat, and again when Teamies wasn't there", async () => {
  await starts();
  await starts(OTHER);
  teamies.reported = 503;
  await writes("yes, both");
  assert.equal(marks(), 2);
  teamies.reported = 204;
  await writes("yes, both");
  assert.deepEqual(wrote().slice(-2).sort(), [`wrote;${WORK}`, `wrote;${OTHER}`]);
  assert.equal(marks(), 0);
});

test("the end of the turn doesn't send the agent to ask again", async () => {
  await starts();
  assert.equal(hasOpenWork(dir, CHAT), false);
  assert.equal((await event({ hook_event_name: "Stop" }))?.hookSpecificOutput, undefined);
  // It went on after a yes, so the work counts as open again.
  await tool("log_update");
  assert.equal(hasOpenWork(dir, CHAT), true);
});
