// The part for Codex, with a stand-in for its command.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { SENTENCE, waiterOf } from "../teamies/src/codex.mjs";
import { fingerprintOf, isAlive, keyConnected, readKey } from "../teamies/src/state.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
const skip = process.platform === "win32" && "the stand-in is a shell script";

let teamies, dir, data, queued;
beforeEach(async () => {
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies codex "));
  data = path.join(dir, "data");
  queued = path.join(dir, "queued");
});
afterEach(async () => {
  await hook("SessionEnd");
  await teamies.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** `codex` answers its connector's address and writes down what is queued. */
function standIn({ queue }) {
  const url = `${teamies.origin}/mcp`;
  const lines = [
    "#!/bin/sh",
    `[ "$1" = mcp ] && { echo '{"transport":{"url":"${url}"}}'; exit; }`,
    queue ? '[ "$2" = --help ] && { echo "--thread --message"; exit; }' : "exit 2",
    `for word in "$@"; do echo "$word"; done >> "${queued}"`,
  ];
  fs.writeFileSync(path.join(dir, "codex"), lines.join("\n"), { mode: 0o755 });
}

function hook(name, more = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, "codex"], {
      env: {
        ...process.env,
        PLUGIN_DATA: data,
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      },
    });
    let out = "";
    child.stdout.on("data", (part) => (out += part));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(JSON.stringify({ hook_event_name: name, session_id: CHAT, ...more }));
  });
}

test("starts one waiting program, which puts one fixed sentence in this chat", { skip }, async () => {
  standIn({ queue: true });
  const { out } = await hook("SessionStart", { source: "startup" });
  const { key } = readKey(data);
  assert.ok(out.includes(fingerprintOf(key)));
  const pid = waiterOf(data, CHAT);
  assert.ok(isAlive(pid));
  await hook("SessionStart", { source: "resume" });
  assert.equal(waiterOf(data, CHAT), pid);
  teamies.answers = [{ waiting: "task", title: "$(touch /tmp/x)" }, {}];
  keyConnected(data, key);
  await until(() => fs.existsSync(queued), "a sentence", 8_000);
  const words = ["queue", "--thread", CHAT, "--message", SENTENCE, ""];
  assert.equal(fs.readFileSync(queued, "utf8"), words.join("\n"));
  await hook("SessionEnd");
  await until(() => !isAlive(pid), "the end of the program");
  assert.deepEqual(teamies.reports().at(-1).body, { chat: CHAT, ended: true });
});

test("without that command nothing waits, and nothing fails", { skip }, async () => {
  standIn({ queue: false });
  const { code, out } = await hook("SessionStart", { source: "startup" });
  assert.equal(code, 0);
  assert.ok(out.includes("connect_helper"));
  assert.equal(waiterOf(data, CHAT), undefined);
});
