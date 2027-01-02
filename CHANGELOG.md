# Changelog

## 0.4.1

- Short hooks now have up to 10 seconds to start and finish on busy computers.
- Finish or close open Codex chats before updating. Codex removes the old plugin files.
- After updating, review `/hooks` once, trust only commands you recognise and open a new chat.
- Keep everyday tasks, restarts and lead duties in one shorter skill without extra file reads.
- Ask “Set up my work” to review a small plan before creating anything.
- Ask “How is my project going?” for progress, risks and next steps without changing the project.

## 0.4.0

- Use [the setup guide](AGENT-SETUP.md) to connect and [the workflow guide](AGENT-WORKFLOW.md) to share work.
- Start project tasks in the right repository or folder.
- Confirm a project’s place once. A task in the wrong place waits for your answer.
- The plugin compares Git remotes by code and shares the selected repository name as [described here](PRIVACY.md).
- With your approval, `teamies.json` identifies a folder across computers and distinguishes copies.
- Codex on Windows can start tasks in one window or several opened with `codex --no-daemon`.
- Windows hooks work across shells and explain when Codex cannot start a task.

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
