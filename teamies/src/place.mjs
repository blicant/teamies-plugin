// Where a chat is open, and what stands in for it: a random salt and, for
// each way to name the place, a part of HMAC-SHA256(salt, name). Only a server
// that knows the place can recognise it. A place is a repository on a server
// or a folder with a random id (place-file.mjs, folders.mjs).
//
// Nobody has to trust the folder: nothing in it is started, and only small
// files are read. An address, a path or a branch never leaves this computer.
// The name of a repository goes to the AI, and the id and name of a folder to
// Teamies alone, when it asks for them.
//
//   node place.mjs <folder>                      says where that is
//   node place.mjs keep <folder> <id>:<time> …   keeps an id in a folder
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants, realpath as realpathOf } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { isCopy, openStore, ownId, recordOf, saveRecord, storeDir } from "./folders.mjs";
import { isRemotePath, repositoryAt } from "./git.mjs";
import { ID, addPlaceFile, changePlaceFile, readPlaceFile } from "./place-file.mjs";
import { isRefused, specialFolders } from "./refused.mjs";
import { WINDOW, isName, isNickname, markOf, repositoryName } from "./repository.mjs";
import { isMain } from "./state.mjs";

const LIMIT_MS = 1_000;
const FOLDERS_MAX = 64;
const MARKS_MAX = 5;
const NAME_MAX = 60;

/** As Teamies compares it: no repository can be called so. */
const folderKey = (id) => `folder:${id}`;

const bySystem = promisify(realpathOf.native);
const byNode = promisify(realpathOf);
/**
 * One path for one folder, however it is reached: through a link, a short
 * name such as SARAS~1, or other letters. Windows turns a network drive into
 * the name of the other computer, which we leave alone, so there it stays as
 * the drive.
 */
async function realpath(folder) {
  const real = await bySystem(folder);
  return isRemotePath(real) ? byNode(folder) : real;
}

/** One line, without control, invisible or direction-changing characters. */
export function cleanName(raw) {
  const line = raw.normalize("NFC").replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  return [...line].slice(0, NAME_MAX).join("").trim() || "Folder";
}

/** What other programs leave in the top folder of a project. */
const SIGNS = new Set([".diversion", ".hg", ".plastic", ".svn"]);
async function isTop(folder) {
  const names = await fs.readdir(folder).catch(() => []);
  return (
    names.some((name) => SIGNS.has(name) || /\.uproject$/i.test(name)) ||
    (names.includes("Assets") && names.includes("ProjectSettings"))
  );
}

/** Upward from `folder`: the nearest file of ours or repository on a server. */
async function lookUp(folder, refuses) {
  let own = null;
  let top = null;
  let repository = null;
  let at = folder;
  for (let i = 0; i < FOLDERS_MAX; i++) {
    const allowed = !refuses(at);
    if (allowed && !own && (!repository || repository.names.length === 0)) {
      const id = (await readPlaceFile(at))?.id;
      if (id) own = { root: at, id };
    }
    if (!repository) {
      const found = await repositoryAt(at);
      // A name only ssh knows could be any of the places.
      if (found?.addresses.some(isNickname)) return null;
      if (found) {
        const names = [...new Set(found.addresses.map(repositoryName).filter(Boolean))];
        repository = { root: at, git: found.git, main: found.main, names };
      }
    }
    if (allowed && !top && !own && !repository && (await isTop(at))) top = at;
    const above = path.dirname(at);
    // What is above a repository on a server says nothing about it.
    if (above === at || repository?.names.length) break;
    at = above;
  }
  return { own, top, repository };
}

const canWrite = (folder) => fs.access(folder, constants.W_OK).then(() => true, () => false);

/**
 * The folder as a place: `root`, the id to offer (`own`), all ids that fit,
 * its name, and what a Yes would do there. Null: it is a repository on a
 * server, or nobody's project.
 */
async function folderOf(found, folder, shared, special) {
  const { own, top, repository } = found;
  if (!own && repository?.names.length) return null;
  const root = own?.root ?? repository?.root ?? top ?? folder;
  if (isRefused(root, special)) return null;
  // A worktree belongs to the folder that has the repository.
  const main = repository && path.basename(repository.git) === ".git"
    ? await realpath(path.dirname(repository.git)) : root;
  const name = cleanName(path.basename(root));
  // Made only now: most computers never need it.
  const store = openStore(shared);
  const mine = ownId(store, own ? root : main);
  const known = await recordOf(store, root, own?.id ?? null);
  const { record } = known;
  if (own) {
    const copy = await isCopy(store, known, own.id);
    if (known.isNew || record.id !== own.id) saveRecord(store, known, { ...record, id: own.id });
    return {
      root, name,
      own: copy ? mine : own.id,
      ids: [own.id, ...record.also, ...(copy ? [mine] : [])],
      file: copy ? "changes" : "there",
    };
  }
  // The file is gone: the place stays, unless it is the copy of another one.
  const kept = record.id && !(await isCopy(store, known, record.id)) ? record.id : mine;
  const free = special.sure && !(await readPlaceFile(root)) && (await canWrite(root));
  return { root, name, own: kept, ids: [kept, ...record.also], file: free ? "adds" : "local" };
}

/**
 * What to say about the window that is open in `folder`: `window`, the salt
 * alone when that is no place, `repository`, the name of the main one when
 * that is clear, and `folder`, for Teamies alone. Null: say nothing, because
 * reading failed or a remote has a name only ssh or git knows.
 */
