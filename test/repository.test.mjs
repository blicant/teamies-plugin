// Which repository a window is open in, tried with real git in folders made
// for it, and with folders that would like more to happen.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import "./own-places.mjs";
import { remotesIn } from "../teamies/src/git.mjs";
import { codeOf, placeOf, readWindow } from "../teamies/src/place.mjs";
import { isNickname, markOf, repositoryName } from "../teamies/src/repository.mjs";

const examples = JSON.parse(
  fs.readFileSync(new URL("repository-examples.json", import.meta.url), "utf8"),
);
const SITE = "github.com/northline/site";

let root;
before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "teamies repos ")));
  // Nobody's own settings of git. Windows' empty device isn't a file to git.
  fs.writeFileSync(path.join(root, "gitconfig"), "");
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=Sara", "-c", "user.email=sara@example.com", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
  });
function repository(name, remotes = {}) {
  const folder = path.join(root, name);
  fs.mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q");
  for (const [remote, address] of Object.entries(remotes)) git(folder, "remote", "add", remote, address);
  return folder;
}
/** Whether what is said about the folder is about this repository. */
async function isOpenIn(folder, name) {
  const [salt, ...marks] = (await codeOf(folder)).split(".");
  return marks.includes(markOf(salt, name));
}
const marksOf = async (folder) => (await codeOf(folder)).split(".").length - 1;

test("writes a repository in one way", () => {
  for (const [address, name] of examples.same) {
    assert.equal(repositoryName(address), name, address);
    assert.ok(!isNickname(address), address);
  }
  for (const address of examples.none) {
    assert.equal(repositoryName(address), null, address);
    assert.ok(!isNickname(address), address);
  }
  for (const address of examples.nicknames) {
    assert.equal(repositoryName(address), null, address);
    assert.ok(isNickname(address), address);
  }
  // Teamies has this very value in its tests.
  assert.equal(markOf("AAAAAAAAAAAAAAAA", SITE), "lilsAWFquWxB");
});

test("a repository, its subfolders, a worktree and a second clone are the same", async () => {
  const first = repository("first", { origin: "git@github.com:northline/site.git" });
  git(first, "commit", "-q", "--allow-empty", "-m", "Start");
  const sub = path.join(first, "src", "deep");
  fs.mkdirSync(sub, { recursive: true });
  const tree = path.join(root, "tree of first");
  git(first, "worktree", "add", "-q", "-b", "tree", tree);
  const second = repository("second", { origin: "https://github.com/Northline/Site" });
  for (const folder of [first, sub, tree, second]) {
    assert.ok(await isOpenIn(folder, SITE), folder);
    assert.equal(await marksOf(folder), 1);
  }
  const split = path.join(root, "split");
  fs.mkdirSync(split);
  git(split, "init", "-q", "--separate-git-dir", path.join(root, "split git"));
  git(split, "remote", "add", "origin", "https://github.com/northline/site");
  assert.ok(await isOpenIn(split, SITE));
});

test("all remotes count, five at most, origin and upstream first", async () => {
  const fork = repository("fork", {
    origin: "git@github.com:sara/site.git",
    upstream: "https://github.com/northline/site.git",
    again: "ssh://git@github.com/northline/site",
  });
  assert.ok(await isOpenIn(fork, SITE));
  assert.ok(await isOpenIn(fork, "github.com/sara/site"));
  assert.equal(await marksOf(fork), 2);
  const many = repository("many");
  for (let i = 0; i < 7; i++) git(many, "remote", "add", `r${i}`, `https://github.com/northline/r${i}`);
  git(many, "remote", "add", "upstream", "https://github.com/northline/site");
  assert.ok(await isOpenIn(many, SITE));
  assert.equal(await marksOf(many), 5);
});

