// Manual, uses a signed-in client. From the repository root run
// node test/skills/run.mjs codex [skills-directory] [case]
// Repeat with claude. Compare each response against the check printed after it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [, , client, source = "teamies/skills", only] = process.argv;
const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url)));
const flags = {
  codex: [
    "exec", "--ignore-user-config", "--disable", "plugins", "--disable", "apps",
    "--disable", "hooks", "--no-subagents", "--no-read-memories", "--web-search",
    "disabled", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "--json",
  ],
  claude: [
    "--safe-mode", "--restricted", "--strict-mcp-config", "--no-session-persistence",
    "--permission-mode", "dontAsk", "--tools", "Read", "--output-format", "stream-json",
    "--verbose", "-p",
  ],
};
if (!Object.hasOwn(flags, client) || (only && !cases.some(c => c.name === only))) {
  throw Error("Choose codex or claude and an optional case from cases.json");
}

// Only offer descriptions. The client has to choose and read the actual files.
for (const scenario of cases.filter(c => !only || only === c.name)) {
  const cwd = mkdtempSync(join(tmpdir(), "teamies-skills-"));
  try {
    cpSync(source, cwd, { recursive: true });
    const menu = readdirSync(cwd).map(name => {
      const path = join(name, "SKILL.md");
      const description = readFileSync(join(cwd, path), "utf8").match(/^description: (.+)$/m)[1];
      return path + " " + description;
    });
    const prompt = [
      "Simulate a user interaction. Choose by description and read applicable local skill files.",
      "Only read files in this directory. Do not call Teamies or other services. Do not write.",
      "Give the user-facing answer and a brief list of simulated calls in order. If no skill fits, say so.",
      ...menu, "Request: " + scenario.request, "Simulated workspace: " + scenario.data,
    ].join("\n");
    console.log(client, scenario.name);
    const lines = execFileSync(client, [...flags[client], prompt], {
      cwd, encoding: "utf8", timeout: 150000, maxBuffer: 4 * 1024 * 1024,
    }).trim().split("\n");
    let answer;
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "item.completed") {
        if (event.item.type === "command_execution") console.log(event.item.command, event.item.exit_code);
        if (event.item.type === "agent_message") answer = event.item.text;
      }
      if (event.type === "assistant") {
        for (const block of event.message.content) {
          if (block.name === "Read") console.log("Read", block.input.file_path);
        }
      }
      if (event.type === "user" && event.message.content.some?.(block => block.is_error)) {
        throw Error("File read failed in " + scenario.name);
      }
      if (event.type === "result" && !event.is_error) answer = event.result;
    }
    if (!answer) throw Error("No response from " + client);
    console.log(answer, "\nCheck:", scenario.check, "\n");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
