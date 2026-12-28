// Only a confirmed close can leave a receipt. A missing process could have crashed.
// Keep the receipt until the server acknowledges it, including when the host
// stops a hook partway through its last request.
import fs from "node:fs";
import path from "node:path";
import { call } from "./api.mjs";
import { wake } from "./codex.mjs";
import { chatDir, listFiles, readJson, shortHash, writeJson, writeNewJson } from "./state.mjs";

const prefix = (key) => "closing-" + shortHash(key.key) + "-";
const marker = (dir, key) => path.join(dir, "restart-" + shortHash(key.key));
const day = 86_400_000;

async function send(key, file, report) {
  let answer = await call(key, "chat", report, 1_000);
  if (answer.status === 400 && report.closedStarts) {
    answer = await call(key, "chat", { chat: report.chat, ended: true }, 1_000);
  }
  if (answer.status === 204 || answer.status === 401) fs.rmSync(file, { force: true });
  return answer.status;
}

export function closeReceipt(dir, key, chat, closedStarts) {
  const file = path.join(dir, prefix(key) + shortHash(chat));
  const report = { chat, ended: true, ...(closedStarts.length ? { closedStarts } : {}) };
  writeJson(file, report);
  if (closedStarts.length) writeJson(marker(dir, key), { at: Date.now() });
  return () => send(key, file, report);
}

export async function retryClose(dir, key, chat) {
  if (!key.connected) return;
  const files = listFiles(dir, prefix(key)).filter((name) => !name.includes("."));
  await Promise.all(files.slice(-5).map(async (name) => {
    const file = path.join(dir, name);
    const report = readJson(file);
    if (!report?.ended) return;
    // Never replay a close over an app that has reopened the very same chat.
    if (report.chat === chat || Date.now() - fs.statSync(file).mtimeMs >= day) {
      fs.rmSync(file, { force: true });
      return;
    }
    await send(key, file, report).catch(() => {});
  }));
}

// Hosts without a background queue can use the next prompt. Ask once only
// after this computer closed work. Only a fixed response kind reaches the AI.
export async function onPrompt(dir, key, chat, deadline = Infinity) {
  if (!key?.connected) return;
  const file = marker(dir, key);
  const pending = readJson(file);
  if (!pending || Date.now() - pending.at >= day) return;
  const remaining = Math.min(1_500, Math.floor(deadline - performance.now()));
  if (remaining < 250) return;
  const response = await call(key, "waiting", { chat, resume: true }, remaining);
  if (response.status !== 200) return;
  fs.rmSync(file, { force: true });
  const kind = response.body?.waiting;
  if (response.body?.on && ["message", "answers", "resume", "task"].includes(kind)) {
    return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: wake(kind) } };
  }
}

// Only the first conclusive main prompt gets the availability note. An atomic marker
// keeps simultaneous hooks from repeating it. Store no prompt or response.
export async function promptContext(dir, key, chat, automatic, deadline) {
  // Unknown leaves both the first-prompt note and restart receipt intact.
  // A later prompt will retry without a speculative waiting request.
  if (automatic === undefined) return null;
  const first = writeNewJson(path.join(chatDir(dir, chat), "first-prompt"), true);
  if (automatic && key?.connected) return null;
  const restart = !automatic && key?.connected
    ? await onPrompt(dir, key, chat, deadline).catch(() => null) : null;
  if (!first) return restart || null;
  const note = "Tell the person once, exactly: This chat can't start Teamies tasks by itself. Write “check Teamies” to begin.";
  const context = restart?.hookSpecificOutput?.additionalContext;
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: context ? context + "\n" + note : note,
    },
  };
}
