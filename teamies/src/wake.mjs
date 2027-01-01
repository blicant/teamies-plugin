// The two manifests ship together, with the same version. A missing
// manifest must never stop a hook or an otherwise valid report.
import { readFileSync } from "node:fs";

function versionOfPlugin() {
  try {
    const file = new URL("../.codex-plugin/plugin.json", import.meta.url);
    const { version } = JSON.parse(readFileSync(file, "utf8"));
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) return version;
  } catch {}
}
const version = versionOfPlugin();

export function manualReason(status) {
  switch (status) {
    // Without the command there is no queue either.
    case "codex":
    case "queue": return "no_queue";
    case "several":
    case "window": return "no_window";
  }
}

export function pluginHeader(name, reason) {
  if (!version || (name !== "chat" && name !== "waiting")) return {};
  // Only the waiting program can say it is actually waiting.
  const wake = name === "waiting"
    ? typeof WebSocket === "function" ? "yes" : "no_socket"
    : ["no_queue", "no_window"].includes(reason) ? reason : null;
  return { "x-teamies-plugin": version + (wake ? "; wake=" + wake : "") };
}
