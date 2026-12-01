// Parses the small frontmatter format used by role specs:
//
//   ---
//   key: value
//   list_key:
//     - item
//     - "quoted item"
//   ---
//   Markdown body
//
// Only flat keys, strings, booleans and lists of strings are supported, on purpose:
// anything else is an error, so a typo can't silently change a role.

function unquote(value) {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function scalar(value) {
  const v = value.trim();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return unquote(v);
}

export function parseFrontmatter(text, file = 'input') {
  const normalized = text.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`${file}: missing frontmatter between --- lines`);

  const data = {};
  let listKey = null;
  match[1].split('\n').forEach((raw, index) => {
    const line = raw.replace(/\s+$/, '');
    const lineNo = index + 2;
    if (!line.trim() || line.trim().startsWith('#')) return;

    const item = line.match(/^\s+-\s+(.*)$/);
    if (item) {
      if (!listKey) throw new Error(`${file}:${lineNo}: list item without a list key`);
      data[listKey].push(unquote(item[1]));
      return;
    }

    const kv = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*))?$/);
    if (!kv) throw new Error(`${file}:${lineNo}: cannot parse "${line}"`);
    const [, key, value] = kv;
    if (key in data) throw new Error(`${file}:${lineNo}: duplicate key "${key}"`);
    if (value === undefined || value === '') {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = scalar(value);
      listKey = null;
    }
  });

  return { data, body: match[2].replace(/^\n+/, '') };
}
