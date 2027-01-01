// The part for Codex, with a stand-in for its command.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import "./own-places.mjs";
import { closeReceipt } from "../teamies/src/restart.mjs";
import { SENTENCE, waiterOf } from "../teamies/src/codex.mjs";
import { chatOfWindow, fingerprintOf, isAlive, keyConnected, readKey } from "../teamies/src/state.mjs";
import { fakeTeamies, until } from "./fake-teamies.mjs";

const HOOK = fileURLToPath(new URL("../teamies/src/hook.mjs", import.meta.url));
const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
// A terminal is found with ps here. windows-real.test.mjs has the same for
// Windows, with Windows' own programs.
const skip = process.platform === "win32" && "finds terminals with ps, see windows-real.test.mjs";

let teamies, dir, data, queued, windows;
/** A program that stands for an open Codex window in this folder. */
function openWindow() {
  const child = spawn("sleep", ["60"], { cwd: dir, stdio: "ignore" });
  windows.push(child);
  const ps = windows.map(({ pid }, i) => `echo "${pid} 1 pts/${i + 1} codex"`);
  ps.unshift('[ "$1" = -ww ] && { echo codex; exit; }');
  ps.push('echo "1 0 ? codex"', 'echo "2 1 pts/2 codex-exec"');
  fs.writeFileSync(path.join(dir, "ps"), ["#!/bin/sh", ...ps].join("\n"), { mode: 0o755 });
  return child;
}
beforeEach(async () => {
  teamies = await fakeTeamies();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies codex "));
  data = path.join(dir, "data");
  queued = path.join(dir, "queued");
  windows = [];
});
afterEach(async () => {
  await hook("SessionEnd");
  for (const child of windows) child.kill();
  await teamies.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** `codex` answers its connector's address and writes down what is queued. */
function standIn({ queue }) {
  const url = `${teamies.origin}/mcp`;
  const lines = [
    "#!/bin/sh",
    `pwd >> "${dir}/ran-in"`,
    `[ "$1" = mcp ] && { echo '{"transport":{"url":"${url}"}}'; exit; }`,
    queue ? '[ "$2" = --help ] && { echo "--thread --message"; exit; }' : "exit 2",
    `for word in "$@"; do echo "$word"; done >> "${queued}"`,
  ];
  fs.writeFileSync(path.join(dir, "codex"), lines.join("\n"), { mode: 0o755 });
}

function hook(name, more = {}, session_id = CHAT) {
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
    child.stdin.end(JSON.stringify({ hook_event_name: name, session_id, cwd: dir, ...more }));
  });
}

test("starts one waiting program, which puts one fixed sentence in this chat", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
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
  assert.match(teamies.asked()[0].plugin, /^\d+\.\d+\.\d+; wake=yes$/);
  const words = ["queue", "--thread", CHAT, "--message", SENTENCE, ""];
  assert.equal(fs.readFileSync(queued, "utf8"), words.join("\n"));
  await hook("SessionEnd");
  await until(() => !isAlive(pid), "the end of the program");
  // Never in the project's folder, which others may have filled.
  const places = fs.readFileSync(path.join(dir, "ran-in"), "utf8").trim().split("\n");
  assert.deepEqual([...new Set(places)], [fs.realpathSync(os.homedir())]);
  assert.deepEqual(teamies.reports().at(-1).body, { chat: CHAT, ended: true });
});

test("a chat whose window was closed is not woken", { skip }, async () => {
  standIn({ queue: true });
  const window = openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  await until(() => teamies.lines.size === 1, "a line", 8_000);
  window.kill();
  await until(() => !isAlive(window.pid), "the end of the window");
  teamies.answers = [{ waiting: "task" }];
  teamies.look();
  await until(() => teamies.lines.size === 0, "the end of the line");
  assert.ok(!fs.existsSync(queued));
  await until(() => teamies.reports().at(-1)?.body.ended, "its end told");
});

