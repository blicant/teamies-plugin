// The calls the plugin may make with its key. It says and hears nothing
// else, and never prints or logs the key.
import { pluginHeader } from "./wake.mjs";

export async function call({ origin, key }, name, body, timeout = 15_000, reason, window, place) {
  const response = await fetch(`${origin}/api/v1/ai-helper/${name}`, {
    method: "POST",
    headers: {
      ...pluginHeader(name, reason),
      // Which place the chat is open in (place.mjs), and the folder's id and
      // name when Teamies asked for them. Headers, because a server from
      // before them refuses a field it doesn't know.
      ...(window ? { "x-teamies-window": window } : {}),
      ...(place ? { "x-teamies-place": place } : {}),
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
  const keep = tokensIn(response.headers.get("x-teamies-place"));
  return {
    ...(keep.length ? { keep } : {}),
    ...(name === "chat" && response.headers.get("x-teamies-rate-limits")
      ? { rateLimits: response.headers.get("x-teamies-rate-limits") } : {}),
    status: response.status,
    body: json,
    retryAfter: Number(response.headers.get("retry-after")) || 0,
  };
}

/**
 * `keep <the folder's id>:<the id to keep>:<time> …`: its person said Yes in
 * the folder that this call named. Anything else says nothing.
 */
const KEEP = /^keep((?: [a-f0-9]{32}:[a-f0-9]{32}:\d{1,16}){1,5})$/;
export const tokensIn = (value) => KEEP.exec(value ?? "")?.[1].trim().split(" ") ?? [];

/** After "too many calls": what Teamies asked for, and never under a minute. */
export const pauseMs = (retryAfter) => Math.max(60, retryAfter) * 1000;
