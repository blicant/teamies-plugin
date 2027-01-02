// Folders that are nobody's project: a drive, the home folder, Desktop,
// Documents, Downloads, whatever is above them, and everything temporary. No
// file of ours is written or looked for there. A project inside Documents is
// fine.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { readJson, writeJson } from "./state.mjs";

const DAY = 24 * 60 * 60_000;
const NAMES = ["Desktop", "Documents", "Downloads"];
/** Windows' own name for Downloads. */
const DOWNLOADS = "{374DE290-123F-4565-9164-39C4925E467B}";
const SHELL_FOLDERS = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";
/** Windows' folders, as Linux inside Windows sees them. */
const FROM_WSL =
  /^\/mnt(?:\/[a-z](?:\/users(?:\/[^/]+(?:\/onedrive[^/]*)?(?:\/(?:desktop|documents|downloads))?)?)?)?$/i;
const TEMP_FROM_WSL = /^\/mnt\/[a-z]\/(?:users\/[^/]+\/appdata\/local\/temp|windows\/temp)(?:\/|$)/i;

/**
 * One way to write a path. Windows and macOS see no difference between large
 * and small letters, and Windows none between the two kinds of slashes.
 */
export function pathKey(folder, platform = process.platform) {
  const way = platform === "win32" ? path.win32 : path.posix;
  const full = way.resolve(folder);
  const plain = full === way.parse(full).root ? full : full.replace(/[\\/]+$/, "");
  return platform === "linux" ? plain : plain.normalize("NFC").toLowerCase();
}

/**
 * The folders in a file of `reg export`. Unlike the answer on the screen it
 * keeps every letter: text as it is, and with variables as UTF-16 in hex.
 */
export function shellFolders(text, env) {
  const lines = text.replace(/\\\r?\n\s*/g, "").split(/\r?\n/);
  return lines.flatMap((line) => {
    const [, name, plain, hex] = /^"([^"]+)"=(?:"(.*)"|hex\(2\):([0-9a-f,]*))$/i.exec(line) ?? [];
    if (!["Desktop", "Personal", DOWNLOADS].includes(name)) return [];
    const value = hex === undefined
      ? plain.replace(/\\(.)/g, "$1")
      : Buffer.from(hex.replaceAll(",", ""), "hex").toString("utf16le").replace(/\0+$/, "");
    const full = value.replace(/%([^%]+)%/g, (whole, key) => env[key] ?? env[key.toUpperCase()] ?? whole);
    return path.win32.isAbsolute(full) ? [full] : [];
  });
}

