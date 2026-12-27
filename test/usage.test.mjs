import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { keyFor, keyConnected } from "../teamies/src/state.mjs";
import { fromProxy, share, usageOf } from "../teamies/src/usage.mjs";
import { fakeTeamies } from "./fake-teamies.mjs";

const now = 1_900_000_000_000;
const reset = now / 1000 + 3600;
const codex = {
  rateLimits: {
    limitId: "codex",
    primary: { windowDurationMins: 300, usedPercent: 100, resetsAt: reset },
    secondary: { windowDurationMins: 10080, usedPercent: 20 },
    rateLimitReachedType: "rate_limit_reached",
    planType: "private",
    credits: { balance: "private" },
  },
};

test("only supported percentages leave the host, with reset when known", () => {
  assert.deepEqual(usageOf("codex", codex, now), {
    source: "codex", observedAt: now,
    five_hour: { used: 100, reset }, seven_day: { used: 20 }, limited: true,
  });
  const rate_limits = { five_hour: { used_percentage: 100, resets_at: reset } };
  assert.deepEqual(usageOf("claude_code", { rate_limits }, now), {
    source: "claude_code", observedAt: now, five_hour: { used: 100, reset },
  });
  for (const used_percentage of ["1", -1, 101, null]) {
    assert.equal(usageOf("claude_code", { rate_limits: { five_hour: { used_percentage } } }), null);
  }
  assert.equal(usageOf("claude_code", { rate_limits }, reset * 1000), null);
  assert.equal(usageOf("codex", { rateLimits: { ...codex.rateLimits, limitId: "other" } }), null);
  assert.equal(usageOf("codex", { rateLimits: { primary: { usedPercent: 20 } } }), null);
});

test("the proxy receives only initialization and a scoped rate-limit read", { skip: process.platform === "win32" }, async () => {
  const calls = [];
  const executable = fs.realpathSync(process.execPath);
  const result = await fromProxy(executable, (program, args, options) => {
    assert.equal(program, executable);
    assert.deepEqual(options.env, { HOME: os.homedir() });
    assert.deepEqual(args, ["app-server", "proxy"]);
    assert.equal(options.cwd, os.homedir());
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), kill() { this.stdout.end(); },
    });
    child.stdin.on("data", (data) => {
      const msg = JSON.parse(data);
      calls.push(msg.method);
      if (msg.id) child.stdout.write(JSON.stringify({ id: msg.id, result: msg.id === 1 ? {} : codex }) + "\n");
    });
    return child;
  });
  assert.deepEqual(calls, ["initialize", "initialized", "account/rateLimits/read"]);
  assert.deepEqual(result, codex);
});

test("one explicit opt-in targets the paired origin only", async (t) => {
  const server = await fakeTeamies();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-"));
  t.after(async () => {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  keyConnected(dir, keyFor(dir, server.origin).key);
  const read = () => ({ rate_limits: { five_hour: { used_percentage: 28.5 } }, session_id: "private" });
  const no = () => assert.fail("host accessed without consent");
  assert.equal(await share(["", "codex", dir, server.origin], no, no), false);
  assert.equal(await share(["--share-once", "claude_code", dir, "https://other.example"], no, no), false);
  server.answers = [{ status: 403 }];
  assert.equal(await share(["--share-once", "claude_code", dir, server.origin], no, no), false);
  const ticket = "a".repeat(64);
  server.answers = [{ status: 200, ticket }, { status: 204 }];
  await share(["--share-once", "claude_code", dir, server.origin], read, no);
  assert.equal(server.calls.length, 3);
  const { name, body } = server.calls[2];
  assert.equal(name, "usage");
  assert.deepEqual(body, { ticket, sample: { source: "claude_code", observedAt: body.sample.observedAt, five_hour: { used: 28.5 } } });
});
