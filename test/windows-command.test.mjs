// How "codex" is found and started on Windows. Nothing runs here, so these
// look at Windows' paths on every system.
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandLine, findCodex, safeEnv, scriptIn, searchFolders } from "../teamies/src/windows-command.mjs";
import { literal, plainEnv, powershellPath, quoted } from "../teamies/src/windows-powershell.mjs";

const HOME = "C:\\Users\\Example Person";
const NPM = `${HOME}\\AppData\\Roaming\\npm`;
const SCRIPT = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;
const NPM_BATCH = '@ECHO off\r\n  SET "_prog=node"\r\nendLocal & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
const PNPM_BATCH = '@node  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
const project = `${HOME}\\Team notes`;
const find = (env, files, where = project) =>
  findCodex(env, where, { home: HOME, there: (file) => Object.hasOwn(files, file), read: (file) => files[file] });

test("only whole paths outside the project are searched", () => {
  const Path = [
    "C:\\Windows\\System32", ".", "", "node_modules\\.bin", "\\tools", "D:relative", `"${NPM}"`,
    project, `${project}\\node_modules\\.bin`, `${project.toUpperCase()}\\bin`, `${HOME}\\x\\..\\Team notes\\bin`,
    `${project} 2\\bin`,
  ].join(";");
  const folders = ["C:\\Windows\\System32", NPM, `${project} 2\\bin`];
  assert.deepEqual(searchFolders({ Path }, project, HOME), folders);
  const env = safeEnv({ Path, OTHER: "1" }, project, HOME);
  assert.deepEqual(env, { OTHER: "1", PATH: folders.join(";"), NoDefaultCurrentDirectoryInExePath: "1" });
});

test("a chat in the person's own folder still finds what npm put there", () => {
  for (const where of [HOME, "C:\\Users", "C:\\"]) {
    assert.deepEqual(searchFolders({ PATH: NPM }, where, HOME), [NPM]);
  }
});

test("the real program goes first, then the script behind a batch file", () => {
  const bin = "C:\\Tools\\codex\\bin";
  const env = { PATH: `${bin};${NPM}` };
  const batch = { [`${NPM}\\codex.cmd`]: NPM_BATCH, [SCRIPT]: "" };
  assert.deepEqual(find(env, { ...batch, [`${bin}\\codex.exe`]: "" }), { file: `${bin}\\codex.exe`, first: [] });
  assert.deepEqual(find(env, batch), { file: process.execPath, first: [SCRIPT] });
  assert.equal(scriptIn(PNPM_BATCH, "C:\\pnpm"), "C:\\pnpm\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js");
});

test("a codex in the project is never taken", () => {
  const files = { [`${project}\\codex.exe`]: "", [`${project}\\codex.cmd`]: "" };
  assert.equal(find({ PATH: `${project};.` }, files), null);
  const own = `${project}\\node_modules\\@openai\\codex`;
  assert.equal(find({ PATH: "", CODEX_MANAGED_PACKAGE_ROOT: own }, { [`${own}\\bin\\codex.js`]: "" }), null);
});

test("without it in the search path, Codex' own word for its place counts", () => {
  const env = { PATH: "C:\\Windows", CODEX_MANAGED_PACKAGE_ROOT: `${NPM}\\node_modules\\@openai\\codex` };
  assert.deepEqual(find(env, { [SCRIPT]: "" }), { file: process.execPath, first: [SCRIPT] });
  assert.equal(find(env, {}), null);
});

test("another batch file goes through the command prompt, with plain words only", () => {
  const batch = "C:\\Some tools\\codex.cmd";
  const found = find({ PATH: "C:\\Some tools", SystemRoot: "C:\\Windows" }, { [batch]: "@other.exe %*" });
  assert.deepEqual(found, { file: "C:\\Windows\\System32\\cmd.exe", batch });
  const line = commandLine(found, ["queue", "--message", "Teamies: call check_messages."]);
  assert.equal(line.args.at(-1), `""${batch}" "queue" "--message" "Teamies: call check_messages.""`);
  assert.equal(line.options.windowsVerbatimArguments, true);
  for (const word of ['a"b', "%PATH%", "a&b", "a|b", "a^b", "a\nb", "$(x)", ""]) {
    assert.throws(() => commandLine(found, [word]));
  }
  // The prompt would put something else in for this path.
  assert.equal(find({ PATH: "C:\\%TEMP%" }, { "C:\\%TEMP%\\codex.cmd": "@other.exe %*" }), null);
});

test("PowerShell is started by its full path", () => {
  const end = "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  assert.equal(powershellPath({ SystemRoot: "D:\\Windows" }), "D:\\Windows" + end);
  assert.equal(powershellPath({ SystemRoot: "here" }), "C:\\Windows" + end);
  assert.equal(powershellPath({}), "C:\\Windows" + end);
});

test("words for a program keep their spaces, quotes and signs", () => {
  assert.equal(quoted("C:\\First Last\\it's"), "\"C:\\First Last\\it's\"");
  assert.throws(() => quoted('a"b'));
  assert.throws(() => quoted("C:\\folder\\"));
  // PowerShell takes each of these for the end of its text.
  assert.equal(literal("it's ‘x’ ‚y‛ $(z)"), "'it''s ‘‘x’’ ‚‚y‛‛ $(z)'");
  assert.deepEqual(plainEnv({ PSModulePath: "x", A: "1" }), { A: "1" });
});
