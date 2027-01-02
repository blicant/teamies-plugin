// What the plugin keeps on this computer, all in its own data folder:
//   key.json          the key of this computer and the address it is for
//   pause.json        until when no report is sent (see report.mjs)
//   chats/<chat>/     one folder for each open chat (see report.mjs)
//   apps/<pid>.json   which chat an open app window started with
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { patiently, remove } from "./files.mjs";

/**
 * A key that works is kept: Teamies counts each one as a computer. It ends a
 * year after it was made, whatever happens, so a new one is made a week before.
 */
const KEY_DAYS = 358;
const DAY = 24 * 60 * 60_000;
/** After Teamies refused the key, chats leave it alone for this long. */
const REFUSED_MS = 60 * 60_000;

export const fingerprintOf = (key) =>
  createHash("sha256").update(key).digest("hex");

export function readJson(file) {
  try {
    return JSON.parse(patiently(() => fs.readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

function writePart(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const part = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  fs.writeFileSync(part, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  return part;
}

/** Writes a whole file or nothing, readable only for this user. */
export function writeJson(file, value) {
  const part = writePart(file, value);
  try {
    patiently(() => fs.renameSync(part, file));
  } catch (error) {
    remove(part);
    throw error;
  }
}

/** The same, only if there is none yet. False: somebody else was first. */
export function writeNewJson(file, value) {
  const part = writePart(file, value);
  try {
    patiently(() => fs.linkSync(part, file));
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    // A disk without links.
    try {
      fs.copyFileSync(part, file, fs.constants.COPYFILE_EXCL);
      return true;
    } catch (fallback) {
      if (fallback?.code === "EEXIST") return false;
      throw fallback;
    }
  } finally {
    remove(part);
  }
}

/**
 * Where Teamies answers, from the connector's address: https, or http on
 * this computer only, so that the key never travels in the open. Null when
 * it isn't a usable address.
 */
export function originOf(address) {
  try {
    const url = new URL(String(address ?? "").trim());
    const here = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    const safe = url.protocol === "https:" || (url.protocol === "http:" && here);
    return safe && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

const keyFile = (dir) => path.join(dir, "key.json");
export const readKey = (dir) => readJson(keyFile(dir));

/**
 * The key for this address. It is made here, on this computer, and is sent to
 * that address alone: another address gets another key.
 */
export function keyFor(dir, origin, now = Date.now()) {
  const known = readKey(dir);
  if (known?.origin === origin && now - known.madeAt < KEY_DAYS * DAY) {
    return known;
  }
  if (known) dropKey(dir, known.key);
  const made = {
    origin,
    key: `tmc_hk_${randomBytes(32).toString("base64url")}`,
    madeAt: now,
    connected: false,
  };
  // Two chats that open together agree on one key.
  if (writeNewJson(keyFile(dir), made)) return made;
  const first = readKey(dir);
  if (first) return first;
  // A file nobody can read, after a power cut for example. Left there, every
  // chat would offer a key that isn't kept.
  writeJson(keyFile(dir), made);
  return made;
}

const changeKey = (dir, key, change) => {
  const known = readKey(dir);
  if (known?.key === key) writeJson(keyFile(dir), { ...known, ...change });
};

/** Teamies knows this key now. */
export const keyConnected = (dir, key) =>
  changeKey(dir, key, { connected: true, refusedAt: 0, told: false });

/**
 * Teamies didn't take the key this time. `told`: the person has heard why,
 * and doesn't hear it again.
 */
export const keyRefused = (dir, key, told, now = Date.now()) =>
  changeKey(dir, key, { refusedAt: now, ...(told ? { told: true } : {}) });

/** Whether a new chat may offer this key to Teamies. */
export const mayOffer = (key, now = Date.now()) =>
  !key.connected && !(now - (key.refusedAt ?? 0) < REFUSED_MS);

/** A key that ended is never offered or used again: the next chat makes one. */
export function dropKey(dir, key) {
  if (readKey(dir)?.key === key) remove(keyFile(dir));
}

/** Ids of an app are hashed before they are used as a file name. */
export const shortHash = (id) =>
  createHash("sha256").update(String(id)).digest("hex").slice(0, 24);

export const chatDir = (dir, chat) =>
  path.join(dir, "chats", shortHash(chat));

/** Which chat a window of Claude Code opened with: `apps/<pid>.json`. */
const appFile = (dir, pid) => path.join(dir, "apps", `${pid}.json`);

/**
 * Claude Code gives a chat a new id after /clear, but the window and what
 * waits for it stay. So the first id of a window is its id for Teamies.
 */
export function startApp(dir, pid, chat) {
  if (pid) writeJson(appFile(dir, pid), { chat });
}
export const chatOfWindow = (dir, pid) =>
  (pid && readJson(appFile(dir, pid))?.chat) || null;
// Two startup hooks can see the same free terminal at the same time.
// An explicit clear or resume may replace a chat in the same terminal.
export function claimApp(dir, pid, chat, source) {
  if (writeNewJson(appFile(dir, pid), { chat })) return true;
  if (chatOfWindow(dir, pid) === chat) return true;
  if (source !== "clear" && source !== "resume") return false;
  startApp(dir, pid, chat);
  return true;
}
export const chatOfApp = (dir, pid, chat) => chatOfWindow(dir, pid) ?? chat;
export function endApp(dir, pid) {
  if (pid) remove(appFile(dir, pid));
}

/** Whether a process of this computer still runs. */
export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export const listFiles = (dir, prefix) => {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .sort();
  } catch {
    return [];
  }
};

/** Folders of chats nobody has touched for a week, and windows long closed. */
export function tidy(dir, now = Date.now()) {
  for (const kind of ["chats", "apps"]) {
    const parent = path.join(dir, kind);
    for (const name of listFiles(parent, "")) {
      const full = path.join(parent, name);
      // A window may stay open for longer.
      if (kind === "apps" && isAlive(parseInt(name, 10))) continue;
      try {
        if (now - fs.statSync(full).mtimeMs > 7 * DAY) {
          remove(full);
        }
      } catch {
        // Gone already.
      }
    }
  }
}

/** Whether this file is the program that was started, also through a link. */
export function isMain(url) {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}
