#!/usr/bin/env node
// Design lint for UI files: raw colours and font sizes outside the design tokens, click handlers on
// plain elements, and inputs without a label. The independent check when Claude reviews UI that
// Claude built.
//   node .agents/bin/design-lint.mjs [files...]     (no files: every UI file under src/)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const UI = new Set(['.tsx', '.jsx', '.vue', '.svelte', '.css', '.scss']);
const root = process.cwd();
let tokenFiles = ['src/styles/tokens.css', 'src/styles/tokens.ts', 'src/theme/tokens.ts'];
try {
  const policy = JSON.parse(readFileSync(join(root, '.agents', 'policy.json'), 'utf8'));
  if (policy.design?.tokens) tokenFiles = policy.design.tokens;
} catch {
  /* defaults */
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((e) => {
    const abs = join(dir, e);
    if (e === 'node_modules' || e.startsWith('.')) return [];
    return statSync(abs).isDirectory() ? walk(abs) : UI.has(extname(e)) ? [relative(root, abs)] : [];
  });
}

export function lintText(file, text) {
  const findings = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    if (/#[0-9a-fA-F]{3,8}\b/.test(line) || /\brgba?\(/.test(line) || /\bhsla?\(/.test(line)) findings.push(`${at}: raw colour; use a design token`);
    if (/font-?size\s*[:=]\s*['"]?\d+px/i.test(line)) findings.push(`${at}: raw font size; use the type scale`);
    if (/<(div|span|li|img)\b[^>]*\bonClick=/.test(line)) findings.push(`${at}: click handler on a <${line.match(/<(div|span|li|img)/)[1]}>; use a <button> or <a href>`);
    if (/<input\b/.test(line) && !/aria-label=|aria-labelledby=|\bid=/.test(line)) findings.push(`${at}: input with no label (add a <label for>, aria-label or aria-labelledby)`);
  });
  return findings;
}

const files = (process.argv.slice(2).length ? process.argv.slice(2) : walk(join(root, 'src'))).filter((f) => UI.has(extname(f)) && !tokenFiles.includes(f.split('\\').join('/')));
const findings = files.flatMap((f) => (existsSync(join(root, f)) ? lintText(f, readFileSync(join(root, f), 'utf8')) : []));
for (const f of findings) console.log(f);
console.log(findings.length ? `${findings.length} design findings in ${files.length} files.` : `Design lint clean (${files.length} files).`);
process.exitCode = findings.length ? 1 : 0;
