import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const file = (app) => `teamies/.${app}-plugin/plugin.json`;
function version(text) {
  const { version } = JSON.parse(text);
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return version;
}

const current = version(readFileSync(file("claude"), "utf8"));
assert.equal(current, version(readFileSync(file("codex"), "utf8")));
const base = process.argv[2];
assert.match(base, /^[\da-f]{40}$/);
if (!/^0+$/.test(base)) {
  const ancestor = git("merge-base", base, "HEAD").trim();
  if (git("diff", "--name-only", ancestor, "--", "teamies/").trim()) {
    const previous = version(git("show", ancestor + ":" + file("claude")));
    const a = current.split(".").map(BigInt);
    const b = previous.split(".").map(BigInt);
    const change = a.findIndex((n, i) => n !== b[i]);
    assert.ok(change >= 0 && a[change] > b[change], "Bump both plugin versions");
    const newest = readFileSync("CHANGELOG.md", "utf8")
      .split("\n")
      .find((line) => line.startsWith("## "));
    assert.equal(newest, "## " + current, "Put the new version first in CHANGELOG.md");
  }
}