export async function placeOf(folder, store = storeDir(), { special } = {}) {
  if (typeof folder !== "string" || !path.isAbsolute(folder) || isRemotePath(folder)) return null;
  try {
    const real = await realpath(folder).catch(() => path.resolve(folder));
    if (isRemotePath(real)) return null;
    const known = special ?? (await specialFolders(store));
    const found = await lookUp(real, (one) => isRefused(one, known));
    if (!found) return null;
    // A whole drive is nobody's project, also one that stands for a folder.
    const isDrive = path.resolve(folder) === path.parse(path.resolve(folder)).root;
    // Without our own folder on this disk there are repositories only.
    const place = isDrive ? null : await folderOf(found, real, store, known).catch(() => null);
    const names = [...(place?.ids.map(folderKey) ?? []), ...(found.repository?.names ?? [])];
    const salt = randomBytes(12).toString("base64url");
    const marks = [...new Set(names)].slice(0, MARKS_MAX).map((name) => markOf(salt, name));
    const main = found.repository?.main && repositoryName(found.repository.main);
    // Teamies takes a name only with its code beside it. A file was chosen by
    // somebody, so the repository isn't suggested then.
    const named = !place && found.repository?.names.slice(0, MARKS_MAX).includes(main) && isName(main);
    return {
      window: [salt, ...marks].join("."),
      repository: named ? main : null,
      folder: place && { root: place.root, id: place.own, file: place.file, name: place.name },
    };
  } catch {
    return null;
  }
}
export const codeOf = async (...all) => (await placeOf(...all))?.window ?? null;

/**
 * Its person said Yes: this id stands for the folder from now on. Each Yes
 * (`time`) is done once, so a file somebody deleted stays away until the next.
 * `added`, `changed` (a copy got an id of its own), `local` (no file can be
 * written, so it counts on this computer), or null when there was nothing.
 */
export async function keepPlace(root, tokens, shared = storeDir(), { special } = {}) {
  let outcome = null;
  // It was looked at when the chat began. A link that stands there by now
  // would lead to another folder.
  if ((await realpath(root)) !== root) return null;
  const known = special ?? (await specialFolders(shared));
  const store = openStore(shared);
  for (const token of tokens) {
    const id = token.split(":")[0];
    const now = await readPlaceFile(root);
    const turn = await recordOf(store, root, now?.id ?? null);
    const { record } = turn;
    if (record.done.includes(token)) continue;
    const next = { ...record, done: [...record.done, token].slice(-20) };
    const here = () => {
      next.also = [...new Set([...record.also, id])].slice(-20);
      outcome = "local";
    };
    if (now?.id === id || record.left.includes(id)) {
      // There already, or the copy's old one, which it has given up.
    } else if (!known.sure || isRefused(root, known)) continue;
    else if (!now) {
      if (await addPlaceFile(root, id)) {
        outcome = "added";
        // What the folder was here before goes on counting here.
        if (record.id && record.id !== id) next.also = [...new Set([...record.also, record.id])];
        next.id = id;
      } else here();
    } else if (now.id && id === ownId(store, root) && (await isCopy(store, turn, now.id))) {
      if (await changePlaceFile(root, now.id, id)) {
        outcome = "changed";
        next.left = [...record.left, now.id].slice(-20);
        next.also = record.also.filter((one) => one !== now.id);
        next.id = id;
      } else here();
    } else here();
    saveRecord(store, turn, next);
  }
  return outcome;
}

/** What a program of ours said, or null for anything else. */
function parsed(text) {
  let said;
  try {
    said = JSON.parse(text);
  } catch {
    return null;
  }
  const { window, repository = null, folder = null } = said ?? {};
  if (typeof window !== "string" || !WINDOW.test(window)) return null;
  if (repository !== null && !isName(repository)) return null;
  return { window, repository, folder: isFolder(folder) ? folder : null };
}
const FILES = ["adds", "changes", "there", "local"];
/** Also for what was kept of it on this computer. */
export const isFolder = (one) =>
  typeof one?.root === "string" && path.isAbsolute(one.root) && typeof one.id === "string" && ID.test(one.id) &&
  FILES.includes(one.file) && typeof one.name === "string" && one.name === cleanName(one.name);

/**
 * Runs this file as a program of its own, with a limit that holds: a disk
 * that hangs would keep the caller from ending, so it is left behind. It runs
 * in the plugin's own folder, never in the project's.
 */
function apart(dir, args, limit, program = fileURLToPath(import.meta.url)) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [program, ...args], {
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
    child.on("close", () => done(text));
  });
}

export const readWindow = async (dir, folder, limit = LIMIT_MS, program = undefined) =>
  parsed(await apart(dir, [String(folder)], limit, program));

const OUTCOMES = ["added", "changed", "local"];
export async function keepIn(dir, root, tokens, limit = LIMIT_MS) {
  const said = await apart(dir, ["keep", root, ...tokens], limit);
  return OUTCOMES.find((one) => one === said) ?? null;
}

if (isMain(import.meta.url)) {
  const [first, root, ...tokens] = process.argv.slice(2);
  // A folder is always a whole path, so it is never called "keep".
  const said = first === "keep"
    ? await keepPlace(root, tokens).catch(() => null)
    : await placeOf(first).then((place) => place && JSON.stringify(place));
  process.stdout.write(said ?? "");
}
