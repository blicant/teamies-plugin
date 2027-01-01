// Which repository a chat's window is open in, said so that only a server
// that knows the repository can recognise it: a random salt and, for each
// git remote, a part of HMAC-SHA256(salt, host/owner/name).
//
// Nobody has to trust the folder. Not even git is started there: this only
// reads the small text files git keeps, so nothing in the project (a hook, a
// setting, a file called git) can run. An address, a path, a folder
// name or a branch never leaves this file.
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isMain } from "./state.mjs";

/** The only form in which any of this is ever said. */
export const WINDOW = /^[\w-]{16}(?:\.[\w-]{12}){0,5}$/;

const URL_FORM =
  /^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:[^/]*@)?([^/:@]+)(?::\d*)?\/(.+)$/i;
/** `git@host:owner/name`. One letter before the colon is a Windows drive. */
const SSH_FORM = /^(?:[^/@:\s]+@)?([^/@:\s]{2,}):(?!:|\/\/)(.+)$/;

/** The same place under another name. */
const HOSTS = {
  "www.github.com": "github.com",
  "ssh.github.com": "github.com",
  "altssh.gitlab.com": "gitlab.com",
  "altssh.bitbucket.org": "bitbucket.org",
  "ssh.dev.azure.com": "dev.azure.com",
};
const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const PART = /^(?!\.{1,2}$)[^\s\\:@]+$/;
const isPublicHost = (host) =>
  /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
  /\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host);

const parts = (address) => {
  const text = address.trim();
  const [, host, place] = URL_FORM.exec(text) ?? SSH_FORM.exec(text) ?? [];
  const name = host?.toLowerCase();
  return name ? { host: Object.hasOwn(HOSTS, name) ? HOSTS[name] : name, place } : null;
};

/**
 * One way to write a repository: host/owner/name in lower case, without .git,
 * port or sign-in details. Null: none on a server, such as a folder. Teamies
 * has the same rules; test/repository-examples.json is the same there.
 */
export function repositoryName(address) {
  const { host, place } = parts(address) ?? {};
  if (!host || !HOST.test(host) || !isPublicHost(host)) return null;
  const names = place
    .toLowerCase()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .split("/")
    .filter(Boolean);
  if (host === "dev.azure.com") {
    if (names[0] === "v3") names.shift();
    if (names.at(-2) === "_git") names.splice(-2, 1);
  }
  if (names.length === 0 || !names.every((name) => PART.test(name))) return null;
  return [host, ...names].join("/");
}

/**
 * A name from the person's own ssh or git settings ("github.com-work", "gh:").
 * Only those programs know which server it is, so nothing can be said.
 */
export function isNickname(address) {
  const host = parts(address)?.host;
  return Boolean(host) && HOST.test(host) && !isPublicHost(host);
}

const LIMIT_MS = 1_000;
/** Far more than a settings file of git, and little enough to read at once. */
const FILE_MAX = 1_000_000;
const FOLDERS_MAX = 64;
const REMOTES_MAX = 5;

