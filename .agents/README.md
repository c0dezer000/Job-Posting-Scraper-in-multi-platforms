# .agents

The rulebook machinery for this project, copied from the ai-workspace template. **Protected:** agents can't edit anything here, and changes need the owner's approval.

| Path | What it is |
| --- | --- |
| `policy.json` | Owner, agents' account, data class, protected paths, class minimums, required reviews, code owners. The only file here that belongs to this project. |
| `roles/` | Neutral role specs; the single source for `.claude/agents/` and `.codex/agents/`. |
| `build-agents.mjs` | Generates both tools' agent files from `roles/`. `--check` fails on drift. |
| `hooks/` | Claude Code hooks: `guard-paths.mjs` (blocks protected and out-of-lane edits), `lint-changed.mjs` (lints each edited file). |
| `gates/` | CI gates: `card-and-class.mjs`, `review-gate.mjs`. |
| `bin/` | `post-review.mjs` (reviewers post their verdict), `setup-github.mjs` (one-time labels, ruleset, invitations). |
| `github/` | Labels and branch ruleset used by `setup-github.mjs`. |
| `lib/` | Shared code: glob matching, frontmatter parsing, gate logic, GitHub client. |

To change a role, a gate or a rule for every project, change it in ai-workspace and update projects with `node scripts/init-project.mjs <project> --update`.