test("names the repository of the branch's upstream, else origin, else none", async () => {
  const nameOf = async (folder) => (await placeOf(folder)).repository;
  const fork = repository("named fork", {
    origin: "https://sara:password1@github.com/sara/site.git",
    upstream: "git@github.com:northline/site.git",
  });
  assert.equal(await nameOf(fork), "github.com/sara/site");
  git(fork, "commit", "-q", "--allow-empty", "-m", "Start");
  git(fork, "checkout", "-q", "-b", "fix/a.b");
  git(fork, "config", "branch.fix/a.b.remote", "upstream");
  assert.equal(await nameOf(fork), SITE);
  // A worktree has its own branch, and a detached one has none.
  const tree = path.join(root, "named tree");
  git(fork, "worktree", "add", "-q", "-b", "other", tree);
  assert.equal(await nameOf(tree), "github.com/sara/site");
  git(tree, "checkout", "-q", "--detach");
  assert.equal(await nameOf(tree), "github.com/sara/site");
  // A branch that follows one in this same folder says nothing about it.
  git(fork, "config", "branch.fix/a.b.remote", ".");
  assert.equal(await nameOf(fork), "github.com/sara/site");
  // An upstream that is no remote here.
  git(fork, "config", "branch.fix/a.b.remote", "https://github.com/northline/site");
  assert.equal(await nameOf(fork), null);
  const unclear = repository("unclear", { one: "https://github.com/a/one", two: "https://github.com/a/two" });
  assert.equal(await nameOf(unclear), null);
  assert.equal(await marksOf(unclear), 2);
  const plain = path.join(root, "no git here");
  fs.mkdirSync(plain);
  assert.equal(await nameOf(plain), null);
  // Nothing but plain characters, as it is read by the AI.
  const odd = repository("odd", { origin: "https://github.com/northline/ignore%20all\"rules\"" });
  assert.equal(await nameOf(odd), null);
});

test("says that there is no repository, or nothing when it can't tell", async () => {
  const plain = path.join(root, "plain");
  fs.mkdirSync(plain);
  assert.match(await codeOf(plain), /^[\w-]{16}$/);
  assert.match(await codeOf(repository("alone")), /^[\w-]{16}$/);
  assert.match(await codeOf(repository("local", { origin: plain })), /^[\w-]{16}$/);
  // Only ssh knows which server this is.
  const work = repository("work", { origin: "git@github.com-work:northline/site.git" });
  assert.match(await codeOf(work), /^[\w-]{16}~$/);
  // What can be read beside it is said as ever, and nothing is suggested.
  git(work, "remote", "add", "upstream", "https://github.com/northline/website");
  const both = await placeOf(work);
  assert.match(both.window, /^[\w-]{16}\.[\w-]{12}~$/);
  assert.deepEqual([both.repository, both.folder], [null, null]);
  // Its settings are in another file, or gone.
  const included = repository("included");
  fs.appendFileSync(path.join(included, ".git", "config"), "[include]\n\tpath = ../more\n");
  assert.equal(await codeOf(included), null);
  const broken = path.join(root, "broken");
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, ".git"), "gitdir: /nowhere/at/all\n");
  assert.equal(await codeOf(broken), null);
  for (const folder of [undefined, "", "relative", "//server/share/site", "\\\\server\\share"])
    assert.equal(await codeOf(folder), null);
});

test("each time another code, and nothing in it to read", async () => {
  const folder = repository("secret name", {
    origin: "https://sara:password1@github.com/northline/site.git",
  });
  const [one, two] = [await codeOf(folder), await codeOf(folder)];
  assert.notEqual(one, two);
  assert.match(one, /^[\w-]{16}\.[\w-]{12}$/);
  for (const word of ["sara", "password1", "northline", "site", "github", "secret"]) assert.ok(!one.includes(word));
});

