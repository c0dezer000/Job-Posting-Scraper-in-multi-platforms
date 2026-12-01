#!/usr/bin/env node
// Lints changed JavaScript/TypeScript files with the project's own ESLint.
//   - As a Claude Code PostToolUse hook: reads the edited file from stdin JSON;
//     on lint errors exits 2 so Claude sees them and fixes them.
//   - From lefthook or a terminal: pass files as arguments; exits 1 on errors.
// Does nothing when the project has no ESLint installed.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, extname, join, resolve } from 'node:path';

const LINTABLE = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);

function findRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function lint(files, cwd) {
  const targets = files.filter((f) => LINTABLE.has(extname(f)) && existsSync(resolve(cwd, f)));
  if (targets.length === 0) return { ok: true, output: '' };
  const root = findRoot(resolve(cwd, dirname(targets[0]))) || cwd;
  const eslint = join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  if (!existsSync(eslint)) return { ok: true, output: '' };
  const run = spawnSync(process.execPath, [eslint, ...targets.map((f) => resolve(cwd, f))], { cwd: root, encoding: 'utf8' });
  return { ok: run.status === 0, output: `${run.stdout || ''}${run.stderr || ''}`.trim() };
}

const files = process.argv.slice(2);
if (files.length) {
  const result = lint(files, process.cwd());
  if (!result.ok) {
    console.error(result.output);
    process.exit(1);
  }
  process.exit(0);
}

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8') || '{}');
} catch {
  process.exit(0);
}
const filePath = input.tool_input?.file_path;
if (!filePath) process.exit(0);
const result = lint([filePath], input.cwd || process.cwd());
if (!result.ok) {
  process.stderr.write(`ESLint found problems in ${filePath}. Fix them before moving on:\n${result.output}\n`);
  process.exit(2);
}
process.exit(0);
