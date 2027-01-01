// The calls the plugin may make with its key. It says and hears nothing
// else, and never prints or logs the key.
import { pluginHeader } from "./wake.mjs";

export async function call({ origin, key }, name, body, timeout = 15_000, reason, window) {
  const response = await fetch(`${origin}/api/v1/ai-helper/${name}`, {
    method: "POST",
    headers: {
      ...pluginHeader(name, reason),
      // Which repository the chat is open in (repository.mjs). A header,
      // because a server from before it refuses a field it doesn't know.
      ...(window ? { "x-teamies-window": window } : {}),
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    // A key must never follow a redirect to somewhere else.
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Not an answer of Teamies': the status says enough.
  }
  return {
    ...(name === "chat" && response.headers.get("x-teamies-rate-limits")
      ? { rateLimits: response.headers.get("x-teamies-rate-limits") } : {}),
    status: response.status,
    body: json,
    retryAfter: Number(response.headers.get("retry-after")) || 0,
  };
}

/** After "too many calls": what Teamies asked for, and never under a minute. */
export const pauseMs = (retryAfter) => Math.max(60, retryAfter) * 1000;
