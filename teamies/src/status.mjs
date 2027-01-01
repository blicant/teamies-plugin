// For a person who wonders why nothing starts by itself: `node status.mjs`.
// It reads the plugin's own folder on this computer, changes nothing, calls
// nobody, and prints only fixed sentences, times and numbers of chats. So its
// whole output can be passed on: no name, path, address, key or id is in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { waiterRunsIn } from "./codex.mjs";
import { isMain, listFiles, readJson, readKey } from "./state.mjs";
import { pluginHeader } from "./wake.mjs";

const WHY = new Map([
  ["codex", "the command codex was not found"],
  ["queue", "this Codex can’t queue tasks: update it"],
  ["unlinked", "no open Codex belongs to this chat for certain"],
  ["program", "this Codex was not opened by hand in a terminal the plugin knows"],
  ["several", "several Codex windows are open. Each one that was opened with codex --no-daemon starts its own tasks"],
  ["search", "Windows didn’t say in time which programs run"],
  ["slow", "Codex didn’t answer in time"],
  ["no_queue", "this Codex can’t queue tasks: update it"],
  ["no_window", "the plugin can’t tell which terminal this chat is in"],
]);
const KINDS = new Map([
  ["codex", WHY.get("codex")],
  ["retry", "Codex didn’t say in time which Teamies it uses"],
]);

/** The data folder Codex gives a plugin that is installed in `program`. */
export function dataOf(program) {
  const parts = program.split(path.sep);
  const at = parts.lastIndexOf("cache");
  const [market, plugin] = parts.slice(at + 1);
  return at > 0 && parts[at - 1] === "plugins" && plugin
    ? path.join(parts.slice(0, at).join(path.sep), "data", `${plugin}-${market}`) : null;
}

const ago = (ms) => ms < 90_000 ? "just now" : ms < 5_400_000
  ? `${Math.round(ms / 60_000)} minutes ago` : `${Math.round(ms / 3_600_000)} hours ago`;

/** Where the chat is open, in fixed words: no name, id or path. */
function placeIn(read) {
  const first = read("window.json");
  const kept = read("window-kept.json");
  const { window, folder } = (first && kept?.from === first.window ? kept.note : first) || {};
  if (!window) return "not known, so tasks of any project may start here";
  const unread = String(window).endsWith("~");
  if (!folder && unread) return "a repository with a remote the plugin can’t read, so tasks of any project with a repository may start here";
  if (!folder) return String(window).includes(".") ? "a repository on a server" : "no place, such as your home folder or a temporary one";
  return {
    adds: "a folder without teamies.json yet",
    there: "a folder with teamies.json",
    changes: "a copy of another folder, with the same teamies.json",
    local: "a folder that takes no teamies.json, so it counts on this computer only",
  }[folder.file] ?? "not known";
}

function aboutChat(folder, chat) {
  const read = (name) => readJson(path.join(folder, name));
  return [...aboutWaiting(read, chat), `place: ${placeIn(read)}`];
}

function aboutWaiting(read, chat) {
  const start = read("start.json");
  const without = read("no-connector");
  if (!chat.runs) {
    const why = without ? KINDS.get(without) ?? "Codex has no connector called teamies"
      : WHY.get(start?.why) ?? WHY.get(start?.status) ?? WHY.get(read("manual")) ?? (start?.status === "ready" ? "it ended, and the next message starts it again" : "no reason was noted");
    return [`waiting program: not running, because ${why}`];
  }
  // Only the program on Windows notes the rest.
  if (!start) return ["waiting program: running"];
  const { status, on, queued, held } = read("waiting.json") ?? {};
  if (held) return ["waiting program: running, but it starts nothing while several Codex windows are open. Each one that was opened with codex --no-daemon starts its own tasks"];
  const answer = status === undefined ? "not asked yet: that begins after the first turn"
    : status === 0 ? "can’t be reached" : status === 200 && on ? "answers, tasks may start"
    : status === 200 ? "answers, but starting by itself is off there" : `answers with error ${Number(status)}`;
  return [
    "waiting program: running",
    `Teamies: ${answer}`,
    `last start in this chat: ${queued === undefined ? "none yet" : queued ? "worked" : "Codex didn’t take it"}`,
  ];
}

export function status(dir, now = Date.now()) {
  const version = pluginHeader("chat")["x-teamies-plugin"] ?? "unknown";
  const lines = [`Teamies plugin ${version}, Node ${process.versions.node}, ${process.platform}`];
  if (!dir || !fs.existsSync(dir)) return [...lines, "No chat has used the plugin yet, or its hooks aren’t trusted."];
  const key = readKey(dir);
  lines.push(`This computer: ${key?.connected ? "connected" : "not connected yet"}`);
  const chats = listFiles(path.join(dir, "chats"), "").flatMap((name) => {
    const folder = path.join(dir, "chats", name);
    try {
      const at = Math.max(...listFiles(folder, "").map((file) => fs.statSync(path.join(folder, file)).mtimeMs));
      return now - at < 24 * 3_600_000 ? [{ folder, at, runs: waiterRunsIn(folder) }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.at - a.at).slice(0, 10);
  if (!chats.length) lines.push("No open chat of the last day.");
  chats.forEach((chat, i) => {
    lines.push(`Chat ${i + 1}, last active ${ago(now - chat.at)}`);
    lines.push(...aboutChat(chat.folder, chat).map((line) => `  ${line}`));
  });
  return lines;
}

if (isMain(import.meta.url)) {
  const dir = process.env.PLUGIN_DATA || dataOf(fileURLToPath(import.meta.url));
  console.log(status(dir).join("\n"));
}
