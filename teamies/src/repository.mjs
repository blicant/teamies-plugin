// Which repository a chat's window is open in, said so that only a server
// that knows the repository can recognise it: a random salt and, for each
// git remote, a part of HMAC-SHA256(salt, host/owner/name). And the name of
// one of them, which the AI passes on, so that a person can read it.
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

/** The only forms in which any of this is ever said. */
export const WINDOW = /^[\w-]{16}(?:\.[\w-]{12}){0,5}$/;
/** host/owner/name in plain characters: the AI reads it, and then a person. */
const NAME =
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:\/(?!\.{1,2}(?:\/|$))[a-z0-9_.][a-z0-9_.-]*){2,}$/;
export const isName = (text) => typeof text === "string" && text.length <= 190 && NAME.test(text);

const URL_FORM =
  /^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:[^/]*@)?([^/:@]+)(?::\d*)?\/(.+)$/i;
/** `git@host:owner/name`. One letter before the colon is a Windows drive. */
const SSH_FORM = /^(?:[^/@:\s]+@)?([^/@:\s]{2,}):(?!:|\/\/)(.+)$/;

/** The same place under another name. */
const HOSTS = {
  "www.github.com": "github.com",
  "ssh.github.com": "github.com",
  "www.gitlab.com": "gitlab.com",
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

/** Always owner/name: what follows is one of its pages. */
const TWO_PARTS = new Set(["github.com", "bitbucket.org"]);
/** The first part of pages that belong to nobody: the servers keep them. */
const NO_OWNER = new Map([
  ["github.com", new Set([
    "about", "apps", "codespaces", "collections", "enterprise", "explore", "features", "issues", "login",
    "marketplace", "notifications", "organizations", "orgs", "pricing", "pulls", "search", "settings",
    "sponsors", "stars", "topics", "trending", "users",
  ])],
  ["gitlab.com", new Set([
    "-", "admin", "api", "dashboard", "explore", "groups", "help", "profile", "projects", "search", "users",
  ])],
]);
/** Older GitLab links have no /-/ before these, and no project is called so. */
const GITLAB_PAGES = new Set(["blame", "blob", "commits", "issues", "merge_requests", "raw", "tree", "wikis"]);

/** Who can own something on GitHub; a managed account has an underscore. */
const GITHUB_OWNER = /^[a-z0-9_-]+$/;

/** Without the page a web link shows, or null: no repository's link. */
function withoutPage(host, names) {
  if (host === "github.com" && !GITHUB_OWNER.test(names[0])) return null;
  if (NO_OWNER.get(host)?.has(names[0])) return null;
  if (TWO_PARTS.has(host)) return names.length < 2 ? null : names.slice(0, 2);
  const old = host === "gitlab.com" ? names.findIndex((name, i) => i >= 2 && GITLAB_PAGES.has(name)) : -1;
  const ends = [names.indexOf("-"), old].filter((at) => at > 0);
  const own = ends.length ? names.slice(0, Math.min(...ends)) : names;
  return host === "gitlab.com" && own.length < 2 ? null : own;
}

/**
 * One way to write a repository: host/owner/name in lower case, without .git,
 * port, page or sign-in details. Null: none on a server, such as a folder. Teamies
 * has the same rules; test/repository-examples.json is the same there.
 */
export function repositoryName(address) {
  const { host, place } = parts(address) ?? {};
  if (!host || !HOST.test(host) || !isPublicHost(host)) return null;
  const written = place
    .toLowerCase()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  if (host === "dev.azure.com") {
    if (written[0] === "v3") written.shift();
    if (written.at(-2) === "_git") written.splice(-2, 1);
  }
  const names = withoutPage(host, written);
  if (!names?.length) return null;
  names.push(names.pop().replace(/\.git$/, ""));
  if (!names.every((name) => PART.test(name))) return null;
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

/** Each value of this key in git's settings, with its section's name, in order. */
function valuesIn(settings, kind, key) {
  const found = [];
  const wanted = new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, "i");
  let name = null;
  // A line that ends with a backslash goes on in the next one.
  const lines = settings.replace(/\r\n/g, "\n").replace(/\\\n/g, "").split("\n");
  for (const line of lines) {
    let rest = line;
    const section = /^\s*\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (section) {
      name = section[1].toLowerCase() === kind ? (section[2] ?? null) : null;
      rest = line.slice(section[0].length);
    }
    const value = name !== null && wanted.exec(rest)?.[1];
    if (value) found.push([name, plain(value)]);
  }
  return found;
}

/** The addresses of the remotes in git's settings, by remote, in order. */
export function remotesIn(settings) {
  const remotes = new Map();
  for (const [name, address] of valuesIn(settings, "remote", "url")) {
    remotes.set(name, [...(remotes.get(name) ?? []), address]);
  }
  return remotes;
}

/**
 * The remote this folder's work goes with: the upstream of the branch in
 * `head`, else origin. Null: that isn't clear, so nothing is suggested.
 */
export function mainRemote(settings, head, remotes) {
  const branch = /^ref: refs\/heads\/(.+?)\s*$/.exec(head ?? "")?.[1];
  const upstream = valuesIn(settings, "branch", "remote")
    .filter(([name]) => branch && name.replace(/\\(.)/g, "$1") === branch)
    .at(-1)?.[1];
  // A dot is a branch of this same folder.
  const name = upstream && upstream !== "." ? upstream : "origin";
  return remotes.has(name) ? name : null;
}

const NO_REPOSITORY = { addresses: [], main: null };

/** What git's settings say of a folder: all addresses, and the main one. */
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
      // A worktree has a branch of its own.
      const main = mainRemote(settings, await read(path.join(git, "HEAD")), remotes);
      // The ones that matter most come first, should there be too many.
      const first = [main, "origin", "upstream"].filter((name) => remotes.has(name));
      const addresses = [...new Set([...first, ...remotes.keys()])].flatMap((name) => remotes.get(name));
      return { addresses, main: remotes.get(main)?.[0] ?? null };
    }
    const above = path.dirname(at);
    if (above === at) return NO_REPOSITORY;
    at = above;
  }
  return NO_REPOSITORY;
}

