// How a program is found and started on Windows: by its full path, without a
// window that flashes up, and never one that lies in the project's folder.
//
// "codex" is a real program after the standalone installer, and a small batch
// file after npm or pnpm. That file only starts Node with codex.js, so we do
// the same: no shell reads a line of ours, and ending it ends all of it. A
// batch file of another kind goes through the command prompt, with fixed
// words and checked ids only.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { win32 } = path;
const folderOnDisk = /^(?:[a-z]:[\\/]|\\\\[^\\/])/i;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

function within(place, folder) {
  const way = win32.relative(folder.toLowerCase(), place.toLowerCase());
  return way === "" || (way !== ".." && !way.startsWith("..\\") && !win32.isAbsolute(way));
}

const systemFolder = (env) =>
  folderOnDisk.test(env.SystemRoot ?? "") ? env.SystemRoot : "C:\\Windows";
export const powershellPath = (env = process.env) =>
  win32.join(systemFolder(env), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const promptPath = (env) => win32.join(systemFolder(env), "System32", "cmd.exe");

/**
 * The folders in which Windows looks for programs, without those that depend
 * on where a program runs, and without the project's own. A chat in the
 * person's own folder, where npm puts its programs too, is no such project.
 */
export function searchFolders(env, project, home = os.homedir()) {
  const list = Object.entries(env).find(([name]) => same(name, "PATH"))?.[1] ?? "";
  const own = project && folderOnDisk.test(project) && !within(home, project) ? project : null;
  return list
    .split(";")
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter((entry) => folderOnDisk.test(entry))
    .map((entry) => win32.normalize(entry))
    .filter((entry) => !own || !within(entry, own));
}

/** The same surroundings with only those folders, for what we start. */
export function safeEnv(env, project, home) {
  const kept = Object.entries(env).filter(([name]) => !same(name, "PATH"));
  return {
    ...Object.fromEntries(kept),
    PATH: searchFolders(env, project, home).join(";"),
    // The command prompt would look in the current folder first.
    NoDefaultCurrentDirectoryInExePath: "1",
  };
}

/** An alias of the Windows store can't be opened, only seen. */
const isThere = (file) => {
  try {
    return !fs.lstatSync(file).isDirectory();
  } catch {
    return false;
  }
};
const textOf = (file) => {
  try {
    return fs.statSync(file).size < 20_000 ? fs.readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
};

/** The codex.js that the batch file of a package manager starts. */
export function scriptIn(text, folder) {
  const place = /"%(?:~dp0|dp0%)\\?([^"%]*[\\/]@openai[\\/]codex[\\/]bin[\\/]codex\.js)"/i.exec(text)?.[1];
  return place ? win32.join(folder, place) : null;
}

/** What starts Codex: a program and its first words, or null: there is none. */
export function findCodex(env = process.env, project, { home, there = isThere, read = textOf } = {}) {
  for (const folder of searchFolders(env, project, home)) {
    const program = win32.join(folder, "codex.exe");
    if (there(program)) return { file: program, first: [] };
    for (const name of ["codex.cmd", "codex.bat"]) {
      const batch = win32.join(folder, name);
      if (!there(batch)) continue;
      const script = scriptIn(read(batch), folder);
      if (script && there(script)) return { file: process.execPath, first: [script] };
      // The prompt would take these signs in a path for something else.
      if (!/[%"\r\n]/.test(batch)) return { file: promptPath(env), batch };
    }
  }
  // Codex tells its own programs where its package is.
  const own = env.CODEX_MANAGED_PACKAGE_ROOT;
  const script = own && folderOnDisk.test(own) && win32.join(own, "bin", "codex.js");
  if (script && there(script) && !(project && !within(home ?? os.homedir(), project) && within(script, project))) {
    return { file: process.execPath, first: [script] };
  }
  return null;
}

/** Words that mean the same to every shell. */
const PLAIN = /^[\w .,:-]+$/;

export function commandLine({ file, first, batch }, args) {
  if (!batch) return { file, args: [...first, ...args], options: {} };
  if (!args.every((arg) => PLAIN.test(arg))) throw new Error("Not a plain word");
  const line = [batch, ...args].map((arg) => `"${arg}"`).join(" ");
  return { file, args: ["/d", "/v:off", "/s", "/c", `"${line}"`], options: { windowsVerbatimArguments: true } };
}

/** An error with this code says for certain that there is no such command. */
export const MISSING = "CODEX_MISSING";

/** Like execFile, and it comes back in time whatever the command does. */
export function runCodex(args, { signal, timeout = 5_000, project, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const found = findCodex(env, project);
    if (!found) return reject(Object.assign(new Error("No codex command"), { code: MISSING }));
    const command = commandLine(found, args);
    const child = execFile(command.file, command.args, {
      ...command.options,
      cwd: os.homedir(),
      env: safeEnv(env, project),
      windowsHide: true,
    }, (error, stdout, stderr) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", late);
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
    const late = () => {
      child.kill();
      // What the command prompt started may hold these open for longer.
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      clearTimeout(timer);
      reject(Object.assign(new Error("Codex took too long"), { killed: true, stdout: "", stderr: "" }));
    };
    const timer = setTimeout(late, timeout);
    if (signal?.aborted) late();
    else signal?.addEventListener("abort", late, { once: true });
  });
}
