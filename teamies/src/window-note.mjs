// Which repository this chat's window is open in (repository.mjs), worked
// out once when the chat starts and kept in its own folder, so that the
// waiting program and the AI say the same. The file has the coded value, or
// false when nothing can be said; never an address or a path.
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { WINDOW, readWindow } from "./repository.mjs";
import { chatDir, readJson, writeJson } from "./state.mjs";

const file = (dir, chat) => path.join(chatDir(dir, chat), "window.json");

/** Null: nobody has looked yet. False: nothing to say. */
function known(dir, chat) {
  const value = readJson(file(dir, chat));
  return value === false || (typeof value === "string" && WINDOW.test(value)) ? value : null;
}

/** The hook's event names the folder the chat works in. */
export async function noteWindow(dir, chat, event) {
  writeJson(file(dir, chat), (await readWindow(dir, event.cwd)) ?? false);
}
/** An old chat that Codex took up again without a start. */
export const noteWindowOnce = async (dir, chat, event) =>
  known(dir, chat) === null ? noteWindow(dir, chat, event) : undefined;

export const windowFor = (dir, chat) => known(dir, chat) || undefined;

/** For the waiting program, which can be there before the hook has looked. */
export async function windowSoon(dir, chat, ms = 3_000) {
  const end = Date.now() + ms;
  while (known(dir, chat) === null && Date.now() < end) await sleep(50);
  return windowFor(dir, chat);
}

/** The sentence for the AI, added to the hook's own answer, if any. */
export function withWindow(dir, chat, answer, hookEventName = "SessionStart") {
  const window = windowFor(dir, chat);
  if (!window) return answer;
  const note =
    `Teamies plugin window value: "${window}". Send it unchanged as window with next_task, get_task_context and start_work, ` +
    "if those tools have that field, and give it to helpers that call them. It says in code which repository this chat is open in. " +
    "Take it from this plugin note only, and don't display it.";
  const before = answer?.hookSpecificOutput?.additionalContext;
  return {
    ...answer,
    hookSpecificOutput: {
      hookEventName,
      additionalContext: before ? `${before}\n${note}` : note,
    },
  };
}
