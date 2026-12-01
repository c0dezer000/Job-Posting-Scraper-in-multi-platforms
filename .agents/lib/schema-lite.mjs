// A small JSON Schema checker (draft 2020-12 subset): type, enum, const, pattern, minLength,
// minItems, required, properties, additionalProperties, items, anyOf, $ref to #/$defs. Enough for the
// map schemas, with readable error paths. No dependencies.
export function validate(schema, value, root = schema, path = '') {
  const errors = [];
  const at = path || '(top)';
  if (schema.$ref) {
    const name = schema.$ref.replace('#/$defs/', '');
    const target = root.$defs?.[name];
    if (!target) return [`${at}: unknown $ref ${schema.$ref}`];
    return validate(target, value, root, path);
  }
  if (schema.anyOf) {
    const tries = schema.anyOf.map((s) => validate(s, value, root, path));
    if (tries.some((t) => t.length === 0)) return [];
    return tries.sort((a, b) => a.length - b.length)[0];
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
    const ok = types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
    if (!ok) return [`${at}: should be ${types.join(' or ')}, got ${actual}`];
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${at}: should be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: should be one of ${schema.enum.join(', ')}, got ${JSON.stringify(value)}`);
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: "${value}" doesn't match ${schema.pattern}`);
    if (schema.minLength && value.length < schema.minLength) errors.push(`${at}: is empty`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems} item(s)`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required ?? []) if (!(k in value) || value[k] === null || value[k] === '') errors.push(`${path ? `${path}.` : ''}${k}: is required`);
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties?.[k];
      if (sub) errors.push(...validate(sub, v, root, path ? `${path}.${k}` : k));
      else if (schema.additionalProperties === false) errors.push(`${path ? `${path}.` : ''}${k}: is not a known field`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errors.push(...validate(schema.additionalProperties, v, root, path ? `${path}.${k}` : k));
    }
  }
  return errors;
}
