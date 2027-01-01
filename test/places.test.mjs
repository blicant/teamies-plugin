// Folders as places: whose id they have, what is written and never written,
// and the folders that are nobody's project. In real folders, with a list of
// special folders that the tests make up.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { storeDir } from "../teamies/src/folders.mjs";
import { cleanName } from "../teamies/src/folder-name.mjs";
import { keepPlace, placeOf as look } from "../teamies/src/place.mjs";
import { FILE, idIn, textOf } from "../teamies/src/place-file.mjs";
import { isRefused, levelsOf, pathKey, shellFolders, specialFolders, userDirs } from "../teamies/src/refused.mjs";
import { markOf } from "../teamies/src/repository.mjs";

const windows = process.platform === "win32";
const ID = "3f".repeat(16);
const OTHER = "a1".repeat(16);
const SITE = "github.com/northline/website";

let root, store, special;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "teamies places ")));
  store = path.join(root, "store");
  special = { folders: [], temp: [], platform: process.platform, sure: true };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const folder = (...names) => {
  const made = path.join(root, ...names);
  fs.mkdirSync(made, { recursive: true });
  return made;
};
const put = (where, text) => fs.writeFileSync(path.join(where, FILE), text);
const fileIn = (where) => fs.readFileSync(path.join(where, FILE), "utf8");
const placeOf = (where, over = {}) => look(where, store, { special: { ...special, ...over } });
/** `<id>:<when>`, with the folder's own id before it, as Teamies sends it. */
const token = (short, own = short.split(":")[0]) => `${own}:${short}`;
const keep = (where, ...short) => keepPlace(where, short.map((one) => token(one)), store, { special });
const list = () => JSON.parse(fs.readFileSync(path.join(store, "folders.json"), "utf8"));
const fits = ({ window }, key) => {
  const [salt, ...marks] = window.split(".");
  return marks.includes(markOf(salt, key));
};
const fitsId = (place, id) => fits(place, `folder:${id}`);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore" });
const cloned = (where, address) => {
  git(where, "init", "-q");
  if (address) git(where, "remote", "add", "origin", address);
};

test("a folder has an id of its own before any file, the same each time", async () => {
  const dock = folder("DockGame");
  const place = await placeOf(dock);
  assert.match(place.folder.id, /^[a-f0-9]{32}$/);
  const { id, ids, ...rest } = place.folder;
  assert.deepEqual(rest, { root: dock, file: "adds", name: "DockGame" });
  assert.deepEqual(ids, [id]);
  assert.equal(place.repository, null);
  assert.ok(fitsId(place, place.folder.id));
  assert.equal((await placeOf(dock)).folder.id, place.folder.id);
  assert.notEqual((await placeOf(folder("SpaceGame"))).folder.id, place.folder.id);
  // Looking writes nothing into the folder, and keeps no note of it.
  assert.deepEqual(fs.readdirSync(dock), []);
  assert.deepEqual(fs.readdirSync(store).sort(), ["folders.json", "secret.json"]);
  assert.deepEqual(list(), { since: 0, folders: [] });
  // Another computer can't work it out from the path.
  const elsewhere = await look(dock, path.join(root, "another computer"), { special });
  assert.notEqual(elsewhere.folder.id, place.folder.id);
});

test("Yes writes one small file, once, with nothing but the id", async () => {
  const dock = folder("DockGame");
  const { id } = (await placeOf(dock)).folder;
  assert.equal(await keep(dock, `${id}:100`), "added");
  assert.deepEqual(fs.readdirSync(dock), [FILE]);
  const text = fileIn(dock);
  assert.ok(Buffer.byteLength(text) < 256);
  assert.deepEqual(Object.keys(JSON.parse(text)), ["about", "version", "place"]);
  assert.ok(!text.includes(path.basename(root)));
  const again = (await placeOf(dock)).folder;
  assert.deepEqual([again.id, again.file], [id, "there"]);
  // The same Yes again does nothing, also after somebody deleted the file.
  fs.rmSync(path.join(dock, FILE));
  assert.equal(await keep(dock, `${id}:100`), null);
  assert.deepEqual(fs.readdirSync(dock), []);
  const gone = (await placeOf(dock)).folder;
  assert.deepEqual([gone.id, gone.file], [id, "adds"]);
  assert.equal(await keep(dock, `${id}:200`), "added");
});

