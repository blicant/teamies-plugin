// What the plugin knows of folders is kept once for a person, beside all
// apps. Tests get a place of their own for it, so they never touch the real
// one: import this before anything that starts a hook.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const store = fs.mkdtempSync(path.join(os.tmpdir(), "teamies places "));
process.env.TEAMIES_PLACES_DIR = store;
process.on("exit", () => fs.rmSync(store, { recursive: true, force: true }));
