// Windows PowerShell 5, which every Windows has, for the few things Node can't
// ask Windows itself. It is started by its full path and without a window.
import { execFile, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

import { systemFolder } from "./windows-command.mjs";

const WORDS = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
/** With the module's name PowerShell doesn't search all others for a command. */
export const FROM = "Microsoft.PowerShell.Management";

export const powershellPath = (env = process.env) =>
  path.win32.join(systemFolder(env), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
/** A newer PowerShell above us names modules that this one can't load. */
export const plainEnv = (env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !/^PSModulePath$/i.test(name)));

/** What a fixed script of ours prints. */
export function powershell(script, { signal, timeout = 8_000, cwd = os.homedir(), env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(powershellPath(env), [...WORDS, script], {
      cwd, env: plainEnv(env), timeout, signal, windowsHide: true, maxBuffer: 2 ** 22,
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
  });
}

/** The same for a script that goes on, and prints as it goes. */
export const openPowershell = (script, env = process.env) =>
  spawn(powershellPath(env), [...WORDS, script], {
    cwd: os.homedir(), env: plainEnv(env), stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
  });

/** One word of a command line, and a text in a script. */
export function quoted(word) {
  if (/"|\\$/.test(word)) throw new Error("Not a word for a command line");
  return `"${word}"`;
}
export const literal = (text) => `'${text.replace(/['‘’‚‛]/g, "$&$&")}'`;

/**
 * Starts a program that outlives this one, and gives its number. Node can't do
 * that here: what it starts also gets the output of the shell around this hook
 * when that shell is PowerShell, and Codex would wait for its end. Windows'
 * own way to open a program passes nothing on.
 */
export async function startAlone(file, words, options) {
  const script = `$ErrorActionPreference='Stop'; $p=${FROM}\\Start-Process -PassThru -WindowStyle Hidden` +
    ` -FilePath ${literal(file)} -ArgumentList ${literal(words.map(quoted).join(" "))}; "$($p.Id)"`;
  return Number(/^(\d+)\s*$/.exec(await powershell(script, options))?.[1]) || null;
}
