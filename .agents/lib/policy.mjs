// Pure functions behind the CI gates. No network, no file system: easy to test.
import { readFileSync } from 'node:fs';
import { matchesAny, matchesGlob } from './glob.mjs';

export const CLASS_ORDER = ['trivial', 'standard', 'major'];
export const ALL_CLASSES = [...CLASS_ORDER, 'hotfix'];

export function loadPolicy(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// "Card: #12", "card #12", "Closes #12", "Fixes #12", "Resolves #12"
export function parseCardRef(body = '') {
  const text = body ?? '';
  const explicit = text.match(/\bcard:?\s*#(\d+)/i);
  if (explicit) return Number(explicit[1]);
  const closing = text.match(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i);
  return closing ? Number(closing[1]) : null;
}

// Issue forms render each field as "### <Label>\n\n<value>".
export function parseSection(body = '', heading) {
  const lines = (body ?? '').replace(/\r\n/g, '\n').split('\n');
  const wanted = heading.trim().toLowerCase();
  const start = lines.findIndex((l) => /^#{2,4}\s+/.test(l) && l.replace(/^#{2,4}\s+/, '').trim().toLowerCase() === wanted);
  if (start === -1) return null;
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{2,4}\s+/.test(line)) break;
    out.push(line);
  }
  const text = out.join('\n').trim();
  return text === '' || text === '_No response_' ? '' : text;
}

export function parseScopeGlobs(sectionText) {
  if (!sectionText) return [];
  return sectionText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => !l.startsWith('```'))
    .map((l) => l.replace(/^[-*]\s+/, '').replace(/^`|`$/g, '').trim())
    .filter((l) => l && !l.startsWith('#') && l !== '_No response_');
}

export function checkScope(files, scopeGlobs) {
  const outside = files.filter((f) => !matchesAny(f, scopeGlobs));
  return { ok: outside.length === 0, outside };
}

export function minimumClass(files, policy) {
  let rank = 0;
  const reasons = [];
  for (const rule of policy.minimumClass ?? []) {
    const ruleRank = CLASS_ORDER.indexOf(rule.class);
    if (ruleRank < 0) throw new Error(`policy.minimumClass: unknown class "${rule.class}"`);
    const hit = files.find((f) => matchesAny(f, rule.paths));
    if (hit && ruleRank >= rank) {
      if (ruleRank > rank) reasons.length = 0;
      rank = ruleRank;
      reasons.push(`${hit} needs at least ${rule.class}`);
    }
  }
  return { class: CLASS_ORDER[rank], reasons };
}

export function classFromLabels(labels = []) {
  const names = labels.map((l) => (typeof l === 'string' ? l : l.name));
  const found = names.filter((n) => n.startsWith('class:')).map((n) => n.slice('class:'.length));
  return found;
}

export function checkClass(declared, files, policy) {
  if (!declared) return { ok: false, message: 'No change class. Add one label: class:trivial, class:standard, class:major or class:hotfix.' };
  if (!ALL_CLASSES.includes(declared)) return { ok: false, message: `Unknown class "${declared}".` };
  const min = minimumClass(files, policy);
  if (declared === 'hotfix') return { ok: true, minimum: min.class, message: 'Hotfix: class minimum waived; security review still required.' };
  if (CLASS_ORDER.indexOf(declared) < CLASS_ORDER.indexOf(min.class)) {
    return { ok: false, minimum: min.class, message: `Class "${declared}" is below the minimum "${min.class}": ${min.reasons.join('; ')}.` };
  }
  return { ok: true, minimum: min.class, message: `Class "${declared}" meets the minimum "${min.class}".` };
}

export function requiredReviews(cls, files, policy) {
  const set = new Set(policy.reviews?.byClass?.[cls] ?? []);
  for (const rule of policy.reviews?.byPath ?? []) {
    if (files.some((f) => matchesAny(f, rule.paths))) set.add(rule.context);
  }
  return [...set].sort();
}

// statuses: [{ context, state }] newest first (GitHub combined status order is fine either way;
// we keep the first seen per context, which is the newest in the API response).
export function evaluateReviews(required, statuses) {
  const latest = new Map();
  for (const s of statuses) if (!latest.has(s.context)) latest.set(s.context, s.state);
  const failed = required.filter((c) => ['failure', 'error'].includes(latest.get(c)));
  const missing = required.filter((c) => latest.get(c) !== 'success' && !failed.includes(c));
  if (failed.length) return { state: 'failure', failed, missing };
  if (missing.length) return { state: 'pending', failed, missing };
  return { state: 'success', failed, missing };
}

export function isProtected(path, policy) {
  return policy.protectedPaths?.some((g) => matchesGlob(path, g)) ?? false;
}