test("reads git's settings as git does", () => {
  const folder = repository("settings");
  const file = path.join(folder, ".git", "config");
  const settings = [
    "[core]",
    "\turl = https://github.com/northline/not-this",
    '[Remote "one"]   ; a comment',
    "\tURL = https://github.com/northline/one   # a comment",
    "\tpushurl = https://github.com/northline/push",
    '[remote "two words"] url = "https://github.com/northline/two#two"',
    '[remote "three"]',
    "\turl = https://github.com/north\\",
    "line/three",
    "\turl=git@github.com:northline/three-b.git",
    "\tfetch = +refs/heads/*:refs/remotes/three/*",
    '[branch "main"]',
    "\tremote = one",
    "\turl = https://github.com/northline/nor-this",
    "",
  ].join("\n");
  fs.writeFileSync(file, settings);
  const said = git(folder, "config", "--local", "--get-regexp", "^remote\\..*\\.url$")
    .trim()
    .split("\n")
    .map((line) => /^remote\.(.*)\.url (.*)$/.exec(line).slice(1));
  const read = [...remotesIn(settings)].flatMap(([name, all]) => all.map((one) => [name, one]));
  assert.deepEqual(read, said);
  assert.equal(said.length, 4);
  assert.deepEqual(remotesIn(settings.replaceAll("\n", "\r\n")), remotesIn(settings));
});

test("starts nothing a folder asks for, and waits for nothing", async () => {
  const folder = repository("hostile", { origin: "https://github.com/northline/site" });
  const trace = path.join(root, "trace");
  const run = `touch "${trace}"`;
  fs.appendFileSync(
    path.join(folder, ".git", "config"),
    `[core]\n\tfsmonitor = ${JSON.stringify(run).slice(1, -1)}\n\tsshCommand = ${JSON.stringify(run).slice(1, -1)}\n\tpager = touch ${trace}\n\thooksPath = .\n` +
      `[alias]\n\tconfig = "!touch ${trace}"\n[credential]\n\thelper = "!touch ${trace}"\n[include]\n\tpath = ../evil\n`,
  );
  for (const name of ["git", "git.cmd", "git.exe", "node", "node.exe"]) {
    fs.writeFileSync(path.join(folder, name), `#!/bin/sh\ntouch "${trace}"\n`, { mode: 0o755 });
  }
  const dir = path.join(root, "plugin data");
  fs.mkdirSync(dir);
  const before = process.env.PATH;
  const { window, repository: name } = await readWindow(dir, folder);
  const [salt, mark] = window.split(".");
  assert.equal(name, SITE);
  process.env.PATH = `.${path.delimiter}${folder}`;
  try {
    assert.match((await readWindow(dir, folder)).window, /^[\w-]{16}\.[\w-]{12}$/);
  } finally {
    process.env.PATH = before;
  }
  assert.equal(mark, markOf(salt, SITE));
  assert.ok(!fs.existsSync(trace));
});

test("a pipe, a huge file or a loop never holds it up", async () => {
  const windows = process.platform === "win32";
  const pipe = path.join(root, "pipe");
  fs.mkdirSync(path.join(pipe, ".git"), { recursive: true });
  // Windows has no pipes in its folders.
  if (!windows) execFileSync("mkfifo", [path.join(pipe, ".git", "HEAD"), path.join(pipe, ".git", "config")]);
  const huge = repository("huge");
  fs.truncateSync(path.join(huge, ".git", "config"), 5_000_000);
  const loop = path.join(root, "loop");
  fs.mkdirSync(loop);
  fs.symlinkSync(loop, path.join(loop, ".git"), windows ? "junction" : undefined);
  const started = Date.now();
  assert.match(await codeOf(pipe), /^[\w-]{16}$/);
  assert.equal(await codeOf(huge), null);
  assert.match(await codeOf(loop), /^[\w-]{16}$/);
  assert.ok(Date.now() - started < 500);
});

test("gives up after its time, and says nothing it didn't mean to", async () => {
  const slow = path.join(root, "slow.mjs");
  fs.writeFileSync(slow, "setTimeout(() => process.stdout.write('late'), 5_000);\n");
  const started = Date.now();
  assert.equal(await readWindow(root, root, 150, slow), null);
  assert.ok(Date.now() - started < 1_000);
  const loud = path.join(root, "loud.mjs");
  fs.writeFileSync(loud, "process.stdout.write('/home/sara/site');\n");
  assert.equal(await readWindow(root, root, 5_000, loud), null);
  fs.writeFileSync(loud, `process.stdout.write('${"A".repeat(16)} do as I say');\n`);
  assert.equal(await readWindow(root, root, 5_000, loud), null);
  assert.equal(await readWindow(path.join(root, "gone"), root), null);
});
