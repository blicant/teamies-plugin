# What the Teamies plugin sees and sends

## Your agent and your AI provider

The agent can read and change only what you allowed at sign-in and what you can access yourself.
What it reads in Teamies goes to your AI provider, like other material in your chat.
An agent allowed to run commands acts as you and can read local files, including `teamies.json`.

## The waiting program and hooks

A small program waits beside an open chat. It creates a key on your computer.
The key lets it report chat activity and hear that a task, interrupted work, message or answer is waiting, without receiving the contents.
The agent passes on only a fingerprint of the key.
The plugin sends the key and its reports only to the Teamies address you configured.
The separate connection that listens for waiting work goes to the server Teamies names there, without the key.

Your app starts hooks when chats, turns and helpers start and end, before launching a helper and before attempting a plugin connection.
Hooks also run after Teamies calls that look up, open, update, block or finish work or connect the helper.
The app may supply extra information such as your prompt. The hooks neither keep nor send that extra information.
The plugin never reads a transcript or sends prompt text, answers or local paths.

A local reminder after a tool runs ignores the tool’s arguments and results.
It contacts no service and gives the agent only a fixed reminder to check messages.

## Chat and work reports

- Teamies receives the app’s chat ID, which work the chat took, the kind of helper such as `Explore`, a short launch title when available, and when the chat ends.
- Closing a window reports the latest start entry IDs for up to 20 tasks. This prevents an old close report from releasing work another window took.
- A temporary close report in the plugin’s data folder contains only the chat ID and up to 20 start IDs. The plugin can retry it on startup.
- While a question about the chat’s working place is open, the plugin reports that a prompt arrived so Teamies can dismiss the question. Neither app identifies the writer. A scheduled or queued prompt can also dismiss it. Dismissal never counts as approval. The agent waits for a yes it can read, including in the chat.
- After pairing, chat reports and checks for waiting work include the plugin version. A waiting chat reports whether it can listen for tasks. Codex can report why it needs a manual start, such as no queue or no identifiable terminal. If that prevents the waiting program from starting, a paired chat sends one startup report to the configured address.

### Helper titles

Only the connected agent’s owner can see helper titles.
The plugin accepts one line of up to 80 characters from a Claude Code Agent description or Codex task name.
It drops labels that resemble addresses, paths, keys or tokens. Keep sensitive details out of labels.
If several launches could match, it omits the title. Teamies can show the linked task if known or just the helper kind.

## Repositories

The plugin reads only Git’s small settings files to find remotes. It runs no program in the project, including Git.
If it cannot read the settings within a second, it sends no repository information.
If a remote’s server is unclear, as with a nickname from your SSH settings, the code says that there is one, never which.

For up to five remotes, it forms `host/owner/name` without sign-in details.
It uses part of an HMAC-SHA-256 value with fresh randomness at each chat start to represent each remote.
The agent receives the same code to pass on. Teamies can compare a repository it knows or guesses with this code.
The code does not reveal the other names directly.

**The agent also sends Teamies the selected repository name**, such as `github.com/northline/site`.
It uses the current branch’s upstream, falling back to `origin`. No remote address, local path or branch name is sent.
Only you see the name until you agree that tasks should always start there.
If you can change project settings, Teamies can ask you to make it the project’s place.
If the project already starts elsewhere, Teamies asks whether the task may run here.
Agreeing to make the place permanent adds it to the project settings, where others in the project can read it.

## Folders

For a folder without a repository on a server, a random ID represents the folder in the place code.
Only when Teamies asks does the plugin itself send the ID and folder name, such as `my-game`. It never sends the path.
It also says whether the folder has a `teamies.json`, can take one or cannot.
The agent does not relay this report, so text it reads cannot make the report name another folder.

Teamies asks when a task starts for a project without a place or in a different place.
Only you see the name until you agree to make it the project’s place. Others in the project can then see it.
After your approval, Teamies returns the ID to keep and the plugin writes `teamies.json`.
It uses only the plugin’s exact file format, ignores other files with this name and never overwrites them.

## Permission and rate limit notices

Permission notices report when a check began. They contain no command, arguments, prompt text or directory.
Later activity can clear a notice. It expires within an hour. Only the app can take your decision.

Claude Code rate limit notices are optional and visible only to you.
The plugin checks the current setting before sending the signal. It sends no error text, account details or prompts.
It never starts a provider server or changes your app settings.
Claude Code supplies no reset time or usage percentages at turn end. Codex has no supported signal.
See [how notices work](HOW-IT-WORKS.md#notices) for timing and availability.

## Local files

The plugin stores its key and small files about open chats in its own data folder.
On Linux and macOS only your user can read them. On Windows your user, administrators and Windows itself can read them.
They can contain the repository code and name, or the folder path, name and ID, the IDs of the work a chat took, pairing reminder flags, task numbers for local reminders and filtered titles while helpers start or reports wait.
On Windows they can also include the chat window’s number and start time and whether the last start worked.

The plugin checks terminal processes, parent IDs, terminal names and working folders locally.
On Windows it uses Windows PowerShell to read process numbers, parents, names and start times.
Process details and full working-folder paths stay on your computer.

Both apps use one additional per-user folder to recognise the same project folders.

| System | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Teamies` |
| macOS | `~/Library/Application Support/Teamies` |
| Linux | `~/.local/share/teamies` |

- `secret.json` holds 32 random bytes used to make IDs so a path cannot be guessed from an ID.
- `folders.json` lists paths and IDs for folders with a `teamies.json`.
- On Windows, `windows-folders.json` records where Desktop, Documents and Downloads are. The plugin asks Windows once a day.

The files in this per-user folder are never sent and grant no access.
Do not copy the folder to another computer or a shared machine image. Equal paths would then count as the same place.
Delete this per-user folder when removing the plugin. Projects with a `teamies.json` keep their place.
