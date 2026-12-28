import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import { folderOf, selectWindow } from "../teamies/src/terminal.mjs";

// BSD ps and lsof forms for two integrated terminals and a background
// extension host. Both CLI windows have the same real working directory.
const mac = [
  " 60 1 ?? /Applications/Visual Studio Code.app/Contents/MacOS/Electron",
  " 68 60 ?? /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper",
  " 70 68 ttys003 /bin/zsh",
  " 71 70 ttys003 /opt/homebrew/bin/codex",
  " 72 71 ttys003 /bin/sh",
  " 80 68 s004 /bin/zsh",
  " 81 80 s004 /Users/Test User/.local/bin/codex-aarch64-apple-darwin",
  " 82 81 s004 /bin/sh",
  " 90 68 ?? /Applications/Visual Studio Code.app/Contents/codex",
].join("\n");

test("macOS VS Code terminals match their own hook, including spaces and short ttys", async () => {
  const folder = "/Users/Test User/Team notes";
  const inspected = [];
  const matches = async (pid) => await folderOf(pid, "darwin", async (command, args) => {
    assert.equal(command, "lsof");
    assert.deepEqual(args, ["-a", "-d", "cwd", "-p", String(pid), "-Fn"]);
    inspected.push(pid);
    return { stdout: `p${pid}\nfcwd\nn${folder}\n` };
  }) === folder;
  assert.equal(await selectWindow(mac, 72, matches, () => true, "resume"), 71);
  assert.equal(await selectWindow(mac, 82, matches, () => true, "startup"), 81);
  assert.deepEqual(inspected, [71, 81]);
});

test("a rejected ancestor cannot redirect a hook into its neighbour", async () => {
  const matches = (pid) => pid === 81;
  assert.equal(await selectWindow(mac, 72, matches, () => true, "startup"), null);
  assert.equal(await selectWindow(mac, 70, matches, () => true, "startup"), null);
});

test("no guessing between two unclaimed windows or two already in use", async () => {
  for (const available of [() => true, () => false]) {
    assert.equal(await selectWindow(mac, 0, () => true, available, "startup"), null);
  }
  assert.equal(await selectWindow(mac, 0, () => true, (pid) => pid === 81, "resume"), null);
  assert.equal(await selectWindow(mac, 0, () => true, (pid) => pid === 81, "startup"), 81);
});

test("a cut macOS executable or incomplete line cannot identify a window", async () => {
  const path = "/Users/example/.local/share/fnm/node-versions/v22.12.0/installation/bin/codex";
  const cut = path.slice(0, 16);
  assert.equal(cut, "/Users/example/.");
  for (const row of [`19 18 ttys007 ${cut}`, "19 18 ttys007", "19 18", "19"]) {
    assert.equal(await selectWindow(row, 0, () => true, () => true, "startup"), null);
  }
  assert.equal(await selectWindow(`19 18 ttys007 ${path}`, 0, () => true, () => true, "startup"), 19);
});

test("a launcher also named codex and its binary count as one terminal", async () => {
  const list = [
    "100 1 ttys002 /Users/Example Person/.local/share/fnm/bin/codex",
    "101 100 ttys002 /Users/Example Person/Application Support/vendor/bin/codex",
  ].join("\n");
  assert.equal(await selectWindow(list, 0, () => true, () => true, "startup"), 101);
  assert.equal(await selectWindow(list, 101, () => true, () => true, "startup"), 101);
  // A noninteractive child (for example app-server) leaves the TUI intact.
  assert.equal(await selectWindow(list, 0, (pid) => pid === 100, () => true, "startup"), 100);
});

test("slow lsof has two seconds to identify a macOS folder", async () => {
  const command = (name, args, options) => {
    assert.equal(name, "lsof");
    assert.equal(options.timeout, 2_000);
    return promisify(execFile)(process.execPath, [
      "-e", 'setTimeout(() => console.log("n/Users/Example Person/project"), 850)',
    ], options);
  };
  assert.equal(await folderOf(71, "darwin", command), "/Users/Example Person/project");
});

test("an inconclusive lookup never promotes another live window", async () => {
  const matches = (pid) => folderOf(pid, "darwin", async () => {
    if (pid === 81) throw new Error("lsof timeout");
    return { stdout: "n/example" };
  });
  await assert.rejects(selectWindow(mac, 0, matches, () => true, "startup"), /lsof timeout/);
});
