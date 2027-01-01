// Which window a chat has on Windows, from lists as Windows gives them. The
// same with real programs is in windows-real.test.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import "./own-places.mjs";
import { chooseWindow, isOnlyWindow, isStillThere, parseList, recordedServers, startedAt, windowName } from "../teamies/src/windows-window.mjs";

/** [number, parent, name, second it started in] */
const list = (...rows) => parseList([
  "0 0  System Idle Process",
  ...rows.map(([pid, parent, name, second = pid]) =>
    `${pid} ${parent} 20270101${new Date(second * 1_000).toISOString().slice(11, 19).replaceAll(":", "")}.000000+000 ${name}`),
  "end",
].join("\r\n"));
const choose = (rows, more = {}) => chooseWindow(rows, { self: 900, ...more });
const pick = (rows, more) => {
  const { window, why } = choose(rows, more);
  return window ? window.pid : why;
};
const DESKTOP = [[10, 1, "explorer.exe"], [20, 10, "Code.exe"]];
/** A terminal in VS Code with npm's Codex in it. */
const terminal = (at) => [[at, 20, "powershell.exe"], [at + 1, at, "node.exe"], [at + 2, at + 1, "codex.exe"]];
const hookBelow = (pid) => [[890, pid, "powershell.exe"], [900, 890, "node.exe"]];
// The first window starts the server, which goes on without it.
const server = [200, 102, "codex.exe"];
const underServer = { server: true };

test("Windows' times are read to the microsecond, in any time zone", () => {
  const at = Date.UTC(2027, 0, 1, 11, 34, 56) * 1_000 + 123_456;
  assert.equal(startedAt("20270101123456.123456+060"), at);
  assert.equal(startedAt("20270101033456.123456-480"), at);
  for (const text of ["", undefined, "20270101", "x"]) assert.equal(startedAt(text), null);
});

test("a list that was cut or has an odd line is no list", () => {
  const line = "12 4 20270101123456.123456+060 a name with spaces.exe";
  assert.equal(parseList(`${line}\r\nend\r\n`).get(12).name, "a name with spaces.exe");
  for (const text of ["", line, `${line}\r\n13 4`, `13 4\r\nend`, "end"]) assert.equal(parseList(text), null);
});

test("without the server each window is certain, whatever else is open", () => {
  const [left, right] = [terminal(100), terminal(110)];
  const withServer = [[120, 20, "powershell.exe"], [121, 120, "codex.exe"], [200, 121, "codex.exe"]];
  const others = [[40, 10, "Codex.exe"], [41, 39, "codex.exe"], ...terminal(130)];
  for (const more of [[], withServer, [...withServer, ...others]]) {
    const rows = [...DESKTOP, ...left, ...right, ...more];
    for (const own of [102, 112]) {
      // Also where the server's surroundings are still set.
      for (const set of [{}, underServer]) {
        const { window, direct, server } = choose(list(...rows, ...hookBelow(own)), set);
        assert.deepEqual([window.pid, direct, server], [own, true, null]);
      }
    }
  }
  // The chats of the server stay uncertain beside them, one or two of them.
  const one = [...DESKTOP, ...left, ...withServer, ...hookBelow(200)];
  assert.equal(pick(list(...one), underServer), "several");
  assert.equal(pick(list(...one, ...terminal(130)), underServer), "several");
});

test("with the server one window is certain, and two are not", () => {
  const one = [...DESKTOP, ...terminal(100), server, ...hookBelow(200)];
  const { window, direct, server: its } = choose(list(...one), underServer);
  assert.deepEqual([window.pid, direct, its.pid], [102, false, 200]);
  assert.equal(pick(list(...one, ...terminal(110)), underServer), "several");
  // Also without the sign in the surroundings: the server's parent is Codex.
  assert.equal(pick(list(...one)), 102);
});

