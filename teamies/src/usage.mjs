// Optional, one-shot adapter. No credentials, prompts, credit data, model,
// account identifiers or project paths are copied from a provider response.
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { call } from "./api.mjs";
import { isMain, originOf, readKey } from "./state.mjs";

const MAX = 128 * 1024;
const WEEK = 7 * 24 * 60;

function windowOf(used, reset, minutes, now) {
  if (!Number.isFinite(used) || used < 0 || used > 100) return null;
  if (reset == null) return { used };
  if (!Number.isSafeInteger(reset) || reset * 1000 <= now ||
      reset * 1000 > now + minutes * 60_000 + 60_000) return null;
  return { used, reset };
}

export function usageOf(source, data, now = Date.now()) {
  const windows = {};
  let limited = false;
  if (source === "claude_code") {
    for (const [name, minutes] of [["five_hour", 300], ["seven_day", WEEK]]) {
      const w = data?.rate_limits?.[name];
      const measured = windowOf(w?.used_percentage, w?.resets_at, minutes, now);
      if (measured) windows[name] = measured;
    }
  } else if (source === "codex") {
    const snapshot = data?.rateLimitsByLimitId?.codex ?? data?.rateLimits;
    if (!snapshot || (snapshot.limitId != null && snapshot.limitId !== "codex")) return null;
    for (const w of [snapshot.primary, snapshot.secondary]) {
      const minutes = w?.windowDurationMins;
      if (minutes !== 300 && minutes !== WEEK) continue;
      const measured = windowOf(w.usedPercent, w.resetsAt, minutes, now);
      const name = minutes === 300 ? "five_hour" : "seven_day";
      if (windows[name]) return null;
      if (measured) windows[name] = measured;
    }
    limited = snapshot.rateLimitReachedType === "rate_limit_reached" &&
      Object.values(windows).some((w) => w.used === 100);
  }
  if (!Object.keys(windows).length) return null;
  return { source, observedAt: now, ...windows, ...(limited ? { limited } : {}) };
}

// Bound the whole stream before buffering or splitting even one line.
async function* replies(stdout) {
  let bytes = 0;
  let buffered = "";
  for await (const chunk of stdout) {
    bytes += chunk.length;
    if (bytes > MAX) return;
    buffered += chunk.toString("utf8");
    let at;
    while ((at = buffered.indexOf("\n")) !== -1) {
      yield JSON.parse(buffered.slice(0, at));
      buffered = buffered.slice(at + 1);
    }
  }
}

// Only an existing app server. No server startup, login or session access.
export async function fromProxy(executable, run = spawn) {
  if (process.platform === "win32") return null;
  if (!isAbsolute(executable) || realpathSync(executable) !== executable || !statSync(executable).isFile()) return null;
  const child = run(executable, ["app-server", "proxy"], {
    cwd: homedir(), env: { HOME: homedir() }, shell: false, stdio: ["pipe", "pipe", "ignore"], timeout: 5000,
  });
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", () => child.stdout.destroy());
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
  let initialized = false;
  try {
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "teamies", version: "0.2.0" } } });
    for await (const reply of replies(child.stdout)) {
      if (reply.error || reply.method) return null;
      if (!initialized && reply.id === 1 && reply.result) {
        initialized = true;
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } });
      } else if (initialized && reply.id === 2) {
        return reply.result;
      } else return null;
    }
    return null;
  } finally {
    child.stdout.destroy();
    child.stdin.end();
    child.kill();
  }
}

async function fromInput() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX) return null;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function share(args, read = fromInput, proxy = fromProxy) {
  const [consent, mode, dir, origin, executable] = args;
  if (args.length !== (mode === "codex" ? 5 : 4) || consent !== "--share-once" || !isAbsolute(dir)) return false;
  if (!["claude_code", "codex", "codex-stdin"].includes(mode)) return false;
  const key = readKey(dir);
  if (!key?.connected || key.origin !== origin || originOf(origin) !== origin) return false;
  const source = mode === "claude_code" ? mode : "codex";
  const ready = await call(key, "usage", { prepare: source }, 2500);
  if (ready.status !== 200 || !/^[a-f0-9]{64}$/.test(ready.body?.ticket ?? "")) return false;
  const data = await (mode === "codex" ? proxy(executable) : read());
  const usage = usageOf(source, data);
  if (!usage) return false;
  const response = await call(key, "usage", { sample: usage, ticket: ready.body.ticket }, 2500);
  return response.status === 204;
}

if (isMain(import.meta.url)) {
  try {
    if (!await share(process.argv.slice(2))) process.exitCode = 1;
  } catch {
    // Never print host data or errors from a host process.
    process.exitCode = 1;
  }
}
