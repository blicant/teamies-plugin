// On Windows a file can be taken for a moment: a virus scanner reads it, or
// another program of ours has it open. Renaming, linking, reading or deleting
// it then fails, and works a little later. This is the one place that tries
// again, for under half a second in all. Other systems never do that, so there
// the first answer counts.
import fs from "node:fs";

const TAKEN = new Set(["EPERM", "EBUSY", "EACCES"]);
/** Together 310 ms: a hook has five seconds for everything. */
const PAUSES = [5, 15, 40, 90, 160];
const sleeper = new Int32Array(new SharedArrayBuffer(4));

/** Does it, and again when the file was only taken for a moment. */
export function patiently(work, windows = process.platform === "win32") {
  for (const pause of windows ? PAUSES : []) {
    try {
      return work();
    } catch (error) {
      if (!TAKEN.has(error?.code)) throw error;
      Atomics.wait(sleeper, 0, 0, pause);
    }
  }
  return work();
}

/** A file or folder that may be gone already. */
export const remove = (file) =>
  patiently(() => fs.rmSync(file, { recursive: true, force: true }));
