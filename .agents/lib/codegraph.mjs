// A small import graph for JavaScript and TypeScript, with no dependencies. It finds files nothing
// reaches, exports nothing imports, functions nothing calls, and packages nobody uses (or uses
// without listing). It reads source text with patterns, not a full parser, so it errs on the side
// of reporting less: anything it can't follow (computed imports, string-built paths) counts as used.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { matchesAny } from './glob.mjs';

export const CODE_EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vercel', '.agents', '.claude', '.codex', 'playwright-report', 'test-results']);
const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Conventional entry points: files a framework or a tool loads by name, never by import. */
export const DEFAULT_ENTRIES = [
  '**/*.test.*', '**/*.spec.*', 'tests/**', 'test/**', 'e2e/**', '**/__tests__/**', '**/*.config.*', 'scripts/**', 'bin/**',
  'app/**/page.*', 'app/**/layout.*', 'app/**/route.*', 'app/**/loading.*', 'app/**/error.*', 'app/**/not-found.*', 'app/**/template.*', 'app/**/default.*',
  'src/app/**/page.*', 'src/app/**/layout.*', 'src/app/**/route.*', 'src/app/**/loading.*', 'src/app/**/error.*', 'src/app/**/not-found.*',
  'pages/**', 'src/pages/**', 'src/routes/**', 'routes/**', 'src/middleware.*', 'prisma/seed.*', 'seeds/**', 'migrations/**',
  'src/main.*', 'src/index.*', 'src/server.*',
];
/** Entry files that count only at the top of the project (a glob without "/" would match at any depth). */
export const ROOT_ENTRIES = ['index.*', 'main.*', 'server.*', 'middleware.*', 'instrumentation.*', '.*rc.*'];

function walk(root, dir = root, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.')) continue;
      walk(root, join(dir, e.name), out);
    } else if (CODE_EXT.includes(extname(e.name)) && !e.name.endsWith('.d.ts')) out.push(relative(root, join(dir, e.name)).split('\\').join('/'));
  }
  return out;
}

/** Comments and string contents blanked out (lengths kept, so positions and line numbers stay right). */
export function stripCode(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') out += ' ', i++;
    } else if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) out += src[i] === '\n' ? '\n' : ' ', i++;
      out += '  ';
      i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += q;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          out += '  ';
          i += 2;
          continue;
        }
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          // Keep template expressions: they hold code.
          let depth = 0;
          while (i < n) {
            out += src[i];
            if (src[i] === '{') depth++;
            if (src[i] === '}' && --depth === 0) {
              i++;
              break;
            }
            i++;
          }
          continue;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += q;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Imports and exports of one file. Specifiers are read from the raw text at the stripped positions. */
