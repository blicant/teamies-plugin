// An agent was started where the project's tasks don't start, and waits for
// its person. They can answer in Teamies or here in the chat. When they write
// here, Teamies hears that they did, never what, and takes its question away,
// so that nobody is asked twice. It is no yes: that is for the agent to read.
//   waits-<id>   one file for each task that waits for that answer
import path from "node:path";

import { remove } from "./files.mjs";
import { tell } from "./report.mjs";
import { chatDir, listFiles, readJson, readKey, shortHash, writeJson } from "./state.mjs";

const TIME_MS = 1_000;
const MOST = 3;

/** After start_work: whether Teamies has asked the person about this task. */
export function waitsHere(dir, chat, work, waits) {
  const file = path.join(chatDir(dir, chat), "waits-" + shortHash(work));
  if (waits) writeJson(file, { work });
  else remove(file);
}

/**
 * Not a reminder of ours, a notice of the app or a command for it. An editor
 * puts the open file before what somebody wrote, and a pasted text has a line
 * around it. No app says where a prompt is from, so a scheduled or queued one
 * counts as well: it only takes the question away, and is no yes.
 */
const isTyped = (prompt) =>
  typeof prompt === "string" && /^\s*(?:<(?:ide_|pasted_content)|(?!Teamies:|[<\/])\S)/.test(prompt);

export async function personWrote(dir, chat, prompt) {
  const folder = chatDir(dir, chat);
  const names = listFiles(folder, "waits-").filter((name) => !name.includes(".")).slice(0, MOST);
  if (!names.length || !isTyped(prompt)) return;
  const key = readKey(dir);
  await Promise.all(names.map(async (name) => {
    const file = path.join(folder, name);
    const work = readJson(file)?.work;
    if (!key?.connected || typeof work !== "string") return remove(file);
    const { status } = await tell(dir, key, { chat }, TIME_MS, undefined, { place: `wrote;${work}` })
      .catch(() => ({ status: 503 }));
    // Not reachable: the next prompt says it. Nobody waits for it.
    if (status < 500 && status !== 429) remove(file);
  }));
}
