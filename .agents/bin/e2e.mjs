#!/usr/bin/env node
// End-to-end tests with Playwright, with a short answer instead of pages of output.
//
//   node .agents/bin/e2e.mjs                    every e2e test
//   node .agents/bin/e2e.mjs --flow WF-03       the tests for one workflow map
//   node .agents/bin/e2e.mjs --step WF-03.S3    the tests for one step
//   node .agents/bin/e2e.mjs --changed          only flows whose code or map changed against origin/main
//   node .agents/bin/e2e.mjs --report <file>    summarise an existing Playwright JSON report, run nothing
//   options: --seed <profile> (default e2e when seeds/e2e.yaml exists) | --no-seed | --no-generate
//            --base <branch> | --show 5 | --json | -- <extra Playwright arguments>
//
// Before running it refreshes the generated page objects and test stubs from the maps (hand-edited
// files are kept) and seeds the e2e data. Tests name their step in the title ("WF-03.S3 ..."),
// which is how a test is tied to a step. Exit 0 all passed, 1 a test failed, 3 Playwright missing.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { drift, loadMaps } from '../lib/maps.mjs';

const argv = process.argv.slice(2);
const dd = argv.indexOf('--');
const args = dd >= 0 ? argv.slice(0, dd) : argv;
const extra = dd >= 0 ? argv.slice(dd + 1) : [];
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const root = process.cwd();
const SHOW = Number(value('--show', 5));
const reportPath = value('--report', null) ?? join(root, '.agents', 'out', 'playwright.json');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function say(obj, text, code) {
  if (flag('--json')) console.log(JSON.stringify(obj));
  else console.log(text);
  process.exit(code);
}

function git(a) {
  const r = spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}

/** Which flows to run: one flow, one step, the changed ones, or everything (null). */
function selection() {
  if (value('--step', null)) return [value('--step')];
  if (value('--flow', null)) return [`${value('--flow')}.`];
  if (!flag('--changed')) return null;
  const base = value('--base', 'origin/main');
  const changed = new Set([...git(['diff', '--name-only', `${base}...HEAD`]), ...git(['diff', '--name-only', 'HEAD']), ...git(['ls-files', '--others', '--exclude-standard'])]);
  const maps = existsSync(join(root, 'docs', 'maps')) ? loadMaps(root) : { workflows: [], pages: [] };
  const flows = new Set(drift(root, () => [...changed]).map((d) => d.id).filter((id) => id.startsWith('WF-')));
  for (const w of maps.workflows) if (changed.has(w.file)) flows.add(w.id);
  for (const p of maps.pages) if (changed.has(p.file) || drift(root, () => [...changed]).some((d) => d.id === p.id)) for (const s of p.steps) flows.add(s.split('.')[0]);
  const specs = [...changed].filter((f) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(f) && /(^|\/)(e2e|tests\/e2e)\//.test(f));
  for (const f of specs) for (const m of (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '').matchAll(/\bWF-\d{2,3}\b/g)) flows.add(m[0]);
  return [...flows].map((f) => `${f}.`);
}

function summarise(report) {
  const tests = [];
  const testRoot = report.config?.rootDir ?? root;
  const fromRoot = (f) => (f ? relative(root, join(testRoot, f)).split('\\').join('/') : f);
  const walk = (suite, file) => {
    for (const s of suite.suites ?? []) walk(s, s.file ?? file);
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const results = t.results ?? [];
        const last = results.at(-1) ?? {};
        const status = t.status === 'expected' ? 'passed' : t.status === 'flaky' ? 'flaky' : t.status === 'skipped' ? 'skipped' : 'failed';
        const errLines = (last.errors?.[0]?.message ?? last.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
        const err = [errLines[0], ...errLines.slice(1).filter((l) => /^(Expected|Received|Locator|Timeout|Call log)/i.test(l)).slice(0, 2)].filter(Boolean).join(' | ');
        const attachments = (last.attachments ?? []).filter((a) => a.path).map((a) => `${a.name}: ${a.path.replace(`${root}/`, '')}`);
        tests.push({ title: spec.title, file: fromRoot(spec.file ?? file), line: spec.line, project: t.projectName, status, steps: [...new Set(spec.title.match(/\bWF-\d{2,3}\.[SE]\d{1,3}\b/g) ?? [])], error: err.trim().slice(0, 240), attachments, ms: results.reduce((n, r) => n + (r.duration ?? 0), 0) });
      }
    }
  };
  for (const s of report.suites ?? []) walk(s, s.file);
  const count = (st) => tests.filter((t) => t.status === st).length;
  const stepStatus = new Map();
  for (const t of tests) for (const s of t.steps) {
    const prev = stepStatus.get(s);
    stepStatus.set(s, prev === 'failed' || t.status === 'failed' ? 'failed' : t.status === 'skipped' ? prev ?? 'skipped' : 'passed');
  }
  return { ok: count('failed') === 0, passed: count('passed'), failed: count('failed'), flaky: count('flaky'), skipped: count('skipped'), seconds: Math.round((report.stats?.duration ?? tests.reduce((n, t) => n + t.ms, 0)) / 100) / 10, steps: Object.fromEntries([...stepStatus.entries()].sort()), failures: tests.filter((t) => t.status === 'failed' || t.status === 'flaky'), tests: tests.length };
}

