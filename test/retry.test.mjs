// Files that Windows holds for a moment, and the waiting program's care for
// its window there. Both with stand-ins, so they run on every system.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import "./own-places.mjs";
import { patiently } from "../teamies/src/files.mjs";
import { setTurn } from "../teamies/src/report.mjs";
import { chatDir, readJson, writeJson, writeNewJson } from "../teamies/src/state.mjs";
import { isHeld } from "../teamies/src/windows-start.mjs";
import { stayWith } from "../teamies/src/windows-wait.mjs";
import { until } from "./fake-teamies.mjs";

const failing = (code, times, calls = []) => () => {
  calls.push(code);
  if (calls.length <= times) throw Object.assign(new Error(code), { code });
  return calls.length;
};

test("a file that is taken for a moment is tried again on Windows, and only there", () => {
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    assert.equal(patiently(failing(code, 3), true), 4);
    const calls = [];
    assert.throws(() => patiently(failing(code, 3, calls), false), { code });
    assert.equal(calls.length, 1);
  }
});

test("it gives up in under a second, and at once for any other error", () => {
  const calls = [];
  const at = performance.now();
  assert.throws(() => patiently(failing("EBUSY", 99, calls), true), { code: "EBUSY" });
  assert.ok(performance.now() - at < 1_000);
  assert.equal(calls.length, 6);
  const other = [];
  assert.throws(() => patiently(failing("EEXIST", 99, other), true), { code: "EEXIST" });
  assert.equal(other.length, 1);
});

test("a file is whole or not there, and only the first one wins", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies files "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "one.json");
  assert.deepEqual([writeNewJson(file, 1), writeNewJson(file, 2), readJson(file)], [true, false, 1]);
  writeJson(file, 3);
  // A folder in its place can't be replaced: nothing half done is left.
  fs.mkdirSync(path.join(dir, "folder"));
  fs.writeFileSync(path.join(dir, "folder", "x"), "");
  assert.throws(() => writeJson(path.join(dir, "folder"), 4));
  assert.deepEqual([readJson(file), fs.readdirSync(dir).sort()], [3, ["folder", "one.json"]]);
});