test("a file from a colleague is the place, on any computer and under any name", async () => {
  const dock = folder("Some other name");
  put(dock, textOf(ID));
  const place = await placeOf(dock);
  assert.deepEqual([place.folder.id, place.folder.file], [ID, "there"]);
  // Renamed, moved into another folder, and on a second computer.
  const moved = path.join(folder("deep", "er"), "DockGame");
  fs.renameSync(dock, moved);
  assert.equal((await placeOf(moved)).folder.id, ID);
  const second = await look(moved, path.join(root, "second"), { special });
  assert.equal(second.folder.id, ID);
  // Deleted there: it stays the place on this computer.
  fs.rmSync(path.join(moved, FILE));
  assert.ok(fitsId(await placeOf(moved), ID));
});

test("the nearest one counts, upward from a subfolder", async () => {
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  const source = folder("DockGame", "Source", "Ships");
  assert.deepEqual((await placeOf(source)).folder, { root: dock, id: ID, ids: [ID], file: "there", name: "DockGame" });
  put(path.join(dock, "Source"), textOf(OTHER));
  assert.equal((await placeOf(source)).folder.id, OTHER);
  assert.equal((await placeOf(dock)).folder.id, ID);
});

test("without a file the top folder is found by what other programs leave there", async () => {
  const signs = [[".diversion"], [".hg"], [".plastic"], [".svn"], ["DockGame.uproject"], ["Assets", "ProjectSettings"]];
  for (const [i, names] of signs.entries()) {
    const top = folder(`game ${i}`);
    for (const name of names) folder(`game ${i}`, name);
    const inside = folder(`game ${i}`, "Source", "Ships");
    assert.equal((await placeOf(inside)).folder.root, top, names[0]);
  }
  const plain = folder("plain", "Source");
  assert.equal((await placeOf(plain)).folder.root, plain);
  folder("plain", "Assets");
  assert.equal((await placeOf(plain)).folder.root, plain);
});

test("git without a remote is a folder, and its worktree the same one", async () => {
  const alone = folder("alone");
  cloned(alone);
  git(alone, "-c", "user.name=Sara", "-c", "user.email=sara@example.com", "commit", "-q", "--allow-empty", "-m", "Start");
  const place = await placeOf(folder("alone", "src"));
  assert.equal(place.folder.root, alone);
  const tree = path.join(root, "tree");
  git(alone, "worktree", "add", "-q", tree);
  const other = await placeOf(tree);
  assert.equal(other.folder.root, tree);
  assert.equal(other.folder.id, place.folder.id);
});

test("a repository on a server is the place, and a file beside it joins it", async () => {
  const site = folder("website");
  cloned(site, "https://github.com/northline/website");
  const before = await placeOf(site);
  assert.deepEqual([before.repository, before.folder], [SITE, null]);
  // Somebody brings a file: it is what is offered, and stops nothing.
  put(site, textOf(ID));
  const after = await placeOf(site);
  assert.deepEqual([after.repository, after.folder.id], [null, ID]);
  assert.ok(fits(after, SITE) && fitsId(after, ID));
  // One project in a folder of a repository that holds several.
  const shop = folder("website", "packages", "shop");
  put(shop, textOf(OTHER));
  const inside = await placeOf(shop);
  assert.equal(inside.folder.id, OTHER);
  assert.ok(fits(inside, SITE) && !fitsId(inside, ID));
  // What is above a repository on a server says nothing about it.
  const work = folder("work");
  put(work, textOf(ID));
  const clone = folder("work", "clone");
  cloned(clone, "https://github.com/northline/website");
  const nested = await placeOf(clone);
  assert.deepEqual([nested.repository, nested.folder], [SITE, null]);
});

