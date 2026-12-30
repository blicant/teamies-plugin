import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { keyFor, keyConnected } from "../teamies/src/state.mjs";
import { promptContext } from "../teamies/src/restart.mjs";

const hook = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const chat = "01a2b134-27ce-74d1-a160-640e2481986c";
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies-start-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function prompt(dir, session_id, platform) {
  // Only simulate the branch taken by Node, not a native Windows terminal.
  const stub = 'Object.defineProperty(process, "platform", { value: "win32" })';
  const args = platform === "win32" ? ["--import", "data:text/javascript," + encodeURIComponent(stub)] : [];
  const child = spawn(process.execPath, [...args, hook, "codex"], {
    env: { ...process.env, PLUGIN_DATA: dir },
  });
  let out = "";
  child.stdout.on("data", (part) => { out += part; });
  child.stdin.end(JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id }));
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : "";
}

test("native Codex on Windows explains both routes once per paired chat", async (t) => {
  const dir = fixture(t);
  keyConnected(dir, keyFor(dir, "https://example.com").key);
  const note = await prompt(dir, chat, "win32");
  assert.match(note, /Codex on Windows.*check Teamies.*Ubuntu under WSL/);
  assert.doesNotMatch(note, /https:|tmc_hk_|example\.com/);
  assert.equal(await prompt(dir, chat, "win32"), "");
});

test("unrecognised chat ids stay out of the manual-start notice", {
  skip: process.platform === "win32",
}, async (t) => {
  const dir = fixture(t);
  keyConnected(dir, keyFor(dir, "https://example.com").key);
  const note = await prompt(dir, "private-session");
  assert.match(note, /identify this Codex chat.*check Teamies/);
  assert.doesNotMatch(note, /private-session/);
});

test("an inconclusive or unknown result never supplies text or consumes the notice", async (t) => {
  const dir = fixture(t);
  for (const status of [undefined, "private diagnostic", "constructor"]) {
    assert.equal(await promptContext(dir, null, chat, status), null);
  }
  const result = await promptContext(dir, null, chat, "connector");
  assert.match(result.hookSpecificOutput.additionalContext, /connector.*connect Teamies/);
});

test("a host that closes the hook output early does not fail startup", {
  skip: process.platform === "win32",
}, async (t) => {
  const dir = fixture(t);
  const child = spawn(process.execPath, [hook, "claude"], {
    env: { ...process.env, CLAUDE_PLUGIN_DATA: dir, CLAUDE_PLUGIN_OPTION_ADDRESS: "https://example.com" },
  });
  child.stdout.destroy();
  child.stdin.end(JSON.stringify({ hook_event_name: "SessionStart", session_id: chat }));
  const [code] = await once(child, "close");
  assert.equal(code, 0);
});
