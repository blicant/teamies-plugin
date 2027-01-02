// A small Teamies for the tests: the two calls and the line, on this
// computer. It writes down what it was asked and answers what a test says.
import { createHash } from "node:crypto";
import http from "node:http";

const accept = (key) =>
  createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

function frame(text) {
  const data = Buffer.from(text);
  return Buffer.concat([Buffer.from([0x81, data.length]), data]);
}

/** The text of one short masked frame, as a client sends it. */
function unframe(buffer) {
  if ((buffer[0] & 0x0f) !== 1) return null;
  const length = buffer[1] & 0x7f;
  const mask = buffer.subarray(2, 6);
  return Buffer.from(
    buffer.subarray(6, 6 + length).map((byte, i) => byte ^ mask[i % 4]),
  ).toString();
}

export async function fakeTeamies() {
  const fake = {
    calls: [],
    lines: new Set(),
    opened: 0,
    origins: [],
    /** What the next question is answered; the last one stays. */
    answers: [{ status: 200, waiting: null }],
    /** An answer for one chat only, or nothing for the next of those above. */
    answerTo: () => null,
    /** The status of every report. */
    reported: 204,
    pong: true,
    /** What its person's Yes keeps: `keep <id>:<time>`, with each answer. */
    keep: null,
  };
  const server = http.createServer((request, response) => {
    let text = "";
    request.on("data", (part) => (text += part));
    request.on("end", () => {
      const name = request.url.split("/").pop();
      const body = JSON.parse(text || "{}");
      const key = request.headers.authorization;
      fake.calls.push({ name, body, key, plugin: request.headers["x-teamies-plugin"], window: request.headers["x-teamies-window"], place: request.headers["x-teamies-place"], at: Date.now() });
      if (name === "chat") {
        response.writeHead(fake.reported, {
          ...(fake.rateLimits ? { "X-Teamies-Rate-Limits": fake.rateLimits } : {}),
          ...(fake.keep ? { "X-Teamies-Place": fake.keep } : {}),
        });
        return response.end();
      }
      if (fake.stallWaiting && name === "waiting") return;
      const answer = fake.answerTo(body) ??
        (fake.answers.length > 1 ? fake.answers.shift() : fake.answers[0]);
      const { status = 200, ...rest } = answer;
      const { port } = server.address();
      response.writeHead(status, {
        "content-type": "application/json",
        ...(fake.keep ? { "X-Teamies-Place": fake.keep } : {}),
      });
      response.end(
        JSON.stringify({
          on: true,
          waiting: null,
          later: false,
          lookAgainIn: null,
          line: body.pass
            ? { url: `ws://127.0.0.1:${port}/agent-line`, pass: "a.b.c" }
            : null,
          ...rest,
        }),
      );
    });
  });
  server.on("upgrade", (request, socket) => {
    fake.opened += 1;
    fake.origins.push(request.headers.origin);
    if (fake.refuse) return socket.destroy();
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept(request.headers["sec-websocket-key"])}`,
        "Sec-WebSocket-Protocol: teamies.agent.v1",
        "",
        "",
      ].join("\r\n"),
    );
    fake.lines.add(socket);
    socket.on("data", (data) => {
      // A line that is closed properly ends on both sides.
      if ((data[0] & 0x0f) === 8) return socket.end(Buffer.from([0x88, 0]));
      if (unframe(data) === "ping" && fake.pong) socket.write(frame("pong"));
    });
    const gone = () => fake.lines.delete(socket);
    socket.on("close", gone).on("error", gone);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.origin = `http://127.0.0.1:${server.address().port}`;
  fake.look = () => fake.lines.forEach((line) => line.write(frame("look")));
  fake.cut = () => fake.lines.forEach((line) => line.destroy());
  /** Closes every line with a reason, as the Worker does. */
  fake.close = (code) =>
    fake.lines.forEach((line) => {
      line.end(Buffer.from([0x88, 2, code >> 8, code & 0xff]));
    });
  fake.asked = () => fake.calls.filter((call) => call.name === "waiting");
  fake.reports = () => fake.calls.filter((call) => call.name === "chat");
  fake.stop = () => {
    fake.cut();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return fake;
}

export async function until(read, what, ms = 5_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out: ${what}`);
}