test("the server of a closed window never leads to the program that got its number", () => {
  // 102 was the window that started the server, and is another window now.
  const rows = [...DESKTOP, [100, 20, "powershell.exe"], [101, 100, "node.exe"], [102, 101, "codex.exe", 300], server,
    ...hookBelow(200)];
  assert.equal(pick(list(...rows), underServer), 102);
  assert.equal(pick(list(...rows, ...terminal(310)), underServer), "several");
  // Without any sign that it is the server, nothing is certain.
  assert.equal(pick(list(...rows)), "program");
});

test("a younger parent is none", () => {
  const rows = [...DESKTOP, ...terminal(100), [890, 102, "powershell.exe", 50], [900, 890, "node.exe"]];
  assert.equal(pick(list(...rows)), "unlinked");
  const young = [...DESKTOP, [100, 20, "powershell.exe", 500], [101, 100, "node.exe"], [102, 101, "codex.exe"]];
  assert.equal(pick(list(...young, ...hookBelow(102))), "program");
});

test("a hook whose parent has ended, or that isn't in the list, has no window", () => {
  const rows = [...DESKTOP, ...terminal(100)];
  for (const more of [{}, underServer]) {
    assert.equal(pick(list(...rows, [900, 890, "node.exe"]), more), "unlinked");
    assert.equal(pick(list(...rows), more), "unlinked");
  }
});

test("a Codex that another program or a script started is no window", () => {
  const scripts = {
    "an editor's extension": [[30, 20, "codex.exe"], [31, 30, "conhost.exe"]],
    "an extension through a batch file": [[28, 20, "cmd.exe"], [29, 28, "conhost.exe"], [30, 28, "codex.exe"]],
    "a Node program in a shell": [[25, 20, "powershell.exe"], [26, 25, "node.exe"], [27, 26, "cmd.exe"], [28, 27, "node.exe"], [30, 28, "codex.exe"]],
    "another agent": [[25, 20, "powershell.exe"], [26, 25, "claude.exe"], [27, 26, "bash.exe"], [30, 27, "codex.exe"]],
    "a service": [[25, 4, "svchost.exe"], [30, 25, "codex.exe"]],
    "a starter that has ended": [[30, 29, "codex.exe"]],
  };
  for (const [what, rows] of Object.entries(scripts)) {
    assert.equal(pick(list(...DESKTOP, ...rows, ...hookBelow(30))), "program", what);
  }
});

test("what an editor's extension runs doesn't hide the only window, anything unknown does", () => {
  const one = [...DESKTOP, ...terminal(100), server, ...hookBelow(200)];
  const extension = [[30, 20, "codex.exe"], [31, 30, "conhost.exe"]];
  assert.equal(pick(list(...one, ...extension), underServer), 102);
  // Without a console of its own it may be a terminal that opens Codex itself.
  assert.equal(pick(list(...one, extension[0]), underServer), "several");
  // The desktop app, a service, one whose parent is gone.
  assert.equal(pick(list(...one, [40, 10, "Codex.exe"]), underServer), "several");
  assert.equal(pick(list(...one, [40, 39, "codex.exe"]), underServer), "several");
});

test("what Codex, a hook or a waiting program runs on the side is no second window", () => {
  const one = [...DESKTOP, ...terminal(100), server, ...hookBelow(200)];
  const probe = [[901, 900, "node.exe"], [902, 901, "codex.exe"]];
  const otherHook = [[700, 200, "powershell.exe"], [701, 700, "node.exe"], [702, 701, "cmd.exe"], [703, 702, "node.exe"], [704, 703, "codex.exe"]];
  const waiting = [[600, 599, "node.exe"], [601, 600, "node.exe"], [602, 601, "codex.exe"]];
  const ours = ({ pid }) => pid === 600;
  assert.equal(pick(list(...one, ...probe, ...otherHook, ...waiting), { ...underServer, ours }), 102);
  assert.equal(pick(list(...one, ...waiting), underServer), "several");
});

