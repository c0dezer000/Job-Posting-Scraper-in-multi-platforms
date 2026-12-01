#!/usr/bin/env node
// Guards: the checks an agent would otherwise spend tokens on, as one script with a short answer.
//
//   node .agents/bin/guards.mjs                     everything, whole project
//   node .agents/bin/guards.mjs --changed           only findings in files changed against origin/main
//   node .agents/bin/guards.mjs --base main         compare with another branch
//   node .agents/bin/guards.mjs --only lint,dead    some checks: lint, types, focus, dead, functions, deps
//   node .agents/bin/guards.mjs --write-baseline    accept today's findings; later runs fail only on new ones
//   node .agents/bin/guards.mjs --json              machine-readable
//
// Prints at most a few lines per check and writes the full list to .agents/out/guards.json.
// Exit 1 when there is a new problem, 0 otherwise.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { analyze, CODE_EXT, stripCode } from '../lib/codegraph.mjs';
import { matchesAny } from '../lib/glob.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const root = resolve(value('--root', '.'));
const config = existsSync(join(root, '.agents', 'guards.json')) ? JSON.parse(readFileSync(join(root, '.agents', 'guards.json'), 'utf8')) : {};
const only = value('--only', null)?.split(',');
const want = (k) => !only || only.includes(k);
const SHOW = Number(value('--show', 5));
const baselinePath = join(root, '.agents', 'guards-baseline.json');

function git(a) {
  const r = spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

function changedFiles(base) {
  const files = new Set();
  const diff = git(['diff', '--name-only', `${base}...HEAD`]) ?? git(['diff', '--name-only', base]) ?? '';
  for (const f of diff.split('\n')) if (f) files.add(f);
  for (const f of (git(['diff', '--name-only', 'HEAD']) ?? '').split('\n')) if (f) files.add(f);
  for (const f of (git(['ls-files', '--others', '--exclude-standard']) ?? '').split('\n')) if (f) files.add(f);
  return [...files].filter((f) => existsSync(join(root, f)));
}

const changed = flag('--changed') ? changedFiles(value('--base', 'origin/main')) : null;
const inScope = (file) => !changed || changed.includes(file);
const pkg = existsSync(join(root, 'package.json')) ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) : {};
const ignore = config.ignore ?? [];
const checks = [];

