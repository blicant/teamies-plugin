// The waiting program (Claude Code only): `node wait.mjs <data folder>`. It
// runs beside an open chat. Each line it prints starts a turn of the AI, so
// it prints only when Teamies says that something waits, and it never ends by
// itself while the chat is open: that would start a turn too.
import fs from "node:fs";

import { call } from "./api.mjs";
import { helpersRunning, readTurn } from "./report.mjs";
import { isAlive, isMain, readKey, setConnected, startApp } from "./state.mjs";

const PROTOCOL = "teamies.agent.v1";
export const LINES = {
  task: "Teamies: a task waits for you. Call next_task and follow its `begin`.",
  message:
    "Teamies: a message from the person you work for waits. Call check_messages.",
  answers:
    "Teamies: the person you work for answered your questions. Call check_messages.",
};

export const TIMES = {
  /** Is the line alive, is the app still there, did the turn end. */
  beat: 30_000,
  /** A dead line is noticed after this. */
  pong: 12_000,
  /** Teamies said no, or that nothing starts by itself: ask again. */
  off: 60 * 60_000,
  /** Helpers that run for long are still there. */
  still: 45 * 60_000,
  /** After this without the end of a turn, one was missed. */
  turn: 30 * 60_000,
  /** Not reachable: from 2 seconds to 2 minutes, never all at once. */
  retryFrom: 2_000,
  retryTo: 120_000,
};

export function startWaiting({
  dir,
  chat,
  appPid,
  print,
  exit,
  times = TIMES,
  Socket = WebSocket,
}) {
  let socket = null;
  let pong = 0;
  let timer = null;
  let asking = false;
  let askAgain = false;
  let retry = times.retryFrom;
  let toldAt = 0;
  let stillAt = Date.now();
  let ended = false;
  /** The key Teamies knows; null while the AI hasn't handed it over. */
  let using = null;

  const busy = () => {
    const turn = readTurn(dir, chat);
    const since = Math.max(turn.busy ? turn.at : 0, turn.at < toldAt ? toldAt : 0);
    return since > 0 && Date.now() - since < times.turn;
  };

  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask(), ms);
  };

  const drop = () => {
    const old = socket;
    socket = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onerror = old.onclose = null;
    try {
      old.close();
    } catch {
      // Closed already.
    }
  };

  const lost = (from) => {
    if (from !== socket) return;
    drop();
    // Everything that happened meanwhile is answered by asking.
    later(retry * (0.5 + Math.random()));
    retry = Math.min(retry * 2, times.retryTo);
  };

  const open = ({ url, pass }) => {
    drop();
    const line = new Socket(url, [PROTOCOL, pass]);
    socket = line;
    pong = Date.now();
    line.onopen = () => {
      pong = Date.now();
      retry = times.retryFrom;
    };
    line.onmessage = ({ data }) => {
      pong = Date.now();
      if (data === "look") void ask();
    };
    line.onclose = line.onerror = () => lost(line);
  };

  /** One question to Teamies; never while the AI has a turn. */
  async function ask() {
    if (ended) return;
    if (asking || busy()) {
      askAgain = true;
      return;
    }
    const key = readKey(dir);
    using = key?.connected ? key.key : null;
    if (!using) return;
    asking = true;
    askAgain = false;
    clearTimeout(timer);
    try {
      const { status, body } = await call(key, "waiting", {
        chat,
        pass: socket === null,
      });
      if (status === 401) {
        // Disconnected: a new chat gives the AI the fingerprint again.
        setConnected(dir, key.key, false);
        drop();
      } else if (status !== 200 || !body) {
        throw new Error("not now");
      } else if (!body.on) {
        drop();
        later(times.off);
      } else {
        if (body.line) open(body.line);
        else if (!socket) retry = times.retryFrom;
        if (body.lookAgainIn) later(body.lookAgainIn * 1000);
        // What this chat may have when it has finished what it does.
        if (body.later) askAgain = true;
        const text = Object.hasOwn(LINES, body.waiting ?? "")
          ? LINES[body.waiting]
          : null;
        if (text) {
          toldAt = Date.now();
          askAgain = true;
          print(text);
        }
      }
    } catch {
      askAgain = false;
      later(retry * (0.5 + Math.random()));
      retry = Math.min(retry * 2, times.retryTo);
    } finally {
      asking = false;
    }
  }

  let lastTurn = readTurn(dir, chat).at;
  /** Something changed in our folder, or the regular look at it. */
  function check() {
    const turn = readTurn(dir, chat);
    const over = !turn.busy && turn.at !== lastTurn;
    lastTurn = turn.at;
    const key = readKey(dir);
    const known = key?.connected ? key.key : null;
    const added = known !== null && known !== using;
    using = known;
    if (added || (over && askAgain)) void ask();
  }

  async function beat() {
    if (appPid && !isAlive(appPid)) return stop();
    check();
    if (askAgain && !busy()) void ask();
    if (socket?.readyState === 1) {
      if (Date.now() - pong > times.beat + times.pong) lost(socket);
      else socket.send("ping");
    } else if (socket && Date.now() - pong > times.beat + times.pong) {
      lost(socket);
    }
    if (Date.now() - stillAt > times.still) {
      stillAt = Date.now();
      const key = readKey(dir);
      if (key?.connected && helpersRunning(dir, chat) > 0) {
        await call(key, "chat", { chat, still: true }).catch(() => {});
      }
    }
  }

  function stop() {
    if (ended) return;
    ended = true;
    clearInterval(heart);
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    drop();
    exit?.();
  }

  const heart = setInterval(() => void beat(), times.beat);
  const watchers = [dir, `${dir}/chats`].flatMap((folder) => {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const watcher = fs.watch(folder, { recursive: true }, () => check());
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
  const [dir] = process.argv.slice(2);
  const chat = process.env.CLAUDE_CODE_SESSION_ID;
  const appPid = Number(process.env.CLAUDE_PID) || null;
  const exit = () => process.exit(0);
  process.stdout.on("error", exit);
  // Whatever goes wrong, ending would start a turn of the AI.
  process.on("uncaughtException", () => {});
  process.on("unhandledRejection", () => {});
  if (dir && chat) {
    startApp(dir, appPid, chat);
    startWaiting({
      dir,
      chat,
      appPid,
      print: (line) => process.stdout.write(`${line}\n`),
      exit,
    });
  } else {
    setInterval(() => {}, 1 << 30);
  }
}
