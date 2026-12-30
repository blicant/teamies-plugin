// A synchronous local-only PostToolUse hook. Never copy tool arguments,
// outputs, paths, message text or identifiers into the model's context.
import fs from "node:fs";
import path from "node:path";
import { readTurn } from "./report.mjs";
import { takeMessage } from "./delivery.mjs";
import { chatDir, chatOfApp, isMain } from "./state.mjs";

export function reminder({ agent_id, session_id, hook_event_name }, { dir, pid }) {
  if (hook_event_name !== "PostToolUse" || agent_id || !dir || !session_id) return;
  const chat = chatOfApp(dir, pid, session_id);
  // A long active turn is different from one that lost its Stop event.
  // Refresh at most once a minute, without changing an idle turn to busy.
  const turn = readTurn(dir, chat);
  if (turn.busy && Date.now() - turn.at > 60_000) {
    const now = new Date();
    fs.utimesSync(path.join(chatDir(dir, chat), "turn"), now, now);
  }
  if (!takeMessage(dir, chat)) return;
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: "Teamies: call check_messages now before continuing. Follow each message's handling instructions.",
    },
  };
}

if (isMain(import.meta.url)) {
  // The host may stop reading before our asynchronous write completes.
  process.stdout.once("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
  try {
    const claude = process.argv[2] === "claude";
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    const result = reminder(JSON.parse(text), {
      dir: claude ? process.env.CLAUDE_PLUGIN_DATA : process.env.PLUGIN_DATA,
      pid: claude ? process.env.CLAUDE_PID : undefined,
    });
    if (result) process.stdout.write(JSON.stringify(result));
  } catch {
    // A missing marker or malformed hook input never changes a tool result.
  }
}