async function askWindows(store, env) {
  const program = path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  const file = path.join(store, `ask-${randomBytes(4).toString("hex")}.reg`);
  try {
    await fs.mkdir(store, { recursive: true });
    await new Promise((resolve, reject) => {
      execFile(program, ["export", SHELL_FOLDERS, file, "/y"], { timeout: 600, windowsHide: true }, (error) =>
        error ? reject(error) : resolve(),
      );
    });
    return shellFolders(await fs.readFile(file, "utf16le"), env);
  } catch {
    return null;
  } finally {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}

/** Where Windows really has them, such as in OneDrive: asked once a day. */
async function movedFolders(store, env) {
  const file = path.join(store, "windows-folders.json");
  const known = readJson(file);
  const at = await fs.stat(file).then(({ mtimeMs }) => mtimeMs, () => 0);
  // A clock that was set back makes it look new for ever.
  if (Array.isArray(known) && Math.abs(Date.now() - at) < DAY) return known;
  const found = await askWindows(store, env);
  if (found) {
    try {
      writeJson(file, found);
    } catch {
      // The next time.
    }
  }
  return found ?? (Array.isArray(known) ? known : null);
}

/** `XDG_DOCUMENTS_DIR="$HOME/Dokumente"`, as Linux keeps them. */
export const userDirs = (text, home) =>
  [...text.matchAll(/^\s*XDG_(?:DESKTOP|DOCUMENTS|DOWNLOAD)_DIR="(.*)"\s*$/gm)]
    .map(([, value]) => value.replace(/^\$HOME(?=\/|$)/, home))
    .filter((folder) => path.posix.isAbsolute(folder));

/**
 * All of them on this computer, for `isRefused`. `sure` is false when Windows
 * didn't say where it has them: then nothing is suggested or written.
 */
export async function specialFolders(store, { env = process.env, platform = process.platform, home = os.homedir(), tmp = os.tmpdir() } = {}) {
  const folders = [home, ...NAMES.map((name) => path.join(home, name))];
  const temp = [tmp, env.TEMP, env.TMP].filter(Boolean);
  let sure = true;
  if (platform === "win32") {
    for (const cloud of [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial])
      if (cloud) folders.push(cloud, ...NAMES.map((name) => path.win32.join(cloud, name)));
    const moved = await movedFolders(store, env);
    folders.push(...(moved ?? []));
    sure = moved !== null;
    temp.push(path.win32.join(env.SystemRoot ?? "C:\\Windows", "Temp"));
  } else {
    temp.push("/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp", "/dev/shm");
    if (platform === "darwin") folders.push(path.join(home, "Library/Mobile Documents/com~apple~CloudDocs"));
    const settings = env.XDG_CONFIG_HOME || path.join(home, ".config");
    const dirs = await fs.readFile(path.join(settings, "user-dirs.dirs"), "utf8").catch(() => "");
    folders.push(...userDirs(dirs, home));
  }
  // The same ones where a link leads to.
  const real = async (all) => (await Promise.all(all.map((one) => fs.realpath(one).catch(() => one)))).concat(all);
  const keys = async (all) => [...new Set((await real(all)).map((one) => pathKey(one, platform)))];
  return {
    folders: await keys(folders),
    temp: await keys(temp),
    // And as the disk knows them, for another way to the same folder.
    holders: await disksOf(folders, true),
    tempDisks: await disksOf(temp, false),
    platform,
    sure,
  };
}

/** `device:number` of a folder on its disk; null when nobody can say. */
export async function diskOf(folder) {
  const found = await fs.stat(folder, { bigint: true }).catch(() => null);
  return found?.ino ? `${found.dev}:${found.ino}` : null;
}

/** Of these folders, and with `above` of all that hold them. */
async function disksOf(folders, above) {
  const all = new Set(folders);
  for (const one of above ? folders : []) {
    for (let at = one; path.dirname(at) !== at; at = path.dirname(at)) all.add(path.dirname(at));
  }
  return new Set((await Promise.all([...all].map(diskOf))).filter(Boolean));
}

/**
 * The folder and all above it, each with whether it is refused: by its path,
 * as the disk knows it, or because another disk or share begins there.
 */
export async function levelsOf(folder, special) {
  const paths = [folder];
  while (path.dirname(paths.at(-1)) !== paths.at(-1) && paths.length < 64) paths.push(path.dirname(paths.at(-1)));
  const disks = await Promise.all(paths.map(diskOf));
  const device = (i) => disks[i]?.split(":")[0];
  const temporary = disks.map((disk) => Boolean(special.tempDisks?.has(disk)));
  return paths.map((one, i) => ({
    folder: one,
    refused:
      isRefused(one, special) ||
      Boolean(special.holders?.has(disks[i])) ||
      temporary.slice(i).includes(true) ||
      (i + 1 < paths.length && device(i) !== undefined && device(i + 1) !== undefined && device(i) !== device(i + 1)),
  }));
}

/** By path alone: whether this folder is one of them, holds one, or is temporary. */
export function isRefused(folder, { folders, temp, platform }) {
  const way = platform === "win32" ? path.win32 : path.posix;
  const key = pathKey(folder, platform);
  if (key === way.parse(key).root) return true;
  const isIn = (one, holder) => one === holder || one.startsWith(holder + way.sep);
  if (folders.some((one) => isIn(one, key)) || temp.some((one) => isIn(key, one))) return true;
  return platform === "linux" && (FROM_WSL.test(key) || TEMP_FROM_WSL.test(key));
}
