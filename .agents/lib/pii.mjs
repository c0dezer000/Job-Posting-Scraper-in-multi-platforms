// A coarse net for personal data in text headed for an AI tool, GitHub or the vault. It catches
// the obvious shapes (phone numbers, emails, ID-like numbers, birth dates, street addresses). It
// is a backstop for restricted projects, not a guarantee: synthetic data is still the rule.
const PATTERNS = [
  ['phone number', /(?:\+?63[\s-]?|\b0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/],
  ['phone number', /\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}\b/],
  ['email address', /\b[A-Z0-9._%+-]+@(?!example\.(?:com|org|net|invalid|test)\b|users\.noreply\.github\.com\b)[A-Z0-9.-]+\.[A-Z]{2,}\b/i],
  ['ID-like number', /\b\d{4}[\s-]\d{4}[\s-]\d{4}(?:[\s-]\d{1,4})?\b/],
  ['ID-like number', /\b\d{3}-\d{2}-\d{4}\b/],
  ['birth date', /\b(?:born|birth ?date|date of birth|dob|kaarawan)\b[^\n]{0,20}\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/i],
  ['street address', /\b\d{1,5}\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)*\s(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Purok|Sitio)\b\.?/],
];

/** Kinds of personal data found in `text` (empty when none). Never returns the matched values. */
export function findPersonalData(text = '') {
  const kinds = new Set();
  for (const [kind, re] of PATTERNS) if (re.test(text)) kinds.add(kind);
  return [...kinds];
}

export function personalDataMessage(kinds) {
  return `This looks like it contains personal data (${kinds.join(', ')}). Restricted projects take made-up examples only; describe the case without the real details.`;
}
