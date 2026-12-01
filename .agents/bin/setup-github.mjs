#!/usr/bin/env node
// One-time GitHub setup for a project, run by the owner from the project folder:
//   node .agents/bin/setup-github.mjs            apply
//   node .agents/bin/setup-github.mjs --dry-run  print what it would do
//
// Creates the labels, the branch ruleset for the default branch, turns on auto-merge and branch
// clean-up, and invites the agents' account. Acts as the owner: GH_TOKEN if set, otherwise the
// GitHub CLI's active sign-in. Safe to run again; it updates what is already there.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const agentsDir = join(here, '..');
const projectDir = join(agentsDir, '..');
const dryRun = process.argv.includes('--dry-run');
const policy = JSON.parse(readFileSync(join(agentsDir, 'policy.json'), 'utf8'));
const labels = JSON.parse(readFileSync(join(agentsDir, 'github', 'labels.json'), 'utf8'));
const ruleset = JSON.parse(readFileSync(join(agentsDir, 'github', 'ruleset.json'), 'utf8'));
const API = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');

if (policy.owner.startsWith('__') || policy.agentAccount.startsWith('__')) {
  console.error('Fill in "owner" and "agentAccount" in .agents/policy.json first (or re-run init with --owner and --agent).');
  process.exit(1);
}

function ownerToken() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const r = spawnSync('gh', ['auth', 'token', '--user', policy.owner], { encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  console.error(`No sign-in for ${policy.owner}. Run "gh auth login" as yourself, or set GH_TOKEN.`);
  process.exit(1);
}

function repoSlug() {
  const r = spawnSync('git', ['-C', projectDir, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
  // Windows folder remotes use backslashes; GitHub URLs use slashes. Either way the last two parts are owner/name.
  const m = r.status === 0 ? r.stdout.trim().replace(/\\/g, '/').match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/) : null;
  if (!m) {
    console.error('This folder has no GitHub remote yet. Create the repository and push first.');
    process.exit(1);
  }
  return m[1];
}

const token = dryRun ? null : ownerToken();
const repo = repoSlug();

async function call(method, path, body) {
  if (dryRun && method !== 'GET') {
    console.log(`[dry-run] ${method} ${path}`);
    return {};
  }
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${data.message ?? ''}`.trim()), { status: res.status });
  return data;
}

async function step(title, fn) {
  try {
    await fn();
    console.log(`✓ ${title}`);
  } catch (error) {
    console.error(`✗ ${title}\n  ${error.message.split('\n').join('\n  ')}`);
    process.exitCode = 1;
  }
}

console.log(`Setting up ${repo}${dryRun ? ' (dry run)' : ''}`);

await step(`Labels (${labels.length})`, async () => {
  for (const l of labels) {
    try {
      await call('POST', `/repos/${repo}/labels`, { name: l.name, color: l.color, description: l.description });
    } catch (e) {
      if (e.status !== 422) throw e;
      await call('PATCH', `/repos/${repo}/labels/${encodeURIComponent(l.name)}`, { color: l.color, description: l.description });
    }
  }
});

await step('Auto-merge and delete branches after merge', () => call('PATCH', `/repos/${repo}`, { allow_auto_merge: true, delete_branch_on_merge: true }));

await step(`Branch ruleset "${ruleset.name}"`, async () => {
  const existing = dryRun ? null : (await call('GET', `/repos/${repo}/rulesets`)).find?.((r) => r.name === ruleset.name);
  try {
    if (existing) await call('PUT', `/repos/${repo}/rulesets/${existing.id}`, ruleset);
    else await call('POST', `/repos/${repo}/rulesets`, ruleset);
  } catch (error) {
    if (error.status === 403 || /upgrade|not available/i.test(error.message)) {
      throw new Error(`${error.message}\nRulesets on private repositories need GitHub Pro or Team. Upgrade, or make the repository public, then run this again.`);
    }
    throw error;
  }
});

await step(`Invite the agents' account (${policy.agentAccount}) with write access`, () => call('PUT', `/repos/${repo}/collaborators/${policy.agentAccount}`, { permission: 'push' }));

if (!process.exitCode && !process.env.AIW_QUIET_NEXT) {
  console.log(`
Next: sign in as ${policy.agentAccount} once (a private browser window) and accept the repository
invitation, or let "aiw project new" accept it with the agents' sign-in.`);
}
