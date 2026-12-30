import assert from "node:assert/strict";
import { test } from "node:test";
import { manualReason, pluginHeader } from "../teamies/src/wake.mjs";

test("only known reasons can leave a manual chat", () => {
  const version = pluginHeader("chat")["x-teamies-plugin"];
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const [status, reason] of [["windows", "windows"], ["window", "no_window"], ["queue", "no_queue"]]) {
    assert.deepEqual(pluginHeader("chat", manualReason(status)), {
      "x-teamies-plugin": version + "; wake=" + reason,
    });
  }
  for (const status of [undefined, "chat", "ready", "constructor", "unknown"]) {
    assert.equal(manualReason(status), undefined);
    assert.deepEqual(pluginHeader("chat", status), { "x-teamies-plugin": version });
  }
  assert.deepEqual(pluginHeader("another", "windows"), {});
});
