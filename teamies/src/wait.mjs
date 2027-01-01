// The waiting program. It runs beside one open chat and asks Teamies whether
// something waits: without the AI, over a line that is silent until then.
//   Claude Code: `node wait.mjs <data folder>`, a plugin monitor. Each line it
//     prints starts a turn of the AI, and so would its end. So it prints only
//     when something waits, and never ends while the chat is open.
//   Codex: `node wait.mjs <data folder> codex <chat> <window>`, started by
//     the hook (codex.mjs). `window` is the number of its program, on Windows
//     with its start, and then the same of Codex' server (windows-wait.mjs).
import fs from "node:fs";
import { watchWindow } from "./window-exit.mjs";

import { delivery, discard } from "./delivery.mjs";
import { hasOpenWork } from "./unfinished.mjs";
import { call, pauseMs } from "./api.mjs";
import { queue, waiterOf } from "./codex.mjs";
import {
  end,
  flush,
  helpersRunning,
  leftOver,
  readTurn,
  tell,
  touch,
} from "./report.mjs";
import {
  chatDir,
  chatOfWindow,
  dropKey,
  endApp,
  isAlive,
  isMain,
  originOf,
  readKey,
  startApp,
} from "./state.mjs";
import { keep, windowSoon } from "./window-note.mjs";
import { stayWith } from "./windows-wait.mjs";

export const LEGACY = "Teamies: a task waits for you. Call next_task and follow its begin.";
const PROTOCOL = "teamies.agent.v1";
// A chat that nobody has written in yet hasn't seen the names of its tools.
const FIND = "If you don't see that tool, search your tools for it.";
export const LINES = {
  resume: `Teamies: call next_task with resume true, and your window value if you have one. Follow begin. If next is null, stop. ${FIND}`,
  task: `Teamies: call next_task with resume false, and your window value if you have one. Follow begin. If next is null, stop. ${FIND}`,
  message: `Teamies: call check_messages. Follow each message’s handling instructions. ${FIND}`,
  answers: `Teamies: the person you work for answered your questions. Call check_messages. ${FIND}`,
};

/** So many lines in a row that didn't hold: this network lets none through. */
const LINES_TRIED = 12;

/** Why Teamies closed a line. */
const PASS_OVER = 4401;
const ACCESS_CHANGED = 4403;
const TOO_MANY = 4429;

const MINUTE = 60_000;
export const TIMES = {
  /** The hook of a new chat looks at its folder within this. */
  window: 3_000,
  /** Is the line alive, is the app still there, did the turn end. */
  beat: 30_000,
  /** A dead line is noticed after this. */
  pong: 12_000,
  /** A line has a pass for an hour: a new one before that. */
  renew: 55 * MINUTE,
  /** Teamies said that nothing starts by itself: ask again. */
  off: 60 * MINUTE,
  /** Without a line: this often. */
  slow: 5 * MINUTE,
  /** Helpers that run for long are still there. */
  still: 45 * MINUTE,
  /** A queued turn can wait while existing work is still active. Bound
   * heartbeat renewals separately in case the host lost the Stop event. */
  active: 120 * MINUTE,
  /** After this without the end of a turn, one was missed. */
  turn: 120 * MINUTE,
  /** A turn begins at most this long after a line was printed. */
  begin: 5 * MINUTE,
  /** A line that lived this long was a good one. */
  good: MINUTE,
  /** Not reachable: from 2 seconds to a minute, never all at once. */
  retryFrom: 2_000,
  retryTo: 40_000,
};

/** A line is as closed to others as the calls: never in the open. */
const isSafeLine = (line) =>
  /^wss?:/.test(line?.url) && originOf(line.url.replace(/^ws/, "http")) !== null;