export function scan(src) {
  const code = stripCode(src);
  const imports = [];
  const spec = (m, quoteIndex) => {
    const start = m.index + quoteIndex;
    const q = src[start];
    const end = src.indexOf(q, start + 1);
    return src.slice(start + 1, end);
  };
  // import x, { a, b as c } from '...';  import * as ns from '...';  import '...';  import type { T } from '...'
  for (const m of code.matchAll(/\bimport\s+(type\s+)?([^'"`;]*?)\s*from\s*(['"])/g)) {
    const names = [];
    const clause = m[2];
    let namespace = false;
    const def = clause.match(/^([A-Za-z_$][\w$]*)\s*(,|$)/);
    if (def && def[1] !== 'type') names.push('default');
    if (/\*\s+as\s+/.test(clause)) namespace = true;
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) for (const part of braces[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      if (name) names.push(name);
    }
    imports.push({ from: spec(m, m[0].length - 1), names, namespace, line: lineOf(code, m.index) });
  }
  for (const m of code.matchAll(/\bimport\s*(['"])/g)) imports.push({ from: spec(m, m[0].length - 1), names: [], namespace: false, sideEffect: true, line: lineOf(code, m.index) });
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*(['"`])/g)) {
    const s = spec(m, m[0].length - 1);
    if (!s.includes('${')) imports.push({ from: s, names: [], namespace: true, dynamic: m[0].startsWith('import'), line: lineOf(code, m.index) });
  }
  // export { a, b as c } from '...';  export * from '...';  export * as ns from '...'
  for (const m of code.matchAll(/\bexport\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])/g)) {
    const names = m[2].startsWith('{') ? m[2].slice(1, -1).split(',').map((p) => p.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()).filter(Boolean) : [];
    imports.push({ from: spec(m, m[0].length - 1), names, namespace: m[2].startsWith('*'), reexport: true, line: lineOf(code, m.index) });
  }
  const exports = [];
  const addExport = (name, index) => exports.push({ name, line: lineOf(code, index) });
  for (const m of code.matchAll(/\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|enum|interface|type|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g)) addExport(m[1], m.index);
  for (const m of code.matchAll(/\bexport\s+default\b/g)) addExport('default', m.index);
  for (const m of code.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/g)) for (const part of m[1].split(',')) {
    const bits = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
    const name = (bits[1] ?? bits[0]).trim();
    if (name) addExport(name, m.index);
  }
  for (const m of code.matchAll(/\bexport\s+(?:const|let|var)\s+\{([^}]*)\}/g)) for (const part of m[1].split(',')) {
    const name = part.split(':').pop().trim();
    if (name) addExport(name, m.index);
  }
  if (/\bmodule\.exports\b|\bexports\.[\w$]+\s*=/.test(code)) exports.push({ name: '*cjs', line: 1 });

  // Top-level functions and arrow-function constants that are not exported.
  const locals = [];
  for (const m of code.matchAll(/^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*\(/gm)) locals.push({ name: m[1], line: lineOf(code, m.index) });
  for (const m of code.matchAll(/^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/gm)) locals.push({ name: m[1], line: lineOf(code, m.index) });
  for (const m of code.matchAll(/^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/gm)) locals.push({ name: m[1], line: lineOf(code, m.index) });
  const unusedLocals = locals.filter((l) => (code.match(new RegExp(`(?<![\\w$.])${l.name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')) ?? []).length <= 1);
  return { imports, exports, unusedLocals, code };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
  } catch {
    return null;
  }
}

function tsPaths(root) {
  const ts = readJson(join(root, 'tsconfig.json')) ?? readJson(join(root, 'jsconfig.json'));
  const opts = ts?.compilerOptions ?? {};
  const base = resolve(root, opts.baseUrl ?? '.');
  return Object.entries(opts.paths ?? {}).map(([k, v]) => ({ prefix: k.replace(/\*$/, ''), wild: k.endsWith('*'), targets: v.map((t) => resolve(base, t.replace(/\*$/, ''))) }));
}

function resolveFile(abs, files) {
  const candidates = [abs, ...CODE_EXT.map((e) => abs + e), ...CODE_EXT.map((e) => join(abs, `index${e}`))];
  const ext = extname(abs);
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(ext)) {
    const stem = abs.slice(0, -ext.length);
    candidates.push(...['.ts', '.tsx', '.mts', '.cts'].map((e) => stem + e));
  }
  for (const c of candidates) if (files.has(c)) return c;
  return null;
}

export const packageName = (s) => (s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]);

/** The whole analysis for a project folder. */
export function analyze(root, { entries = [], ignore = [], ignoreDeps = [] } = {}) {
  const all = walk(root).filter((f) => !matchesAny(f, ignore));
  const absSet = new Set(all.map((f) => resolve(root, f)));
  const rel = (abs) => relative(root, abs).split('\\').join('/');
  const pkg = readJson(join(root, 'package.json')) ?? {};
  const aliases = tsPaths(root);
  const info = new Map();
  const unresolved = [];
  const usedPackages = new Map();
  const optional = new Set();
  for (const f of all) {
    const s = scan(readFileSync(join(root, f), 'utf8'));
    const edges = [];
    for (const imp of s.imports) {
      let target = null;
      if (imp.from.startsWith('.') || imp.from.startsWith('/')) target = resolveFile(resolve(root, dirname(f), imp.from), absSet);
      else {
        const alias = aliases.find((a) => (a.wild ? imp.from.startsWith(a.prefix) : imp.from === a.prefix));
        if (alias) {
          for (const t of alias.targets) {
            target = resolveFile(alias.wild ? join(t, imp.from.slice(alias.prefix.length)) : t, absSet);
            if (target) break;
          }
        }
        if (!target && !alias && !BUILTINS.has(imp.from) && !imp.from.startsWith('node:')) {
          const name = packageName(imp.from);
          usedPackages.set(name, [...(usedPackages.get(name) ?? []), `${f}:${imp.line}`]);
          // A dynamic import is an optional package (loaded only when that path runs): not "unlisted".
          if (imp.dynamic) optional.add(name);
        }
      }
      if (target) edges.push({ ...imp, to: rel(target) });
      else if (imp.from.startsWith('.')) unresolved.push({ file: f, line: imp.line, spec: imp.from });
    }
    info.set(f, { ...s, edges });
  }

  // Entry points: package.json fields, files named in scripts, conventions, and configured globs.
  const entrySet = new Set();
  const pkgRefs = [pkg.main, pkg.module, pkg.browser, ...(typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin ?? {}))];
  const collect = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(collect) : []);
  pkgRefs.push(...collect(pkg.exports));
  const scripts = Object.values(pkg.scripts ?? {}).join(' ');
  for (const f of all) {
    if (pkgRefs.filter(Boolean).some((r) => resolve(root, r) === resolve(root, f))) entrySet.add(f);
    if (scripts.includes(f) || scripts.includes(`./${f}`)) entrySet.add(f);
    if (matchesAny(f, [...DEFAULT_ENTRIES, ...entries]) || (!f.includes('/') && matchesAny(f, ROOT_ENTRIES))) entrySet.add(f);
  }

  // Reachable files from the entries
  const reach = new Set();
  const stack = [...entrySet];
  while (stack.length) {
    const f = stack.pop();
    if (reach.has(f)) continue;
    reach.add(f);
    for (const e of info.get(f)?.edges ?? []) if (!reach.has(e.to)) stack.push(e.to);
  }
  const unusedFiles = all.filter((f) => !reach.has(f)).map((f) => ({ file: f }));

  // Exports nobody imports (entries are public, so theirs count as used)
  const used = new Map();
  const mark = (file, name) => used.set(file, (used.get(file) ?? new Set()).add(name));
  const allUsed = new Set();
  const visitReexports = (file, names, seen = new Set()) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const e of info.get(file)?.edges ?? []) {
      if (!e.reexport) continue;
      if (e.namespace && !e.names.length) {
        if (names === '*') allUsed.add(e.to);
        else for (const n of names) mark(e.to, n);
        visitReexports(e.to, names, seen);
      } else for (const n of e.names) if (names === '*' || names.includes(n)) mark(e.to, n);
    }
  };
  for (const [f, i] of info) {
    for (const e of i.edges) {
      if (e.reexport) continue;
      if (e.namespace || e.sideEffect) {
        if (e.namespace) allUsed.add(e.to);
        visitReexports(e.to, '*');
      } else {
        for (const n of e.names) mark(e.to, n);
        visitReexports(e.to, e.names);
      }
    }
  }
  const unusedExports = [];
  for (const [f, i] of info) {
    if (!reach.has(f) || entrySet.has(f) || allUsed.has(f)) continue;
    for (const ex of i.exports) {
      if (ex.name === '*cjs') continue;
      // A name used inside its own file is still dead as an export, but not as code; report the export.
      if (!(used.get(f)?.has(ex.name))) unusedExports.push({ file: f, line: ex.line, name: ex.name });
    }
  }
  const unusedFunctions = [];
  for (const [f, i] of info) if (reach.has(f)) for (const l of i.unusedLocals) unusedFunctions.push({ file: f, line: l.line, name: l.name });

  // Packages
  const listed = { ...(pkg.dependencies ?? {}), ...(pkg.peerDependencies ?? {}), ...(pkg.optionalDependencies ?? {}) };
  const dev = pkg.devDependencies ?? {};
  const configText = readdirSync(root)
    .filter((f) => /config|rc/i.test(f) && statSync(join(root, f)).isFile() && !f.endsWith('.lock') && f !== 'package-lock.json')
    .map((f) => readFileSync(join(root, f), 'utf8'))
    .join('\n');
  const mentioned = (name) => scripts.includes(name) || configText.includes(name);
  const unusedDependencies = Object.keys(listed).filter((d) => !usedPackages.has(d) && !mentioned(d) && !matchesAny(d, ignoreDeps)).map((name) => ({ name, where: 'dependencies' }));
  const unusedDevDependencies = Object.keys(dev).filter((d) => !d.startsWith('@types/') && !usedPackages.has(d) && !mentioned(d) && !matchesAny(d, ignoreDeps)).map((name) => ({ name, where: 'devDependencies' }));
  const unlisted = [...usedPackages.entries()].filter(([name]) => !(name in listed) && !(name in dev) && name !== pkg.name && !optional.has(name) && !matchesAny(name, ignoreDeps)).map(([name, at]) => ({ name, at: at.slice(0, 3) }));
  return { files: all.length, entries: [...entrySet], unusedFiles, unusedExports, unusedFunctions, unusedDependencies, unusedDevDependencies, unlisted, unresolved };
}

export function fileExists(root, f) {
  return existsSync(join(root, f));
}
