// What the waiting program does differently beside a Codex window on Windows.
// A task may start only while the window is certainly the one the hook found.
// It looks every 30 seconds, and again right before each start.
//
// With Codex' server the window must also be the only one that is open. When a
// second Codex opens, the program stays but asks Teamies nothing and starts
// nothing; when only the first one is left, it goes on by itself. A window
// without the server runs its chat itself, so others don't matter to it.
import fs from "node:fs";
import path from "node:path";

import { readTurn } from "./report.mjs";
import { chatDir, isAlive, readJson, writeJson } from "./state.mjs";
import { knownIn, startFile } from "./windows-start.mjs";
import { isOnlyWindow, isStillThere, readList, watchWindow } from "./windows-window.mjs";

export const TIMES = {
  beat: 30_000,
  /** The hook writes this program's number down soon after its start. */
  noted: 3_000,
  /** "codex exec" ends right after its turn. A window is still there. */
  settle: 10_000,
  look: 1_000,
  /** PowerShell says at once that the window ended, and whether well. */
  word: 5_000,
};
/** PowerShell that can't look so often in a row won't do it the next time. */
const LOOKS = 3;
const IN_A_ROW = 60_000;

/** For status.mjs and the next prompt: only whether things worked. */
const noteFile = (dir, chat) => path.join(chatDir(dir, chat), "waiting.json");

/**
 * Stays with the window. `begin` once it is time to wait for tasks, `gone`
 * when the window has ended, `leave` when nobody wants this program any more.
 */
export function stayWith({ dir, chat, window, server, wanted, say, begin, gone, leave, times = TIMES, watch = watchWindow, list = readList }) {
  const pid = parseInt(window, 10);
  const direct = server === "none";
  const startedAt = Date.now();
  let sure = false;
  let over = false;
  let begun = false;
  let failed = 0;
  let watcher;

  const note = (what) => {
    const before = readJson(noteFile(dir, chat)) ?? {};
    if (Object.entries(what).every(([name, value]) => before[name] === value)) return;
    if (wanted()) writeJson(noteFile(dir, chat), { ...before, ...what });
  };
  const judge = (rows) => {
    sure = !over && (direct ? isStillThere(rows, window)
      : isOnlyWindow(rows, window, { server, ...knownIn(dir) }));
    note({ held: !sure });
    return sure;
  };

  const ended = (clean) => {
    if (over) return;
    sure = false;
    over = true;
    clearInterval(timer);
    gone(clean);
  };

  const look = () => {
    const at = Date.now();
    watcher = watch(window, {
      listed: judge,
      closed: ended,
      lost() {
        sure = false;
        if (!isAlive(pid)) return ended(false);
        failed = Date.now() - at > IN_A_ROW ? 1 : failed + 1;
        if (failed < LOOKS) return look();
        // Nothing is certain without it. The person hears so at the next start.
        if (wanted()) writeJson(startFile(dir, chat), { status: "window", why: "search" });
        leave();
      },
    });
  };

  const sayIfSure = async (line) => {
    const rows = await list().catch(() => null);
    if (!rows) sure = false;
    if (!rows || !judge(rows) || !wanted()) throw new Error("Not certain now");
    try {
      await say(line);
    } catch (error) {
      note({ queued: false });
      throw error;
    }
    note({ queued: true });
  };

  /** A Codex that runs one turn and ends is never given a task. */
  const isSettled = () => {
    const turn = readTurn(dir, chat);
    return !direct || (!turn.busy && Date.now() - turn.at >= times.settle);
  };
  let beatAt = 0;
  let goneAt = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    if (!isAlive(pid)) {
      goneAt ||= now;
      if (now - goneAt > times.word) return ended(false);
    }
    if (now - startedAt < times.noted) return;
    if (!wanted()) return begun ? undefined : leave();
    if (now - beatAt >= times.beat) {
      beatAt = now;
      try {
        fs.utimesSync(path.join(chatDir(dir, chat), "waiter.json"), new Date(), new Date());
      } catch {
        // The chat has just ended.
      }
    }
    if (!begun && sure && isSettled()) {
      begun = true;
      begin({ say: sayIfSure, sure: () => sure, heardBack: (status, on) => note({ status, on }) });
    }
  }, times.look);
  look();
  process.once("exit", () => watcher.stop());

  return { isOpen: () => !over };
}
