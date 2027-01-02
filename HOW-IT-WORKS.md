# How the Teamies plugin works

## Connecting a chat

After installation and sign-in, open a new chat and write **connect Teamies**.
The plugin asks the agent to find its connection tool on up to the first two prompts while the computer still needs to connect.
If the first turn ends without a connection, you may see one reminder. The agent uses the fingerprint in its start note. You never need to copy it or the key.

If the start note is missing, check the hooks and open a new chat. If the tool is missing, check the connection and sign-in.
A manual Claude Code connection named `teamies` can hide `plugin:teamies:teamies`. The hooks recognise either name.
If you decline permission, the agent waits for you to ask again in that chat.
If five computers already use the agent, disconnect an unused one in **Connected apps** and open a new chat an hour later.

## Choosing a place

A project with a saved repository starts work automatically in a matching window. A fork can match through a remote.
A project without a saved place can start anywhere.
If the plugin cannot identify a remote, for example an SSH nickname, it reports that fact without naming it.
Repository tasks may still start there. Folder tasks need the matching `teamies.json` in that case.

You can name a task by number or link in any window.
If the project starts elsewhere, the agent waits for your answer before changing anything.
A one-time yes applies only to this task in this place.

For a folder, the plugin looks upward for the nearest `teamies.json` or a project marker from Git, Diversion, Mercurial, Plastic, Subversion, Unreal or Unity.
Otherwise it uses the folder where you opened the chat.
It excludes drive, disk and share roots, your home folder, Desktop, Documents, Downloads and temporary folders.
A project inside Documents is fine. In WSL, Windows special folders are recognised only by their English names.
In a container, use a folder inside a mounted directory because the mount itself counts as a disk root.

- Once you agree, the plugin writes `teamies.json` once for that approval. It holds a random place ID and can travel with the project, including through Perforce.
- Without a writable file, the place applies only on this computer. The same applies if you delete the file.
- On another computer without the file, start a task by number or choose **Start it in the open window**. Your answer to **Is this the same project?** applies only to that computer.
- Before copying a project to start another, open the original once and keep it in place. The plugin recognises a copy only if it has seen the original on that computer and the original still exists. Both count as the first project until you approve the new place in the copy. Its file gets a new ID after the ten-minute undo period.

## Automatic starts in Codex

When available, `codex queue` adds a fixed reminder that looks like a typed prompt.
It indicates new work, interrupted work or a message. It does not approve anything.
If the plugin cannot start work automatically, the first prompt can show a one-time explanation.
If the check times out, it tries again on the next prompt.

On Windows, Codex normally shares a background server across windows.
With one window, tasks go to the chat you last wrote in. The desktop app counts as a window. An editor extension does not.
With multiple windows, shared-server chats pause automatic starts. The plugin checks every 30 seconds and before each start.
Automatic starts resume within a minute of returning to one window. Closing the window ends its waiting program.

For independent windows, open each with `codex --no-daemon`. Administrator windows already work this way.
A normal window beside them still waits for a manual start.
Without the server, closing the window ends its running task and remote control is unavailable.
A second window can only read the same open chat. Once closed elsewhere, use `codex --no-daemon resume` to continue it.

Use a recognised terminal such as Windows Terminal, PowerShell, Command Prompt or the integrated terminal in VS Code.
If two chats in the same folder cannot be distinguished, say **check Teamies** in the intended chat.
For a local Windows status check run this in PowerShell.

```powershell
node (Get-Item "$HOME\.codex\plugins\cache\teamies\teamies\*\src\status.mjs").FullName
```

It makes no changes or network calls and prints no names, paths, addresses or keys.

If the plugin cannot find `codex` although `codex --version` works, Codex’s background server may still have old settings.
`codex app-server daemon stop` ends it, and the next Codex starts a new one.

## Replies and interruptions

After asking a question, the agent ends its turn so a reply can start the next one.
While it works, a local hook can remind it to check messages after a tool finishes. Several replies can share a reminder.
Codex queues one prompt at a time and retries failures with increasing delays.
A queued prompt waits for the current turn. A timeout cannot confirm delivery.
A running tool, model call, sleeping computer or network outage can delay delivery by more than a minute.

After a normal close, the next eligible chat can continue immediately, newest task first, one at a time.
It checks the log and current state, leaves stopped tasks alone and points you to open questions.
Without automatic turns, ask it to continue. A power cut can prevent the closing hook from running.

If Codex exits without a close event, the plugin can check for a successful idle exit using an existing Python 3 installation on Linux or macOS, or Windows PowerShell on Windows.
A crash, an active turn or an unavailable exit status keeps the usual delay.
The plugin retries a saved close report on startup. If Teamies cannot confirm closure, it allows time for the previous chat to finish.
After two automatic attempts without progress, the task waits for you. A confirmed normal restart costs no attempt.

A turn ending with open work may get one reminder with the task number or count.
It pauses while a helper runs and for five minutes afterwards.
Claude Code receives an instruction unless its Stop event reports a background shell task.
Codex displays a blocked stop to request continuation.

## Notices

**Permission prompts.** A connected waiting program and open work in that chat are required.
Claude Code sends a delayed notification. Codex can signal a shell permission check before its approval flow.
Neither proves a request is still waiting. Other hosts, headless runs and helper chats may show no notice.
Check the terminal. The plugin never approves a command or changes your settings.

**Rate limits.** Turn on **Show rate limits** in the Claude Code agent’s **Settings**.
After a normal chat report, an open task can get a notice when a turn ends with a rate limit.
At most one appears every ten minutes and each lasts up to 15 minutes.
Turn notices off in **Settings** or **Connected apps**. Check the app for current usage.

See [Privacy](PRIVACY.md) for the fields sent and stored.
