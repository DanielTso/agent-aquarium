# Probe findings

Tested 2026-12-24 in three new cloud sessions, with the probe's hooks run from the project's `.claude/settings.json`
on a temporary branch. A fourth check, after the owner uploaded the probe as a `.zip` under Plugins, showed a new
cloud session receiving it and running its hooks, so delivery by plugin works. An earlier save from a `.plugin` card
had not reached new sessions.

## Gate: passed

Both signals for a waiting session fire in cloud.

| Moment | Events, in order |
|---|---|
| Question opens | `PreToolUse` (AskUserQuestion), `PermissionRequest` (AskUserQuestion), `Notification` `permission_prompt` about 6 s later |
| Plan waits for approval | `PreToolUse` (ExitPlanMode), `PermissionRequest` (ExitPlanMode), `Notification` `permission_prompt` about 6 s later |
| Waiting call interrupted | `Interrupt` |
| Command fails | `PreToolUse`, `PostToolUseFailure` |
| Foreground subagent | `SubagentStart`, its tool events with `agent_id`, `SubagentStop`, then `UserPromptSubmit` |
| Background subagent | `SubagentStart`, `SubagentStop`, `Stop` with `background_tasks` empty, then `UserPromptSubmit` |

## What changes the plugin

- **Not every `UserPromptSubmit` is the person.** Background reports and messages from other sessions fire it too.
  Their `prompt` starts with `<task-notification>`; `<agent-message` and `[SYSTEM NOTIFICATION` are treated alike.
- **A warm-up session runs before the real one.** It fires `SessionStart` and `SessionEnd` within 60 ms, with
  `CLAUDE_CODE_REMOTE` set and no `CLAUDE_CODE_REMOTE_SESSION_ID`.
- `context_window` holds only `context_window_size`. The amount used comes from the transcript's last `usage`
  (`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`).
- `PermissionRequest` has no `tool_use_id`.

## Not tested

- A permission prompt for an ordinary command, approved or denied.
- Windows terminal, desktop app, WSL and IDE extension.
