# Test tasks

Each role has test tasks it must pass before it is trusted, and again after every model update.
`aiw roles test` runs them in a throwaway copy of a fixture repo on the engine you pick and checks
the expectations below. Results are kept per role, engine and engine version.

Expectations:
- `verdict`: the reply's `## Verdict` starts with pass or fail
- `mentions`: words the reply must contain (any case; hyphens count as spaces). Separate other acceptable wordings with ` / `, e.g. `empty month / no records`
- `no_changes`: the role must not change any file
- `changes_required`: the role must change at least one file
- `changes_within`: globs every changed file must match
- `command`: a check that must pass after the role is done
