// Tiny GitHub REST client for the CI gates (Node 20+ fetch, no dependencies).
import { appendFileSync, readFileSync } from 'node:fs';

const API = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');

export function repoSlug() {
  const slug = process.env.GITHUB_REPOSITORY;
  if (!slug) throw new Error('GITHUB_REPOSITORY is not set');
  return slug;
}

export function readEvent() {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path) throw new Error('GITHUB_EVENT_PATH is not set');
  return { name: process.env.GITHUB_EVENT_NAME, payload: JSON.parse(readFileSync(path, 'utf8')) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Retries server errors, rate limits and dropped connections, so a flaky moment doesn't fail a gate.
export async function gh(path, { method = 'GET', body } = {}, attempts = 5) {
  const token = process.env.GITHUB_TOKEN;
  let last;
  for (let i = 0; i < attempts; i++) {
    let res;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      last = e;
      await sleep(250 * 2 ** i);
      continue;
    }
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    if (res.status >= 500 || limited) {
      last = new Error(`GitHub ${method} ${path} failed: ${res.status}`);
      await sleep(250 * 2 ** i);
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub ${method} ${path} failed: ${res.status} ${text.slice(0, 300)}`);
    }
    return res.status === 204 ? null : res.json();
  }
  throw last;
}

export async function ghAll(path) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const batch = await gh(`${path}${sep}per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

export async function pullRequestFiles(repo, number) {
  const files = await ghAll(`/repos/${repo}/pulls/${number}/files`);
  const names = new Set();
  for (const f of files) {
    names.add(f.filename);
    if (f.previous_filename) names.add(f.previous_filename);
  }
  return [...names];
}

export async function setStatus(repo, sha, { state, context, description, targetUrl }) {
  return gh(`/repos/${repo}/statuses/${sha}`, {
    method: 'POST',
    body: {
      state,
      context,
      description: String(description).slice(0, 139),
      ...(targetUrl ? { target_url: targetUrl } : {}),
    },
  });
}

export function runUrl() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_SERVER_URL && GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : undefined;
}

export function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  console.log(markdown);
}
