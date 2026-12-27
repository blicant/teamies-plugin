// An empty marker per open work session in this chat. It carries no task
// number, text, or credentials. Hook processes may overlap across helpers.
import fs from "node:fs";
import path from "node:path";
import { chatDir, listFiles, shortHash, writeJson } from "./state.mjs";

export function recordWork(dir, chat, tool, id, pending) {
  const folder = chatDir(dir, chat);
  const marker = path.join(folder, "open-" + shortHash(id));
  if (pending || tool === "set_blocked" || tool === "finish_work") {
    fs.rmSync(marker, { force: true });
  } else if (tool === "start_work" || tool === "log_update") {
    writeJson(marker, {});
  }
}

const reminded = (dir, chat) => path.join(chatDir(dir, chat), "reminded");

export function newTurn(dir, chat) {
  fs.rmSync(reminded(dir, chat), { force: true });
}

export const hasOpenWork = (dir, chat) => listFiles(chatDir(dir, chat), "open-").length > 0;

export function remindOnce(dir, chat, event) {
  if (event.stop_hook_active || event.agent_id) return null;
  if (!hasOpenWork(dir, chat)) return null;
  // Two overlapping Stop calls, or another stop without a new user turn.
  try {
    fs.writeFileSync(reminded(dir, chat), "", { flag: "wx", mode: 0o600 });
  } catch {
    return null;
  }
  return {
    decision: "block",
    reason: "Check the unfinished Teamies work in this chat. For each unfinished task, finish_work if done or set_blocked if you need the person. Leave outstanding questions open. If only outside checks are pending, say so and end the turn. Do not start other work.",
  };
}
