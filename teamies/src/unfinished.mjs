// One marker per open work session. A task number, when known, is used
// only for the local Stop reminder. Never store the task title or text.
import fs from "node:fs";
import path from "node:path";
import { chatDir, listFiles, readJson, shortHash, writeJson } from "./state.mjs";

const numberOf = (value) =>
  typeof value === "string" && /^#[1-9]\d{0,14}$/.test(value) ? value : undefined;

export function rememberTask(dir, chat, task) {
  const number = numberOf(task?.number);
  if (number && typeof task.id === "string" && /^[a-f0-9]{24}$/.test(task.id)) {
    writeJson(path.join(chatDir(dir, chat), "task-" + shortHash(task.id)), { number });
  }
}

export function recordWork(dir, chat, tool, id, pending, taskId) {
  const folder = chatDir(dir, chat);
  const marker = path.join(folder, "open-" + shortHash(id));
  if (pending || tool === "set_blocked" || tool === "finish_work") {
    fs.rmSync(marker, { force: true });
  } else if (tool === "start_work" || tool === "log_update") {
    const number = numberOf(taskId) ?? numberOf(readJson(marker)?.number) ??
      numberOf(readJson(path.join(folder, "task-" + shortHash(taskId)))?.number);
    writeJson(marker, { number });
  }
}

const reminded = (dir, chat) => path.join(chatDir(dir, chat), "reminded");

export function newTurn(dir, chat) {
  fs.rmSync(reminded(dir, chat), { force: true });
}

const openMarkers = (dir, chat) => listFiles(chatDir(dir, chat), "open-")
  .filter((name) => !name.includes("."));

export const hasOpenWork = (dir, chat) => openMarkers(dir, chat).length > 0;

export function remindOnce(dir, chat, event) {
  if (event.stop_hook_active || event.agent_id) return null;
  const open = openMarkers(dir, chat);
  if (!open.length) return null;
  // Two overlapping Stop calls, or another stop without a new user turn.
  try {
    fs.writeFileSync(reminded(dir, chat), "", { flag: "wx", mode: 0o600 });
  } catch {
    return null;
  }
  const subject = open.length === 1
    ? (numberOf(readJson(path.join(chatDir(dir, chat), open[0]))?.number) ?? "A task") + " is"
    : open.length + " tasks are";
  return {
    decision: "block",
    reason: `Teamies: ${subject} still open. This is a reminder, not an error. Check the unfinished Teamies work in this chat. For each unfinished task, finish_work if done or set_blocked if you need the person. Leave outstanding questions open. If only outside checks are pending, say so and end the turn. Do not start other work.`,
  };
}
