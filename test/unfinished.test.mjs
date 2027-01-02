import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import "./own-places.mjs";
import { handle } from "../teamies/src/hook.mjs";
import { readTurn } from "../teamies/src/report.mjs";
import { chatDir } from "../teamies/src/state.mjs";

function fixture(t, app = "codex") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies-stop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const chat = "local-session";
  const state = { dir, app, record: true };
  const send = (name, fields = {}) =>
    handle({ session_id: chat, hook_event_name: name, ...fields }, state);
  const work = (tool, id, extra = {}) =>
    send("PostToolUse", {
      tool_name: "mcp__teamies__" + tool,
      tool_response: { work: { sessionId: id }, ...extra },
    });
  return { dir, chat, send, work };
}

for (const app of ["claude", "codex"]) {
  test(app + " gives one reminder for multiple runs, never for a helper or continuation", async (t) => {
    const { dir, chat, send, work } = fixture(t, app);
    const id = "a".repeat(24);
    await send("UserPromptSubmit");
    assert.equal(await send("Stop"), null);
    await send("UserPromptSubmit");
    await work("start_work", id);
    await work("start_work", "b".repeat(24));
    assert.equal(await send("Stop", { agent_id: "helper" }), null);
    const answers = await Promise.all([send("Stop"), send("Stop")]);
    assert.equal(answers.filter(Boolean).length, 1);
    const answer = answers.find(Boolean);
    if (app === "claude") {
      assert.equal(answer.decision, undefined);
      assert.equal(answer.hookSpecificOutput.hookEventName, "Stop");
      assert.match(answer.hookSpecificOutput.additionalContext, /unfinished Teamies work/);
    } else {
      assert.equal(answer.decision, "block");
    }
    assert.ok(!JSON.stringify(answer).includes(id));
    assert.ok(!fs.readdirSync(chatDir(dir, chat)).join().includes(id));
    await send("UserPromptSubmit");
    assert.equal(await send("Stop", { stop_hook_active: true }), null);
    assert.equal(readTurn(dir, chat).busy, false);
    await send("UserPromptSubmit");
    await work("finish_work", id);
    await work("set_blocked", "b".repeat(24));
    assert.equal(await send("Stop"), null);
  });
}
test("no reminder for failed, interrupted or blocked work, even with a partial reply", async (t) => {
  const { send, work } = fixture(t);
  const id = "a".repeat(24);
  await work("start_work", id, { openQuestions: {} });
  assert.equal(await send("Stop"), null);
  await work("log_update", id, { work: { sessionId: id, blocked: true } });
  assert.equal(await send("Stop"), null);
  await work("log_update", id);
  assert.equal(await send("StopFailure"), null);
  assert.equal(await send("Interrupt"), null);
  await send("UserPromptSubmit");
  assert.equal((await send("Stop")).decision, "block");
});

for (const app of ["claude", "codex"]) {
  test(app + " pauses unfinished work reminders until five minutes after the last helper", async (t) => {
    const { dir, chat, send, work } = fixture(t, app);
    await send("UserPromptSubmit");
    await work("start_work", "c".repeat(24));
    const helper = { agent_id: "helper", agent_type: "worker" };
    await send("SubagentStart", helper);
    assert.equal(await send("Stop"), null);
    await send("SubagentStop", helper);
    assert.equal(await send("Stop"), null);
    const last = path.join(chatDir(dir, chat), "helper-finished");
    fs.writeFileSync(last, JSON.stringify({ at: Date.now() - 5 * 60_000 }));
    assert.ok(await send("Stop"));
    assert.equal(await send("Stop"), null);
    await work("finish_work", "c".repeat(24));
    await send("UserPromptSubmit");
    assert.equal(await send("Stop"), null);
  });
}

for (const app of ["claude", "codex"]) {
  test(app + " opens with a local task number and never repeats a task title", async (t) => {
    const { send, work } = fixture(t, app);
    const id = "a".repeat(24);
    const taskId = "b".repeat(24);
    await send("PostToolUse", {
      tool_name: "mcp__teamies__next_task",
      tool_response: { task: { id: taskId, number: "#42", title: "Private title" } },
    });
    await send("PostToolUse", {
      tool_name: "mcp__teamies__start_work",
      tool_input: { taskId },
      tool_response: { work: { sessionId: id } },
    });
    await work("log_update", id);
    const background = { background_tasks: [{ type: "shell", status: "running" }] };
    if (app === "claude") {
      assert.equal(await send("Stop", background), null);
    }
    const answer = await send("Stop", app === "codex" ? background : {});
    const reason = answer.reason ?? answer.hookSpecificOutput.additionalContext;
    assert.ok(reason.startsWith("Teamies: #42 is still open. This is a reminder, not an error."));
    assert.doesNotMatch(reason, /Private/);
    await send("UserPromptSubmit");
    await send("PostToolUse", {
      tool_name: "mcp__teamies__start_work",
      tool_input: { taskId: "#73" },
      tool_response: { work: { sessionId: id } },
    });
    assert.match(JSON.stringify(await send("Stop")), /Teamies: #73 is still open/);
  });
}
