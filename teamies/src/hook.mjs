// One hook program for Claude Code and Codex: `node hook.mjs <claude|codex>`,
// with the app's event on standard input. It offers the connection at
// startup, then may remind the agent once before a turn ends. It never
// grants permissions.
import fs from "node:fs";
import path from "node:path";
import { remove } from "./files.mjs";
import { markAttempt, offeredKey, offerAtStart, offerAtPrompt, pairingNotice } from "./pairing.mjs";
import { retryClose, promptContext } from "./restart.mjs";
import { pickup, discard } from "./delivery.mjs";
import { newSession, endTurn } from "./rate-limits.mjs";
import { clearPermission } from "./permission.mjs";
import { takeTitle } from "./helper-title.mjs";
import { personWrote, waitsHere } from "./answer-here.mjs";
import { newTurn, recordWork, rememberTask, remindOnce } from "./unfinished.mjs";
import { codexAddress, isCodexMissing, startWaiter } from "./codex.mjs";
import { manualReason } from "./wake.mjs";
import { keptNotice, noteWindow, noteWindowOnce, withNewWindow, withWindow } from "./window-note.mjs";
import { tell, forgetStart, rememberStart, end, flush, note, setTurn, readTurn, helpersRunning, helperJustFinished } from "./report.mjs";
import {
  chatDir,
  readJson,
  chatOfApp,
  writeJson,
  dropKey,
  endApp,
  isMain,
  keyConnected,
  keyFor,
  keyRefused,
  originOf,
  readKey,
  tidy,
} from "./state.mjs";

/** The result of a Teamies tool, however the app wraps it. */
export function toolResult(response) {
  if (typeof response === "string") {
    try {
      return toolResult(JSON.parse(response));
    } catch {
      return null;
    }
  }
  if (Array.isArray(response)) {
    // Codex puts a line about the time it took before the answer itself.
    for (const { text } of response) {
      const result = typeof text === "string" ? toolResult(text) : null;
      if (result) return result;
    }
    return null;
  }
  if (!response || typeof response !== "object") return null;
  if (response.structuredContent) return response.structuredContent;
  if (response.content) return toolResult(response.content);
  return response;
}

/** What Teamies said to the fingerprint the AI passed on. */
async function connectAnswered(dir, chat, event) {
  const key = offeredKey(dir, chat, event);
  if (!key || key.connected) return;
  const said = event.tool_response ?? event.error;
  const result = toolResult(said);
  if (result?.connected === true) {
    keyConnected(dir, key.key);
    // Teamies ends a key that nothing has used within a day, and in many
    // chats no waiting program runs. So it is used now, with an empty report.
    note(dir, chat, { reason: readJson(path.join(chatDir(dir, chat), "manual")) });
    return flush(dir, chat, 0);
  }
  // Claude Code may put words of its own around an error.
  const text = typeof said === "string" ? said : JSON.stringify(said ?? "");
  const code = result?.error ?? /\\?"error\\?":\\?"(\w+)/.exec(text)?.[1];
  // Somebody else's key: this one can never work.
  if (code === "conflict") return dropKey(dir, key.key);
  keyRefused(dir, key.key, code === "ai_computers_full");
}