test("a new chat in the same window takes over, and two windows are kept apart", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  const [second, third] = ["d", "e"].map((letter) => CHAT.replace(/.$/, letter));
  await hook("SessionStart", { source: "startup" });
  const first = waiterOf(data, CHAT);
  await hook("SessionStart", { source: "clear" }, second);
  assert.ok(waiterOf(data, second));
  await until(() => !isAlive(first), "the end of the first");
  // Which of two windows has it isn't certain unless one of them is new.
  openWindow();
  await hook("SessionStart", { source: "resume" }, third);
  assert.equal(waiterOf(data, third), undefined);
  await hook("SessionStart", { source: "startup" }, third);
  assert.ok(waiterOf(data, third));
  for (const chat of [second, third]) await hook("SessionEnd", {}, chat);
});

test("without that command nothing waits, and nothing fails", { skip }, async () => {
  standIn({ queue: false });
  openWindow();
  const { code, out } = await hook("SessionStart", { source: "startup" });
  assert.equal(code, 0);
  assert.ok(out.includes("connect_helper"));
  assert.equal(waiterOf(data, CHAT), undefined);
});

test("without a queue a greeting can pick up a normal restart once", { skip }, async () => {
  standIn({ queue: false });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  const greeting = { prompt: "hello" };
  await hook("UserPromptSubmit", greeting);
  assert.equal(teamies.calls.length, 0);
  await hook("PostToolUse", {
    tool_name: "mcp__teamies__start_work",
    tool_response: { work: { sessionId: "a".repeat(24), entryId: "c".repeat(24) } },
  });
  await hook("SessionEnd", { reason: "other" });
  teamies.answers = [{ waiting: "resume", text: "private" }];
  const next = CHAT.replace(/.$/, "e");
  await hook("SessionStart", { source: "startup" }, next);
  const { out } = await hook("UserPromptSubmit", greeting, next);
  assert.match(out, /next_task with resume true/);
  assert.doesNotMatch(out, /private/);
  assert.equal((await hook("UserPromptSubmit", greeting, next)).out, "");
  assert.equal(teamies.asked().length, 1);
});

for (const [name, code, busy] of [["rapid", 0, false], ["clean", 0, false], ["crash", 1, false], ["busy", 0, true]]) {
  test("Codex terminal exit without SessionEnd: " + name, { skip: skip || process.platform !== "linux" }, async (t) => {
    standIn({ queue: true });
    const terminal = spawn(process.execPath, ["-e", "process.stdin.resume(); process.stdin.on('end', () => process.exit(" + code + "))"], {
      cwd: dir, stdio: ["pipe", "ignore", "ignore"],
    });
    windows.push(terminal);
    fs.writeFileSync(path.join(dir, "ps"), "#!/bin/sh\necho '" + terminal.pid + " 1 pts/1 codex'\n", { mode: 0o755 });
    await hook("SessionStart", { source: "startup" });
    keyConnected(data, readKey(data).key);
    if (name === "rapid") await new Promise((done) => setTimeout(done, 250));
    else await until(() => teamies.lines.size, "the line");
    const entryId = "f".repeat(24);
    await hook("PostToolUse", {
      tool_name: "mcp__teamies__start_work",
      tool_response: { work: { sessionId: "d".repeat(24), entryId } },
    });
    if (busy) await hook("UserPromptSubmit", { prompt: "hello" });
    terminal.stdin.end();
    // Some test systems lack the optional native watcher. A server signal
    // exercises the normal process-loss fallback there.
    await until(() => !isAlive(terminal.pid), "terminal exit");
    await new Promise((done) => setTimeout(done, 300));
    if (!teamies.reports().at(-1)?.body.ended) {
      teamies.look();
      await until(() => teamies.reports().at(-1)?.body.ended, "fallback close");
      if (name === "clean" || name === "rapid") return t.skip("no native exit information");
    }
    const closed = teamies.reports().at(-1).body.closedStarts;
    assert.deepEqual(closed, !code && !busy ? [entryId] : undefined);
  });
}

