// PreToolUse is local, silent and has no permission output. Only a short
// label may cross the gap between the tool call and SubagentStart.
import fs from "node:fs";
import path from "node:path";
import { patiently, remove } from "./files.mjs";
import { chatDir, chatOfApp, isMain, listFiles, readJson, readKey, shortHash, writeJson } from "./state.mjs";

export function shortTitle(value) {
  if (typeof value !== "string" || value.length > 80) return;
  // Exclude controls, line breaks, addresses, paths, filenames, assignments
  // and URLs. Check the whole string before doing any normalisation.
  if (!/^[\p{L}\p{M}\p{N} #(),!?_'’\-]+$/u.test(value)) return;
  if (!/\p{L}/u.test(value) || /[\p{L}\p{N}]{20}|\d{7}/u.test(value)) return;
  if (/(?:key|secret|token|bearer|password|passwd|credential|github_pat)/i.test(value)) return;
  if (/(?:^|[ _(-])(?:sk|pk|gh[pousr]|tmc|xox[baprs])[_-]/i.test(value)) return;
  if (/[a-f0-9]{12}/i.test(value)) return;
  if (/\b\d+ .+ (?:road|avenue|street|lane|drive|blvd|st|rd|ave)\b/i.test(value)) return;
  if (/\b[a-f0-9]{8}-[a-f0-9]{4}-/i.test(value)) return;
  return value.trim().replace(/ +/g, " ");
}

const prefix = (type) => "spawn-" + shortHash(type) + "-";

export function rememberTitle(event, { dir, app, pid }) {
  const claude = app === "claude";
  const allowed = claude ? ["Agent"] : ["spawn_agent", "collaborationspawn_agent"];
  if (!dir || !event.session_id || !event.tool_use_id || !allowed.includes(event.tool_name)) return;
  const input = event.tool_input;
  const type = claude ? input?.subagent_type || "general-purpose" : input?.agent_type || "default";
  const folder = chatDir(dir, chatOfApp(dir, pid, event.session_id));
  const file = path.join(folder, prefix(type) + shortHash(event.tool_use_id) + ".json");
  if (event.hook_event_name === "PostToolUseFailure") return remove(file);
  if (event.hook_event_name !== "PreToolUse") return;
  const key = readKey(dir);
  if (!key?.connected) return;
  const name = shortTitle(claude ? input?.description : input?.task_name);
  // Include an empty marker for an untitled launch. Otherwise a sibling's
  // title could be assigned to this helper by mistake.
  writeJson(file, {
    at: Date.now(),
    pairing: shortHash(key.key),
    name: claude ? name : name?.replaceAll("_", " "),
  });
}

export function takeTitle(dir, chat, type) {
  const folder = chatDir(dir, chat);
  const files = listFiles(folder, prefix(type)).filter((f) => f.endsWith(".json"));
  // Neither app includes the originating tool call id on SubagentStart.
  // Discard the whole ambiguous group rather than guessing by arrival order.
  // Mark the group before removing any files. A second process might
  // otherwise see just the last file while the first process is cleaning up.
  const overlap = path.join(folder, prefix(type) + "overlap");
  if (files.length > 1) writeJson(overlap, { at: Date.now() });
  let label;
  for (const file of files) {
    const source = path.join(folder, file);
    const pending = readJson(source);
    try {
      patiently(() => fs.unlinkSync(source));
    } catch {
      // Another hook claimed it.
      continue;
    }
    const age = Date.now() - pending?.at;
    if (pending?.at <= readJson(overlap)?.at) continue;
    if (files.length === 1 && age >= 0 && age <= 5_000) {
      const key = readKey(dir);
      if (key?.connected && pending.pairing === shortHash(key.key)) label = shortTitle(pending.name);
    }
  }
  return label;
}

if (isMain(import.meta.url)) {
  try {
    const claude = process.argv[2] === "claude";
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    rememberTitle(JSON.parse(text), {
      dir: claude ? process.env.CLAUDE_PLUGIN_DATA : process.env.PLUGIN_DATA,
      pid: claude ? process.env.CLAUDE_PID : undefined,
      app: process.argv[2],
    });
  } catch {
    // Missing labels and unavailable local storage must never affect a launch.
  }
}
