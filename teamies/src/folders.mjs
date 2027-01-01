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

import { ID, readPlaceFile } from "./place-file.mjs";
import { pathKey } from "./refused.mjs";
import { readJson, writeJson, writeNewJson } from "./state.mjs";

const FOLDERS_MAX = 200;
/** What was done already, and ids beside the one in the file. */
const FEW = 20;

/** `TEAMIES_PLACES_DIR` is for tests, which leave the real one alone. */
export function storeDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.TEAMIES_PLACES_DIR) return env.TEAMIES_PLACES_DIR;
  if (platform === "win32") return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local"), "Teamies");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Teamies");
  const data = env.XDG_DATA_HOME;
  return path.join(data && path.isAbsolute(data) ? data : path.join(home, ".local", "share"), "teamies");
}

const isSecret = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Two chats that open together agree on one. */
function secretOf(store) {
  const file = path.join(store, "secret.json");
  const known = readJson(file);
  if (isSecret(known)) return known;
  const made = randomBytes(32).toString("base64url");
  if (writeNewJson(file, made)) return made;
  const first = readJson(file);
  if (isSecret(first)) return first;
  // A file nobody can read, after a power cut for example.
  writeJson(file, made);
  return made;
}

/**
 * The shared folder, or the plugin's own while that one can't be used. Our
 * programs run in the plugin's own.
 */
export function openStore(shared = storeDir()) {
  try {
    secretOf(shared);
    return shared;
  } catch {
    return path.join(process.cwd(), "places");
  }
}

/** The id this folder has here as long as no file gives it another. */
export const ownId = (store, folder) =>
  createHmac("sha256", secretOf(store)).update(pathKey(folder)).digest("hex").slice(0, 32);

const ids = (value) => (Array.isArray(value) ? value.filter((id) => ID.test(id)).slice(-FEW) : []);
const file = (store) => path.join(store, "folders.json");

/** Oldest first: of two folders with one id, the first is the original. */
function records(store) {
  const known = readJson(file(store));
  return (Array.isArray(known) ? known : []).flatMap((one) =>
    typeof one?.root === "string" && path.isAbsolute(one.root)
      ? [{
          root: one.root,
          id: ID.test(one.id) ? one.id : null,
          disk: typeof one.disk === "string" ? one.disk : null,
          also: ids(one.also),
          left: ids(one.left),
          done: Array.isArray(one.done) ? one.done.filter((token) => typeof token === "string").slice(-FEW) : [],
        }]
      : [],
  );
}

const diskOf = async (folder) => {
  const found = await fs.stat(folder, { bigint: true }).catch(() => null);
  return found?.ino ? `${found.dev}:${found.ino}` : null;
};

const isRoot = (root) => (one) => pathKey(one.root) === pathKey(root);

/**
 * What is known of this folder, whose file has `id` (null: none). A folder
 * that was renamed or moved keeps its turn: the old one is gone, and the disk
 * says that it is the same.
 */
export async function recordOf(store, root, id) {
  const all = records(store);
  const at = all.findIndex(isRoot(root));
  const disk = await diskOf(root);
  const fresh = { root, id, disk, also: [], left: [], done: [] };
  if (at >= 0) return { all, at, record: all[at], isNew: false };
  if (id && disk) {
    for (const [i, one] of all.entries()) {
      if (one.id === id && one.disk === disk && !(await diskOf(one.root)))
        return { all, at: i, record: { ...one, root }, isNew: true };
    }
  }
  return { all, at: all.length, record: fresh, isNew: true };
}

/** Saves it in its turn: a folder keeps its place among the others. */
export function saveRecord(store, { all, at }, record) {
  const next = [...all];
  next[at] = record;
  writeJson(file(store), next.slice(-FOLDERS_MAX));
}

/**
 * Whether this folder is a copy: an older one on this computer has the same
 * id in its file and is still there. A second way to the same folder is not.
 */
export async function isCopy(store, { all, at, record }, id) {
  if (!id || ownId(store, record.root) === id) return false;
  const here = await diskOf(record.root);
  for (const one of all.slice(0, at)) {
    if (one.id !== id || isRoot(record.root)(one)) continue;
    const there = await readPlaceFile(one.root).catch(() => null);
    if (there?.id === id && (await diskOf(one.root)) !== here) return true;
  }
  return false;
}