export async function handle(event, { app, dir, address, pid, record }) {
  const id = event.session_id;
  if (typeof id !== "string" || !id || !dir) return null;
  const chat = chatOfApp(dir, pid, id);
  // Leave time for hook startup and output in the host's five seconds.
  // Connector retry, cleanup, all probes and fallback share this deadline.
  const prompt = event.hook_event_name === "UserPromptSubmit";
  const deadline = performance.now() + 4_100;
  const signal = prompt ? AbortSignal.timeout(4_100) : undefined;
  let recovered;
  // A key from another open chat does not prove this one has a connector.
  const manual = path.join(chatDir(dir, chat), "manual");
  const missing = path.join(chatDir(dir, chat), "no-connector");
  if (event.hook_event_name !== "SessionStart" && fs.existsSync(missing)) {
    if (event.agent_id || !prompt) {
      if (!event.agent_id && event.hook_event_name === "SessionEnd") endApp(dir, pid);
      return null;
    }
    const without = readJson(missing);
    if (app !== "codex" || without !== "retry") {
      return promptContext(dir, null, chat, without === "codex" ? "codex" : "connector");
    }
    const from = await codexAddress(signal, event.cwd);
    if (from === undefined || signal.aborted) return null;
    const origin = originOf(from);
    if (!origin) return promptContext(dir, null, chat, "connector");
    recovered = keyFor(dir, origin);
    remove(missing);
    if (deadline - performance.now() > 2_300) await retryClose(dir, recovered, chat).catch(() => {});
  }
  async function finishTurn(limited) {
    const refresh = app === "claude" && readTurn(dir, chat).busy && !helpersRunning(dir, chat);
    setTurn(dir, chat, "idle");
    if (refresh) await endTurn(dir, chat, id, pid, limited).catch(() => {});
    return null;
  }
  switch (event.hook_event_name) {
    case "SessionStart": {
      if (event.agent_id) return null;
      // In the middle of a turn: nothing about the chat has changed, but the
      // AI may have lost the note.
      if (event.source === "compact") return readKey(dir) ? withWindow(dir, chat, null) : null;
      if (app === "claude" && !event.agent_id) newSession(dir, chat, id);
      setTurn(dir, chat, "idle");
      tidy(dir);
      // Before anything that waits for the network: the waiting program of
      // this chat asks as soon as it knows.
      await noteWindow(dir, chat, event).catch(() => {});
      const startup = AbortSignal.timeout(13_000);
      const from = app === "codex" ? await codexAddress(startup, event.cwd) : address;
      const origin = originOf(from);
      if (!origin) {
        // Claude /clear can omit the address but keeps its paired window.
        const sameWindow = app === "claude" && event.source === "clear" && chat !== id;
        const gone = app === "codex" && from === null && isCodexMissing(event.cwd);
        if (!event.agent_id && !sameWindow) {
          // Said again at each start, because it is easy to put right.
          if (gone) remove(path.join(chatDir(dir, chat), "first-prompt"));
          writeJson(missing, gone ? "codex" : app === "codex" && from === undefined ? "retry" : true);
        }
        return null;
      }
      if (!event.agent_id) remove(missing);
      const key = keyFor(dir, origin);
      if (!event.agent_id) await retryClose(dir, key, chat).catch(() => {});
      if (app === "codex") {
        const reason = manualReason(await startWaiter(dir, chat, event, startup));
        if (!key.connected) writeJson(manual, reason ?? null);
        // No waiter will call for this chat. The first pairing already
        // includes the reason, so only a returning chat needs this report.
        else if (reason && !startup.aborted) {
          await tell(dir, key, { chat }, 1_000, reason).catch(() => {});
        }
      }
      return withWindow(dir, chat, offerAtStart(dir, chat, key));
    }
    case "UserPromptSubmit": {
      // Codex says this of a helper too, with the chat's own id.
      if (event.agent_id) return null;
      if (signal.aborted) return null;
      const clearing = Promise.all([
        clearPermission(dir, chat, deadline),
        personWrote(dir, chat, event.prompt),
      ]).catch(() => {});
      newTurn(dir, chat);
      setTurn(dir, chat, "busy");
      if (app === "codex") pickup(dir, chat, event.prompt);
      await noteWindowOnce(dir, chat, event).catch(() => {});
      // Codex may take up an old chat again without a new start.
      const key = readKey(dir);
      const status = !key ? "connector" : app === "claude" ? "ready"
        : await startWaiter(dir, chat, event, signal).catch(() => undefined);
      await clearing;
      // A slow queue probe does not prevent pairing with the connector.
      if (key && !key.connected) {
        if (app === "codex" && status) writeJson(manual, manualReason(status) ?? null);
        return offerAtPrompt(dir, chat, key, recovered);
      }
      if (signal.aborted) return null;
      return withNewWindow(dir, chat, await promptContext(dir, key, chat, status, deadline));
    }
    case "Stop": {
      if (event.agent_id) return null;
      await clearPermission(dir, chat).catch(() => {});
      if (app === "claude" && Array.isArray(event.background_tasks) &&
          event.background_tasks.some((task) => task?.type === "shell")) return finishTurn(false);
      if (helpersRunning(dir, chat) || helperJustFinished(dir, chat)) return finishTurn(false);
      const reminder = remindOnce(dir, chat, event);
      const kept = keptNotice(dir, chat);
      if (reminder && app === "claude") {
        return { ...kept, hookSpecificOutput: { hookEventName: "Stop", additionalContext: reminder.reason } };
      }
      if (reminder) return { ...kept, ...reminder };
      await finishTurn(false);
      return kept ?? pairingNotice(dir, chat);
    }
    case "StopFailure":
    case "Interrupt":
      if (event.agent_id) return null;
      await clearPermission(dir, chat).catch(() => {});
      return finishTurn(event.hook_event_name === "StopFailure" && event.error === "rate_limit");
    case "PreToolUse":
      markAttempt(dir, chat, event);
      return null;
    case "PostToolUse":
    case "PostToolUseFailure": {
      if (!event.agent_id && !record) await clearPermission(dir, chat).catch(() => {});
      if (String(event.tool_name).endsWith("connect_helper")) {
        await connectAnswered(dir, chat, event);
        return null;
      }
      const result = toolResult(event.tool_response);
      const tool = String(event.tool_name).split("__").at(-1);
      if (record && (tool === "next_task" || tool === "get_task_context")) {
        rememberTask(dir, chat, result?.task);
        return null;
      }
      const work = result?.work?.sessionId;
      if (typeof work !== "string" || !/^[a-f0-9]{24}$/.test(work)) return null;
      if (record) {
        const asked = result.forPlugin?.waits === true;
        if (tool === "start_work" || tool === "finish_work") waitsHere(dir, chat, work, asked);
        const waiting = asked || result.openQuestions || result.work.blocked || result.stopRequested;
        recordWork(dir, chat, tool, work, waiting, event.tool_input?.taskId);
        if (tool === "finish_work") forgetStart(dir, chat, work);
        if (tool !== "start_work") return null;
      }
      rememberStart(dir, chat, work, result.work.entryId);
      // Teamies doesn't know yet where this project's tasks start.
      const place = result.forPlugin?.place === true;
      note(dir, chat, { works: [work], ...(place ? { place } : {}) });
      await flush(dir, chat, 0);
      return null;
    }
    case "SubagentStart": {
      if (!event.agent_id || !event.agent_type) return null;
      const helper = { id: event.agent_id, type: String(event.agent_type) };
      const name = takeTitle(dir, chat, helper.type);
      if (name) helper.name = name;
      note(dir, chat, { helper });
      await flush(dir, chat);
      return null;
    }
    case "SubagentStop":
      if (event.agent_id && note(dir, chat, { done: event.agent_id })) {
        await flush(dir, chat);
      }
      return null;
    case "SessionEnd":
      // These end a chat, not its window: what waits goes on.
      if (event.agent_id || ["clear", "resume", "compact"].includes(event.reason)) return null;
      discard(dir, chat);
      endApp(dir, pid);
      await end(dir, chat);
      return null;
    default:
      return null;
  }
}

async function readInput() {
  let text = "";
  for await (const part of process.stdin) text += part;
  return JSON.parse(text);
}

if (isMain(import.meta.url)) {
  // The host may stop reading before our asynchronous write completes.
  process.stdout.once("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
  const { env, argv } = process;
  const app = argv[2] === "codex" ? "codex" : "claude";
  const claude = app === "claude";
  try {
    const answer = await handle(await readInput(), {
      app,
      record: argv[3] === "record",
      dir: claude ? env.CLAUDE_PLUGIN_DATA : env.PLUGIN_DATA,
      address: env.CLAUDE_PLUGIN_OPTION_ADDRESS,
      pid: claude ? env.CLAUDE_PID : undefined,
    });
    if (answer) process.stdout.write(JSON.stringify(answer));
  } catch {
    // Teamies can't be reached, or an event we don't know: the chat goes on.
  }
  process.exitCode = 0;
}
