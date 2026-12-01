#!/usr/bin/env node
// Claude Code PreToolUse hook for Edit, Write, MultiEdit and NotebookEdit.
// Blocks an edit (exit 2, reason on stderr) when the file is:
//   - outside the repository,
//   - a protected path from .agents/policy.json (when --policy is given),
//   - matched by a --deny glob, or
//   - not matched by any --allow glob (when at least one --allow is given).
//
// Usage in settings or agent frontmatter:
//   node "${CLAUDE_PROJECT_DIR}/.agents/hooks/guard-paths.mjs" --policy "${CLAUDE_PROJECT_DIR}/.agents/policy.json"
//   node "${CLAUDE_PROJECT_DIR}/.agents/hooks/guard-paths.mjs" --allow "docs/**" --deny "docs/adr/**"
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { matchesAny, normalizePath } from '../lib/glob.mjs';

function parseArgs(argv) {
  const args = { allow: [], deny: [], policy: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--allow') { args.allow.push(value); i++; }
    else if (flag === '--deny') { args.deny.push(value); i++; }
    else if (flag === '--policy') { args.policy = value; i++; }
  }
  return args;
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function findRepoRoot(startDir) {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function decide({ filePath, cwd, allow, deny, protectedPaths }) {
  if (!filePath) return { block: false };
  const absolute = isAbsolute(filePath) ? filePath : resolve(cwd || process.cwd(), filePath);
  const root = findRepoRoot(existsSync(dirname(absolute)) ? dirname(absolute) : cwd || process.cwd()) || cwd || process.cwd();
  const rel = normalizePath(relative(root, absolute));
  if (rel.startsWith('../') || rel === '..' || isAbsolute(rel)) {
    return { block: true, reason: `Blocked: ${filePath} is outside the repository. Work only inside the project.` };
  }
  const protectedHit = matchesAny(rel, protectedPaths);
  if (protectedHit) {
    return { block: true, reason: `Blocked: ${rel} is a protected path (${protectedHit}). Changes to it go through the owner; ask on the issue with label needs-answer.` };
  }
  const denyHit = matchesAny(rel, deny);
  if (denyHit) {
    return { block: true, reason: `Blocked: ${rel} is outside this role's lane (denied by ${denyHit}). Hand it back to the coordinator as a question on the issue.` };
  }
  if (allow.length && !matchesAny(rel, allow)) {
    return { block: true, reason: `Blocked: ${rel} is outside this role's lane. Allowed: ${allow.join(', ')}. Hand it back to the coordinator as a question on the issue.` };
  }
  return { block: false, rel };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let input = {};
  try {
    input = JSON.parse(readStdin() || '{}');
  } catch {
    process.exit(0);
  }
  const toolInput = input.tool_input || {};
  const filePath = toolInput.file_path || toolInput.notebook_path || toolInput.path;
  let protectedPaths = [];
  if (args.policy && existsSync(args.policy)) {
    protectedPaths = JSON.parse(readFileSync(args.policy, 'utf8')).protectedPaths || [];
  }
  const result = decide({ filePath, cwd: input.cwd, allow: args.allow, deny: args.deny, protectedPaths });
  if (result.block) {
    process.stderr.write(`${result.reason}\n`);
    process.exit(2);
  }
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('guard-paths.mjs')) main();
