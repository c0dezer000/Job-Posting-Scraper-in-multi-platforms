# Seeds

Synthetic data for development and tests, generated from the YAML here by
`node .agents/bin/seed.mjs <profile>` (`npm run seed`, `npm run seed -- e2e --reset`).

- Same `seed` number, same data, every run, so tests can name rows.
- Real records never go here. Emails use `example.test`, phones the fictional `+1 555 01xx`
  range. The script refuses hand-written rows that look like real personal data.
- It refuses to write to a `DATABASE_URL` that isn't local or a test database unless you pass
  `--allow-remote`.
- `adapter: json` writes `seeds/out/<profile>/<table>.json`; `sql` writes INSERT statements;
  a path to `seeds/adapters/<name>.mjs` loads your own (a Prisma example is included).

Add `seeds/out/` to `.gitignore` if the output is rebuilt on every run.
