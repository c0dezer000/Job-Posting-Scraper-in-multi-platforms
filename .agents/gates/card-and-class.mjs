#!/usr/bin/env node
// CI gate: every PR names its card, stays inside the card's "Files in scope",
// and carries a change class at or above the minimum its files require.
// Runs on pull_request_target from the default branch, so a PR can't edit this
// script to pass. It reads PR metadata through the API and never runs PR code.
// Posts commit status "gate/card-and-class" on the PR head.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { gh, pullRequestFiles, readEvent, repoSlug, runUrl, setStatus, summary } from '../lib/github.mjs';
import { checkClass, checkScope, classFromLabels, loadPolicy, parseCardRef, parseScopeGlobs, parseSection } from '../lib/policy.mjs';

const CONTEXT = 'gate/card-and-class';
const here = dirname(fileURLToPath(import.meta.url));
const policy = loadPolicy(join(here, '..', 'policy.json'));

async function evaluate(repo, pr) {
  const author = pr.user?.login;
  if (policy.owner && author && author.toLowerCase() === policy.owner.toLowerCase()) {
    return { ok: true, lines: [`PR by the owner (${author}): card and class checks skipped.`] };
  }

  const lines = [];
  const cardNumber = parseCardRef(pr.body);
  if (!cardNumber) return { ok: false, lines: ['No card. Put "Card: #<number>" in the PR description.'] };

  const card = await gh(`/repos/${repo}/issues/${cardNumber}`);
  const cardLabels = (card.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
  if (!cardLabels.some((l) => l === 'type:card' || l === 'type:planning')) {
    return { ok: false, lines: [`#${cardNumber} is not a card (needs label type:card or type:planning).`] };
  }

  const scope = parseScopeGlobs(parseSection(card.body, 'Files in scope'));
  if (scope.length === 0) return { ok: false, lines: [`Card #${cardNumber} has no "Files in scope".`] };

  const files = await pullRequestFiles(repo, pr.number);
  const scopeResult = checkScope(files, scope);
  if (scopeResult.ok) lines.push(`All ${files.length} changed files are inside card #${cardNumber}'s scope.`);
  else lines.push(`Outside card #${cardNumber}'s scope: ${scopeResult.outside.join(', ')}`);

  const prClasses = classFromLabels(pr.labels);
  const cardClass = (parseSection(card.body, 'Change class') || '').toLowerCase().trim() || null;
  const classes = prClasses.length ? prClasses : cardClass ? [cardClass] : [];
  let classOk = false;
  if (classes.length > 1) {
    lines.push(`More than one class label: ${classes.join(', ')}. Keep one.`);
  } else {
    const result = checkClass(classes[0], files, policy);
    classOk = result.ok;
    lines.push(result.message);
  }

  return { ok: scopeResult.ok && classOk, lines };
}

async function main() {
  const repo = repoSlug();
  const { payload } = readEvent();
  const pr = payload.pull_request;
  if (!pr) {
    console.log('Not a pull request event; nothing to check.');
    return;
  }
  let result;
  try {
    result = await evaluate(repo, pr);
  } catch (error) {
    result = { ok: false, lines: [`Gate error: ${error.message}`] };
  }
  const state = result.ok ? 'success' : 'failure';
  await setStatus(repo, pr.head.sha, { state, context: CONTEXT, description: result.lines.join(' ') || state, targetUrl: runUrl() });
  summary(`### ${CONTEXT}: ${state}\n\n${result.lines.map((l) => `- ${l}`).join('\n')}`);
  if (!result.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
