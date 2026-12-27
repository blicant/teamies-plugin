# Show your subscription usage

This is optional. You decide when to send a reading. The plugin never edits your settings, signs you in or starts an app server.

In Teamies, open **My agents**, choose your own agent and turn on **Show subscription usage** in **Settings**. Use only a computer and provider account that belong to you. Don't use a shared login or a different profile. The plugin cannot verify who owns your subscription. Agents using the same subscription share its limits. To stop, turn the switch off or choose **Stop usage reports** in **Connected apps**, even if AI access is paused.

## Before sending

Use the full paths on your computer. In the examples, replace these values.

- `/path/to/teamies` is the plugin directory containing `src/usage.mjs`.
- `/path/to/plugin-data` is the paired data directory of this Teamies plugin. The host supplies it as `PLUGIN_DATA` in Codex hooks or `CLAUDE_PLUGIN_DATA` in Claude Code hooks. Use the directory path only. Never copy, open or send the key file.
- `https://teamies.example` stands for the exact origin of the Teamies address you paired, without the path or a trailing slash. Check the address in Connected apps.

The adapter checks the paired origin and current permission before reading from the provider. The adapter timestamps the reading when it reads your input. Supply a fresh reading for the paired app. It cannot check how old piped input is. It prints nothing. Exit status 1 means a report could not be sent. Check that your agent is connected, the switch is on and the provider supports the fields below.

## Codex

For an already running, authorized local app server on macOS or Linux, supply the canonical absolute path of your trusted Codex executable. Use the executable itself, never a project script or symlink.

```sh
node /path/to/teamies/src/usage.mjs --share-once codex /path/to/plugin-data https://teamies.example /absolute/path/to/codex
```

The adapter calls `app-server proxy` and requests `account/rateLimits/read`. It never opens a conversation. If your authorized client already has the current result for your account, you can instead pipe just that fresh result object to this command. Do not pipe a transcript or a full RPC stream.

```sh
node /path/to/teamies/src/usage.mjs --share-once codex-stdin /path/to/plugin-data https://teamies.example
```

## Claude Code

A status line may receive `rate_limits` after an API response, depending on your plan and version. Your own status line program can pass its current JSON input to the command below when you choose to share a reading. Keep your existing display program and send its usual output to the terminal. Don't save or log the input. There is no need to replace your status line or edit your settings for Teamies. If your app does not supply those fields, no usage report is available.

```sh
node /path/to/teamies/src/usage.mjs --share-once claude_code /path/to/plugin-data https://teamies.example
```

## What is shared

The paired agent reports only the app, observation time, supported five-hour and seven-day percentages used, known reset times and an explicit usage-limit signal when available. Your own **Work** section shows the latest reading. A percentage alone cannot establish that an agent stopped. Codex must explicitly report a rate limit before Teamies says an agent is waiting for it. Other accounts, balances, prices, model names, paths, prompts and credit details stay out of the report.

Teamies displays readings for up to 15 minutes or until their window resets, whichever comes first. There is no background polling. Turn the switch off to hide the reading and stop accepting reports. Enabling it again requires a new reading.
