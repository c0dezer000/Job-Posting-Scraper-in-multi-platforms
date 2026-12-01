#!/usr/bin/env node
// CI gate: the reviews a PR needs (by change class and by the paths it touches)
// have all posted a "success" commit status, e.g. review/qa.
// Runs on pull_request_target and on status events, from the default branch.
// Posts commit status "gate/reviews" on the PR head.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { gh, pullRequestFiles, readEvent, repoSlug, runUrl, setStatus, summary } from '../lib/github.mjs';
import { classFromLabels, evaluateReviews, loadPolicy, parseCardRef, parseSection, requiredReviews } from '../lib/policy.mjs';

const CONTEXT = 'gate/reviews';
const here = dirname(fileURLToPath(import.meta.url));
const policy = loadPolicy(join(here, '..', 'policy.json'));

async function pullRequestsFor(repo, name, payload) {
  if (payload.pull_request) return [payload.pull_request];
  if (name === 'status') {
    if (String(payload.context || '').startsWith('gate/')) return [];
    const prs = await gh(`/repos/${repo}/commits/${payload.sha}/pulls`);
    return prs.filter((p) => p.state === 'open' && p.head?.sha === payload.sha);
  }
  return [];
}

async function changeClass(repo, pr) {
  const fromPr = classFromLabels(pr.labels);
  if (fromPr.length === 1) return fromPr[0];
  const cardNumber = parseCardRef(pr.body);
  if (!cardNumber) return null;
  const card = await gh(`/repos/${repo}/issues/${cardNumber}`);
  return (parseSection(card.body, 'Change class') || '').toLowerCase().trim() || null;
}

async function evaluate(repo, pr) {
  const author = pr.user?.login;
  if (policy.owner && author && author.toLowerCase() === policy.owner.toLowerCase()) {
    return { state: 'success', line: `PR by the owner (${author}): agent reviews not required.` };
  }
  const cls = await changeClass(repo, pr);
  if (!cls) return { state: 'failure', line: 'No change class, so the required reviews are unknown.' };
  const files = await pullRequestFiles(repo, pr.number);
  const required = requiredReviews(cls, files, policy);
  if (required.length === 0) return { state: 'success', line: `Class ${cls}: no reviews required.` };
  const combined = await gh(`/repos/${repo}/commits/${pr.head.sha}/status`);
  const result = evaluateReviews(required, combined.statuses ?? []);
  const parts = [`Class ${cls} needs ${required.join(', ')}.`];
  if (result.failed.length) parts.push(`Failed: ${result.failed.join(', ')}.`);
  if (result.missing.length) parts.push(`Waiting for: ${result.missing.join(', ')}.`);
  if (result.state === 'success') parts.push('All passed.');
  return { state: result.state, line: parts.join(' ') };
}

async function main() {
  const repo = repoSlug();
  const { name, payload } = readEvent();
  const prs = await pullRequestsFor(repo, name, payload);
  if (prs.length === 0) {
    console.log('No open pull request for this event; nothing to check.');
    return;
  }
  let anyFailure = false;
  for (const pr of prs) {
    let result;
    try {
      result = await evaluate(repo, pr);
    } catch (error) {
      result = { state: 'error', line: `Gate error: ${error.message}` };
    }
    await setStatus(repo, pr.head.sha, { state: result.state, context: CONTEXT, description: result.line, targetUrl: runUrl() });
    summary(`### ${CONTEXT} for #${pr.number}: ${result.state}\n\n- ${result.line}`);
    if (result.state === 'failure' || result.state === 'error') anyFailure = true;
  }
  if (anyFailure) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
