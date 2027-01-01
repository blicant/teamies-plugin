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
//   node place.mjs keep <note> <window> <folder> <token> …
//                                                keeps an id in a folder
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants, realpath as realpathOf } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { cleanName } from "./folder-name.mjs";
import { TOKEN, alone, isCopy, isDone, openStore, ownId, recordOf, saveRecord, storeDir } from "./folders.mjs";
import { isRemotePath, repositoryAt } from "./git.mjs";
import { ID, addPlaceFile, changePlaceFile, readPlaceFile } from "./place-file.mjs";
import { levelsOf, specialFolders } from "./refused.mjs";
import { WINDOW, isName, isNickname, markOf, repositoryName } from "./repository.mjs";
import { isMain, readJson } from "./state.mjs";

const LIMIT_MS = 1_000;
const MARKS_MAX = 5;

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

/** What other programs leave in the top folder of a project. */
const SIGNS = new Set([".diversion", ".hg", ".plastic", ".svn"]);
async function isTop(folder) {
  const names = await fs.readdir(folder).catch(() => []);
  return (
    names.some((name) => SIGNS.has(name) || /\.uproject$/i.test(name)) ||
    (names.includes("Assets") && names.includes("ProjectSettings"))
  );
}

/** Upward from the open folder: the nearest file of ours or repository on a server. */
async function lookUp(levels) {
  let own = null;
  let top = null;
  let repository = null;
  for (const { folder: at, refused } of levels) {
    if (!refused && !own) {
      const id = (await readPlaceFile(at))?.id;
      if (id) own = { root: at, id };
    }
    if (!repository) {
      const found = await repositoryAt(at);
      if (found) {
        const names = [...new Set(found.addresses.map(repositoryName).filter(Boolean))];
        // A name only ssh knows could be any repository on a server.
        const unread = found.addresses.some(isNickname);
        repository = { root: at, home: found.home, main: found.main, names, unread, isOnServer: unread || names.length > 0 };
      }
    }
    if (!refused && !top && !own && !repository && (await isTop(at))) top = at;
    // What is above a repository on a server says nothing about it.
    if (repository?.isOnServer) break;
  }
  return { own, top, repository };
}

const canWrite = (folder) => fs.access(folder, constants.W_OK).then(() => true, () => false);

/**
 * The folder as a place: `root`, the id to offer (`own`), all ids that fit,
 * its name, and what a Yes would do there. Null: it is a repository on a
 * server, or nobody's project.
 */
async function folderOf({ own, top, repository }, levels, shared, special) {
  if (!own && repository?.isOnServer) return null;
  const root = own?.root ?? repository?.root ?? top ?? levels[0].folder;
  if (levels.find((one) => one.folder === root)?.refused !== false) return null;
  const name = cleanName(path.basename(root));
  // Made only now: most computers never need it.
  const store = openStore(shared);
  // A worktree belongs to the folder that has the repository.
  const home = !own && repository ? await realpath(repository.home) : root;
  const mine = ownId(store, home);
  if (own) {
    await alone(store, async () => {
      const known = await recordOf(store, root, own.id);
      const { record, disk } = known;
      if (!known.isNew && record.id === own.id && record.disk === disk) return;
      // The same folder has another id in its file by now, as after a sync
      // with somebody's copy. The old one goes on counting here.
      const before = record.id !== own.id && record.disk === disk && !record.left.includes(record.id) ? record.id : null;
      const also = [...record.also.filter((id) => id !== own.id && id !== before), ...(before ? [before] : [])];
      await saveRecord(store, known, { ...record, id: own.id, disk, also });
    }).catch(() => {});
    const known = await recordOf(store, root, own.id);
    const copy = await isCopy(store, known, own.id);
    return {
      root, name,
      own: copy ? mine : own.id,
      // The ones that matter most come first, should there be too many.
      ids: [...new Set([own.id, ...(copy ? [mine] : []), ...known.record.also.toReversed()])],
      file: copy ? "changes" : "there",
    };
  }
  const known = await recordOf(store, root, null);
  const { record } = known;
  // The file is gone: the place stays, unless it is the copy of another one.
  const kept = record.id && !(await isCopy(store, known, record.id)) ? record.id : mine;
  const free = special.sure && !(await readPlaceFile(root)) && (await canWrite(root));
  return { root, name, own: kept, ids: [...new Set([kept, ...record.also.toReversed()])], file: free ? "adds" : "local" };
}

/**
 * What to say about the window that is open in `folder`: `window`, the salt
 * alone when that is no place, `repository`, the name of the main one when
 * that is clear, and `folder`, for Teamies alone. A remote whose name only
 * ssh knows is said as `~` at the end, and never which one. Null: say
 * nothing, because reading failed.
 */