const hint = "Tell the person once, exactly:";
const reason = {
  queue: "This Codex can’t queue tasks",
  window: "The plugin can’t tell which Codex terminal",
  connector: "The plugin couldn’t find the Teamies connector",
};

for (const missing of ["queue", "window", "connector"]) {
  test("one first-prompt notice without a " + missing, { skip }, async () => {
    standIn({ queue: missing !== "queue" });
    if (missing !== "connector") {
      openWindow();
      if (missing === "window") openWindow();
      await hook("SessionStart", { source: "startup" });
      keyConnected(data, readKey(data).key);
    }
    const prompt = { prompt: "private prompt text" };
    assert.equal((await hook("UserPromptSubmit", { ...prompt, agent_id: "helper" })).out, "");
    const one = await hook("UserPromptSubmit", prompt);
    const context = JSON.parse(one.out).hookSpecificOutput.additionalContext;
    assert.ok(context.startsWith(hint + " " + reason[missing]));
    assert.ok(context.includes(missing === "connector" ? "connect Teamies" : "check Teamies"));
    assert.doesNotMatch(context, /private prompt text|tmc_hk_|http/);
    assert.equal((await hook("UserPromptSubmit", prompt)).out, "");
    if (missing === "window") assert.equal(waiterOf(data, CHAT), undefined);
    assert.equal(teamies.asked().length, 0);
  });
}

test("a connected automatic chat stays quiet even if a later prompt loses its queue", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  assert.equal((await hook("UserPromptSubmit", { prompt: "hello" })).out, "");
  const pid = waiterOf(data, CHAT);
  process.kill(pid);
  await until(() => !isAlive(pid), "waiter exit");
  standIn({ queue: false });
  assert.equal((await hook("UserPromptSubmit", { prompt: "later" })).out, "");
});

test("another startup or detached resume cannot evict a known chat when only its window is visible", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  const pid = waiterOf(data, CHAT);
  const other = CHAT.replace(/.$/, "b");
  await hook("SessionStart", { source: "startup" }, other);
  assert.equal(waiterOf(data, other), undefined);
  await hook("SessionStart", { source: "resume" }, other);
  assert.equal(waiterOf(data, other), undefined);
  assert.equal(waiterOf(data, CHAT), pid);
  assert.ok(isAlive(pid));
});

test("two integrated terminals already open in one folder use their own process trees", { skip }, async () => {
  standIn({ queue: true });
  const left = openWindow();
  const right = openWindow();
  const other = CHAT.replace(/.$/, "b");
  for (const [chat, terminal, tty] of [[CHAT, right, "ttys003"], [other, left, "ttys004"]]) {
    fs.writeFileSync(path.join(dir, "ps"), [
      "#!/bin/sh",
      '[ "$1" = -ww ] && { echo codex; exit; }',
      `echo "${process.pid} ${terminal.pid} ${tty} /bin/sh"`,
      `echo "${left.pid} 1 ttys004 /opt/homebrew/bin/codex"`,
      `echo "${right.pid} 1 ttys003 /opt/homebrew/bin/codex"`,
    ].join("\n"));
    await hook("SessionStart", { source: "startup" }, chat);
    assert.ok(waiterOf(data, chat));
  }
  assert.equal(chatOfWindow(data, left.pid), other);
  assert.equal(chatOfWindow(data, right.pid), CHAT);
  await hook("SessionEnd", {}, other);
});

