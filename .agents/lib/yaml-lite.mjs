// A strict YAML subset for workflow maps, page maps and vault front matter. No dependencies.
//
// Supported: block maps, block lists (of scalars or maps), flow lists and flow maps of scalars,
// plain / "double" / 'single' quoted scalars, numbers, true/false, null and ~, | and > block
// scalars, and # comments. Anything else (anchors, aliases, tags, several documents, tabs) is an
// error with a line number, so a typo can't silently change a map.

class YamlError extends Error {}

function fail(file, line, msg) {
  throw new YamlError(`${file}:${line}: ${msg}`);
}

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s:[{,\-]/.test(text[i - 1])) quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i).replace(/\s+$/, '');
  }
  return text.replace(/\s+$/, '');
}

function splitFlow(inner, file, line) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === '\\' && quote === '"') cur += inner[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === '[' || c === '{') depth++;
    if (c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (quote) fail(file, line, 'unclosed quote');
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parseScalar(raw, file = 'input', line = 0) {
  const v = raw.trim();
  if (v === '') return null;
  if (/^[&*!]/.test(v)) fail(file, line, `anchors, aliases and tags are not supported: "${v}"`);
  if (v.startsWith('"')) {
    if (!v.endsWith('"') || v.length < 2) fail(file, line, `unclosed double quote: ${v}`);
    try {
      return JSON.parse(v);
    } catch {
      fail(file, line, `bad double-quoted string: ${v}`);
    }
  }
  if (v.startsWith("'")) {
    if (!v.endsWith("'") || v.length < 2) fail(file, line, `unclosed single quote: ${v}`);
    return v.slice(1, -1).replace(/''/g, "'");
  }
  if (v.startsWith('[')) {
    if (!v.endsWith(']')) fail(file, line, `unclosed flow list: ${v}`);
    return splitFlow(v.slice(1, -1), file, line).map((p) => parseScalar(p, file, line));
  }
  if (v.startsWith('{')) {
    if (!v.endsWith('}')) fail(file, line, `unclosed flow map: ${v}`);
    const out = {};
    for (const part of splitFlow(v.slice(1, -1), file, line)) {
      const m = part.match(/^("[^"]*"|'[^']*'|[^:]+):\s*(.*)$/);
      if (!m) fail(file, line, `bad flow map entry: ${part}`);
      out[parseScalar(m[1], file, line)] = parseScalar(m[2], file, line);
    }
    return out;
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^-?\d+\.\d+$/.test(v)) return Number(v);
  return v;
}

function splitKey(text) {
  // key: value  |  "key": value
  const m = text.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[A-Za-z0-9_][\w .\-/]*?)\s*:(?:\s+(.*)|\s*)$/);
  if (!m) return null;
  const key = m[1].startsWith('"') || m[1].startsWith("'") ? parseScalar(m[1]) : m[1];
  return { key: String(key), value: m[2] ?? '' };
}

