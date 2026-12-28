// Advisory only. This entry point never writes to stdout or makes a decision.
// Neither the local marker nor a server response grants permission for a tool.
import fs from "node:fs";
import path from "node:path";
import { call } from "./api.mjs";
import { waiterOf } from "./codex.mjs";
import { helpersRunning, readTurn } from "./report.mjs";
import { chatDir, chatOfWindow, isAlive, isMain, readJson, readKey, writeJson } from "./state.mjs";
import { hasOpenWork } from "./unfinished.mjs";

const file = (dir, chat) => path.join(chatDir(dir, chat), "permission.json");

export async function clearPermission(dir, chat, deadline = Infinity) {
  const marker = file(dir, chat);
  const serial = readJson(marker)?.serial;
  if (!serial) return;
  fs.rmSync(marker, { force: true });
  const key = readKey(dir);
  if (!key?.connected || Date.now() - serial > 60 * 60_000 + 90_000) return;
  const remaining = Math.min(800, Math.floor(deadline - performance.now()));
  if (remaining > 0) await call(key, "chat", { chat, permission: { serial, open: false } }, remaining);
}

export async function signal(event, { dir, app, pid }) {
  if (!dir || event.agent_id || typeof event.session_id !== "string") return;
  const claude = app === "claude";
  const chat = claude ? chatOfWindow(dir, pid) : event.session_id;
  if (!chat || chat !== event.session_id) return;
  if (event.hook_event_name === "PostToolUse" || event.hook_event_name === "PostToolUseFailure") {
    return clearPermission(dir, chat);
  }
  if (claude) {
    // Only a chat with the live monitor of its own open window.
    if (!/^\d+$/.test(String(pid)) || Number(pid) < 1 || !isAlive(Number(pid)) || event.hook_event_name !== "Notification" ||
        event.notification_type !== "permission_prompt") return;
  } else {
    const waiter = waiterOf(dir, chat);
    if (!waiter || !isAlive(waiter) || event.hook_event_name !== "PermissionRequest" ||
        event.tool_name !== "Bash" || event.permission_mode !== "default") return;
  }
  if (!readTurn(dir, chat).busy || helpersRunning(dir, chat) || !hasOpenWork(dir, chat)) return;
  const key = readKey(dir);
  if (!key?.connected) return;
  const serial = Date.now();
  writeJson(file(dir, chat), { serial });
  await call(key, "chat", { chat, permission: { serial, open: true } }, 800);
}

if (isMain(import.meta.url)) {
  try {
    let text = "";
    for await (const part of process.stdin) text += part;
    const app = process.argv[2];
    await signal(JSON.parse(text), {
      app,
      dir: app === "claude" ? process.env.CLAUDE_PLUGIN_DATA : process.env.PLUGIN_DATA,
      pid: process.env.CLAUDE_PID,
    });
  } catch {
    // No retry, no output. Native prompts continue without Teamies.
  }
  process.exitCode = 0;
}
