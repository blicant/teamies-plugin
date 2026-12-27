// The server has counted a wake by the time the waiting program sees it.
// Persist only fixed kinds. A single message marker hands a whole burst to
// the next tool boundary, or to the waiting program when the turn ends.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { wake } from "./codex.mjs";
import { chatDir, listFiles, readJson, readKey, shortHash, writeJson, writeNewJson } from "./state.mjs";

const queued = (folder) => path.join(folder, "queued.json");
const accepted = (folder) => path.join(folder, "accepted.json");
const inbox = (folder) => path.join(folder, "inbox.json");
const isWork = (name) => /^wake-\d+-[0-9a-f-]{36}\.json$/.test(name);
const work = (folder) => listFiles(folder, "wake-").filter(isWork);
const isMessage = (kind) => kind === "message" || kind === "answers";

export function outbox(dir, chat) {
  const key = readKey(dir);
  if (!key?.connected) return null;
  const scope = shortHash(key.origin + "\0" + key.key);
  return path.join(chatDir(dir, chat), "delivery-" + scope);
}

export function pickup(dir, chat, prompt) {
  const folder = outbox(dir, chat);
  if (!folder) return;
  const entry = readJson(queued(folder));
  if (!entry || prompt !== wake(entry.kind)) return;
  if (isMessage(entry.kind)) takeMessage(dir, chat);
  if (isWork(entry.name)) fs.rmSync(path.join(folder, entry.name), { force: true });
  fs.rmSync(queued(folder), { force: true });
}

export function discard(dir, chat) {
  const folder = outbox(dir, chat);
  if (!folder) return;
  for (const file of [inbox(folder), queued(folder), accepted(folder), ...work(folder).map((f) => path.join(folder, f))]) {
    fs.rmSync(file, { force: true });
  }
}

// unlink is the claim, so parallel tools can't both remind the main chat.
export function takeMessage(dir, chat) {
  const folder = outbox(dir, chat);
  if (!folder) return false;
  try {
    fs.unlinkSync(inbox(folder));
    return true;
  } catch {
    return false;
  }
}

function reserve(folder, entry) {
  const previous = readJson(queued(folder));
  if (previous) {
    // A waiter may have crashed before calling the CLI. Keep a successful
    // submission until its exact prompt starts, however long the turn takes.
    if (readJson(accepted(folder))?.id === previous.id) return false;
    // The CLI times out after five seconds. Allow a second five for exit.
    if (Date.now() - previous.at < 10_000) return false;
    fs.rmSync(queued(folder), { force: true });
  }
  return writeNewJson(queued(folder), entry);
}

export function delivery({ dir, chat, codex, say, times, canSend, onSend }) {
  let timer;
  let sending = false;
  let delay = times.retryFrom;

  function remember(kind) {
    const folder = outbox(dir, chat);
    if (!folder) return;
    if (isMessage(kind)) {
      writeNewJson(inbox(folder), { kind });
    } else {
      writeJson(path.join(folder, `wake-${Date.now()}-${randomUUID()}.json`), { kind });
    }
  }

  async function send() {
    if (sending || timer || !canSend()) return;
    const folder = outbox(dir, chat);
    if (!folder) return;
    const message = readJson(inbox(folder));
    const name = !message && work(folder)[0];
    if (!message && !name) return;
    const file = name && path.join(folder, name);
    const kind = (message ?? readJson(file))?.kind;
    if (!["answers", "message", "task", "resume", "legacy"].includes(kind)) return;
    const id = randomUUID();
    if (codex && !reserve(folder, { kind, id, name, at: Date.now() })) return;
    sending = true;
    try {
      await say(kind);
      // A prompt can start before the command exits. A separate receipt
      // never re-creates a latch already removed by UserPromptSubmit.
      if (codex) writeJson(accepted(folder), { id });
      else if (message) fs.rmSync(inbox(folder), { force: true });
      if (file) fs.rmSync(file, { force: true });
      delay = times.retryFrom;
      onSend();
    } catch {
      // Retry the original notification, not /waiting. A racing pickup
      // already removed the work marker, even if the CLI then timed out.
      if (codex) {
        if (readJson(queued(folder))?.id !== id) return;
        fs.rmSync(queued(folder), { force: true });
      }
      timer = setTimeout(() => {
        timer = undefined;
        void send();
      }, delay);
      delay = Math.min(delay * 2, times.retryTo);
    } finally {
      sending = false;
    }
  }
  return { remember, send, stop: () => clearTimeout(timer) };
}