export function startWaiting({
  dir,
  chat,
  /** Whether the app is still there. */
  appRuns = () => true,
  /** Whether the chat still wants this program. */
  wanted = () => true,
  /** Whether the app is certainly where this chat is: only Windows can doubt. */
  sure = () => true,
  /** Hears how the last call to Teamies went. */
  heardBack = () => {},
  say,
  codex = false,
  exit,
  times = TIMES,
  // Node before 22 has none: then it asks slowly.
  Socket = globalThis.WebSocket,
}) {
  let socket = null;
  let openedAt = 0;
  let pong = 0;
  let timer = null;
  let asking = false;
  /** The hook had its time to say which place the chat is open in. */
  let looked = false;
  let ended = false;
  /** It wasn't sure for a while. */
  let held = false;
  let sending = false;
  let recover = true;
  let retry = times.retryFrom;
  let badLines = 0;
  /** Until then this chat does without a line. */
  let noLineBefore = Socket ? 0 : Infinity;
  /** Something came while the AI had a turn, or during a question. */
  let missed = false;
  /** Teamies has more for this chat once it has finished what it does. */
  let afterTurn = false;
  let toldAt = 0;
  let stillAt = Date.now();
  let touchedAt = 0;
  /** The key Teamies knows; null while the AI hasn't handed it over. */
  let using = null;

  const busy = () => {
    const now = Date.now();
    const turn = readTurn(dir, chat);
    if (turn.busy && now - turn.at < times.turn) return true;
    // Told a moment ago, and that turn hasn't begun yet.
    return turn.at < toldAt && now - toldAt < times.begin;
  };

  const pending = delivery({
    dir, chat, codex, times,
    canSend: () => !ended && using && !busy() && appRuns() && sure() && wanted() && readKey(dir)?.key === using,
    say: (kind) => say(kind === "legacy" ? LEGACY : LINES[kind]),
    onSend: () => {
      toldAt = Date.now();
      afterTurn = true;
    },
  });

  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask(), ms);
  };
  /** A little apart, so that not every computer comes back at once. */
  const laterAgain = (atLeast = 0) => {
    later(Math.max(atLeast, retry) * (1 + Math.random() / 2));
    retry = Math.min(retry * 2, times.retryTo);
  };

  const close = (line) => {
    if (!line) return;
    line.onopen = line.onmessage = line.onerror = line.onclose = null;
    try {
      line.close();
    } catch {
      // Closed already.
    }
  };
  const drop = () => {
    close(socket);
    socket = null;
    openedAt = 0;
  };

  function lost(line, code) {
    if (line !== socket) return;
    const good = openedAt > 0 && Date.now() - openedAt > times.good;
    drop();
    if (good) retry = times.retryFrom;
    badLines = good ? 0 : badLines + 1;
    // Newer chats of this computer have the lines, and coming back at once
    // would only push one of them out.
    if (code === TOO_MANY || badLines >= LINES_TRIED) {
      badLines = 0;
      noLineBefore = Date.now() + times.off;
      return later(times.slow * (0.5 + Math.random()));
    }
    // Everything that happened meanwhile is answered by asking, once.
    if (good && (code === PASS_OVER || code === ACCESS_CHANGED)) {
      return later(Math.random() * times.retryFrom);
    }
    laterAgain();
  }

  function open({ url, pass }) {
    const before = socket;
    const line = new Socket(url, [PROTOCOL, pass]);
    socket = line;
    openedAt = 0;
    pong = Date.now();
    line.onopen = () => {
      openedAt = pong = Date.now();
      // The old line listened until now. Without one, something may have
      // come between the answer and this moment.
      if (before) close(before);
      else void ask();
    };
    line.onmessage = ({ data }) => {
      pong = Date.now();
      if (data === "look") void ask();
    };
    // Until the new one is open, the old one still says when to look.
    if (before) before.onclose = before.onerror = null;
    const failed = (code) => {
      close(before);
      lost(line, code);
    };
    line.onclose = ({ code }) => failed(code);
    line.onerror = () => failed();
  }

  /** Keep listening even mid-turn. Only delivery of a new turn waits. */
  async function ask() {
    if (ended) return;
    if (!appRuns() || !wanted()) return stop();
    if (!sure()) {
      held = true;
      return drop();
    }
    if (asking) {
      missed = true;
      return;
    }
    const key = readKey(dir);
    using = key?.connected ? key.key : null;
    if (!using) return drop();
    asking = true;
    missed = afterTurn = false;
    clearTimeout(timer);
    const now = Date.now();
    const pass = socket
      ? openedAt > 0 && now - openedAt >= times.renew
      : now >= noLineBefore;
    try {
      const note = await windowSoon(dir, chat, looked ? 0 : times.window);
      looked = true;
      const question = (body) => call(key, "waiting", { chat, pass, ...body }, undefined, undefined, note?.window);
      let answer = await question(recover ? { resume: true } : {});
      // A server from before recovery accepts only the old request.
      if (!ended && recover && answer.status === 400) {
        recover = false;
        answer = await question({});
      }
      if (ended) return;
      heardBack(answer.status, answer.body?.on === true);
      await heard(answer, key.key, pass);
      // Its person said Yes where this chat is open.
      if (answer.keep) await keep(dir, chat, note, answer.keep).catch(() => {});
    } catch {
      heardBack(0, false);
      laterAgain();
    } finally {
      asking = false;
    }
    if (missed) void ask();
  }

  async function heard({ status, body, retryAfter }, key, pass) {
    if (!wanted() || !appRuns() || readKey(dir)?.key !== key) return;
    // Disconnected. The next chat makes a new key; this one stays silent
    // until then.
    if (status === 401) {
      discard(dir, chat);
      dropKey(dir, key);
      using = null;
      return drop();
    }
    if (status === 429) return laterAgain(pauseMs(retryAfter));
    if (status >= 500) return laterAgain(retryAfter * 1000);
    if (status !== 200 || !body?.on) {
      if (status === 200) discard(dir, chat);
      drop();
      return later(times.off);
    }
    if (pass && isSafeLine(body.line)) open(body.line);
    else if (!socket) retry = times.retryFrom;
    const age = openedAt ? Date.now() - openedAt : 0;
    const next = [socket ? Math.max(times.renew - age, 0) : times.slow];
    if (body.lookAgainIn) next.push(body.lookAgainIn * 1000);
    later(Math.min(...next));
    afterTurn = body.later === true;
    if (Object.hasOwn(LINES, body.waiting ?? "")) {
      pending.remember(!recover && body.waiting === "task" ? "legacy" : body.waiting);
      afterTurn = true;
    }
    await pending.send();
  }

  let lastTurn = readTurn(dir, chat).at;
  /** Something changed in our folder, or the regular look at it. */
  function check() {
    if (ended) return;
    if (!appRuns() || !wanted()) return void stop();
    // Nothing is asked while nothing could start: another computer may.
    if (!sure()) {
      held = true;
      return drop();
    }
    if (held) {
      held = false;
      void ask();
    }
    const turn = readTurn(dir, chat);
    const over = !turn.busy && turn.at !== lastTurn;
    lastTurn = turn.at;
    const key = readKey(dir);
    const known = key?.connected ? key.key : null;
    const added = known !== null && known !== using;
    if (added) {
      // Another key has other lines.
      drop();
      retry = times.retryFrom;
      using = known;
    }
    if (added || (over && (afterTurn || missed))) {
      void ask();
    }
    if (!asking) void pending.send();
  }

  async function beat() {
    check();
    if (ended) return;
    const now = Date.now();
    if (socket && now - pong > times.beat + times.pong) lost(socket);
    else if (socket?.readyState === 1) socket.send("ping");
    if (now - touchedAt > times.off) {
      touchedAt = now;
      touch(dir, chat);
    }
    if (sending) return;
    sending = true;
    try {
      if (leftOver(dir, chat)) await flush(dir, chat);
      if (now - stillAt > times.still) {
        stillAt = now;
        const key = readKey(dir);
        const turn = readTurn(dir, chat);
        const working = turn.busy && now - turn.at < times.active && hasOpenWork(dir, chat);
        if (key?.connected && (helpersRunning(dir, chat) > 0 || working)) {
          await tell(dir, key, { chat, still: true });
        }
      }
    } catch {
      // The next time.
    } finally {
      sending = false;
    }
  }

  async function stop(clean = false) {
    if (ended) return;
    ended = true;
    pending.stop();
    clearInterval(heart);
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    drop();
    // After a crash nobody else says that the chat is over.
    if (clean || !appRuns()) {
      const normal = clean && wanted() && !readTurn(dir, chat).busy && !helpersRunning(dir, chat);
      await end(dir, chat, normal).catch(() => {});
    }
    exit?.();
  }

  const heart = setInterval(() => void beat(), times.beat);
  const watchers = [dir, chatDir(dir, chat)].flatMap((folder) => {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const watcher = fs.watch(folder, () => check());
      // Without it the regular look finds the same, up to 30 seconds later.
      watcher.on("error", () => watcher.close());
      return [watcher];
    } catch {
      return [];
    }
  });
  void ask();
  return { stop };
}