export function parseYaml(text, file = 'input', lineOffset = 0) {
  const src = text.replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (let i = 0; i < src.length; i++) {
    const raw = src[i];
    if (/^\t/.test(raw) || /^ *\t/.test(raw)) fail(file, i + 1 + lineOffset, 'tabs are not allowed for indentation');
    if (/^(---|\.\.\.)\s*$/.test(raw)) {
      if (lines.length === 0 && raw.startsWith('---')) continue;
      fail(file, i + 1 + lineOffset, 'several documents in one file are not supported');
    }
    lines.push({ no: i + 1 + lineOffset, raw });
  }
  let pos = 0;

  const indentOf = (raw) => raw.match(/^ */)[0].length;
  const isBlank = (raw) => stripComment(raw).trim() === '';

  function skipBlank() {
    while (pos < lines.length && isBlank(lines[pos].raw)) pos++;
  }

  function blockScalar(style, parentIndent) {
    const out = [];
    let indent = null;
    while (pos < lines.length) {
      const { raw } = lines[pos];
      if (raw.trim() === '') {
        out.push('');
        pos++;
        continue;
      }
      const ind = indentOf(raw);
      if (ind <= parentIndent) break;
      if (indent === null) indent = ind;
      if (ind < indent) break;
      out.push(raw.slice(indent));
      pos++;
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return style === '|' ? `${out.join('\n')}\n` : `${out.join(' ').replace(/\s+/g, ' ').trim()}\n`;
  }

  function valueAfterKey(value, indent, no) {
    const v = stripComment(value).trim();
    if (v === '|' || v === '>' || v === '|-' || v === '>-') {
      const s = blockScalar(v[0], indent);
      return v.endsWith('-') ? s.replace(/\n$/, '') : s;
    }
    if (v !== '') return parseScalar(v, file, no);
    skipBlank();
    if (pos >= lines.length) return null;
    const next = lines[pos];
    const nextIndent = indentOf(next.raw);
    if (nextIndent > indent) return block(nextIndent);
    if (nextIndent === indent && stripComment(next.raw).trim().startsWith('- ')) return block(nextIndent); // list at same indent as key
    return null;
  }

  function block(indent) {
    skipBlank();
    if (pos >= lines.length) return null;
    const first = stripComment(lines[pos].raw).trim();
    return first === '-' || first.startsWith('- ') ? list(indent) : map(indent);
  }

  function map(indent) {
    const out = {};
    while (pos < lines.length) {
      skipBlank();
      if (pos >= lines.length) break;
      const { raw, no } = lines[pos];
      const ind = indentOf(raw);
      if (ind < indent) break;
      if (ind > indent) fail(file, no, `unexpected indentation (expected ${indent} spaces)`);
      const text = stripComment(raw).trim();
      if (text.startsWith('- ')) break;
      const kv = splitKey(text);
      if (!kv) fail(file, no, `expected "key: value", got "${text}"`);
      if (Object.prototype.hasOwnProperty.call(out, kv.key)) fail(file, no, `duplicate key "${kv.key}"`);
      pos++;
      out[kv.key] = valueAfterKey(kv.value, indent, no);
    }
    return out;
  }

  function list(indent) {
    const out = [];
    while (pos < lines.length) {
      skipBlank();
      if (pos >= lines.length) break;
      const { raw, no } = lines[pos];
      const ind = indentOf(raw);
      if (ind < indent) break;
      if (ind > indent) fail(file, no, `unexpected indentation in list (expected ${indent} spaces)`);
      const text = stripComment(raw).trim();
      if (!(text === '-' || text.startsWith('- '))) break;
      const rest = text === '-' ? '' : text.slice(2);
      const itemIndent = ind + 2;
      const kv = rest.startsWith('"') || rest.startsWith("'") || rest.startsWith('[') || rest.startsWith('{') ? null : splitKey(rest);
      if (kv) {
        // "- key: value" starts a map whose other keys sit at itemIndent.
        lines[pos] = { no, raw: `${' '.repeat(itemIndent)}${rest}` };
        out.push(map(itemIndent));
      } else if (rest === '') {
        pos++;
        out.push(block(itemIndent));
      } else {
        pos++;
        out.push(parseScalar(rest, file, no));
      }
    }
    return out;
  }

  skipBlank();
  if (pos >= lines.length) return {};
  const result = block(indentOf(lines[pos].raw));
  skipBlank();
  if (pos < lines.length) fail(file, lines[pos].no, `could not parse "${lines[pos].raw.trim()}"`);
  return result;
}

/** Splits "---\n<yaml>\n---\n<body>" Markdown into front matter and body. */
export function parseFrontmatterYaml(text, file = 'input') {
  const normalized = text.replace(/\r\n/g, '\n');
  const m = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: normalized, hasFrontmatter: false };
  return { data: parseYaml(m[1], file, 1) ?? {}, body: m[2].replace(/^\n+/, ''), hasFrontmatter: true };
}

function dumpScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (s === '' || /^[\s]|[\s]$/.test(s) || /[:#\[\]{},&*!|>'"%@`]/.test(s) || /^(true|false|null|~|-?\d+(\.\d+)?)$/.test(s) || s.startsWith('- ')) return JSON.stringify(s);
  return s;
}

export function dumpYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]\n`;
    if (value.every((v) => v === null || typeof v !== 'object')) return value.map((v) => `${pad}- ${dumpScalar(v)}\n`).join('');
    return value
      .map((v) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const inner = dumpYaml(v, indent + 2);
          return `${pad}- ${inner.slice(indent + 2)}`;
        }
        return `${pad}- ${dumpScalar(v)}\n`;
      })
      .join('');
  }
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([k, v]) => {
        const key = /^[A-Za-z0-9_][\w.\-/]*$/.test(k) ? k : JSON.stringify(k);
        if (Array.isArray(v) && v.length && v.every((x) => x === null || typeof x !== 'object') && v.join(', ').length < 70) return `${pad}${key}: [${v.map(dumpScalar).join(', ')}]\n`;
        if (v && typeof v === 'object' && (Array.isArray(v) ? v.length : Object.keys(v).length)) return `${pad}${key}:\n${dumpYaml(v, indent + 2)}`;
        if (Array.isArray(v)) return `${pad}${key}: []\n`;
        if (v && typeof v === 'object') return `${pad}${key}: {}\n`;
        if (typeof v === 'string' && v.includes('\n')) return `${pad}${key}: |\n${v.replace(/\n$/, '').split('\n').map((l) => `${pad}  ${l}`).join('\n')}\n`;
        return `${pad}${key}: ${dumpScalar(v)}\n`;
      })
      .join('');
  }
  return `${pad}${dumpScalar(value)}\n`;
}

export { YamlError };
