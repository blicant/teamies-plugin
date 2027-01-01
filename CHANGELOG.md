# Changelog

## 0.4.0

- Working on several products with one agent: where a project’s setup in Teamies names a repository, a task starts by itself only in a window that is open in that repository. Starting a task by its number or link works in any window.
- Nothing to type for that: when the agent starts its first task of a project, Teamies asks you once whether its tasks should always start where your app is open. If a repository moved, it asks whether to change it.
- For this the plugin reads the remotes in Git’s settings files when a chat starts. It sends a code for each one, and the AI passes on the name of the one your branch belongs to, such as `github.com/northline/site`. It never sends an address, a path or a branch, and never starts a program in your project.
- No Git? A folder is a place too, for games in Unreal or Unity for example, with Diversion, Perforce or nothing. When you say yes, the plugin adds a small file, `teamies.json`, to the folder. It holds only a random id, so the place goes with the project to your other computers and your team, also after the folder was renamed or moved. Nothing is written before you say yes.
- Started a task in the wrong place? The agent changes nothing and waits. Teamies asks you, with both names: stop it, go on this once, or always start the project there. You can just as well answer in the chat, and the question in Teamies goes away.
- When a second computer has the folder but not the file, Teamies asks whether it is the same project. A copied game that becomes the next one gets an id of its own.
- Codex on Windows starts tasks by itself while one Codex window is open, or in each of several that were opened with `codex --no-daemon`. Otherwise nothing starts by itself and the chat says so. This is new there.
- Codex on Windows: when the `codex` command can’t be found, the chat says what to do. `src/status.mjs` shows why nothing starts, without anything private.
- Codex on Windows: the hooks named the plugin’s folder in a way only the old command prompt understands, so in PowerShell each one ended with an error and the chat got no start information. They now name it in a way that doesn’t depend on the shell.

## 0.3.6

- Paired chats report the plugin version and whether they can start tasks automatically. Codex can explain when Windows, a missing queue or an unrecognised window prevents automatic starts.

## 0.3.5

- The first prompt now explains why a chat needs a manual start and what to do next. On Windows, Codex users can write “check Teamies” or run Codex in Ubuntu under WSL.
- A hook can finish quietly if the app closes its output pipe before reading the reply.

## 0.3.4

- A message alert in Claude Code no longer assumes the sender is your person.
- The lead replies to a worker only when the worker needs an answer, a correction or a next step.

## 0.3.3

- Claude Code and Codex get a reminder to search for the plugin connection tool on the first prompts, even when the tool loads late.
- A one-time notice helps with an unfinished connection. Write “connect Teamies” to check the setup.

## 0.3.2

- Write “check Teamies” to read messages and start one eligible task. A first-prompt notice explains when automatic pickup is unavailable.
- Codex checks the terminal that launched the hook to distinguish windows in one folder. The Claude Code instructions cover an existing connection at the same address.

- After a normal close, eligible work and unread replies can follow you into your next window. The agent checks the work log first and tells you where to answer open questions.
- A failed close report is retried on startup. A crash keeps the usual recovery delay.

## 0.3.1

- Helpers can show a short launch title beside their kind. Ambiguous or sensitive labels are omitted.
- Unfinished work reminders explain why the turn continues and identify the task when possible. Claude Code pauses them during background shell work.

## 0.3.0

- Unfinished work reminders pause while a helper runs and for five minutes after it finishes. Claude Code gets a normal instruction when work remains.

- When a window closes, a new chat can pick up messages for work you gave it. If Teamies cannot confirm the window closed, the agent asks before taking over.

- Claude Code can tell you privately when a task hits a rate limit. Turn this on in your agent’s settings.

## 0.2.0

- Chats finish their turn after asking a question. Replies during work trigger a local reminder after a tool finishes. Codex queues one prompt at a time and retries failed submissions.
- Supported chats can tell you to check the terminal for a permission prompt. The plugin never answers one.
- Eligible chats can pick up interrupted work their person gave them. A turn that leaves work open gets one reminder.

## 0.1.2

- Agents now ask for decisions in Teamies, including follow-up questions on the task they just finished.
- The skill recognises work delegated by a lead you choose and explains how to handle separate replies.
- Agents check for messages during work and leave the turn free while builds and checks run.

## 0.1.1

- The app waits for a new computer connection to be recorded before checking for work.
- The skill explains how helpers can work on separate tasks at the same time.
