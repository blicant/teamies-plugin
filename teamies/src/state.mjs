// What the plugin keeps on this computer, all in its own data folder:
//   key.json          the key of this computer and the address it is for
//   chats/<chat>/     one folder for each open chat (see report.mjs)
//   apps/<pid>.json   which chat an open app window started with
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Teamies takes a key for 90 days; a new one is made a week before. */
const KEY_DAYS = 83;
const DAY = 24 * 60 * 60_000;

export const fingerprintOf = (key) =>
  createHash("sha256").update(key).digest("hex");

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Writes a whole file or nothing, readable only for this user. */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const part = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  fs.writeFileSync(part, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  fs.renameSync(part, file);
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
  const made = {
    origin,
    key: `tmc_hk_${randomBytes(32).toString("base64url")}`,
    madeAt: now,
    connected: false,
  };
  writeJson(keyFile(dir), made);
  return made;
}

/** Teamies knows the key now, or (401) not any more. */
export function setConnected(dir, key, connected) {
  const known = readKey(dir);
  if (!known || known.key !== key || known.connected === connected) return;
  writeJson(keyFile(dir), { ...known, connected });
}

/** Ids of an app are hashed before they are used as a file name. */
export const shortHash = (id) =>
  createHash("sha256").update(String(id)).digest("hex").slice(0, 24);

export const chatDir = (dir, chat) =>
  path.join(dir, "chats", shortHash(chat));

const appFile = (dir, pid) => path.join(dir, "apps", `${pid}.json`);

/**
 * Claude Code gives a chat a new id after /clear, but the window and what
 * waits for it stay. So the first id of a window is its id for Teamies.
 */
export function startApp(dir, pid, chat) {
  if (pid) writeJson(appFile(dir, pid), { chat });
}
export const chatOfApp = (dir, pid, chat) =>
  (pid && readJson(appFile(dir, pid))?.chat) || chat;
export function endApp(dir, pid) {
  if (pid) fs.rmSync(appFile(dir, pid), { force: true });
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

/** Folders of chats nobody has touched for a week. */
export function tidy(dir, now = Date.now()) {
  for (const kind of ["chats", "apps"]) {
    const parent = path.join(dir, kind);
    for (const name of listFiles(parent, "")) {
      const full = path.join(parent, name);
      try {
        if (now - fs.statSync(full).mtimeMs > 7 * DAY) {
          fs.rmSync(full, { recursive: true, force: true });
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
