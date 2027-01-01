// What this computer knows of folders that are places. It is one small folder
// for this user alone, which Claude Code and Codex share, so that both call
// one folder the same:
//   secret.json    32 random bytes, from which a folder's own id is made
//   folders.json   the folders with a teamies.json, or that are kept here
// An id made from the path alone could be guessed from the file, which
// others see, so the secret never leaves this computer.
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { ID, readPlaceFile } from "./place-file.mjs";
import { diskOf, pathKey } from "./refused.mjs";
import { readJson, writeJson, writeNewJson } from "./state.mjs";

const FOLDERS_MAX = 200;
/** Ids beside the one in the file. */
const ALSO_MAX = 20;
/** Each Yes that was done, so that none is done twice. */
const DONE_MAX = 50;

/** `TEAMIES_PLACES_DIR` is for tests, which leave the real one alone. */
export function storeDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.TEAMIES_PLACES_DIR) return env.TEAMIES_PLACES_DIR;
  if (platform === "win32") return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local"), "Teamies");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Teamies");
  const data = env.XDG_DATA_HOME;
  return path.join(data && path.isAbsolute(data) ? data : path.join(home, ".local", "share"), "teamies");
}

const isSecret = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

const file = (store) => path.join(store, "folders.json");

/** Two chats that open together agree on one. */
function secretOf(store) {
  const name = path.join(store, "secret.json");
  const known = readJson(name);
  if (isSecret(known)) return known;
  const made = randomBytes(32).toString("base64url");
  // The list begins with it. One that is missing later was lost.
  if (!readJson(file(store))) writeJson(file(store), { since: 0, folders: [] });
  if (writeNewJson(name, made)) return made;
  const first = readJson(name);
  if (isSecret(first)) return first;
  // A file nobody can read, after a power cut for example.
  writeJson(name, made);
  return made;
}

/** The shared folder, or the plugin's own (`dir`) while that one can't be used. */
export function openStore(shared = storeDir(), dir = process.cwd()) {
  try {
    secretOf(shared);
    return shared;
  } catch {
    return path.join(dir, "places");
  }
}

/** The id this folder has here as long as no file gives it another. */
export const ownId = (store, folder) =>
  createHmac("sha256", secretOf(store)).update(pathKey(folder)).digest("hex").slice(0, 32);

const few = (value, form, max) =>
  (Array.isArray(value) ? value : []).filter((one) => typeof one === "string" && form.test(one)).slice(-max);
/** `<the folder's id>:<the id to keep>:<when its person said so>`. */
export const TOKEN = /^[a-f0-9]{32}:[a-f0-9]{32}:\d{1,16}$/;
const timeOf = (token) => Number(token.split(":")[2]);

/**
 * `folders`, oldest first: of two with one id, the first is the original.
 * `since`: every Yes until then counts as done, also where no folder says so,
 * because the list was lost or had to forget one. So a file that somebody
 * deleted never comes back by itself.
 */
function read(store) {
  const known = readJson(file(store));
  if (!Array.isArray(known?.folders)) return { since: Date.now(), folders: [] };
  return {
    since: Number.isFinite(known.since) ? known.since : 0,
    folders: known.folders.flatMap((one) =>
      typeof one?.root === "string" && path.isAbsolute(one.root)
        ? [{
            root: one.root,
            id: ID.test(one.id) ? one.id : null,
            disk: typeof one.disk === "string" ? one.disk : null,
            also: few(one.also, ID, ALSO_MAX),
            left: few(one.left, ID, ALSO_MAX),
            done: few(one.done, TOKEN, DONE_MAX),
          }]
        : [],
    ),
  };
}

const isRoot = (root) => (one) => pathKey(one.root) === pathKey(root);

/**
 * What is known of this folder, whose file has `id` (null: none). A folder
 * that was renamed or moved keeps its turn: the old one is gone, and the disk
 * says that it is the same.
 */
export async function recordOf(store, root, id) {
  const { since, folders: all } = read(store);
  const at = all.findIndex(isRoot(root));
  const disk = await diskOf(root);
  const view = { since, all, disk };
  if (at >= 0) return { ...view, at, record: all[at], isNew: false };
  if (id && disk) {
    for (const [i, one] of all.entries()) {
      if (one.id === id && one.disk === disk && !(await diskOf(one.root)))
        return { ...view, at: i, record: { ...one, root }, isNew: true };
    }
  }
  return { ...view, at: all.length, record: { root, id, disk, also: [], left: [], done: [] }, isNew: true };
}

const isDoneIn = ({ record, since }, token) => record.done.includes(token) || timeOf(token) <= since;

/** Whether nothing is left to do, without a look at the folder itself. */
export function allDone(store, root, tokens) {
  const { since, folders } = read(store);
  const record = folders.find(isRoot(root));
  return tokens.every((token) => isDoneIn({ record: record ?? { done: [] }, since }, token));
}
export const isDone = isDoneIn;

const LOCK_OLD_MS = 10_000;
/**
 * One program at a time changes the list, and reads it anew first. False:
 * another one has it for longer than we wait, so nothing was done.
 */
export async function alone(store, work) {
  const lock = path.join(store, "folders.lock");
  for (let i = 0; ; i++) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
      const at = await fs.stat(lock).then(({ mtimeMs }) => mtimeMs, () => Date.now());
      // Left behind by a program that was stopped.
      if (Math.abs(Date.now() - at) > LOCK_OLD_MS) await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
      if (i >= 15) return false;
      await sleep(20);
    }
  }
  try {
    await work();
    return true;
  } finally {
    await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}

/** Too many: first those that are gone, then copies, and originals last. */
async function fewer(folders) {
  const order = [];
  for (const [i, one] of folders.entries()) {
    const copy = folders.slice(0, i).some((older) => one.id && older.id === one.id);
    order.push({ i, rank: !(await diskOf(one.root)) ? 0 : copy ? 1 : 2 });
  }
  order.sort((a, b) => a.rank - b.rank || a.i - b.i);
  const gone = new Set(order.slice(0, folders.length - FOLDERS_MAX).map(({ i }) => i));
  return {
    kept: folders.filter((_, i) => !gone.has(i)),
    forgotten: folders.filter((_, i) => gone.has(i)),
  };
}

/** Saves it in its turn, as read a moment ago and while `alone`. */
export async function saveRecord(store, { all, at, since }, record) {
  const next = [...all];
  next[at] = {
    ...record,
    also: record.also.slice(-ALSO_MAX),
    left: record.left.slice(-ALSO_MAX),
    done: record.done.slice(-DONE_MAX),
  };
  const { kept, forgotten } = next.length > FOLDERS_MAX ? await fewer(next) : { kept: next, forgotten: [] };
  const last = Math.max(since, ...forgotten.flatMap(({ done }) => done.map(timeOf)));
  writeJson(file(store), { since: last, folders: kept });
}

/**
 * Whether this folder is a copy: an older one on this computer has the same
 * id in its file and is still there. A second way to the same folder is not.
 */
export async function isCopy(store, { all, at, record, disk }, id) {
  if (!id || ownId(store, record.root) === id) return false;
  for (const one of all.slice(0, at)) {
    if (one.id !== id || isRoot(record.root)(one)) continue;
    const there = await readPlaceFile(one.root).catch(() => null);
    if (there?.id === id && (await diskOf(one.root)) !== disk) return true;
  }
  return false;
}