test("only the server's own notes make another background program known", () => {
  const one = [...DESKTOP, ...terminal(100), server, [210, 102, "codex.exe"], ...hookBelow(200)];
  assert.equal(pick(list(...one), underServer), 102);
  // The updater outlives the window that started it.
  const later = [...DESKTOP, ...terminal(110), server, [210, 102, "codex.exe"], ...hookBelow(200)];
  assert.equal(pick(list(...later), underServer), "several");
  const recorded = ({ pid, started }) => pid === 210 && started === startedAt("20270101000330.000000+000");
  assert.equal(pick(list(...later), { ...underServer, recorded }), 112);
});

test("a window that waits stays certain only while it is the only one", () => {
  const one = [...DESKTOP, ...terminal(100), server];
  const rows = list(...one);
  const [mine, its] = [102, 200].map((pid) => windowName(rows.get(pid)));
  const only = (more = [], known = {}, name = mine) => isOnlyWindow(list(...one, ...more), name, { server: its, ...known });
  assert.equal(only(), true);
  assert.equal(only(terminal(310)), false);
  assert.equal(only([[40, 10, "Codex.exe"]]), false);
  assert.equal(only([[30, 20, "codex.exe"], [31, 30, "conhost.exe"]]), true);
  // The same number with another start is another program.
  assert.equal(only([], {}, mine.replace(/.$/, "9")), false);
  assert.equal(isOnlyWindow(list(...DESKTOP, server), mine, { server: its }), false);
  // Its server was replaced by a newer one, which Codex wrote down.
  const later = list(...DESKTOP, ...terminal(100), [400, 399, "codex.exe"]);
  assert.equal(isOnlyWindow(later, mine, { server: its }), false);
  assert.equal(isOnlyWindow(later, mine, { server: its, recorded: ({ pid }) => pid === 400 }), true);
});

test("a window without the server stays certain by its number, name and start", () => {
  const rows = list(...DESKTOP, ...terminal(100), ...terminal(110), server);
  const mine = windowName(rows.get(102));
  assert.equal(isStillThere(rows, mine), true);
  assert.equal(isStillThere(rows, mine.replace(/.$/, "9")), false);
  assert.equal(isStillThere(list(...DESKTOP, [100, 20, "powershell.exe"], [102, 100, "node.exe"]), mine), false);
  assert.equal(isStillThere(list(...DESKTOP, ...terminal(110)), mine), false);
});

test("a window of Windows Terminal, of the Start menu or of a batch file", () => {
  const ways = [
    [[30, 10, "WindowsTerminal.exe"], [31, 30, "pwsh.exe"], [32, 31, "cmd.exe"], [33, 32, "node.exe"], [34, 33, "codex.exe"]],
    [[30, 10, "WindowsTerminal.exe"], [34, 30, "codex.exe"]],
    [[30, 10, "cmd.exe"], [31, 30, "conhost.exe"], [34, 30, "codex.exe"]],
  ];
  for (const rows of ways) assert.equal(pick(list(...DESKTOP, ...rows, ...hookBelow(34))), 34);
});

test("Codex' own note of its server counts with number and start only", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "teamies codex home "));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folder = path.join(home, "app-server-daemon");
  fs.mkdirSync(folder);
  const started = startedAt("20270101123456.123456+060");
  const processStartTime = String((BigInt(started) + 11_644_473_600_000_000n) * 10n + 7n);
  fs.writeFileSync(path.join(folder, "daemon.pid"), JSON.stringify({ pid: 200, processStartTime }));
  fs.writeFileSync(path.join(folder, "daemon-updater.pid"), "not JSON");
  const recorded = recordedServers({ CODEX_HOME: home });
  assert.equal(recorded({ pid: 200, started }), true);
  assert.equal(recorded({ pid: 200, started: started + 2_000 }), false);
  assert.equal(recorded({ pid: 201, started }), false);
  assert.equal(recordedServers({}, path.join(home, "nowhere"))({ pid: 200, started }), false);
});

test("a window's name has both its number and its start", () => {
  assert.equal(windowName({ pid: 12, started: 1_798_000_000_123_456 }), "12-1798000000123456");
});
