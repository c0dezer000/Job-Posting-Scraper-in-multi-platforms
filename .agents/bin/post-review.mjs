#!/usr/bin/env node
// Posts a reviewer's verdict as a commit status on a PR's head commit.
// The "gate/reviews" check reads these statuses.
//
//   node .agents/bin/post-review.mjs --pr 42 --context review/qa --state success --description "6 criteria covered, 9 tests added"
//
// Runs under whatever GitHub account `gh` is signed in as: run it from the agents' account.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STATES = new Set(['success', 'failure', 'pending']);
const here = dirname(fileURLToPath(import.meta.url));

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function gh(args) {
  const run = spawnSync('gh', args, { encoding: 'utf8' });
  if (run.error) throw new Error(`Could not run gh: ${run.error.message}. Install the GitHub CLI and sign in.`);
  if (run.status !== 0) throw new Error(`gh ${args.join(' ')} failed:\n${run.stderr}`);
  return run.stdout.trim();
}

function allowedContexts() {
  const policy = JSON.parse(readFileSync(join(here, '..', 'policy.json'), 'utf8'));
  const set = new Set();
  for (const list of Object.values(policy.reviews?.byClass ?? {})) list.forEach((c) => set.add(c));
  for (const rule of [...(policy.reviews?.byPath ?? []), ...(policy.reviewsLater?.byPath ?? [])]) set.add(rule.context);
  return set;
}

try {
  const pr = arg('pr');
  const context = arg('context');
  const state = arg('state');
  const description = arg('description') || '';
  if (!pr || !context || !state) throw new Error('Usage: --pr <number> --context review/<name> --state success|failure|pending [--description "..."]');
  if (!STATES.has(state)) throw new Error(`--state must be one of ${[...STATES].join(', ')}`);
  const contexts = allowedContexts();
  if (!contexts.has(context)) throw new Error(`--context must be one of ${[...contexts].join(', ')}`);

  const repo = gh(['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']);
  const sha = gh(['pr', 'view', pr, '--json', 'headRefOid', '-q', '.headRefOid']);
  const url = gh(['pr', 'view', pr, '--json', 'url', '-q', '.url']);
  gh([
    'api', '--method', 'POST', `repos/${repo}/statuses/${sha}`,
    '-f', `state=${state}`,
    '-f', `context=${context}`,
    '-f', `description=${description.slice(0, 139)}`,
    '-f', `target_url=${url}`,
  ]);
  console.log(`Posted ${context}=${state} on ${repo}@${sha.slice(0, 7)} (PR #${pr}).`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