test("a missing connector cannot borrow the previous chat's connected key", { skip }, async () => {
  standIn({ queue: false });
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  standIn({ queue: true });
  openWindow();
  fs.writeFileSync(path.join(dir, "codex"), `#!/bin/sh
[ "$1" = mcp ] && { echo "Error: No MCP server named 'teamies' found." >&2; exit 1; }
echo "--thread --message"
`);
  const other = CHAT.replace(/.$/, "b");
  await hook("SessionStart", { source: "startup" }, other);
  const { out } = await hook("UserPromptSubmit", { prompt: "hello" }, other);
  assert.ok(out.includes(reason.connector));
  assert.equal(waiterOf(data, other), undefined);
  await hook("SessionEnd", {}, other);
  assert.equal(teamies.calls.length, 0);
});

test("BSD ps keeps a long fnm path intact and inspects only the native child", { skip }, async () => {
  standIn({ queue: true });
  const wrapper = openWindow();
  const native = openWindow();
  const base = "/Users/Example Person/.local/share/fnm/node-versions/v22.12.0/installation";
  const binary = base + "/lib/node_modules/@openai/codex/vendor/CLI review build/codex";
  const calls = path.join(dir, "process-probes");
  fs.writeFileSync(path.join(dir, "ps"), [
    "#!/bin/sh",
    `echo "$*" >> "${calls}"`,
    'case "$*" in',
    '  "-ax -ww -o pid=,ppid=,tty=,comm=")',
    `    echo "${wrapper.pid} 1 ttys001 ${base}/bin/node"`,
    `    echo "${native.pid} ${wrapper.pid} ttys001 ${binary}" ;;`,
    `  "-ww -p ${wrapper.pid} -o args=") echo "node ${base}/bin/codex" ;;`,
    `  "-ww -p ${native.pid} -o args=") echo "${binary} --no-alt-screen" ;;`,
    // With comm in the middle macOS prints just the first 16 characters.
    `  *) echo "${native.pid} ${wrapper.pid} ttys001 ${binary.slice(0,16)}" ;;`,
    "esac",
  ].join("\n"));
  await hook("SessionStart", { source: "startup" });
  assert.equal(chatOfWindow(data, native.pid), CHAT);
  assert.equal(chatOfWindow(data, wrapper.pid), null);
  assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), [
    "-ax -ww -o pid=,ppid=,tty=,comm=",
    `-ww -p ${native.pid} -o args=`,
  ]);
});

test("a slow queue check still starts a waiter at startup", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  const command = path.join(dir, "codex");
  fs.writeFileSync(command, fs.readFileSync(command, "utf8").replace(
    '[ "$2" = --help ]', 'sleep 1.3\n[ "$2" = --help ]',
  ));
  await hook("SessionStart", { source: "startup" });
  assert.ok(waiterOf(data, CHAT));
});

test("a queue timeout preserves both the restart and notice for the next conclusive prompt", { skip }, async () => {
  standIn({ queue: false });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  closeReceipt(data, readKey(data), "old-chat", ["d".repeat(24)]);
  fs.writeFileSync(path.join(dir, "codex"), "#!/bin/sh\nexec sleep 10\n");
  const start = performance.now();
  const pending = await hook("UserPromptSubmit");
  assert.ok(performance.now() - start < 5_000);
  assert.equal(pending.out, "");
  assert.equal(teamies.asked().length, 0);
  assert.equal(waiterOf(data, CHAT), undefined);
  standIn({ queue: false });
  teamies.answers = [{ waiting: "resume" }];
  const retry = await hook("UserPromptSubmit");
  assert.ok(retry.out.includes(reason.queue));
  assert.match(retry.out, /resume true/);
  assert.equal(teamies.asked().length, 1);
  assert.equal((await hook("UserPromptSubmit")).out, "");
});

