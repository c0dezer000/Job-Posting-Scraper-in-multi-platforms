#!/usr/bin/env node
// Workflow and page maps.
//   node .agents/bin/maps.mjs check                 schema and link checks (CI runs this)
//   node .agents/bin/maps.mjs generate              Markdown + Mermaid, page objects, e2e stubs
//   node .agents/bin/maps.mjs coverage [--json]     tested steps and components, from the tests
//   node .agents/bin/maps.mjs drift [--base main]   maps whose code changed since they were checked
import { spawnSync } from 'node:child_process';
import { checkLinks, coverage, drift, generate, loadMaps } from '../lib/maps.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const json = rest.includes('--json');
const root = process.cwd();
const base = rest.includes('--base') ? rest[rest.indexOf('--base') + 1] : null;

function changedSince(commit) {
  const files = new Set();
  const add = (out) => out.split('\n').filter(Boolean).forEach((f) => files.add(f));
  const from = base ?? commit;
  if (from) {
    const r = spawnSync('git', ['diff', '--name-only', `${from}...HEAD`], { cwd: root, encoding: 'utf8' });
    if (r.status === 0) add(r.stdout);
    else {
      const r2 = spawnSync('git', ['diff', '--name-only', from, 'HEAD'], { cwd: root, encoding: 'utf8' });
      if (r2.status === 0) add(r2.stdout);
    }
  }
  add(spawnSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout ?? '');
  add(spawnSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).stdout ?? '');
  return [...files];
}

if (cmd === 'check' || !cmd) {
  const maps = loadMaps(root);
  // --strict (plan gate, before cards are cut) also fails on warnings: every screen needs its page map.
  const strict = rest.includes('--strict');
  const all = [...maps.problems, ...checkLinks(maps)];
  const problems = all.filter((p) => strict || !p.warning);
  const warnings = all.filter((p) => !strict && p.warning);
  if (json) console.log(JSON.stringify({ workflows: maps.workflows.length, pages: maps.pages.length, problems, warnings }, null, 2));
  else {
    for (const p of problems) console.log(`${p.file}: ${p.msg}`);
    for (const p of warnings) console.log(`warning ${p.file}: ${p.msg}`);
    console.log(problems.length ? `${problems.length} map problems.` : `Maps ok: ${maps.workflows.length} workflows, ${maps.pages.length} pages${warnings.length ? `, ${warnings.length} warnings` : ''}.`);
  }
  process.exitCode = problems.length ? 1 : 0;
} else if (cmd === 'generate') {
  const r = generate(root);
  if (r.problems.length) {
    for (const p of r.problems) console.log(`${p.file}: ${p.msg}`);
    process.exitCode = 1;
  }
  console.log(`Wrote ${r.written.length} files${r.skipped.length ? `; kept ${r.skipped.length} edited by hand (${r.skipped.join(', ')})` : ''}.`);
} else if (cmd === 'coverage') {
  const c = coverage(root);
  if (json) console.log(JSON.stringify(c, null, 2));
  else {
    for (const w of c.workflows) console.log(`${w.id} ${w.name}: ${w.tested}/${w.total} steps tested`);
    for (const p of c.pages) console.log(`${p.id} ${p.name}: ${p.tested}/${p.total} components tested`);
    console.log(`End-to-end rows passing: ${c.passing}/${c.rows} (${c.percent}%)`);
  }
} else if (cmd === 'drift') {
  const d = drift(root, changedSince);
  if (json) console.log(JSON.stringify(d, null, 2));
  else {
    for (const m of d) console.log(`${m.id} ${m.name} needs a map review: ${m.changed.join(', ')}`);
    console.log(d.length ? `${d.length} maps need review.` : 'No map drift.');
  }
  process.exitCode = 0;
} else {
  console.error('Usage: node .agents/bin/maps.mjs check | generate | coverage | drift [--base main] [--json]');
  process.exitCode = 1;
}