if (isMain(import.meta.url)) {
  const [dir, app, thread, window, server] = process.argv.slice(2);
  const codex = app === "codex";
  const chat = codex ? thread : process.env.CLAUDE_CODE_SESSION_ID;
  // On Windows the window is its number together with its start.
  const onWindows = codex && process.platform === "win32";
  const pid = Number(codex ? (onWindows ? parseInt(window, 10) : window) : process.env.CLAUDE_PID) || null;
  const place = onWindows ? window : pid;
  let beside;
  const appRuns = () => beside ? beside.isOpen() : !pid || isAlive(pid);
  const exit = () => {
    if (dir && !appRuns()) endApp(dir, place);
    process.exit(0);
  };
  // Whatever goes wrong, ending would start a turn of the AI.
  process.on("uncaughtException", () => {});
  process.on("unhandledRejection", () => {});
  process.stdout.on("error", exit);
  if (!dir || !chat) {
    setInterval(() => appRuns() || exit(), TIMES.beat);
  } else if (codex) {
    // Another chat may have its window now.
    const wanted = () =>
      waiterOf(dir, chat) === process.pid && chatOfWindow(dir, place) === chat;
    const say = (line) => {
      if (line === LINES.resume) return queue(chat, "resume");
      if (line === LINES.task) return queue(chat, "task");
      return queue(chat, line === LEGACY ? "legacy" : "message");
    };
    // Codex says nothing when a turn fails, at a usage limit for example, and
    // its queue waits for the end of a turn by itself.
    const times = { ...TIMES, turn: 30 * MINUTE };
    let waiter, start;
    const gone = (clean) => {
      if (!wanted()) return onWindows && !waiter ? exit() : undefined;
      if (waiter) return void waiter.stop(clean);
      clearTimeout(start);
      const normal = clean && !readTurn(dir, chat).busy && !helpersRunning(dir, chat);
      void end(dir, chat, normal).finally(exit);
    };
    const begin = (more) => {
      waiter = startWaiting({ dir, chat, appRuns, wanted, say, exit, times, codex, ...more });
    };
    if (onWindows) {
      beside = stayWith({
        dir, chat, window, server, wanted, say, begin, gone, leave: exit,
      });
    } else {
      watchWindow(pid, gone);
      // The file with this program's number is written right after its start.
      start = setTimeout(begin, 1_000);
    }
  } else {
    startApp(dir, pid, chat);
    const say = (line) => new Promise((resolve, reject) => {
      process.stdout.write(`${line}\n`, (error) => error ? reject(error) : resolve());
    });
    startWaiting({ dir, chat, appRuns, say, exit });
  }
}
