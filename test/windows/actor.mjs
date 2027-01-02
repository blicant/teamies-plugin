// Plays Codex for the tests on Windows: a copy of Node that is called
// codex.exe runs this, so that Windows' own list shows what it would show for
// the real one. It takes its orders from files in a folder of the test.
//   node actor.mjs terminal <shell> <codex.exe> <folder>   opens a shell with a Codex in it
//   codex.exe actor.mjs codex <folder>                     is that Codex, or its server
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const me = fileURLToPath(import.meta.url);
const [kind, ...args] = process.argv.slice(2);
const powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

/** As Codex starts a hook: hooks/src/engine/command_runner.rs, 0.180.0. */
function runHook({ shell, line, event, env }) {
  const [file, words, options] = shell === "cmd"
    ? [process.env.ComSpec, ["/C", `"${line}"`], { windowsVerbatimArguments: true }]
    : [powershell, ["-NoProfile", "-Command",
      `${line}\nif ($?) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1`], {}];
  return new Promise((resolve) => {
    const at = performance.now();
    const child = spawn(file, words, {
      ...options, windowsHide: true, cwd: event.cwd, env: { ...process.env, ...env },
    });
    let out = "", err = "";
    child.stdout.on("data", (part) => (out += part));
    child.stderr.on("data", (part) => (err += part));
    child.on("error", (error) => resolve({ code: -1, out, err: String(error) }));
    // "close" comes only when nothing holds the output any more.
    child.on("close", (code) => resolve({ code, out, err, ms: Math.round(performance.now() - at) }));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(event));
  });
}

if (kind === "terminal") {
  const [shell, codex, folder] = args;
  const words = shell === "cmd"
    ? ["/d", "/s", "/c", `""${codex}" "${me}" codex "${folder}""`]
    : ["-NoProfile", "-Command", `& '${codex}' '${me}' codex '${folder}'`];
  spawn(shell === "cmd" ? process.env.ComSpec : powershell, words, {
    stdio: "ignore", windowsHide: true, windowsVerbatimArguments: shell === "cmd",
  }).on("exit", () => process.exit());
} else {
  const [folder] = args;
  fs.mkdirSync(folder, { recursive: true });
  const answer = (name, value) => {
    fs.writeFileSync(path.join(folder, `${name}.part`), JSON.stringify(value));
    fs.renameSync(path.join(folder, `${name}.part`), path.join(folder, `${name}.done`));
  };
  const seen = new Set();
  setInterval(async () => {
    for (const name of fs.readdirSync(folder).filter((file) => file.endsWith(".do"))) {
      if (seen.has(name)) continue;
      seen.add(name);
      const order = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      if (order.exit !== undefined) process.exit(order.exit);
      if (order.server) {
        spawn(process.execPath, [me, "codex", order.server], {
          stdio: "ignore", detached: true, env: { ...process.env, CODEX_DAEMON_SHUTDOWN_SOCKET: "1" },
        }).unref();
        answer(name, {});
      } else answer(name, await runHook(order));
    }
  }, 50);
  answer("open", { pid: process.pid });
}