/** The file's text; null when it isn't there. Anything else is an error. */
async function read(file) {
  let found;
  try {
    found = await fs.stat(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
  // Not a pipe or a device that would never end.
  if (!found.isFile()) return null;
  if (found.size > FILE_MAX) throw new Error("too large");
  return fs.readFile(file, "utf8");
}

/** A name on another computer would sign this one in there, on Windows. */
const isRemotePath = (place) => /^[\\/]{2}/.test(place);

async function resolveIn(folder, place) {
  if (!place || isRemotePath(place)) throw new Error("not here");
  return path.resolve(folder, place);
}

/** Git's folder for `folder` itself, if it is the top of a repository. */
async function gitFolder(folder) {
  const own = path.join(folder, ".git");
  if (await read(path.join(own, "HEAD"))) return own;
  // A worktree, a submodule or a folder that keeps it elsewhere.
  const text = await read(own);
  const place = /^gitdir: (.+?)\s*$/.exec(text ?? "")?.[1];
  if (!place) return null;
  return resolveIn(folder, place);
}

/** A value of git's settings, without quotes, escapes and a comment. */
function plain(raw) {
  let text = "";
  let end = 0;
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const at = raw[i];
    if (at === "\\") {
      const next = raw[++i];
      text += { n: "\n", t: "\t", b: "\b" }[next] ?? next ?? "";
      end = text.length;
    } else if (at === '"') {
      quoted = !quoted;
      end = text.length;
    } else if (!quoted && (at === "#" || at === ";")) break;
    else {
      text += at;
      if (quoted || !/\s/.test(at)) end = text.length;
    }
  }
  return text.slice(0, end);
}

/** The addresses of the remotes in git's settings, by remote, in order. */
export function remotesIn(settings) {
  const remotes = new Map();
  let remote = null;
  // A line that ends with a backslash goes on in the next one.
  const lines = settings.replace(/\r\n/g, "\n").replace(/\\\n/g, "").split("\n");
  for (const line of lines) {
    let rest = line;
    const section = /^\s*\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (section) {
      const [all, kind, name] = section;
      remote = kind.toLowerCase() === "remote" && name !== undefined ? name : null;
      rest = line.slice(all.length);
    }
    const value = remote !== null && /^\s*url\s*=\s*(.*)$/i.exec(rest)?.[1];
    if (value) remotes.set(remote, [...(remotes.get(remote) ?? []), plain(value)]);
  }
  return remotes;
}

/** The addresses of a folder's remotes; none for a folder without git. */
async function addressesOf(folder) {
  let at = path.resolve(folder);
  for (let i = 0; i < FOLDERS_MAX; i++) {
    const git = await gitFolder(at);
    if (git) {
      const shared = (await read(path.join(git, "commondir")))?.trim();
      const top = shared ? await resolveIn(git, shared) : git;
      const settings = await read(path.join(top, "config"));
      if (settings === null) throw new Error("no settings");
      const remotes = remotesIn(settings);
      // They may be in a file these settings name, which we don't follow.
      if (!remotes.size && /^\s*\[\s*include/im.test(settings)) throw new Error("elsewhere");
      // The two that matter most come first, should there be too many.
      const first = ["origin", "upstream"].filter((name) => remotes.has(name));
      return [...new Set([...first, ...remotes.keys()])].flatMap((name) => remotes.get(name));
    }
    const above = path.dirname(at);
    if (above === at) return [];
    at = above;
  }
  return [];
}

/** What the salt and one repository make: the same in Teamies. */
export const markOf = (salt, name) =>
  createHmac("sha256", salt).update(name).digest("base64url").slice(0, 12);

/**
 * What to say about the window that is open in `folder`; the salt alone when
 * there is no repository. Null: say nothing, because reading failed or a
 * remote has a name only ssh or git knows.
 */
export async function codeOf(folder) {
  if (typeof folder !== "string" || !path.isAbsolute(folder) || isRemotePath(folder)) return null;
  try {
    const addresses = await addressesOf(folder);
    if (addresses.some(isNickname)) return null;
    const names = new Set(addresses.map(repositoryName).filter(Boolean));
    const salt = randomBytes(12).toString("base64url");
    return [salt, ...[...names].slice(0, REMOTES_MAX).map((name) => markOf(salt, name))].join(".");
  } catch {
    return null;
  }
}

/**
 * The same with a limit that holds: a disk that hangs would keep this whole
 * program from ending, so a second one of ours reads, and is left behind. It
 * runs in the plugin's own folder, never in the project's.
 */
export function readWindow(dir, folder, limit = LIMIT_MS, program = fileURLToPath(import.meta.url)) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [program, String(folder)], {
      cwd: dir,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let text = "";
    const done = (value) => {
      clearTimeout(timer);
      child.stdout.destroy();
      child.unref();
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(null);
    }, limit);
    child.stdout.on("data", (part) => (text += part));
    child.on("error", () => done(null));
    child.on("close", () => done(WINDOW.test(text) ? text : null));
  });
}

if (isMain(import.meta.url)) {
  process.stdout.write((await codeOf(process.argv[2])) ?? "");
}
