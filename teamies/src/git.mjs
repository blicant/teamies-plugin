// What git keeps of a folder's repository, without git: this only reads its
// small text files, so nothing in a project (a hook, a setting, a file called
// git) can run.
import fs from "node:fs/promises";
import path from "node:path";

/** Far more than a settings file of git, and little enough to read at once. */
const FILE_MAX = 1_000_000;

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
export const isRemotePath = (place) => /^[\\/]{2}/.test(place);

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

const real = (file) => fs.realpath(file).catch(() => null);

/**
 * The folder that has the repository, for a worktree of it, else `folder`.
 * Only if git's own note in the repository names this very folder: a `.git`
 * that somebody brings could point to any folder here, and would then pass
 * for it.
 */
async function homeOf(folder, git, top) {
  if (git === top || path.basename(top) !== ".git") return folder;
  const back = (await read(path.join(git, "gitdir")))?.trim();
  if (!back || isRemotePath(back)) return folder;
  const [named, own] = await Promise.all([real(path.resolve(git, back)), real(path.join(folder, ".git"))]);
  return named && named === own ? path.dirname(top) : folder;
}

/**
 * What git's settings say of the repository whose top is `folder`: all
 * addresses, the main one, and the folder its worktrees belong to. Null: no
 * repository has its top here.
 */
export async function repositoryAt(folder) {
  const git = await gitFolder(folder);
  if (!git) return null;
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
  return { addresses, main: remotes.get(main)?.[0] ?? null, home: await homeOf(folder, git, top) };
}