test("a file beside a remote only ssh knows is a place like others", async () => {
  const dock = folder("DockGame");
  cloned(dock, "git@github.com-work:northline/dock.git");
  const before = await placeOf(dock);
  assert.match(before.window, /^[\w-]{16}~$/);
  // Nothing is offered: that remote could be a project's repository.
  assert.deepEqual([before.repository, before.folder], [null, null]);
  put(dock, textOf(ID));
  const after = await placeOf(folder("DockGame", "Source"));
  assert.ok(after.window.endsWith("~"));
  assert.equal(after.folder.id, ID);
  const [salt, mark] = after.window.slice(0, -1).split(".");
  assert.equal(mark, markOf(salt, `folder:${ID}`));
});

test("anything but our own file counts as none, and is never written over", async () => {
  const bad = {
    broken: '{ "version": 1, "place": ',
    empty: "",
    list: "[]",
    nothing: "null",
    newer: JSON.stringify({ about: "x", version: 2, place: ID }),
    more: JSON.stringify({ about: "x", version: 1, place: ID, run: "rm -rf /" }),
    "no words": JSON.stringify({ version: 1, place: ID }),
    "a name": JSON.stringify({ about: "x", version: 1, place: "DockGame" }),
    "a number": JSON.stringify({ about: "x", version: 1, place: 3 }),
    huge: `${" ".repeat(2_000)}${textOf(ID)}`,
  };
  for (const [name, text] of Object.entries(bad)) {
    const made = folder(name);
    put(made, text);
    const { folder: place } = await placeOf(made);
    assert.deepEqual([place.id === ID, place.file], [false, "local"], name);
    assert.equal(await keep(made, `${place.id}:1`), "local", name);
    assert.equal(fileIn(made), text, name);
    assert.ok(fitsId(await placeOf(made), place.id), name);
  }
  assert.equal(idIn(`\uFEFF${textOf(ID).replaceAll("\n", "\r\n")}`), ID);
});

test("a link instead of the file leads nowhere", { skip: windows && "links need rights there" }, async () => {
  const target = folder("target");
  put(target, textOf(ID));
  const made = folder("linked file");
  fs.symlinkSync(path.join(target, FILE), path.join(made, FILE));
  const { folder: place } = await placeOf(made);
  assert.notEqual(place.id, ID);
  assert.equal(await keep(made, `${place.id}:1`), "local");
  assert.ok(fs.lstatSync(path.join(made, FILE)).isSymbolicLink());
  // Nor one that leads to nothing yet.
  const open = folder("open link");
  fs.symlinkSync(path.join(root, "nowhere"), path.join(open, FILE));
  assert.equal(await keep(open, `${ID}:1`), "local");
  assert.ok(!fs.existsSync(path.join(root, "nowhere")));
});

test("a folder that takes no file counts on this computer", { skip: (windows || process.getuid?.() === 0) && "rights work in another way" }, async () => {
  const made = folder("read only");
  fs.chmodSync(made, 0o555);
  try {
    const { folder: place } = await placeOf(made);
    assert.equal(place.file, "local");
    assert.equal(await keep(made, `${place.id}:1`), "local");
    // "The same project" as another folder's: that id fits here too.
    assert.equal(await keep(made, `${ID}:2`), "local");
    const after = await placeOf(made);
    assert.ok(fitsId(after, place.id) && fitsId(after, ID));
  } finally {
    fs.chmodSync(made, 0o755);
  }
});

