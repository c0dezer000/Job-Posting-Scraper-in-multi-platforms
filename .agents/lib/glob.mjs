// Minimal glob matching for repo-relative paths (forward slashes).
//   **   any number of path segments (including none when followed by "/")
//   *    anything except "/"
//   ?    one character except "/"
// A pattern with no "/" also matches the file name at any depth,
// so "*.env" matches "config/prod.env".

const cache = new Map();

export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const atSegmentStart = i === 0 || glob[i - 1] === '/';
        if (atSegmentStart && glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  const compiled = new RegExp(`^${re}$`);
  cache.set(glob, compiled);
  return compiled;
}

export function normalizePath(path) {
  return String(path).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function matchesGlob(path, glob) {
  const p = normalizePath(path);
  const g = normalizePath(glob).replace(/^\//, '');
  if (!g) return false;
  if (globToRegExp(g).test(p)) return true;
  if (!g.includes('/')) {
    const base = p.split('/').pop();
    return globToRegExp(g).test(base);
  }
  return false;
}

export function matchesAny(path, globs = []) {
  return globs.find((g) => matchesGlob(path, g)) ?? null;
}
