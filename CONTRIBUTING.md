# For developers

The plugin has no dependencies or build step.

## Source

- `teamies/src/hook.mjs` handles app hooks.
- `teamies/src/wait.mjs` listens for waiting work.
- `teamies/src/place.mjs` identifies a chat’s working place.
- `teamies/skills/teamies/SKILL.md` tells the agent how to work.

## Checks and packaging

- Run `node --test "test/*.test.mjs"` from the repository root.
- Validate the manifests with `claude plugin validate teamies --profile directory --strict`.
- Use `node scripts/pack-openai.mjs ADDRESS` for a directory that accepts only the connector and skill, without hooks.

## Helper hook compatibility

Classic Codex `spawn_agent` can return an agent ID and a generated nickname in `PostToolUse`.
The nickname does not describe the work. With multi-agent v2, `collaborationspawn_agent` can provide `task_name` in `PreToolUse`.
Ignore the path in the result.
Neither app supplies the launch call ID on `SubagentStart`.
Use a label only for a single pending launch of the same kind in that chat within five seconds.
Missing, ambiguous or unrecognised fields leave the helper unnamed.

Claude Code with `DISABLE_TELEMETRY` set needs version 2.1.310 or newer for automatic starts.

## Versions

For changes under `teamies/`, bump both plugin manifests to the same version.
Put the newest entry first in [CHANGELOG.md](CHANGELOG.md).
Use a patch for fixes, a minor version for features and a major version when users must act.
Stay on 0.x until public launch at 1.0.0. The owner merges changes, tags versions and publishes releases.