function print(s, extraLine = '') {
  const lines = [`e2e: ${s.passed} passed, ${s.failed} failed, ${s.flaky} flaky, ${s.skipped} skipped (${s.seconds} s)${extraLine}`];
  for (const f of s.failures.slice(0, SHOW)) {
    lines.push(`  ${f.status.toUpperCase()} ${f.file}${f.line ? `:${f.line}` : ''} ${f.title}${f.project ? ` [${f.project}]` : ''}`);
    if (f.error) lines.push(`    ${f.error}`);
    for (const a of f.attachments.slice(0, 2)) lines.push(`    ${a}`);
  }
  if (s.failures.length > SHOW) lines.push(`  and ${s.failures.length - SHOW} more`);
  const steps = Object.entries(s.steps);
  if (steps.length) {
    const by = (st) => steps.filter(([, v]) => v === st).map(([k]) => k);
    lines.push(`steps: ${by('passed').length} passing${by('failed').length ? `, failing ${by('failed').join(', ')}` : ''}${by('skipped').length ? `, ${by('skipped').length} without a real test yet` : ''}`);
  }
  lines.push('full report: .agents/out/playwright.json');
  return lines.join('\n');
}

// Summarise only
if (value('--report', null)) {
  if (!existsSync(reportPath)) say({ ok: false, error: 'report not found' }, `e2e: no report at ${reportPath}`, 1);
  const s = summarise(JSON.parse(readFileSync(reportPath, 'utf8')));
  say(s, print(s), s.ok ? 0 : 1);
}

const cli = ['node_modules/@playwright/test/cli.js', 'node_modules/playwright/cli.js'].map((p) => join(root, p)).find(existsSync);
if (!cli) say({ ok: false, missing: 'playwright' }, 'e2e: Playwright is not installed here. Install once: npm i -D @playwright/test && npx playwright install chromium', 3);

const grep = selection();
if (grep && !grep.length) say({ ok: true, ran: 0, reason: 'nothing changed that an e2e test covers' }, 'e2e: nothing changed that an e2e test covers; skipped', 0);

if (!flag('--no-generate') && existsSync(join(root, 'docs', 'maps')) && existsSync(join(root, '.agents', 'bin', 'maps.mjs'))) {
  spawnSync(process.execPath, [join(root, '.agents', 'bin', 'maps.mjs'), 'generate'], { cwd: root, encoding: 'utf8' });
}
const seedProfile = flag('--no-seed') ? null : value('--seed', existsSync(join(root, 'seeds', 'e2e.yaml')) ? 'e2e' : null);
if (seedProfile) {
  const r = spawnSync(process.execPath, [join(root, '.agents', 'bin', 'seed.mjs'), seedProfile, '--reset'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) say({ ok: false, error: 'seed failed', detail: r.stderr.trim() }, `e2e: seeding ${seedProfile} failed, tests not run\n${r.stderr.trim()}`, 1);
}

mkdirSync(join(root, '.agents', 'out'), { recursive: true });
const pwArgs = [cli, 'test', '--reporter=json', ...(grep ? ['--grep', grep.map(esc).join('|')] : []), ...extra];
const run = spawnSync(process.execPath, pwArgs, { cwd: root, encoding: 'utf8', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath, FORCE_COLOR: '0' }, maxBuffer: 256 * 1024 * 1024 });
if (!existsSync(reportPath)) say({ ok: false, error: 'Playwright wrote no report', detail: `${run.stderr}`.trim().split('\n').slice(-5).join('\n') }, `e2e: Playwright wrote no report\n${`${run.stderr}${run.stdout}`.trim().split('\n').slice(-8).join('\n')}`, 1);
const s = summarise(JSON.parse(readFileSync(reportPath, 'utf8')));
if (s.tests === 0 && run.status !== 0) say({ ...s, ok: false, error: 'no tests ran' }, `e2e: no tests ran\n${`${run.stderr}`.trim().split('\n').slice(-5).join('\n')}`, 1);
say({ ...s, selection: grep ?? 'all' }, print(s, grep ? `, selection ${grep.join(' ')}` : ''), s.ok && run.status === 0 ? 0 : 1);
