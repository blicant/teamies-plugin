// A normal chat report can include an opt-in proof and a short-lived ticket.
// Only the proof stays in the window's private folder, never an error or ticket.
import fs from "node:fs";
import path from "node:path";
import { call } from "./api.mjs";
import { chatDir, chatOfWindow, fingerprintOf, isAlive, readJson, readKey, shortHash, writeJson } from "./state.mjs";
import { hasOpenWork } from "./unfinished.mjs";

const file = (dir, chat) => path.join(chatDir(dir, chat), "limit-setting.json");
const windowFile = (dir, chat) => path.join(chatDir(dir, chat), "limit-window.json");
const identity = ({ origin, key }) => fingerprintOf(origin + ":" + key);

export function newSession(dir, chat, id) {
  writeJson(windowFile(dir, chat), { session: shortHash(id) });
}

export function rememberSetting(dir, chat, key, header) {
  const marker = file(dir, chat);
  const match = /^([a-f0-9]{64})\.(\d{13})\.([a-f0-9]{64})$/.exec(header ?? "");
  if (!match) {
    fs.rmSync(marker, { force: true });
    return;
  }
  const [, proof, at, ticket] = match;
  writeJson(marker, { proof, computer: identity(key), until: Date.now() + 75 * 60_000 });
  return { proof, observedAt: Number(at), ticket };
}

// Refresh on successful and failed turns alike. A stale local setting never
// sends a failure-specific request after opt-out or a new consent generation.
export async function endTurn(dir, chat, id, pid, limited) {
  if (!/^\d+$/.test(String(pid)) || Number(pid) < 1 || !isAlive(Number(pid))) return;
  if (chatOfWindow(dir, pid) !== chat || !hasOpenWork(dir, chat)) return;
  const sameSession = () => (readJson(windowFile(dir, chat))?.session ?? shortHash(chat)) === shortHash(id);
  if (!sameSession()) return;
  const key = readKey(dir);
  const setting = readJson(file(dir, chat));
  if (!key?.connected || setting?.computer !== identity(key) || !(setting.until > Date.now())) return;
  const throttle = path.join(dir, "limit-interval.json");
  const last = readJson(throttle);
  if (last?.computer === setting.computer && last.until > Date.now()) return;
  const result = await call(key, "chat", { chat }, 1000);
  const current = rememberSetting(dir, chat, key, result.status === 204 ? result.rateLimits : null);
  if (!limited || !current || current.proof !== setting.proof) return;
  if (readKey(dir)?.key !== key.key || !hasOpenWork(dir, chat) || chatOfWindow(dir, pid) !== chat || !sameSession()) return;
  writeJson(throttle, { computer: setting.computer, until: Date.now() + 10 * 60_000 });
  const { ticket, observedAt } = current;
  await call(key, "usage", { chat, ticket, observedAt, error: "rate_limit" }, 1000);
}