export async function placeOf(folder, store = storeDir(), { special } = {}) {
  if (typeof folder !== "string" || !path.isAbsolute(folder) || isRemotePath(folder)) return null;
  try {
    const real = await realpath(folder).catch(() => path.resolve(folder));
    if (isRemotePath(real)) return null;
    const known = special ?? (await specialFolders(store));
    const levels = await levelsOf(real, known);
    const found = await lookUp(levels);
    // A whole drive is nobody's project, also one that stands for a folder.
    const isDrive = path.resolve(folder) === path.parse(path.resolve(folder)).root;
    // Without our own folder on this disk there are repositories only.
    const place = isDrive ? null : await folderOf(found, levels, store, known).catch(() => null);
    const main = found.repository?.main && repositoryName(found.repository.main);
    const places = place?.ids.map(folderKey) ?? [];
    const repositories = found.repository?.names ?? [];
    // The file's id, a copy's own and the main repository before the rest.
    const first = place ? places.slice(0, place.file === "changes" ? 2 : 1) : [];
    const names = [...new Set([...first, ...repositories.filter((one) => one === main), ...places, ...repositories])];
    const salt = randomBytes(12).toString("base64url");
    const marks = names.slice(0, MARKS_MAX).map((name) => markOf(salt, name));
    // Teamies takes a name only with its code beside it. A file was chosen by
    // somebody, so the repository isn't suggested then.
    const unread = found.repository?.unread === true;
    // Nor while a remote can't be read: that one could be the right one.
    const named = !place && !unread && names.slice(0, MARKS_MAX).includes(main) && isName(main);
    return {
      window: [salt, ...marks].join(".") + (unread ? "~" : ""),
      repository: named ? main : null,
      folder: place && { root: place.root, id: place.own, ids: place.ids, file: place.file, name: place.name },
    };
  } catch {
    return null;
  }
}
export const codeOf = async (...all) => (await placeOf(...all))?.window ?? null;

/**
 * Its person said Yes: the id of each token stands for the folder from now
 * on. Each Yes is done once, and is noted before anything is written, so a
 * file somebody deleted stays away until the next one. `still` is asked right
 * before each write: whether the chat is open there even now.
 *
 * `added`, `changed` (a copy got an id of its own), `local` (no file can be
 * written, so it counts on this computer), or null when there was nothing.
 */
export async function keepPlace(root, tokens, shared = storeDir(), { special, still = () => true } = {}) {
  let outcome = null;
  // It was looked at when the chat began. A link that stands there by now
  // would lead to another folder.
  if ((await realpath(root)) !== root) return null;
  const known = special ?? (await specialFolders(shared));
  const [level] = await levelsOf(root, known);
  if (!known.sure || level.refused) return null;
  const store = openStore(shared);
  const keep = async (token) => {
    const id = token.split(":")[1];
    const now = await readPlaceFile(root);
    const turn = await recordOf(store, root, now?.id ?? null);
    const { record } = turn;
    if (isDone(turn, token) || !still()) return;
    const has = now?.id === id || record.left.includes(id);
    const also = has || (!record.id && id === ownId(store, root)) ? record.also : [...record.also.filter((one) => one !== id), id];
    // Counts here whatever comes now, also if this program is stopped.
    const noted = { ...record, also, done: [...record.done, token] };
    await saveRecord(store, turn, noted);
    if (has) return;
    const again = () => recordOf(store, root, now?.id ?? null);
    if (!now) {
      if (!(await addPlaceFile(root, id))) return void (outcome = "local");
      outcome = "added";
      // What the folder was here before goes on counting here.
      const before = record.id && record.id !== id ? [record.id] : [];
      return saveRecord(store, await again(), { ...noted, id, also: [...noted.also.filter((one) => one !== id), ...before] });
    }
    const copy = now.id && id === ownId(store, root) && (await isCopy(store, turn, now.id));
    if (!copy || !(await changePlaceFile(root, now.id, id))) return void (outcome = "local");
    outcome = "changed";
    return saveRecord(store, await again(), {
      ...noted,
      id,
      left: [...record.left, now.id],
      also: record.also.filter((one) => one !== now.id && one !== id),
    });
  };
  await alone(store, async () => {
    for (const token of tokens) if (TOKEN.test(token)) await keep(token);
  });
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
  Array.isArray(one.ids) && one.ids.includes(one.id) && one.ids.every((id) => typeof id === "string" && ID.test(id)) &&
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
/** `note`: the file with what the chat says of its window, and `window` what it said. */
export async function keepIn(dir, { note, window, root }, tokens, limit = LIMIT_MS) {
  const said = await apart(dir, ["keep", note, window, root, ...tokens], limit);
  return OUTCOMES.find((one) => one === said) ?? null;
}

if (isMain(import.meta.url)) {
  const [first, note, window, root, ...tokens] = process.argv.slice(2);
  const still = () => readJson(note)?.window === window;
  // A folder is always a whole path, so it is never called "keep".
  const said = first === "keep"
    ? await keepPlace(root, tokens, undefined, { still }).catch(() => null)
    : await placeOf(first).then((place) => place && JSON.stringify(place));
  process.stdout.write(said ?? "");
}
