import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import "./own-places.mjs";
import { handle } from "../teamies/src/hook.mjs";
import { shortTitle, takeTitle } from "../teamies/src/helper-title.mjs";
import { chatDir, keyConnected, keyFor } from "../teamies/src/state.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

test("keep short labels only, checking the whole input before changing it", () => {
  const long = "Test ".repeat(15) + "cards";
  assert.equal(shortTitle(long), long);
  assert.equal(shortTitle(" Review  #42 "), "Review #42");
  for (const label of [
    undefined, null, {}, "", "  ", long + "!", "a\nb", "one\rtwo", "Test\u2028cards",
    "abc\u200ddef", "report.txt", "a@example.com", "example.com", "127.0.0.1",
    "/tmp", "C:\\docs", "../test", "ssh://example.com", "12 Sample Street",
    "token abc", "key=value", "Read api_key", "secret", "Check bearer value",
    "(token) abc", "a".repeat(32), "01234567-1234-1234", "Verify sk-example",
  ]) assert.equal(shortTitle(label), undefined);
});

function launch(app, dir, input, id) {
  const event = {
    session_id: "chat",
    hook_event_name: "PreToolUse",
    tool_name: app === "claude" ? "Agent" : "collaborationspawn_agent",
    tool_use_id: id,
    tool_input: { ...input, prompt: "private prompt", message: "private message" },
  };
  const child = spawnSync(process.execPath, ["teamies/src/helper-title.mjs", app], {
    env: { ...process.env, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: dir, PLUGIN_DATA: dir },
    input: JSON.stringify(event), encoding: "utf8",
  });
  assert.equal(child.status, 0);
  assert.equal(child.stdout + child.stderr, "");
}

for (const app of ["claude", "codex"]) {
  test(app + " uses only the launch label, in the existing helper report", async (t) => {
    const server = await fakeTeamies();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launch-"));
    t.after(async () => {
      await server.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    keyConnected(dir, keyFor(dir, server.origin).key);
    const type = app === "claude" ? "general-purpose" : "default";
    const input = (name) => app === "claude" ? { description: name } : { task_name: name };
    const start = (id) => handle({
      session_id: "chat", hook_event_name: "SubagentStart", agent_type: type, agent_id: id,
      prompt: "private prompt", last_assistant_message: "private answer",
    }, { app, dir });
    launch(app, dir, input(app === "claude" ? "Check layout" : "Check_layout"), "first");
    assert.equal(server.calls.length, 0);
    await start("helper-00001");
    assert.equal(server.calls.length, 1);
    assert.deepEqual(server.reports()[0].body.helpers, [
      { id: "helper-00001", type, name: "Check layout" },
    ]);
    // Missing title or older app. The nickname or the prompt is never a substitute.
    launch(app, dir, { nickname: "private nickname" }, "second");
    await start("helper-00002");
    assert.deepEqual(server.reports()[1].body.helpers, [{ id: "helper-00002", type }]);

    launch(app, dir, input("Check styles"), "three");
    launch(app, dir, input("Check colours"), "four");
    await Promise.all([start("helper-00003"), start("helper-00004")]);
    assert.equal(server.calls.length, 3);
    const batch = server.reports()[2].body.helpers;
    assert.equal(batch.length, 2);
    assert.ok(batch.every((item) => !("name" in item)));
    assert.doesNotMatch(JSON.stringify(server.calls), /private/);

    launch(app, dir, input("Check /private/file"), "five");
    const folder = chatDir(dir, "chat");
    for (const file of fs.readdirSync(folder)) {
      assert.doesNotMatch(fs.readFileSync(path.join(folder, file), "utf8"), /private/);
    }
    assert.equal(takeTitle(dir, "chat", type), undefined);

    // A tool result path and a task name that looks like one are both unsafe.
    launch(app, dir, input("/root/check_spacing"), "path");
    assert.equal(takeTitle(dir, "chat", type), undefined);
    launch(app, dir, input("Check spacing"), "six");
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 30_000);
    assert.equal(takeTitle(dir, "chat", type), undefined);
  });
}
