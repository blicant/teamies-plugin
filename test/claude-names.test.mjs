// Run the actual commands selected by the Claude plugin's hook matchers
// using synthetic tool results and a local Teamies endpoint.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "./own-places.mjs";
import { fingerprintOf, readKey } from "../teamies/src/state.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

const root = fileURLToPath(new URL("../teamies", import.meta.url));
const { hooks } = JSON.parse(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"));
const chat = "33333333-aaaa-bbbb-cccc-444444444444";
const answered = (value) => [{ type: "text", text: JSON.stringify(value) }];

for (const prefix of ["mcp__teamies__", "mcp__plugin_teamies_teamies__"]) {
  test("Claude Code connects, records and closes work using " + prefix, async (t) => {
    const teamies = await fakeTeamies();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies claude "));
    t.after(async () => {
      await teamies.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    async function send(name, fields = {}) {
      const commands = hooks[name]
        .filter(({ matcher }) => !matcher || new RegExp(matcher).test(fields.tool_name))
        .flatMap(({ hooks }) => hooks)
        .filter(({ args }) => args[0].endsWith("/hook.mjs"));
      assert.equal(commands.length, 1);
      const [{ command, args }] = commands;
      const child = spawn(command, args.map((s) => s.replace("${CLAUDE_PLUGIN_ROOT}", root)), {
        env: {
          ...process.env,
          CLAUDE_PID: "",
          CLAUDE_PLUGIN_DATA: dir,
          CLAUDE_PLUGIN_OPTION_ADDRESS: teamies.origin + "/mcp",
        },
      });
      let output = "";
      child.stdout.on("data", (data) => (output += data));
      child.stdin.end(JSON.stringify({ session_id: chat, hook_event_name: name, ...fields }));
      await new Promise((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code) => code === 0 ? resolve() : reject(new Error("hook failed")));
      });
      return output;
    }
    const note = await send("SessionStart", { source: "startup" });
    const fingerprint = fingerprintOf(readKey(dir).key);
    assert.ok(note.includes(fingerprint));
    assert.equal(await send("PreToolUse", {
      tool_name: prefix + "connect_helper", tool_input: { fingerprint },
    }), "");
    await send("PostToolUse", {
      tool_name: prefix + "connect_helper", tool_input: { fingerprint },
      tool_response: answered({ connected: true }),
    });
    assert.equal(readKey(dir).connected, true);
    assert.equal(teamies.reports().length, 1);
    assert.equal(await send("UserPromptSubmit", { prompt: "private" }), "");
    const sessionId = "a".repeat(24);
    const entryId = "b".repeat(24);
    await send("PostToolUse", {
      tool_name: prefix + "start_work",
      tool_input: { taskId: "d".repeat(24) },
      tool_response: answered({ work: { sessionId, entryId } }),
    });
    assert.deepEqual(teamies.reports().at(-1).body.works, [sessionId]);
    await send("SessionEnd", { reason: "other" });
    assert.deepEqual(teamies.reports().at(-1).body, { chat, ended: true, closedStarts: [entryId] });
    assert.ok(!JSON.stringify(teamies.calls).includes("private"));
  });
}
