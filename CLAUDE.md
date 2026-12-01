@AGENTS.md

## Claude Code notes

- This project's sessions start as the **coordinator** (`"agent": "coordinator"` in `.claude/settings.json`). Builders and reviewers on Claude run as subagents: `implementer`, `qa-lead`, `senior-engineer`.
- Codex work is started from here with `codex` (builders) or `codex exec --sandbox read-only` (read-only roles), or through the Codex plugin for Claude Code if you use it.
- Hooks in `.claude/settings.json` block edits to protected paths and lint every edited file. Don't try to work around them; ask on the issue instead.
