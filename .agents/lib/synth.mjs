// Synthetic data, the same every time for the same seed. Names come from a fixed list, emails use
// example.test, phone numbers use the fictional 555-01xx range, so nothing here can be a real
// person's record.

/** Small, fast, seedable random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Ana', 'Ben', 'Carla', 'Dario', 'Elena', 'Felix', 'Gina', 'Hugo', 'Ines', 'Jonas', 'Kara', 'Leo', 'Mara', 'Nico', 'Olga', 'Paolo', 'Rina', 'Sami', 'Tess', 'Ugo', 'Vera', 'Wren', 'Yuri', 'Zara'];
const LAST = ['Arden', 'Brook', 'Castell', 'Dune', 'Ember', 'Fallow', 'Grove', 'Heath', 'Isle', 'Juniper', 'Kestrel', 'Linden', 'Moss', 'North', 'Orchard', 'Pike', 'Quill', 'Rowan', 'Sable', 'Thorn', 'Umber', 'Vale', 'Willow', 'Yarrow'];
const WORDS = ['north', 'river', 'quiet', 'amber', 'harbor', 'field', 'summer', 'stone', 'cedar', 'lantern', 'meadow', 'copper', 'signal', 'bridge', 'valley', 'ember', 'garden', 'paper', 'window', 'orbit'];
const STREETS = ['Example Way', 'Sample Lane', 'Test Avenue', 'Placeholder Road', 'Fixture Street'];
const CITIES = ['Testville', 'Sampleton', 'Demo City', 'Fixture Bay', 'Mockford'];

const pad = (n, w) => String(n).padStart(w, '0');

export function generators(random) {
  const int = (min, max) => Math.floor(random() * (max - min + 1)) + min;
  const pick = (list) => list[int(0, list.length - 1)];
  const dateBetween = (from, to) => new Date(Date.parse(from) + random() * (Date.parse(to) - Date.parse(from)));
  return {
    int: (o) => int(o.min ?? 0, o.max ?? 100),
    float: (o) => Number((random() * ((o.max ?? 1) - (o.min ?? 0)) + (o.min ?? 0)).toFixed(o.decimals ?? 2)),
    bool: (o) => random() < (o.chance ?? 0.5),
    pick: (o) => pick(o.pick),
    firstName: () => pick(FIRST),
    lastName: () => pick(LAST),
    name: () => `${pick(FIRST)} ${pick(LAST)}`,
    email: (o, row) => `${String(row[o.from] ?? `${pick(FIRST)} ${pick(LAST)}`).toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}${int(1, 999)}@example.test`,
    phone: () => `+1 555 01${pad(int(0, 99), 2)}`,
    address: () => `${int(1, 999)} ${pick(STREETS)}, ${pick(CITIES)}`,
    city: () => pick(CITIES),
    word: () => pick(WORDS),
    words: (o) => Array.from({ length: o.count ?? 3 }, () => pick(WORDS)).join(' '),
    sentence: (o) => {
      const s = Array.from({ length: o.count ?? 8 }, () => pick(WORDS)).join(' ');
      return `${s[0].toUpperCase()}${s.slice(1)}.`;
    },
    date: (o) => dateBetween(o.from ?? '2026-01-01', o.to ?? '2026-12-31').toISOString().slice(0, 10),
    datetime: (o) => dateBetween(o.from ?? '2026-01-01', o.to ?? '2026-12-31').toISOString(),
    month: (o) => dateBetween(o.from ?? '2026-01-01', o.to ?? '2026-12-31').toISOString().slice(0, 7),
    uuid: () => {
      const h = Array.from({ length: 32 }, () => int(0, 15).toString(16)).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[int(0, 3)]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
    },
  };
}

const GEN_KEYS = new Set(['gen', 'pick', 'ref', 'const', 'seq']);

/**
 * Builds every table in a seed spec. Tables are filled in the order written, so a `ref` can point
 * at a table above it. Fixed `rows` come first, then `count` generated rows.
 */
export function build(spec) {
  const random = rng(Number(spec.seed ?? 1));
  const gen = generators(random);
  const tables = {};
  const problems = [];
  for (const [name, t] of Object.entries(spec.tables ?? {})) {
    const rows = [...(t.rows ?? []).map((r) => ({ ...r }))];
    const count = Number(t.count ?? 0);
    const fields = t.fields ?? {};
    for (let i = 0; i < count; i++) {
      const n = rows.length + 1;
      const row = {};
      for (const [field, def] of Object.entries(fields)) {
        const d = typeof def === 'object' && def !== null ? def : { const: def };
        if (![...Object.keys(d)].some((k) => GEN_KEYS.has(k))) {
          problems.push(`${name}.${field}: say how to fill it (gen, pick, ref, const or seq)`);
          continue;
        }
        if ('const' in d) row[field] = d.const;
        else if (d.seq) row[field] = d.seq.replace(/\{n(?::(\d+))?\}/, (_, w) => pad(n, Number(w ?? 0)));
        else if (d.gen === 'id') row[field] = n;
        else if (d.ref) {
          const [tab, col] = d.ref.split('.');
          const pool = tables[tab];
          if (!pool?.length) {
            problems.push(`${name}.${field}: ${tab} must be listed above ${name} and have rows`);
            continue;
          }
          row[field] = pool[Math.floor(random() * pool.length)][col];
        } else if (d.pick) row[field] = gen.pick(d);
        else if (gen[d.gen]) row[field] = gen[d.gen](d, row);
        else problems.push(`${name}.${field}: unknown generator "${d.gen}"`);
        if (d.nullChance && random() < d.nullChance) row[field] = null;
      }
      rows.push(row);
    }
    tables[name] = rows;
  }
  return { tables, problems };
}
