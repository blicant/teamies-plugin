import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import "./own-places.mjs";
import { handle } from "../teamies/src/hook.mjs";
import { setTurn, tell } from "../teamies/src/report.mjs";
import { keyConnected, keyFor, readKey, startApp } from "../teamies/src/state.mjs";
import { recordWork } from "../teamies/src/unfinished.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

const chat = "example-window";
const ticket = "a".repeat(64);
const observedAt = Date.now();
const header = "b".repeat(64) + "." + observedAt + "." + ticket;
const failure = {
  session_id: chat,
  hook_event_name: "StopFailure",
  error: "rate_limit",
  error_details: "must stay local",
  last_assistant_message: "private",
};

async function windowOf(t) {
  const service = await fakeTeamies();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rate-notice-"));
  t.after(async () => {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  keyConnected(dir, keyFor(dir, service.origin).key);
  startApp(dir, process.pid, chat);
  recordWork(dir, chat, "start_work", "x");
  return {
    service, dir,
    enable: async () => {
      service.rateLimits = header;
      await tell(dir, readKey(dir), { chat, works: ["x"] });
      service.calls.length = 0;
    },
    stop: (extra = {}, app = "claude") => {
      setTurn(dir, chat, "busy");
      return handle({ ...failure, ...extra }, { dir, app, pid: process.pid });
    },
  };
}

test("a stopped turn without prior opt-in, an unsupported host or another failure never sends a signal", async (t) => {
  const { stop, enable, service } = await windowOf(t);
  await stop();
  assert.deepEqual(service.calls, []);
  await enable();
  await stop({}, "codex");
  await stop({ error: "billing_error" });
  await stop({ error: undefined, last_assistant_message: "rate_limit" });
  await stop({ agent_id: "helper" });
  await stop({ session_id: "unknown" });
  await stop({ hook_event_name: "Interrupt" });
  await stop({ error: "rate_limit_extra" });
  assert.ok(service.calls.every(({name,body}) => name === "chat" && JSON.stringify(body) === JSON.stringify({ chat })));
});

test("a paired chat checks consent and shares only a fixed signal, at most once in ten minutes", async (t) => {
  const { stop, enable, service } = await windowOf(t);
  await enable();
  assert.equal(await stop(), null);
  await stop();
  assert.deepEqual(service.calls.map(({ name, body }) => [name, body]), [
    ["chat", { chat }],
    ["usage", { chat, error: "rate_limit", observedAt, ticket }],
  ]);
});

test("a revoked opt-in stops even a previously enabled chat", async (t) => {
  const { stop, enable, service } = await windowOf(t);
  await enable();
  service.rateLimits = undefined;
  await stop();
  await stop();
  assert.deepEqual(service.calls.map(({ body }) => body), [{ chat }]);
});

test("a new consent generation cannot approve an old failure", async (t) => {
  const { service, enable, stop } = await windowOf(t);
  await enable();
  service.rateLimits = header.replace(/^b/, "c");
  await stop();
  assert.deepEqual(service.calls.map(({ name }) => name), ["chat"]);
});

test("successful and failed turns refresh the same ordinary chat, including after clear", async (t) => {
  const { service, dir, enable, stop } = await windowOf(t);
  await enable();
  const session_id = "after-clear";
  await handle({ hook_event_name: "SessionStart", session_id, source: "clear" },
    { dir, app: "claude", pid: process.pid });
  await stop({ session_id, hook_event_name: "Stop", stop_hook_active: true });
  await stop({ session_id });
  assert.deepEqual(service.calls.map(({ name }) => name), ["chat", "chat", "usage"]);
  assert.deepEqual(service.calls[0].body, service.calls[1].body);
});
