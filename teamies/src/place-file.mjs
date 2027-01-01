// teamies.json: the small file that says which place a folder is, for
// projects without a repository on a server. It holds a random id and
// nothing else, so it can be shared with the project. A foreign project can
// bring one as well, so it is read strictly, its words are never passed on,
// and whatever isn't exactly ours counts as none and stays as it is.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

export const FILE = "teamies.json";
export const ID = /^[a-f0-9]{32}$/;
const FILE_MAX = 1_024;
const ABOUT =
  "Teamies uses this file to find this project's folder. It holds only a random id, so you can share it.";

/** The same bytes for the same id, so that two computers never disagree. */
export const textOf = (id) => `${JSON.stringify({ about: ABOUT, version: 1, place: id }, null, 2)}\n`;

/** The id in our own file; null for anything else. */
export function idIn(text) {
  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { about, version, place, ...more } = value;
  const ours = version === 1 && typeof about === "string" && Object.keys(more).length === 0;
  return ours && typeof place === "string" && ID.test(place) ? place : null;
}

/**
 * What stands at that name in this folder: `id` of a good file, `other` for
 * anything else there, and null for nothing. A link counts as something else,
 * so that nobody leads us to another file or computer.
 */
export async function readPlaceFile(folder) {
  const file = path.join(folder, FILE);
  try {
    const found = await fs.lstat(file);
    if (!found.isFile() || found.size > FILE_MAX) return { other: true };
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
  const open = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const { bytesRead, buffer } = await open.read(Buffer.alloc(FILE_MAX + 1), 0, FILE_MAX + 1, 0);
    const id = bytesRead > FILE_MAX ? null : idIn(buffer.toString("utf8", 0, bytesRead));
    return id ? { id } : { other: true };
  } finally {
    await open.close();
  }
}

const partOf = (folder) => path.join(folder, `${FILE}.${randomBytes(4).toString("hex")}`);

/**
 * Writes a new file, whole or not at all, and never over anything. False: it
 * isn't possible.
 */
export async function addPlaceFile(folder, id) {
  const file = path.join(folder, FILE);
  const part = partOf(folder);
  try {
    await fs.writeFile(part, textOf(id), { flag: "wx", mode: 0o644 });
    try {
      await fs.link(part, file);
    } catch (error) {
      if (error.code === "EEXIST") throw error;
      // A disk without links.
      await fs.copyFile(part, file, constants.COPYFILE_EXCL);
    }
    return true;
  } catch {
    // Something is there by now, or this folder takes no file.
    return (await readPlaceFile(folder).catch(() => null))?.id === id;
  } finally {
    await fs.rm(part, { force: true }).catch(() => {});
  }
}

/**
 * Puts another id into our own file, in one step: a copied folder becomes a
 * place of its own. Only while it still has the id it was copied with.
 */
export async function changePlaceFile(folder, from, id) {
  const part = partOf(folder);
  try {
    await fs.writeFile(part, textOf(id), { flag: "wx", mode: 0o644 });
    if ((await readPlaceFile(folder))?.id !== from) return false;
    await fs.rename(part, path.join(folder, FILE));
    return true;
  } catch {
    return false;
  } finally {
    await fs.rm(part, { force: true }).catch(() => {});
  }
}
