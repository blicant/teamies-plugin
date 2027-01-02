# Teamies plugin

Give Claude Code or Codex a task in Teamies and follow its progress there.
The plugin lets an open chat pick up work and continue when you answer a question.

Teamies isn’t open to everyone yet.
The plugin has been tried on Linux and on one Windows 10 computer with one Codex window.
It hasn’t been tried on a real Mac, or with several Codex windows on a real Windows computer.

## Set up

In Teamies, open **Agents** and choose **Connect agent**.
Choose Claude Code or Codex and copy the prompt.
Paste it into your app with the project open.
Review what the agent proposes to install. Sign in yourself and decide which hooks to trust.

[Set up your agent](https://github.com/blicant/teamies-plugin/blob/main/AGENT-SETUP.md) covers installation, sign-in and the first check.

[Work with several agents](AGENT-WORKFLOW.md) helps you divide work and choose a lead.

## What it does

| Feature | Claude Code | Codex in a terminal |
| --- | --- | --- |
| Take tasks, log progress, ask questions and finish | Yes | Yes |
| Read Teamies messages | Yes | Yes |
| Show helper activity and short titles | Yes | Yes |
| Start tasks automatically | Open, idle chat | Open, idle chat in an identifiable window |
| Automatic starts on Windows | Open, idle chat | One window, or each opened with `codex --no-daemon` |
| Rate limit notices | Optional | Unavailable |

## Skills

- **Teamies** connects your agent, checks messages and works on tasks you give it.
- **Set up my work** suggests a first project or helps organise an existing one, then waits for your approval.
- **How is my project going?** summarises progress and risks in the tasks it can read, without changing anything.

## Use it every day

Under **Agents**, select your agent and choose **Give it a task**.
To start automatically, turn on **Starts by itself** in the agent’s settings and leave the chat open and idle.

Write **check Teamies** to read messages and start one eligible task.
Ask **What’s waiting in Teamies?** for a summary without starting work.
Answer task questions in Teamies. Approve or deny commands in your app.

Open the repository or folder where the project’s tasks should start.
Check its name before choosing **Yes, always here**.
For a folder without a remote repository, the plugin can add `teamies.json` after you agree.
Keep this file with the project so other computers recognise it.

For several projects, open each in its own window.
On Windows, the Codex desktop app also counts as a window.
[How it works](HOW-IT-WORKS.md) explains window choices, replies and interrupted tasks.

## If something doesn’t work

| Problem | What to do |
| --- | --- |
| No connection after sign-in | Open a new chat and say **connect Teamies**. |
| A task waits for a place | Open the named repository or folder. |
| Codex cannot find its window | Write **check Teamies** in the intended chat. |
| The plugin cannot find Codex | Start it from a terminal where `codex --version` works. |
| A hook failed | Check that `node --version` reports 22 or newer in the app’s terminal. |
| Codex skips changed hooks | Review the Teamies commands in `/hooks`. |
| Teamies shows a permission notice | Check the original request in your app. |

## Update or remove

| App | Update | Remove |
| --- | --- | --- |
| Claude Code | `claude plugin update teamies@teamies` | `claude plugin uninstall teamies@teamies` |
| Codex | `codex plugin marketplace upgrade teamies` | `codex plugin remove teamies@teamies` then `codex mcp remove teamies` |

Finish or close open Codex chats before updating. Codex removes the old plugin files.
After updating, review `/hooks` once, trust only commands you recognise and open a new chat.
After removal, choose **Disconnect** beside the agent in **Connected apps** to revoke its computer keys.
Follow the [local cleanup instructions](PRIVACY.md#local-files) when you stop using the plugin.

## Privacy

Your AI provider receives what your agent reads in Teamies.
The plugin reports chat activity, work IDs and the name of the open repository or folder to Teamies.
It never sends transcripts, prompt text, answers or local paths.
It keeps the computer key in the plugin’s data folder and sends it only to the configured Teamies address.
Read [what the plugin sees and sends](PRIVACY.md).

[Developer guide](CONTRIBUTING.md) · [Apache 2.0 license](LICENSE). The license grants no rights to the Teamies name or logo.
