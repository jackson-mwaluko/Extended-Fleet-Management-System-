// Normalised name matching for payroll identity/bank verification. Ignores
// harmless differences (case, spacing, punctuation, order, common abbreviations)
// and returns a 0..100 score plus a status classification.

const ABBREV = { mohd: 'mohamed', moh: 'mohamed', abd: 'abdul', wm: 'william', jr: '', snr: '', sr: '' };

export function normalizeName(name) {
  if (!name) return [];
  return String(name)
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => ABBREV[tok.toLowerCase()] ?? tok)
    .filter(Boolean);
}

// Token-set match: order-independent. Single-letter tokens (initials) match any
// token starting with that letter (handles "RAMADHANI B MASEDE" vs full name).
export function nameMatchScore(a, b) {
  const ta = normalizeName(a);
  const tb = normalizeName(b);
  if (!ta.length || !tb.length) return 0;
  const [longer, shorter] = ta.length >= tb.length ? [ta, tb] : [tb, ta];
  const pool = [...longer];
  let matched = 0;
  for (const tok of shorter) {
    let idx = pool.indexOf(tok);
    if (idx === -1 && tok.length === 1) idx = pool.findIndex((p) => p[0] === tok);
    if (idx === -1) idx = pool.findIndex((p) => p.length === 1 && p[0] === tok[0]);
    if (idx !== -1) { matched += 1; pool.splice(idx, 1); }
  }
  return Math.round((matched / longer.length) * 10000) / 100;
}

export function classifyMatch(score) {
  if (score >= 100) return 'MATCH';
  if (score >= 70) return 'MINOR_VARIATION';
  return 'MATERIAL_DIFFERENCE';
}

export function compareNames(sourceName, comparedName) {
  const score = nameMatchScore(sourceName, comparedName);
  return { score, status: classifyMatch(score) };
}

export default { normalizeName, nameMatchScore, classifyMatch, compareNames };
