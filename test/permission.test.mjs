import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import "./own-places.mjs";
import { signal } from "../teamies/src/permission.mjs";
import { setTurn } from "../teamies/src/report.mjs";
import { chatDir, keyConnected, keyFor, startApp, writeJson } from "../teamies/src/state.mjs";
import { recordWork } from "../teamies/src/unfinished.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

const chat = "test-window";
const common = {
  session_id: chat,
  permission_mode: "default",
  tool_input: { command: "must stay in the terminal" },
  tool_name: "Bash",
  message: "private prompt",
};

for (const app of ["codex", "claude"]) {
  test(app + " reports only a transient hint for an open window and always yields", async (t) => {
    const teamies = await fakeTeamies();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "terminal-hint-"));
    t.after(async () => {
      await teamies.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const event = app === "codex"
      ? { ...common, hook_event_name: "PermissionRequest" }
      : { ...common, hook_event_name: "Notification", notification_type: "permission_prompt" };
    const context = { dir, app, pid: process.pid };
    keyConnected(dir, keyFor(dir, teamies.origin).key);
    setTurn(dir, chat, "busy");
    recordWork(dir, chat, "start_work", "x");
    await signal(event, context);
    startApp(dir, process.pid, chat);
    writeJson(path.join(chatDir(dir, chat), "waiter.json"), { pid: process.pid });
    await signal({ ...event, agent_id: "helper" }, context);
    await signal({ ...event, notification_type: "elicitation_dialog", tool_name: "AskUserQuestion" }, context);
    assert.equal(teamies.calls.length, 0);
    assert.equal(await signal(event, context), undefined);
    const { serial } = teamies.reports()[0].body.permission;
    assert.deepEqual(teamies.reports()[0].body, { chat, permission: { serial, open: true } });
    const later = serial + 20 * 60_000;
    t.mock.method(Date, "now", () => later);
    // On Windows the program shows every 30 seconds that it is the same one.
    fs.utimesSync(path.join(chatDir(dir, chat), "waiter.json"), later / 1_000, later / 1_000);
    await signal({ ...event, hook_event_name: "PostToolUse" }, context);
    assert.deepEqual(teamies.reports()[1].body, { chat, permission: { serial, open: false } });
    teamies.reported = 400;
    assert.equal(await signal(event, context), undefined);
    assert.equal(teamies.calls.length, 3);
  });
}

test("malformed or unsupported input cannot decide anything or print any text", () => {
  for (const input of ["{", JSON.stringify(common)]) {
    const result = spawnSync(process.execPath, ["teamies/src/permission.mjs", "codex"], {
      input, encoding: "utf8", env: {},
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "");
  }
});
