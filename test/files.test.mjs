// What the files of this repository promise: that both apps get the same
// plugin, that the smaller one can be packed, and that nothing private or
// tied to one place is in them.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const text = (file) => fs.readFileSync(path.join(root, file), "utf8");
const json = (file) => JSON.parse(text(file));
const files = fs
  .readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
  .filter((name) => !/^(\.git|dist|node_modules)[\\/]/.test(name));

test("both apps get one plugin: name, version, license", () => {
  const claude = json("teamies/.claude-plugin/plugin.json");
  const codex = json("teamies/.codex-plugin/plugin.json");
  for (const key of ["name", "version", "license", "repository"]) {
    assert.equal(claude[key], codex[key], key);
  }
  assert.equal(claude.name, "teamies");
  assert.equal(claude.license, "Apache-2.0");
  assert.match(text("LICENSE"), /Apache License\s+Version 2\.0, January 2004/);
});

test("every program a hook or monitor names is there", () => {
  for (const file of ["hooks/hooks.json", "hooks/codex.json", "monitors/monitors.json"]) {
    const named = text(`teamies/${file}`).matchAll(/src[\\/]+(\w+\.mjs)/g);
    for (const [, name] of named) assert.ok(files.includes(path.join("teamies", "src", name)), name);
  }
});

test("Codex finds the programs on Windows, whichever shell runs the hook", () => {
  const all = Object.values(json("teamies/hooks/codex.json").hooks)
    .flatMap((groups) => groups.flatMap(({ hooks }) => hooks));
  assert.ok(all.length > 0);
  for (const { command, commandWindows } of all) {
    // PowerShell hands %NAME% on as it is. Codex itself puts the folder in for
    // ${PLUGIN_ROOT}, before a shell sees the line.
    assert.doesNotMatch(commandWindows, /%[^%]*%/);
    assert.match(commandWindows, /^node "\$\{PLUGIN_ROOT\}\\src\\[\w-]+\.mjs" codex( record)?$/);
    // The same program with the same words as everywhere else.
    assert.equal(
      commandWindows.replace("${PLUGIN_ROOT}", "$PLUGIN_ROOT").replaceAll("\\", "/"),
      command,
    );
  }
});

test("short hooks have startup time within each client's limits", () => {
  for (const file of ["hooks/hooks.json", "hooks/codex.json"]) {
    const { hooks } = json("teamies/" + file);
    for (const [event, groups] of Object.entries(hooks)) {
      for (const hook of groups.flatMap((group) => group.hooks)) {
        if (file.endsWith("codex.json") && ["Interrupt", "SessionEnd"].includes(event)) {
          assert.equal(hook.timeout, 3, event);
        } else if (/reminder|permission|helper-title/.test([hook.command, ...(hook.args ?? [])].join(" "))) {
          assert.equal(hook.timeout, 10, event);
        }
      }
    }
  }
});

test("no hook answers a permission question", () => {
  for (const file of ["hooks/hooks.json", "hooks/codex.json"]) {
    const events = Object.keys(json(`teamies/${file}`).hooks);
    const pre = json(`teamies/${file}`).hooks.PreToolUse;
    assert.equal(pre.length, 2);
    const pairing = pre[1];
    assert.equal(pairing.matcher, "^mcp__(plugin_teamies_)?teamies__connect_helper$");
    assert.equal(pairing.hooks.length, 1);
    const observer = pairing.hooks[0];
    assert.match([observer.command, ...(observer.args ?? [])].join(" "), /hook\.mjs/);
    assert.equal(observer.timeout, 10);
    assert.ok(!observer.async);
    assert.equal(pre[0].matcher, file.endsWith("hooks.json") ? "^Agent$" : "^(spawn_agent|collaborationspawn_agent)$");
    assert.equal(pre[0].hooks.length, 1);
    const hook = pre[0].hooks[0];
    assert.match([hook.command, ...(hook.args ?? [])].join(" "), /helper-title\.mjs/);
    assert.equal(hook.timeout, 10);
    if (file.endsWith("hooks.json")) assert.ok(!events.includes("PermissionRequest"));
    for (const group of json(`teamies/${file}`).hooks.PermissionRequest ?? []) {
      assert.equal(group.matcher, "^Bash$");
      for (const hook of group.hooks) {
        assert.match(hook.command, /permission\.mjs/);
        assert.equal(hook.timeout, 10);
      }
    }
  }
});