const CHAT = "01a2b134-27ce-74d1-a160-640e2481986c";
const FAST = { beat: 20, noted: 20, settle: 150, look: 10, word: 50 };
const WINDOW = `${process.pid}-1798000000000000`;
/** So many Codex windows, the first of them ours. */
const codexes = (count) => new Map([
  [1, { pid: 1, parent: 0, started: 1, name: "windowsterminal.exe" }],
  ...Array.from({ length: count }, (_, i) => {
    const pid = process.pid + i;
    return [pid, { pid, parent: 1, started: 1_798_000_000_000_000 + i, name: "codex.exe" }];
  }),
]);
const one = codexes(1);
const two = codexes(2);
function beside(t, { server = "9-9", wanted = () => true, list = async () => one, pid } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "teamies window "));
  const looks = [];
  const log = [];
  let begun;
  const window = stayWith({
    dir, chat: CHAT, window: pid ? `${pid}-1` : WINDOW, server, wanted, list, times: FAST,
    say: async (line) => {
      log.push(line);
      if (line === "no") throw new Error("no");
    },
    begin: (more) => {
      begun = more;
      log.push("begin");
    },
    gone: (clean) => log.push(`gone ${clean}`),
    leave: () => log.push("leave"),
    watch: (_window, told) => {
      looks.push(told);
      return { stop() {} };
    },
  });
  t.after(() => {
    looks.at(-1).closed(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const noted = () => readJson(path.join(chatDir(dir, CHAT), "waiting.json"));
  return { dir, looks, log, window, noted, more: () => begun };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("nothing begins before the window is certainly the right one", async (t) => {
  const { looks, log, window, more } = beside(t);
  await wait(80);
  assert.deepEqual(log, []);
  looks[0].listed(two);
  await wait(60);
  assert.deepEqual(log, []);
  looks[0].listed(one);
  await until(() => log.length, "the beginning");
  assert.ok(more().sure());
  // The look ended. Until the next one knows the window, no task may start.
  looks[0].lost();
  assert.equal(more().sure(), false);
  assert.equal(looks.length, 2);
  assert.ok(window.isOpen());
  looks[1].listed(one);
  assert.ok(more().sure());
  looks[1].closed(true);
  assert.equal(window.isOpen(), false);
  assert.deepEqual(log, ["begin", "gone true"]);
});

test("a second window holds it, also in the last moment, and the prompt can say so", async (t) => {
  let rows = one;
  const { dir, looks, log, more } = beside(t, { list: async () => rows });
  looks[0].listed(one);
  await until(() => log.length, "the beginning");
  assert.equal(isHeld(dir, CHAT), false);
  looks[0].listed(two);
  assert.deepEqual([more().sure(), isHeld(dir, CHAT)], [false, true]);
  looks[0].listed(one);
  assert.deepEqual([more().sure(), isHeld(dir, CHAT)], [true, false]);
  // It opened after that look, and right before the task would start.
  rows = two;
  await assert.rejects(more().say("task"));
  assert.deepEqual([more().sure(), isHeld(dir, CHAT)], [false, true]);
  // No list, no task.
  rows = null;
  looks[0].listed(one);
  await assert.rejects(more().say("task"));
  assert.equal(more().sure(), false);
  assert.deepEqual(log, ["begin"]);
  rows = one;
  looks[0].listed(one);
  await more().say("task");
  assert.deepEqual(log, ["begin", "task"]);
});

test("a number that is another program's by now ends it before it begins", async (t) => {
  const { looks, log } = beside(t);
  looks[0].closed(false);
  await wait(60);
  assert.deepEqual(log, ["gone false"]);
});

test("without a way to look it leaves, and notes why", async (t) => {
  const { dir, looks, log } = beside(t);
  for (let i = 0; i < 3; i++) looks[i].lost();
  assert.equal(looks.length, 3);
  assert.deepEqual(log, ["leave"]);
  assert.deepEqual(readJson(path.join(chatDir(dir, CHAT), "start.json")), { status: "window", why: "search" });
});

test("a window that ended is told once, whoever notices it first", async (t) => {
  // A number that no program has: PowerShell would find nothing to look at.
  const { looks, log } = beside(t, { pid: 2 ** 22 + 1 });
  looks[0].lost();
  looks[0].closed(true);
  await wait(60);
  assert.deepEqual(log, ["gone false"]);
});

test("a chat that ended before the beginning needs no program", async (t) => {
  const { log } = beside(t, { wanted: () => false });
  await until(() => log.length, "the end");
  assert.equal(log[0], "leave");
});

test("a window without the server goes on beside others, and ends with its own", async (t) => {
  let rows = two;
  const { dir, looks, log, more } = beside(t, { server: "none", list: async () => rows });
  looks[0].listed(two);
  await until(() => log.length, "the beginning");
  assert.deepEqual([more().sure(), isHeld(dir, CHAT)], [true, false]);
  await more().say("task");
  // Only the other one is left: this number is no longer our window.
  rows = new Map([...two].filter(([pid]) => pid !== process.pid));
  await assert.rejects(more().say("another"));
  assert.equal(more().sure(), false);
  assert.deepEqual(log, ["begin", "task"]);
});

test("a Codex without the server waits for its first turn to be over for a while", async (t) => {
  const { dir, looks, log } = beside(t, { server: "none" });
  setTurn(dir, CHAT, "busy");
  looks[0].listed(one);
  await wait(250);
  assert.deepEqual(log, []);
  setTurn(dir, CHAT, "idle");
  await wait(60);
  assert.deepEqual(log, []);
  await until(() => log.length, "the beginning");
});

test("it notes only whether the calls worked", async (t) => {
  const { looks, log, more, noted } = beside(t);
  looks[0].listed(one);
  await until(() => log.length, "the beginning");
  more().heardBack(200, true);
  await more().say("yes");
  assert.deepEqual(noted(), { held: false, status: 200, on: true, queued: true });
  await assert.rejects(more().say("no"));
  assert.equal(noted().queued, false);
});