test("a timed out candidate prevents a guess and a later prompt can start the correct waiter", { skip }, async () => {
  standIn({ queue: false });
  const left = openWindow();
  const right = openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  standIn({ queue: true });
  const ps = path.join(dir, "ps");
  const script = fs.readFileSync(ps, "utf8");
  fs.writeFileSync(ps, script.replace("#!/bin/sh", `#!/bin/sh\n[ "$3" = ${right.pid} ] && exec sleep 8`));
  assert.equal((await hook("UserPromptSubmit")).out, "");
  assert.equal(waiterOf(data, CHAT), undefined);
  assert.equal(chatOfWindow(data, left.pid), null);
  fs.writeFileSync(ps, script + `\necho "${process.pid} ${right.pid} pts/2 /bin/sh"\n`);
  assert.equal((await hook("UserPromptSubmit")).out, "");
  assert.equal(chatOfWindow(data, right.pid), CHAT);
  assert.ok(waiterOf(data, CHAT));
});

test("a slow definitive no leaves only the remaining hook time for the network", { skip }, async () => {
  standIn({ queue: false });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  keyConnected(data, readKey(data).key);
  closeReceipt(data, readKey(data), "earlier", ["c".repeat(24)]);
  fs.writeFileSync(path.join(dir, "codex"), "#!/bin/sh\nsleep 3.1\nexit 2\n");
  teamies.stallWaiting = true;
  const start = performance.now();
  const { out } = await hook("UserPromptSubmit");
  assert.ok(performance.now() - start < 5_000);
  assert.equal(teamies.asked().length, 1);
  assert.ok(out.includes(hint));
  teamies.stallWaiting = false;
  teamies.answers = [{ waiting: "resume" }];
  standIn({ queue: false });
  const retry = await hook("UserPromptSubmit");
  assert.match(retry.out, /resume true/);
  assert.ok(!retry.out.includes(hint));
});

test("an interrupted connector probe can recover on the next prompt", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  fs.writeFileSync(path.join(dir, "codex"), "#!/bin/sh\nexit 1\n");
  await hook("SessionStart", { source: "startup" });
  assert.equal((await hook("UserPromptSubmit")).out, "");
  assert.equal(readKey(data), null);
  standIn({ queue: true });
  assert.match((await hook("UserPromptSubmit")).out, /connect_helper/);
  assert.ok(waiterOf(data, CHAT));
});

test("a new computer gets pairing instructions first and one notice only after a missed turn", { skip }, async () => {
  standIn({ queue: true });
  openWindow();
  await hook("SessionStart", { source: "startup" });
  const one = await hook("UserPromptSubmit", { prompt: "hello" });
  assert.ok(one.out.includes(fingerprintOf(readKey(data).key)));
  assert.ok(!one.out.includes(hint));
  assert.match(JSON.parse((await hook("Stop")).out).systemMessage, /connect Teamies/);
  assert.match((await hook("UserPromptSubmit")).out, /connect_helper/);
  assert.equal((await hook("Stop")).out, "");
  assert.equal((await hook("UserPromptSubmit")).out, "");
  assert.equal(teamies.asked().length, 0);
});

test("a manual chat reports its reason only after pairing", { skip }, async () => {
  standIn({ queue: false });
  await hook("SessionStart", { source: "startup" });
  await hook("UserPromptSubmit");
  assert.equal(teamies.calls.length, 0);
  const fingerprint = fingerprintOf(readKey(data).key);
  await hook("PostToolUse", {
    tool_name: "mcp__teamies__connect_helper",
    tool_input: { fingerprint },
    tool_response: { connected: true },
  });
  assert.equal(teamies.calls.length, 1);
  const { version } = JSON.parse(fs.readFileSync(new URL("../teamies/.codex-plugin/plugin.json", import.meta.url)));
  assert.deepEqual(teamies.reports()[0].body, { chat: CHAT, works: [], helpers: [], helpersDone: [] });
  assert.equal(teamies.reports()[0].plugin, version + "; wake=no_queue");
  await hook("SessionStart", { source: "resume" });
  assert.equal(teamies.reports().length, 2);
  assert.deepEqual(teamies.reports()[1].body, { chat: CHAT });
  assert.equal(teamies.reports()[1].plugin, version + "; wake=no_queue");
});