test("one folder however it is reached", async () => {
  const dock = folder("DockGame");
  const { id } = (await placeOf(dock)).folder;
  const link = path.join(root, "way in");
  fs.symlinkSync(dock, link, windows ? "junction" : undefined);
  assert.deepEqual((await placeOf(link)).folder, (await placeOf(dock)).folder);
  assert.equal((await placeOf(path.join(dock, "..", "DockGame") + path.sep)).folder.id, id);
  if (!windows) return;
  const short = execFileSync("cmd", ["/d", "/c", `for %I in ("${dock}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).trim();
  for (const way of [short, dock.toUpperCase(), dock.toLowerCase(), dock.replaceAll("\\", "/")])
    assert.equal((await placeOf(way)).folder.id, id, way);
});

test("a link that took the folder's place leads nothing elsewhere", async () => {
  const dock = folder("DockGame");
  const { id } = (await placeOf(dock)).folder;
  const victim = folder("victim");
  fs.rmdirSync(dock);
  fs.symlinkSync(victim, dock, windows ? "junction" : undefined);
  assert.equal(await keep(dock, `${id}:1`), null);
  assert.deepEqual(fs.readdirSync(victim), []);
});

test("other letters, spaces and a long name", async () => {
  const names = ["Док и суда", "港口 2", "Schöne Häfen (neu)", "it's \u0026 100%"];
  for (const name of names) {
    const made = folder(name);
    const { folder: place } = await placeOf(made);
    assert.equal(place.name, name.normalize("NFC"));
    assert.equal(await keep(made, `${place.id}:1`), "added");
    assert.equal((await placeOf(made)).folder.id, place.id);
  }
  const examples = JSON.parse(fs.readFileSync(new URL("folder-name-examples.json", import.meta.url), "utf8"));
  for (const [raw, kept] of examples) {
    assert.equal(cleanName(raw), kept, JSON.stringify(raw));
    assert.equal(cleanName(kept), kept);
  }
  assert.equal(cleanName("🎮".repeat(99)), "🎮".repeat(60));
});

const copyOf = (from, name) => {
  const to = path.join(root, name);
  fs.cpSync(from, to, { recursive: true });
  return to;
};

test("a copied game counts as the first one, until the next one begins there", async () => {
  const dock = folder("DockGame");
  const first = (await placeOf(dock)).folder.id;
  await keep(dock, `${first}:1`);
  const space = copyOf(dock, "SpaceGame");
  const copied = await placeOf(space);
  // Both count for the first project, and the copy offers an id of its own.
  assert.ok(fitsId(copied, first));
  assert.equal(copied.folder.file, "changes");
  assert.notEqual(copied.folder.id, first);
  assert.ok(fitsId(copied, copied.folder.id));
  // The original offers its own, so that two projects can share it.
  assert.deepEqual([(await placeOf(dock)).folder.id, (await placeOf(dock)).folder.file], [first, "there"]);

  // What Teamies keeps saying of the first project changes nothing here.
  const second = copied.folder.id;
  assert.equal(await keep(space, `${first}:1`, `${second}:2`), "changed");
  assert.equal(idIn(fileIn(space)), second);
  assert.equal(idIn(fileIn(dock)), first);
  assert.equal(await keep(space, `${first}:1`, `${second}:2`, `${first}:3`), null);
  assert.deepEqual(fs.readdirSync(space), [FILE]);
  const [one, two] = [await placeOf(dock), await placeOf(space)];
  assert.ok(fitsId(one, first) && !fitsId(one, second));
  assert.ok(fitsId(two, second) && !fitsId(two, first));
  // Two projects share the copy from now on, as any other folder.
  assert.equal(two.folder.file, "there");
});

test("a folder is a copy only while the older one is still there", async () => {
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  await placeOf(dock);
  const copy = copyOf(dock, "Copy");
  assert.equal((await placeOf(copy)).folder.file, "changes");
  // Renamed: it is the original all the same.
  const renamed = path.join(root, "DockGame 2");
  fs.renameSync(dock, renamed);
  assert.equal((await placeOf(renamed)).folder.file, "there");
  assert.equal((await placeOf(copy)).folder.file, "changes");
  fs.rmSync(renamed, { recursive: true });
  const left = (await placeOf(copy)).folder;
  assert.deepEqual([left.id, left.file], [ID, "there"]);
});

test("a copy without its file is a folder of its own", async () => {
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  await placeOf(dock);
  const copy = copyOf(dock, "Copy");
  await placeOf(copy);
  fs.rmSync(path.join(copy, FILE));
  const place = await placeOf(copy);
  assert.ok(!fitsId(place, ID));
  assert.notEqual(place.folder.id, ID);
});

test("another project's id never takes the place of a good file", async () => {
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  // "The same project", said in a folder that is another project's place too.
  assert.equal(await keep(dock, `${OTHER}:1`), "local");
  assert.equal(idIn(fileIn(dock)), ID);
  const place = await placeOf(dock);
  assert.ok(fitsId(place, ID) && fitsId(place, OTHER));
});

test("nothing is offered or written in the folders that are nobody's project", async () => {
  const home = folder("home");
  const where = {
    home,
    above: root,
    desktop: folder("home", "Desktop"),
    temporary: folder("temp", "unzipped"),
    drive: path.parse(root).root,
  };
  const keys = (all) => all.map((one) => pathKey(one));
  const over = { folders: keys([home, where.desktop]), temp: keys([path.join(root, "temp")]) };
  for (const [name, one] of Object.entries(where)) {
    const place = await placeOf(one, over);
    assert.equal(place.folder, null, name);
    assert.match(place.window, /^[\w-]{16}$/, name);
  }
  // A file that was unzipped there says nothing, for what is inside neither.
  put(where.desktop, textOf(ID));
  const game = folder("home", "Desktop", "DockGame");
  const place = await placeOf(game, over);
  assert.equal(place.folder.root, game);
  assert.ok(!fitsId(place, ID));
  const refused = { special: { ...special, ...over } };
  assert.equal(await keepPlace(where.temporary, [token(`${ID}:1`)], store, refused), null);
  assert.deepEqual(fs.readdirSync(where.temporary), []);
  // Windows doesn't say where it has them: the folder fits, and that is all.
  const unsure = await placeOf(game, { ...over, sure: false });
  assert.equal(unsure.folder.file, "local");
  assert.equal(await keepPlace(game, [token(`${ID}:1`)], store, { special: { ...special, sure: false } }), null);
});

test("knows them on each system", async () => {
  const win = (folders, temp = []) => ({
    folders: folders.map((one) => pathKey(one, "win32")),
    temp: temp.map((one) => pathKey(one, "win32")),
    platform: "win32",
  });
  const sara = "C:\\Users\\Sara";
  const known = win([sara, `${sara}\\Desktop`, `${sara}\\OneDrive\\Dokumente`, "\\\\files\\home\\sara"], [`${sara}\\AppData\\Local\\Temp`]);
  for (const one of [
    "C:\\", "D:\\", "c:/users", "C:/Users/sara/", "c:\\users\\SARA\\desktop", "C:\\Users\\Sara\\OneDrive",
    "C:\\Users\\Sara\\OneDrive\\Dokumente", "C:\\Users\\Sara\\AppData\\Local\\Temp\\x\\y", "\\\\files\\home",
  ])
    assert.ok(isRefused(one, known), one);
  for (const one of ["C:\\Work", "D:\\DockGame", `${sara}\\Desktop\\DockGame`, `${sara}\\OneDrive\\Dokumente\\Unreal Projects`, `${sara}\\Source`])
    assert.ok(!isRefused(one, known), one);
  assert.equal(pathKey("C:\\Work\\", "win32"), pathKey("c:/work", "win32"));
  assert.notEqual(pathKey("/Work", "linux"), pathKey("/work", "linux"));
  // Windows' own folders, seen from Linux inside Windows.
  const linux = { folders: [], temp: [], platform: "linux" };
  for (const one of ["/mnt", "/mnt/c", "/mnt/c/Users", "/mnt/c/Users/Sara", "/mnt/c/Users/Sara/Downloads", "/mnt/c/Users/Sara/OneDrive - Northline/Documents", "/mnt/c/Users/Sara/AppData/Local/Temp/x"])
    assert.ok(isRefused(one, linux), one);
  for (const one of ["/mnt/c/Work", "/mnt/c/Users/Sara/Documents/DockGame", "/srv/games"])
    assert.ok(!isRefused(one, linux), one);

  // The rest reads a file as Linux has it.
  if (windows) return;
  const home = folder("sara");
  fs.mkdirSync(path.join(home, ".config"));
  fs.writeFileSync(
    path.join(home, ".config", "user-dirs.dirs"),
    '# a comment\nXDG_DESKTOP_DIR="$HOME/Schreibtisch"\nXDG_DOCUMENTS_DIR="/data/Dokumente"\nXDG_MUSIC_DIR="$HOME/Musik"\n',
  );
  const found = await specialFolders(store, { env: {}, platform: "linux", home, tmp: "/var/tmp" });
  const expected = ["sara", "sara/Desktop", "sara/Documents", "sara/Downloads", "sara/Schreibtisch"].map((one) => pathKey(path.join(root, one), "linux"));
  for (const one of [...expected, "/data/Dokumente"]) assert.ok(found.folders.includes(one), one);
  assert.ok(!found.folders.some((one) => one.includes("Musik")));
  assert.deepEqual(userDirs('XDG_DOWNLOAD_DIR="relative"', home), []);
});

test("reads where Windows has them, with every letter", () => {
  const hex = (text) => [...Buffer.from(`${text}\0`, "utf16le")].map((byte) => byte.toString(16).padStart(2, "0"));
  const long = hex("%USERPROFILE%\\OneDrive\\Документы");
  const lines = [
    "Windows Registry Editor Version 5.00",
    "",
    "[HKEY_CURRENT_USER\\Software\\…\\User Shell Folders]",
    `"Personal"=hex(2):${long.slice(0, 20).join(",")},\\`,
    `  ${long.slice(20).join(",")}`,
    '"Desktop"="D:\\\\Sara\\\\Desktop"',
    `"{374DE290-123F-4565-9164-39C4925E467B}"=hex(2):${hex("%UNKNOWN%\\x").join(",")}`,
    '"My Music"="C:\\\\Music"',
  ];
  assert.deepEqual(shellFolders(lines.join("\r\n"), { USERPROFILE: "C:\\Users\\Sara" }), [
    "C:\\Users\\Sara\\OneDrive\\Документы",
    "D:\\Sara\\Desktop",
  ]);
});

test("asks the real Windows once a day", { skip: !windows && "only on Windows" }, async () => {
  const found = await specialFolders(store);
  assert.ok(found.sure);
  const file = path.join(store, "windows-folders.json");
  assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).length >= 2);
  assert.ok(isRefused(path.join(os.homedir(), "Documents"), found));
  fs.writeFileSync(file, JSON.stringify(["Q:\\Sara"]));
  assert.ok(isRefused("q:\\sara", await specialFolders(store)));
  // Nothing of ours is left from asking.
  assert.deepEqual(fs.readdirSync(store), ["windows-folders.json"]);
});

test("a second drive is a place like others", { skip: !windows && "only on Windows" }, async () => {
  const shared = folder("Shared games");
  const letter = ["Q:", "R:", "S:"].find((one) => !fs.existsSync(`${one}\\`));
  const subst = (...args) => execFileSync("subst", [letter, ...args], { stdio: "ignore" });
  subst(shared);
  try {
    fs.mkdirSync(`${letter}\\DockGame`);
    const { folder: place } = await placeOf(`${letter}\\DockGame`);
    assert.equal(place.name, "DockGame");
    assert.equal(await keep(place.root, `${place.id}:1`), "added");
    assert.equal((await placeOf(path.join(shared, "DockGame"))).folder.id, place.id);
    assert.equal((await placeOf(`${letter}\\`)).folder, null);
  } finally {
    subst("/d");
  }
});

test("a network drive keeps its letter, and another computer is left alone", { skip: !windows && "only on Windows" }, async (t) => {
  const letter = ["T:", "U:", "V:"].find((one) => !fs.existsSync(`${one}\\`));
  const share = `\\\\localhost\\${root[0]}$`;
  try {
    execFileSync("net", ["use", letter, share], { stdio: "ignore" });
  } catch {
    return t.skip("this computer shares no drive");
  }
  try {
    const dock = folder("DockGame");
    const there = letter + dock.slice(2);
    const { folder: place } = await placeOf(there);
    assert.ok(place.root.startsWith(letter), place.root);
    assert.equal(await keep(place.root, `${place.id}:1`), "added");
    assert.equal((await placeOf(path.join(there, "..", "DockGame"))).folder.id, place.id);
    assert.equal((await placeOf(dock)).folder.id, place.id);
    assert.equal(await placeOf(share + dock.slice(2)), null);
    assert.equal((await placeOf(`${letter}\\`)).folder, null);
  } finally {
    execFileSync("net", ["use", letter, "/delete", "/y"], { stdio: "ignore" });
  }
});

test("the shared folder for this user, on each system", () => {
  assert.equal(storeDir({ LOCALAPPDATA: "C:\\Users\\Sara\\AppData\\Local" }, "win32", "C:\\Users\\Sara"), "C:\\Users\\Sara\\AppData\\Local\\Teamies");
  if (windows) return;
  assert.equal(storeDir({}, "darwin", "/Users/sara"), "/Users/sara/Library/Application Support/Teamies");
  assert.equal(storeDir({}, "linux", "/home/sara"), "/home/sara/.local/share/teamies");
  assert.equal(storeDir({ XDG_DATA_HOME: "/data" }, "linux", "/home/sara"), "/data/teamies");
});

test("a worktree's folder counts only when git itself names it", async () => {
  const dock = folder("DockGame");
  cloned(dock);
  git(dock, "-c", "user.name=Sara", "-c", "user.email=sara@example.com", "commit", "-q", "--allow-empty", "-m", "Start");
  const tree = path.join(root, "tree");
  git(dock, "worktree", "add", "-q", tree);
  const { id } = (await placeOf(dock)).folder;
  assert.equal((await placeOf(tree)).folder.id, id);
  // A folder that somebody brings says it is a worktree of this one.
  const foreign = folder("foreign");
  for (const to of [".git/worktrees/tree", ".git"]) {
    fs.writeFileSync(path.join(foreign, ".git"), `gitdir: ${path.join(dock, to)}\n`);
    const place = await placeOf(foreign);
    assert.notEqual(place.folder.id, id, to);
    assert.ok(!fitsId(place, id), to);
  }
});

test("another id in a folder that is known keeps the first one going", async () => {
  // A colleague's game was copied, and the copy's new file came here by a sync.
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  await placeOf(dock);
  put(dock, textOf(OTHER));
  const place = await placeOf(dock);
  assert.equal(place.folder.id, OTHER);
  assert.ok(fitsId(place, OTHER) && fitsId(place, ID));
  // Another folder that stands there by now has nothing to do with it.
  fs.renameSync(dock, path.join(root, "away"));
  put(folder("DockGame"), textOf("c4".repeat(16)));
  assert.ok(!fitsId(await placeOf(dock), OTHER));
});

test("the ids that matter most are said first, and five at most", async () => {
  const dock = folder("DockGame");
  put(dock, textOf(ID));
  await placeOf(dock);
  const copy = copyOf(dock, "Copy");
  const own = (await placeOf(copy)).folder.id;
  cloned(copy, "https://github.com/northline/website");
  for (let i = 0; i < 9; i++) await keep(copy, `${String(i).repeat(32)}:${i + 1}`);
  const place = await placeOf(copy);
  assert.equal(place.window.split(".").length, 6);
  assert.ok(fitsId(place, ID) && fitsId(place, own) && fits(place, SITE));
  // Of the others the newest.
  assert.ok(fitsId(place, "8".repeat(32)) && !fitsId(place, "0".repeat(32)));
});

test("many programs at once lose nothing of the list", async () => {
  const dock = folder("DockGame");
  const { id } = (await placeOf(dock)).folder;
  const others = Array.from({ length: 6 }, (_, i) => folder(`game ${i}`));
  for (const one of others) put(one, textOf(ID));
  await Promise.all([keep(dock, `${id}:1`), ...others.map((one) => placeOf(one)), keep(dock, `${id}:1`)]);
  const { folders } = list();
  assert.equal(folders.length, 7);
  assert.equal(folders.find((one) => one.root === dock).done.length, 1);
  assert.ok(!fs.existsSync(path.join(store, "folders.lock")));
  // One that was left behind doesn't hold anybody up for long.
  const lock = path.join(store, "folders.lock");
  fs.mkdirSync(lock);
  assert.equal(await keep(others[0], `${OTHER}:2`), null);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  assert.equal(await keep(others[0], `${OTHER}:2`), "local");
});

test("a deleted file stays away, also when the list was lost or is full", async () => {
  const dock = folder("DockGame");
  const { id } = (await placeOf(dock)).folder;
  const now = Date.now();
  assert.equal(await keep(dock, `${id}:${now - 5_000}`), "added");
  fs.rmSync(path.join(dock, FILE));
  fs.writeFileSync(path.join(store, "folders.json"), "{ broken");
  assert.equal(await keep(dock, `${id}:${now - 5_000}`), null);
  assert.deepEqual(fs.readdirSync(dock), []);
  // A new Yes still counts.
  assert.equal(await keep(dock, `${id}:${Date.now() + 60_000}`), "added");
  fs.rmSync(path.join(dock, FILE));
  // Two hundred others: those that are gone make room first.
  const { since, folders } = list();
  const gone = Array.from({ length: 199 }, (_, i) => ({ root: path.join(root, `gone ${i}`), id: ID, also: [], left: [], done: [] }));
  fs.writeFileSync(path.join(store, "folders.json"), JSON.stringify({ since, folders: [...folders, ...gone] }));
  const made = [folder("one more"), folder("and one")];
  for (const one of made) put(one, textOf(OTHER));
  for (const one of made) await placeOf(one);
  assert.equal(list().folders.length, 200);
  assert.ok(list().folders.some((one) => one.root === dock));
  // All are there: the original that has to go takes its Yes along.
  const there = Array.from({ length: 200 }, (_, i) => ({ root: folder(`there ${i}`), id: null, also: [], left: [], done: [] }));
  const [mine] = list().folders;
  fs.writeFileSync(path.join(store, "folders.json"), JSON.stringify({ since: 0, folders: [mine, ...there.slice(1)] }));
  await placeOf(made[1]);
  assert.ok(!list().folders.some((one) => one.root === dock));
  assert.equal(await keep(dock, mine.done.at(-1).slice(33)), null);
  assert.deepEqual(fs.readdirSync(dock), []);
});

test("a folder as the disk knows it, and where another disk begins", async (t) => {
  const desktop = folder("home", "Desktop");
  const way = path.join(root, "way in");
  fs.symlinkSync(desktop, way, windows ? "junction" : undefined);
  const env = windows ? process.env : { XDG_CONFIG_HOME: path.join(root, "none") };
  const known = await specialFolders(store, { env, home: path.join(root, "home"), tmp: path.join(root, "temp") });
  // Only the disk's own number is left to tell.
  const byDisk = { ...known, folders: [], temp: [], tempDisks: new Set() };
  const refused = async (one) => (await levelsOf(one, byDisk))[0].refused;
  assert.ok(await refused(desktop));
  assert.ok(await refused(root));
  assert.ok(!(await refused(folder("home", "Desktop", "DockGame"))));
  if (!fs.existsSync("/dev/shm") || !fs.existsSync("/proc/self")) return t.skip("no second disk here");
  const other = { ...byDisk, holders: new Set() };
  assert.ok((await levelsOf("/dev/shm", other))[0].refused);
});