/** What the salt and one repository make: the same in Teamies. */
export const markOf = (salt, name) =>
  createHmac("sha256", salt).update(name).digest("base64url").slice(0, 12);

/**
 * What to say about the window that is open in `folder`: `window`, the salt
 * alone when there is no repository, and `repository`, the name of the main
 * one when that is clear. Null: say nothing, because reading failed or a
 * remote has a name only ssh or git knows.
 */
export async function placeOf(folder) {
  if (typeof folder !== "string" || !path.isAbsolute(folder) || isRemotePath(folder)) return null;
  try {
    const { addresses, main } = await addressesOf(folder);
    if (addresses.some(isNickname)) return null;
    const names = [...new Set(addresses.map(repositoryName).filter(Boolean))].slice(0, REMOTES_MAX);
    const salt = randomBytes(12).toString("base64url");
    const window = [salt, ...names.map((name) => markOf(salt, name))].join(".");
    const name = main && repositoryName(main);
    // Teamies takes a name only with its code beside it.
    return { window, repository: names.includes(name) && isName(name) ? name : null };
  } catch {
    return null;
  }
}
export const codeOf = async (folder) => (await placeOf(folder))?.window ?? null;

/** What a program of ours said, or null for anything else. */
function parsed(text) {
  const [window, repository, ...more] = text.split(" ");
  if (!WINDOW.test(window) || more.length) return null;
  if (repository !== undefined && !isName(repository)) return null;
  return { window, repository: repository ?? null };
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
    child.on("close", () => done(parsed(text)));
  });
}

if (isMain(import.meta.url)) {
  const place = await placeOf(process.argv[2]);
  process.stdout.write(place ? [place.window, place.repository].filter(Boolean).join(" ") : "");
}
