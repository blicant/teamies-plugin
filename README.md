# Teamies plugin

[Set up your agent with Teamies](https://github.com/blicant/teamies-plugin/blob/main/AGENT-SETUP.md)

Teamies is a work management app. With this plugin, Claude Code and Codex work on your Teamies tasks: the AI takes its next task, logs the steps that matter, asks you when it is stuck and tells you when it is done. In Claude Code it can also begin by itself: give it a task in Teamies while its chat is open and idle, and it starts, without costing any of your usage while it waits.

**In development.** Teamies isn't open to the public yet, and there is no release of this plugin. Anything may still change. It has been tried on Linux. Local checks on macOS used simulated sessions. Codex on Windows is new: it is tested on GitHub’s Windows with the real Codex CLI. On a real Windows 10 computer (Codex 0.180.0, Node 26), a task has started by itself with one Codex window open. Several windows haven’t been tried on a real computer yet.

## What it can do

|                                                      | Claude Code                    | Codex in a terminal                                        |
| ---------------------------------------------------- | ------------------------------ | ---------------------------------------------------------- |
| Take tasks, log, ask, finish, read messages          | Yes                            | Yes                                                        |
| Show helper (sub-agent) activity and short titles    | Yes                            | Yes                                                        |
| Begin by itself when you give it something           | While a chat is open and idle  | While the chat's window is open and idle. On Windows with one window, or several opened with `--no-daemon`  |

**Several products with one agent.** Open one window for each, in its own repository. When the agent starts its first task of a project, Teamies asks you once whether that project’s tasks should always start there. From then on its tasks start by themselves only in a window that is open there, which for a repository can also be a fork with it as a remote. Other windows leave those tasks alone. Name a task by its number or link to start it in any window. Where the project starts somewhere else, the agent first waits for you: answer in Teamies or in the chat, whichever is nearer. What you answer counts for that task in that place. In another folder it asks again. Projects without a place work as before. So does a window whose remotes the plugin can’t read. With a host nickname from your SSH settings, such as `github.com-work`, only SSH knows which server it is. The plugin then says that there is a remote it can’t read, and never which one: tasks of projects with a repository may start there as before, and tasks of a project in a folder don’t, unless the folder has its `teamies.json`.

**No Git, or Git without a server?** A folder works just as well, whatever keeps its versions: Diversion, Perforce, Plastic or nothing. For example, open your agent in `my-game` and give it a task. Teamies asks once whether the project’s tasks should always start there. When you say yes, the plugin adds a small file, `teamies.json`, to the top of the folder:

```json
{
  "about": "Teamies uses this file to find this project's folder. It holds only a random id, so you can share it.",
  "version": 1,
  "place": "0123456789abcdef0123456789abcdef"
}
```

- **Keep it with the project.** Then your other computers and your team need no setup, also after the folder was renamed or moved. In Perforce add it once, like any new file.
- **It is written only after a yes,** once for each yes, and never over a file that isn’t the plugin’s own. Delete it if you don’t want it: the place then counts on this computer only.
- **Which folder it is:** the nearest one upward with a `teamies.json`, or with what Git, Diversion, Mercurial, Plastic, Subversion, Unreal or Unity keep in a project’s top folder. Otherwise the folder you opened the chat in.
- **Never** a drive or the place where another disk or a share begins, your home folder, Desktop, Documents, Downloads or a temporary folder, wherever your system has them. A project inside Documents is fine. Two limits: in Linux on Windows (WSL) the plugin knows Windows’ own folders by their English names only, and in a container a folder that is mounted by itself counts as another disk, so open the chat in a folder inside it.
- **A second computer without the file:** start one task there, by its number or with **Start it in the open window**. Teamies asks you, **Is this the same project?** Your answer is about this computer and changes nothing for others.
- **A folder that takes no file,** because it is read-only for example, counts on this computer. The chat says so.
- **You copy a game to begin the next one:** both folders count for the first game until the second one gets its yes in the copy. Then the copy’s file gets an id of its own, ten minutes later, when you can’t undo the answer any more. The plugin can tell a copy only if it has seen the first folder on this computer before, and it is still there. The folder it saw first counts as the first one, so open your agent there once before you copy it.

Write **check Teamies** to read messages and begin one eligible task. Ask **What’s waiting in Teamies?** for a summary only. The agent asks for any task approvals in Teamies. You still decide whether to allow commands in your app.

After installation and sign-in, open a new chat and say **hello**. The plugin asks the agent to look for its connection tool, even when your app loads tools later. It repeats that request on the first two prompts at most, while this computer still needs to connect. If the first turn ends without a connection, the plugin can show a one-time reminder. Write **connect Teamies** to check the setup. Your agent uses the fingerprint in the plugin’s own start note. You never need to copy a fingerprint or key.

If the note is missing, check that the plugin hooks are enabled and open a new chat. If the tool is missing, check the connector and sign-in. If five computers already use this agent, disconnect one in Teamies under **Connected apps**. If you decline permission, the agent must wait for you to ask again before retrying in that chat.

When a chat needs a manual start, the first prompt explains why and what to try. The notices cover a missing connector, a Codex version without a queue, a chat or terminal the plugin cannot identify and, on Windows, several open Codex windows or a missing `codex` command. The notice appears once per chat. If the check times out, the plugin stays quiet and tries again on the next prompt. In VS Code, use an integrated terminal for the Codex CLI. If two windows share a folder and the plugin cannot tell which one to use, start manually in the intended chat.

Beginning by itself in Codex uses `codex queue` when available. Everything else then goes on as before. The fixed reminder it writes in your chat looks as if you had typed it. It identifies whether new work, interrupted work or a message waits.

The plugin checks terminal processes, their parent IDs, terminal names and working folders locally. It sends none of these to Teamies.

**Codex on Windows.** With one Codex window open, a task starts by itself in the chat you last wrote in there. Codex runs the hooks of all its windows in one server in the background, so with several windows the plugin can’t be certain which one a chat is in. Then nothing starts by itself: each chat says so once, and **check Teamies** always works. It looks every 30 seconds and again right before each start. A window that was waiting stays quiet while a second one is open, and goes on by itself within a minute after that one is closed. The Codex desktop app counts as a second window, the Codex extension of an editor doesn’t. Open Codex in a terminal the plugin knows, such as Windows Terminal, PowerShell, the command prompt or the terminal in VS Code. For all this it reads the number, parent, name and start time of the programs that run, with Windows PowerShell, and nothing of it leaves your computer. The waiting program ends with its window.

**Several Codex windows on Windows,** for example one for each product: open each one with `codex --no-daemon`. Codex then runs without its background server, so the plugin knows each window for certain, and each starts its own tasks, whatever else is open. Codex opened as administrator works this way by itself. A window you opened without `--no-daemon` beside them starts nothing by itself. What you go without in such a window:

- A running task ends when you close the window. With the server, Codex offers to let it run in the background.
- Remote control needs the server.
- A chat that is open in one of these windows can only be read in a second one, until you close it in the first.

Your chats are kept in the same place: `codex --no-daemon resume` continues any of them once it is closed elsewhere. With a single window there is no reason to use it.

The plugin never answers a permission question for you and never changes your settings. If your app asks before it uses a Teamies tool, a chat that began by itself waits there for you.

## Try it (for testing)

1. You need Claude Code and Node 22 or newer, on Windows also Git for Windows. In Teamies, open **Connected apps** and copy the connector's address, which ends in `/mcp`. Write it for `ADDRESS` below.
2. Install: `claude plugin install teamies --marketplace blicant/teamies-plugin --config address=ADDRESS`
3. **Did you connect Teamies before? Then skip the sign-in and open a new chat.** This applies when your existing Claude Code connection is active at the same address. A manually added `teamies` connection can hide `plugin:teamies:teamies`. Both tool names work with the plugin hooks. For a new connection, run `claude mcp login plugin:teamies:teamies`. In the browser choose your workspace and **Read and write**, then **Allow**.
4. Start `claude` in any folder and write `hello`. If it asks whether it may use a Teamies tool, answer yes.
5. In Teamies open **Agents**, choose the agent and **Give it a task**. Don't touch the terminal: it begins within a minute. Do it three times. (If it asks about a tool, that question waits for you. "Don't ask again" is your choice.)
6. Switch the network off for two minutes and on again, then give it another task: it begins within a minute.
7. Write `/usage`, leave the chat alone for an hour and write `/usage` again: waiting has used nothing.
8. Codex: `codex plugin marketplace add blicant/teamies-plugin`, `codex plugin add teamies@teamies`, `codex mcp add teamies --url ADDRESS`. Start `codex`, review the Teamies hooks with `/hooks` and trust only commands you recognise. Open a new chat, write `hello`, then do step 5. On Windows keep only this one Codex open, or open each with `codex --no-daemon`.

**Update:** `claude plugin update teamies@teamies`, or `codex plugin marketplace upgrade teamies`, which also replaces the installed copy.

**After a Codex update or a plugin update**, run `/hooks` in the Codex CLI. Codex skips new or changed hooks until you review them. Check the source and commands, trust the Teamies hooks you recognise, then open a new chat and say **hello**. If a trusted hook still fails, check that Node 22 or newer is available and that the hook points to the installed plugin.

**Remove:** `claude plugin uninstall teamies@teamies`, or `codex plugin remove teamies@teamies` and `codex mcp remove teamies`. Then choose **Disconnect** beside the agent under **Connected apps** in Teamies, which also ends the keys of your computers.

## What it sees and sends

- **The AI** reads and changes in Teamies only what you allowed when you signed in, and only what you can open yourself. What it reads there goes to the provider of your AI app, like everything else in the chat.
- **A small program** waits beside an open chat. It has a key of its own, which it makes on your computer and which only you can read there. It can hear that a task, interrupted work, a message or an answer waits for this agent, without seeing its contents. The same key lets it report chat activity. The AI passes on only a fingerprint of the key.
- **It reports** the app's own id of the chat, which Teamies work the chat took, the kind of each helper (such as `Explore`), a short launch title when available, and the end of the chat. On closing the window it sends the latest start entry IDs for up to 20 tasks, so a late close cannot release work a different window has taken. While an agent waits for your answer about the place it is open in, it also reports that you wrote in that chat, so that Teamies takes its question away. That is never a yes: the agent goes on only after one it has read. Neither app says who wrote a prompt, so one that you scheduled or queued can take the question away too. The agent still waits then, and you can answer in the chat. It never reads a transcript or sends prompts, answers or paths.
- **After pairing**, chat reports and checks for waiting work include the plugin version. A waiting chat says whether it can listen for tasks. Codex can report a manual start reason (no queue or no identifiable terminal). When that prevents a waiting program from starting, an already paired chat sends a single startup report to the configured Teamies address.
- **The repository your chat is open in** is sent as a code, so that Teamies can tell whether it is the one a project names. For each Git remote (five at most) the plugin writes `host/owner/name`, without sign-in details, and turns it into part of a SHA-256 HMAC with a random value that is new for each chat start. Teamies can compare that with a repository it knows, and can’t read any other from it. With a guess it could check whether the guess is right. The AI gets the same code to pass on. **The name of the code project your chat is open in, such as `github.com/northline/site`, is also sent to Teamies now, through the AI.** It is the upstream of your current branch, or else `origin`. Teamies keeps it for you alone. If you may change that project’s setup, it asks you whether the project’s tasks should always start there. If your agent started a task of a project that starts somewhere else, it asks you whether that is fine. Until you say yes to always starting there, only you see the name. After that it is part of the project’s setup, which others in the project can read. No address, path or branch is sent. To find the remotes the plugin only reads Git’s own small settings files. It starts no program in your project, not even Git. When it can’t read them within a second, it sends nothing.
- **A folder that is no repository on a server** is in the same code, by a random id. Its id and its own name, such as `my-game`, are sent to Teamies by the plugin itself and not through the AI, and only when Teamies asks. So a text that an AI reads can’t make it name a folder. An AI that may run commands works as you and can read this file like any other, which is why nothing counts before your yes. Teamies asks when your agent starts a task of a project that has no place yet, or that starts somewhere else. Teamies then asks you, as above. Until you say yes, only you see the name. After that others in the project can read it. The path is never sent. Teamies answers with the id to keep, and the plugin writes the file. Nobody reads anything else from a `teamies.json`, and one that isn’t exactly the plugin’s own counts as none.
- **Helper titles** are visible only to the connected agent’s owner. The plugin accepts one line of at most 80 characters from Claude Code’s Agent description or a Codex task name. It drops labels that look like addresses, paths, keys or tokens. Keep sensitive information out of labels. If several launches could match, it omits the title. Teamies can show the linked task instead when it knows which one, or just the kind.
- **The hooks** are started by your app at the start and end of a chat, a turn and a helper, before launching a helper, before a plugin connection attempt and after Teamies calls that look up, open, update, block or finish work or connect the helper. The app hands them more than that, your prompt for example. They don't keep it and don't send it.
- **On your computer** it keeps the key and small files about open chats in the plugin’s own data folder. On Linux and macOS only your user can read them. On Windows they have the rights of your user folder: you, administrators and Windows itself can read them. These can include the code and the name of the chat’s repository, or the path, name and id of its folder, flags for pairing reminders, on Windows the number and start time of the chat’s window and whether the last start worked, task numbers for local reminders and a filtered title while a helper starts or a report waits. It sends the key and its reports to the address you set and nowhere else. The line on which it hears that something waits goes to the server that Teamies names there, without the key.
- **Beside both apps** it keeps one more small folder for your user alone, so that Claude Code and Codex call one folder the same: `%LOCALAPPDATA%\Teamies` on Windows, `~/Library/Application Support/Teamies` on macOS and `~/.local/share/teamies` on Linux. `secret.json` has 32 random bytes, from which the ids are made, so that nobody can guess a path from an id. `folders.json` lists the paths and ids of folders with a `teamies.json`. On Windows `windows-folders.json` says where Desktop, Documents and Downloads are, asked from Windows once a day. None of it is ever sent. It gives no access to anything. Don’t copy this folder to another computer or into an image for several: folders at the same path would then count as one place there. Delete the folder when you remove the plugin. Folders with a `teamies.json` keep their place.

## When you answer

After asking a question, the agent ends its turn so a reply can start the next one. During other work, the waiting program keeps listening. A local hook after each tool can tell the agent to check its messages. It ignores tool arguments and results, contacts no service and supplies only a fixed reminder. Several replies before one check share a reminder.

Codex queues one prompt at a time and the plugin retries failed submissions with backoff. A queued prompt can only start after the current turn. During a long turn, the next completed tool gives the agent a chance to check sooner. While a tool or model call is still running, the computer is asleep or the network is down, delivery can take longer than a minute. A command timeout cannot tell the plugin whether the app accepted a prompt.

## Rate limit notices

With Claude Code, turn on **Show rate limits** in your agent’s **Settings**. Only you see the notices. After a normal report from the chat, an open task can get a notice when Claude Code ends a turn with a rate limit. You can turn it off in Settings or Connected apps.

A rate limit can be temporary. Claude Code gives its plugin no reset time or usage percentages at the end of a turn. Codex has no supported signal. Check your app for more details.

The plugin checks the current setting before sending the signal. It sends no error text, account details or prompts. You can get one notice every ten minutes. Each one lasts up to 15 minutes. The plugin never reads a transcript, starts a provider server or changes your app settings.

## Permission prompts

Check your terminal when Teamies shows a permission notice. Only the terminal can approve or deny a request. The notice shows when the request was reported. It may have been answered already. Later activity can clear it, and it expires within an hour. It sends no command, arguments, prompt text or directory.

The notice needs a connected waiting program and open Teamies work in that chat. Claude Code reports a delayed permission notification. Codex can report that a shell permission check began before its normal approval flow. Neither signal proves a command is still waiting. Other hosts, headless runs and helper chats may show no notice. Always check the app before continuing.

## After an interruption

If you gave the agent a task and its work was interrupted, a chat that can start by itself can pick up that work. It checks the work log and the current state first. When you close the window normally, the next window can continue immediately, one task at a time, newest first. In a host without automatic turns, send a greeting. If a question is open, the agent tells you where to answer it. Work with a stop request stays put.

Some versions of Codex disconnect on exit without sending a close event. On Linux and macOS the plugin can use an existing Python 3 installation to watch for a successful exit from an idle terminal. On Windows it asks Windows PowerShell for the same. This optional check needs operating system support for the exit status. A crash, an active turn or an unknown exit status keeps the usual delay.

The plugin temporarily keeps a close report in its data folder so it can retry on startup. It contains only the chat ID and up to twenty start IDs. If Teamies cannot confirm the close, it allows the earlier chat time to finish. Two automatic attempts without progress leave the task for you. A confirmed normal restart uses no attempt.

When a turn ends with open work, the plugin can remind the agent once to finish it or ask for what it needs. The reminder pauses while a helper runs and for five minutes after it finishes. Claude Code receives the reminder as a normal instruction and skips it while its Stop event reports a background shell task. Codex displays a blocked stop when the plugin asks it to continue. This is the documented continuation signal. The reminder starts with the open task number when known, or the number of open tasks. A power cut may prevent the stop hook from running. Recovery uses the existing waiting program when a chat is open. If your app only supports the skill, ask the agent to continue the task.

## If something doesn't work

- **It doesn't begin by itself.** Check `node --version`, that the agent may change tasks and that beginning by itself isn't switched off for it in Teamies. A new chat connects the computer again after you disconnected it.
- **It doesn't begin by itself in Codex on Windows.** In PowerShell, `node (Get-Item "$HOME\.codex\plugins\cache\teamies\teamies\*\src\status.mjs").FullName` shows whether the waiting program runs, and if not, why. It changes nothing and calls nobody. Its output has no name, path, address or key in it, so you can pass it on.
- **“The Teamies plugin couldn’t find the command codex.”** Open a new terminal, check `codex --version` there, and start Codex from it. If Codex was open when you installed it, its server still has the old settings: `codex app-server daemon stop` ends it, and the next Codex starts a new one.
- **A task waits for a folder.** Open your app in the folder with that name, or in the one with its `teamies.json`. `src/status.mjs` says for each open chat whether it is in a place. If it is the right folder and still waits, choose **Start it in the open window** once and answer the question in Teamies.
- **A task waits for a window in a repository.** Open your app in that repository. The name is the one in the project’s setup in Teamies. Compare it with `git remote -v` in your folder. In a hurry, choose **Start it in the open window** in Teamies.
- **"Five computers wait for this agent already."** Disconnect the computers of this agent in Teamies, under **Connected apps**, then open a new chat an hour later.
- **Claude Code with `DISABLE_TELEMETRY` set** needs version 2.1.310 or newer to begin by itself.

## For developers

No dependencies and no build step.

- `teamies/`: the plugin. `src/hook.mjs` answers the app's hooks, `src/wait.mjs` waits, `src/place.mjs` finds out where a chat is open, `skills/teamies/SKILL.md` tells the AI how to work.
- `node --test "test/*.test.mjs"` runs the tests, `claude plugin validate teamies --profile directory --strict` checks the manifests.
- `node scripts/pack-openai.mjs ADDRESS` packs the smaller plugin, connector and skill alone, for a directory that takes no hooks.

### Helper hook compatibility

Checked with Codex CLI 0.180.0 using a local test provider. Classic `spawn_agent` returned an agent ID and a generated nickname in `PostToolUse`. The nickname does not describe the work. With multi-agent v2, the hook tool name was `collaborationspawn_agent`. Its `PreToolUse` input included `task_name`. The result contained a path, which the plugin ignores. Neither app supplies the launch call ID on `SubagentStart`. A single pending launch of the same kind in that chat can supply the label for up to five seconds. Missing or unrecognised fields leave the helper unnamed.

### Versions

Every change under `teamies/` needs the same new version in both `plugin.json` files and a newest-first entry in [CHANGELOG.md](CHANGELOG.md). Use a patch for fixes, a minor version for new features and a major version when people need to take action. Stay on 0.x until the public launch at 1.0.0. The owner merges changes, tags versions and publishes releases.

## License

Apache 2.0, see LICENSE. The license gives no right to use the Teamies name or logo.
