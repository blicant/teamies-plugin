// Only a confirmed close can leave a receipt. A missing process could have crashed.
// Keep the receipt until the server acknowledges it, including when the host
// stops a hook partway through its last request.
import fs from "node:fs";
import path from "node:path";
import { remove } from "./files.mjs";
import { call } from "./api.mjs";
import { wake } from "./codex.mjs";
import { chatDir, listFiles, readJson, shortHash, writeJson, writeNewJson } from "./state.mjs";
import { windowFor } from "./window-note.mjs";

const prefix = (key) => "closing-" + shortHash(key.key) + "-";
const marker = (dir, key) => path.join(dir, "restart-" + shortHash(key.key));
const day = 86_400_000;

async function send(key, file, report) {
  let answer = await call(key, "chat", report, 1_000);
  if (answer.status === 400 && report.closedStarts) {
    answer = await call(key, "chat", { chat: report.chat, ended: true }, 1_000);
  }
  if (answer.status === 204 || answer.status === 401) remove(file);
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
      remove(file);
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
  const response = await call(key, "waiting", { chat, resume: true }, remaining, undefined, windowFor(dir, chat));
  if (response.status !== 200) return;
  remove(file);
  const kind = response.body?.waiting;
  if (response.body?.on && ["message", "answers", "resume", "task"].includes(kind)) {
    return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: wake(kind) } };
  }
}

// Only plugin-owned text can reach the chat, never a probe error or an address.
const notices = new Map([
  ["codex", "The Teamies plugin couldn’t find the command “codex” on this computer. Open a new terminal, check that “codex --version” works there, and start Codex from it."],
  ["connector", "The plugin couldn’t find the Teamies connector. Check your connection in the app, then open a new chat and write “connect Teamies”."],
  ["queue", "This Codex can’t queue tasks in an open chat. Write “check Teamies” or update the Codex CLI and open a new chat."],
  ["chat", "The plugin can’t identify this Codex chat. Write “check Teamies” or open a new chat in the Codex CLI."],
  ["window", "The plugin can’t tell which Codex terminal to use. Write “check Teamies” here or open a new chat in a single terminal for this folder."],
]);
// In exactly these words, and only Windows has this case.
notices.set("several", "Several Codex windows are open. Write check Teamies here, or keep only one open.");
if (process.platform === "win32") {
  notices.set("window", "The plugin can’t tell which Codex window this chat is in. Write “check Teamies” here, or open Codex in a new terminal.");
}

// Only the first conclusive main prompt gets the availability note. An atomic marker
// keeps simultaneous hooks from repeating it. Store no prompt or response.
export async function promptContext(dir, key, chat, status, deadline) {
  // Unknown leaves both the first-prompt note and restart receipt intact.
  // A later prompt will retry without a speculative waiting request.
  if (status !== "ready" && !notices.has(status)) return null;
  // A second window can open later, when the first prompt is long over.
  const once = status === "several" ? "said-several" : "first-prompt";
  const first = writeNewJson(path.join(chatDir(dir, chat), once), true);
  if (status === "ready") return null;
  const restart = key?.connected
    ? await onPrompt(dir, key, chat, deadline).catch(() => null) : null;
  if (!first) return restart || null;
  const note = "Tell the person once, exactly: " + notices.get(status);
  const context = restart?.hookSpecificOutput?.additionalContext;
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: context ? context + "\n" + note : note,
    },
  };
}