// Lint: the project's ESLint on the files in scope, or its lint script, or nothing.
if (want('lint')) {
  const eslint = join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  const targets = (changed ?? ['.']).filter((f) => f === '.' || (CODE_EXT.includes(extname(f)) && !matchesAny(f, ignore)));
  if (existsSync(eslint) && targets.length) {
    const r = spawnSync(process.execPath, [eslint, '--format', 'json', ...targets], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let items = [];
    try {
      for (const f of JSON.parse(r.stdout || '[]')) for (const m of f.messages) if (m.severity === 2) items.push({ file: f.filePath.replace(`${root}/`, '').replace(`${root}\\`, '').split('\\').join('/'), line: m.line, name: m.ruleId ?? 'parse', text: m.message });
    } catch {
      items = [{ file: '(eslint)', line: 0, name: 'crash', text: (r.stderr || r.stdout).split('\n')[0] }];
    }
    checks.push({ id: 'lint', label: 'lint', tool: 'eslint', items });
  } else if (pkg.scripts?.lint && !changed) {
    const r = process.platform === 'win32' ? spawnSync('npm run lint --silent', { cwd: root, encoding: 'utf8', shell: true }) : spawnSync('npm', ['run', 'lint', '--silent'], { cwd: root, encoding: 'utf8' });
    const lines = `${r.stdout}${r.stderr}`.trim().split('\n').filter(Boolean);
    checks.push({ id: 'lint', label: 'lint', tool: 'npm run lint', items: r.status === 0 ? [] : [{ file: '(lint script)', line: 0, name: 'lint', text: lines.slice(-3).join(' | ') }] });
  } else checks.push({ id: 'lint', label: 'lint', tool: 'none installed', items: [], skipped: true });
}

// Types: tsc --noEmit when the project is TypeScript.
if (want('types') && existsSync(join(root, 'tsconfig.json'))) {
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  if (existsSync(tsc)) {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--pretty', 'false', '-p', root], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const items = [];
    for (const l of `${r.stdout}`.split('\n')) {
      const m = l.match(/^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/);
      if (m) items.push({ file: m[1].split('\\').join('/'), line: Number(m[2]), name: m[3], text: m[4] });
    }
    checks.push({ id: 'types', label: 'types', tool: 'tsc', items: items.filter((i) => inScope(i.file)) });
  } else checks.push({ id: 'types', label: 'types', tool: 'typescript not installed', items: [], skipped: true });
}

// Focus and leftovers: things that should never reach a PR, in any file type.
if (want('focus')) {
  const items = [];
  const files = (changed ?? (git(['ls-files']) ?? '').split('\n')).filter((f) => f && CODE_EXT.includes(extname(f)) && !matchesAny(f, ignore) && !f.startsWith('.agents/') && !f.includes('node_modules/') && existsSync(join(root, f)));
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8');
    const code = stripCode(src);
    const lines = code.split('\n');
    const raw = src.split('\n');
    lines.forEach((l, i) => {
      if (/\b(?:test|it|describe)\.only\s*\(/.test(l)) items.push({ file: f, line: i + 1, name: 'focused test', text: '.only runs one test and silently skips the rest' });
      if (/^\s*debugger\s*;?\s*$/.test(l)) items.push({ file: f, line: i + 1, name: 'debugger', text: 'debugger statement' });
      if (/^(<{7}|>{7}|={7})( |$)/.test(raw[i])) items.push({ file: f, line: i + 1, name: 'conflict marker', text: 'unresolved merge conflict' });
    });
  }
  checks.push({ id: 'focus', label: 'leftovers', tool: 'built in', items });
}

// Dead code, unused functions, packages: one analysis.
if (want('dead') || want('functions') || want('deps')) {
  const a = analyze(root, { entries: config.entries ?? [], ignore, ignoreDeps: config.ignoreDependencies ?? [] });
  if (want('dead')) {
    checks.push({ id: 'dead-files', label: 'dead files', tool: 'built in', items: a.unusedFiles.filter((x) => inScope(x.file)).map((x) => ({ file: x.file, line: 0, name: 'file', text: 'nothing imports it and it is not an entry point' })) });
    checks.push({ id: 'dead-exports', label: 'dead exports', tool: 'built in', items: a.unusedExports.filter((x) => inScope(x.file) && !(config.ignoreExports ?? []).includes(x.name)).map((x) => ({ file: x.file, line: x.line, name: x.name, text: 'exported, never imported' })) });
    checks.push({ id: 'broken-imports', label: 'broken imports', tool: 'built in', items: a.unresolved.filter((x) => inScope(x.file)).map((x) => ({ file: x.file, line: x.line, name: x.spec, text: 'file not found' })) });
  }
  if (want('functions')) checks.push({ id: 'unused-functions', label: 'unused functions', tool: 'built in', items: a.unusedFunctions.filter((x) => inScope(x.file)).map((x) => ({ file: x.file, line: x.line, name: x.name, text: 'declared, never called' })) });
  if (want('deps')) {
    const pkgChanged = !changed || changed.includes('package.json');
    checks.push({ id: 'deps', label: 'packages', tool: 'built in', items: pkgChanged ? [...a.unusedDependencies.map((d) => ({ file: 'package.json', line: 0, name: d.name, text: 'listed in dependencies, never imported' })), ...a.unlisted.map((d) => ({ file: d.at[0].split(':')[0], line: Number(d.at[0].split(':')[1]), name: d.name, text: 'imported but not in package.json' }))] : a.unlisted.filter((d) => d.at.some((x) => inScope(x.split(':')[0]))).map((d) => ({ file: d.at[0].split(':')[0], line: Number(d.at[0].split(':')[1]), name: d.name, text: 'imported but not in package.json' })) });
    checks.push({ id: 'dev-deps', label: 'dev packages', tool: 'built in', advisory: true, items: pkgChanged ? a.unusedDevDependencies.map((d) => ({ file: 'package.json', line: 0, name: d.name, text: 'in devDependencies, not imported or named in scripts or config (check before removing)' })) : [] });
  }
}

// Baseline: findings accepted when the repo was adopted. Only new ones fail.
const key = (c, i) => `${c.id}|${i.file}|${i.name}`;
if (flag('--write-baseline')) {
  const keys = checks.flatMap((c) => c.items.map((i) => key(c, i))).sort();
  mkdirSync(join(root, '.agents'), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify({ note: 'Findings that existed when this baseline was written. guards.mjs fails only on findings not listed here. Shrink it as you fix them; never grow it to pass a PR.', written: new Date().toISOString().slice(0, 10), keys }, null, 2)}\n`);
  console.log(`Baseline written: ${keys.length} findings accepted in .agents/guards-baseline.json`);
  process.exit(0);
}
const baseline = new Set(existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')).keys : []);
for (const c of checks) {
  c.known = c.items.filter((i) => baseline.has(key(c, i))).length;
  c.fresh = c.items.filter((i) => !baseline.has(key(c, i)));
}
const blocking = checks.filter((c) => !c.advisory).reduce((n, c) => n + c.fresh.length, 0);
const report = { ok: blocking === 0, scope: changed ? `changed files (${changed.length})` : 'whole project', newProblems: blocking, baseline: baseline.size, checks: checks.map(({ fresh, ...c }) => ({ ...c, fresh: fresh.length })) };
mkdirSync(join(root, '.agents', 'out'), { recursive: true });
writeFileSync(join(root, '.agents', 'out', 'guards.json'), `${JSON.stringify(report, null, 2)}\n`);

if (flag('--json')) console.log(JSON.stringify(report));
else {
  const out = [`guards: ${report.ok ? 'ok' : `${blocking} new problem${blocking === 1 ? '' : 's'}`} (${report.scope}${baseline.size ? `, ${baseline.size} in baseline` : ''})`];
  for (const c of checks) {
    const head = `${c.label.padEnd(17)}${c.skipped ? `skipped: ${c.tool}` : c.fresh.length ? String(c.fresh.length) : 'ok'}${c.known ? ` (+${c.known} known)` : ''}${c.advisory && c.fresh.length ? ' advisory' : ''}`;
    out.push(head);
    for (const i of c.fresh.slice(0, SHOW)) out.push(`  ${i.file}${i.line ? `:${i.line}` : ''}  ${i.name}: ${i.text}`);
    if (c.fresh.length > SHOW) out.push(`  and ${c.fresh.length - SHOW} more`);
  }
  out.push('full list: .agents/out/guards.json');
  console.log(out.join('\n'));
}
process.exit(report.ok ? 0 : 1);
