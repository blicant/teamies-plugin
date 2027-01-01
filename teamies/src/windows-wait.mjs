// What the waiting program does differently beside a Codex window on Windows.
// It begins only when the window is certainly the one the hook found, and a
// task may start only while that is certain.
import fs from "node:fs";
import path from "node:path";

import { readTurn } from "./report.mjs";
import { chatDir, isAlive, readJson, writeJson } from "./state.mjs";
import { startFile } from "./windows-start.mjs";
import { watchWindow } from "./windows-window.mjs";

export const TIMES = {
  beat: 30_000,
  /** The hook writes this program's number down right after its start. */
  noted: 1_000,
  /** "codex exec" ends right after its turn. A window is still there. */
  settle: 10_000,
  look: 1_000,
};
/** PowerShell that can't look so often in a row won't do it the next time. */
const LOOKS = 3;
const IN_A_ROW = 60_000;

export const noteFile = (dir, chat) => path.join(chatDir(dir, chat), "waiting.json");

/**
 * Stays with the window. `begin` once it is time to wait for tasks, `gone`
 * when the window has ended, `leave` when nobody wants this program any more.
 */
export function stayWith({ dir, chat, window, direct, wanted, say, begin, gone, leave, times = TIMES, watch = watchWindow }) {
  const pid = parseInt(window, 10);
  const startedAt = Date.now();
  let sure = false;
  let over = false;
  let begun = false;
  let failed = 0;
  let watcher;

  const look = () => {
    const at = Date.now();
    watcher = watch(window, {
      here() {
        sure = true;
      },
      closed(clean) {
        sure = false;
        over = true;
        clearInterval(timer);
        gone(clean);
      },
      lost() {
        sure = false;
        failed = Date.now() - at > IN_A_ROW ? 1 : failed + 1;
        if (failed < LOOKS) return look();
        // Nothing is certain without it. The person hears so at the next start.
        if (wanted()) writeJson(startFile(dir, chat), { status: "window", why: "search" });
        leave();
      },
    });
  };

  /** For status.mjs: only whether the last call and the last start worked. */
  const note = (what) => {
    const before = readJson(noteFile(dir, chat)) ?? {};
    if (Object.entries(what).every(([name, value]) => before[name] === value)) return;
    if (wanted()) writeJson(noteFile(dir, chat), { ...before, ...what });
  };
  const sayAndNote = async (line) => {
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
  const timer = setInterval(() => {
    const now = Date.now();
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
      begin({ say: sayAndNote, sure: () => sure, heardBack: (status, on) => note({ status, on }) });
    }
  }, Math.min(times.look, times.noted));
  look();
  process.once("exit", () => watcher.stop());

  return { isOpen: () => !over && isAlive(pid) };
}