test("the app waits until a new key is noted", () => {
  // In the background it would be lost when a short chat ends right after.
  for (const file of ["hooks/hooks.json", "hooks/codex.json"]) {
    const { hooks } = json(`teamies/${file}`);
    const groups = [...hooks.PostToolUse, ...(hooks.PostToolUseFailure ?? [])];
    const found = groups.filter(({ matcher }) => new RegExp(matcher).test("mcp__teamies__connect_helper"));
    assert.ok(found.length > 0);
    for (const { hooks: [hook] } of found) assert.ok(!hook.async, file);
  }
});

test("no address of a Teamies in any file", () => {
  // Pages people may read, and names nobody owns. nodejs.org: where the setup
  // guide gets Node, so this name alone.
  const known =
    /^(\w+:\w+@)?(github\.com|agent-plugins\.org|www\.apache\.org|nodejs\.org$|127\.0\.0\.1|[\w.]*example(\.com)?|<)/;
  // Every way to write a repository's address, with made-up names.
  const examples = path.join("test", "repository-examples.json");
  for (const file of files.filter((name) => !name.endsWith(".png") && name !== examples)) {
    for (const [, host] of text(file).matchAll(/(?:https?|wss?):\/\/([^\s/"'`)$]+)/g)) {
      assert.match(host, known, `${file}: ${host}`);
    }
  }
});

const skillFiles = [
  "skills/project-status/SKILL.md",
  "skills/set-up-my-work/SKILL.md",
  "skills/teamies/SKILL.md",
];

test("the everyday skill stays short and self-contained for automatic starts", () => {
  const main = text("teamies/skills/teamies/SKILL.md");
  const words = (value) => value.trim().split(/\s+/).length;
  assert.ok(words(main) <= 800, `Teamies skill exceeds 800 words (${words(main)})`);
  for (const file of skillFiles) {
    const source = text("teamies/" + file).replaceAll("\r\n", "\n");
    assert.ok(source.startsWith(`---\nname: ${file.split("/")[1]}\ndescription: `));
  }
  const header = main.split("---")[1];
  for (const phrase of [
    "connect Teamies", "check Teamies", "my next Teamies task",
    "work through my Teamies list", "Teamies:",
  ]) assert.ok(header.includes(phrase), phrase);
  // In default mode Claude Code asks for permission just to invoke a skill
  // that declares allowed-tools, even for a read scoped to its own files.
  assert.doesNotMatch(header, /^allowed-tools:/m);
  assert.doesNotMatch(main, /\.md\)/);
  assert.ok(main.includes("otherRepository"));
  assert.ok(main.includes("next independent task"));
});

test("packs all three skills with the connector, without hooks or programs", async () => {
  const server = http.createServer((request, response) => {
    const at = `http://127.0.0.1:${server.address().port}`;
    const signIn = {
      authorization_endpoint: `${at}/authorize`,
      token_endpoint: `${at}/token`,
      registration_endpoint: `${at}/register`,
    };
    response.end(JSON.stringify(signIn));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${server.address().port}/mcp`;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "teamies pack "));
  try {
    const script = path.join(root, "scripts", "pack-openai.mjs");
    await promisify(execFile)(process.execPath, [script, address, out]);
    const packed = fs.readdirSync(path.join(out, "teamies"), { recursive: true });
    assert.deepEqual(
      packed.filter((name) => /\.\w+$|^[A-Z]+$/.test(name)).map((name) => name.replaceAll("\\", "/")).sort(),
      ["LICENSE", "NOTICE", "assets/icon.png", "mcp.json", "plugin.json", ...skillFiles],
    );
    for (const file of skillFiles) {
      assert.equal(fs.readFileSync(path.join(out, "teamies", file), "utf8"), text("teamies/" + file));
    }
    const manifest = fs.readFileSync(path.join(out, "teamies", "plugin.json"), "utf8");
    assert.doesNotMatch(manifest, /hook/);
    const mcp = JSON.parse(fs.readFileSync(path.join(out, "teamies", "mcp.json"), "utf8"));
    assert.equal(mcp.mcpServers.teamies.url, address);
    assert.equal(fs.readFileSync(path.join(out, "teamies.zip")).subarray(0, 2).toString(), "PK");
  } finally {
    server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});
