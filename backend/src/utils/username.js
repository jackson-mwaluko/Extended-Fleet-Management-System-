// Generate a login username from an employee's name.
// Format: firstName.lastName, normalised and de-duplicated.

export function normalizeNamePart(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // strip diacritics
    .replace(/['’]/g, '')                               // drop apostrophes
    .replace(/[-\s]+/g, ' ')                            // hyphens/space runs → single space
    .trim()
    .replace(/[^a-zA-Z0-9 ]/g, '')                      // drop other punctuation
    .toLowerCase();
}

// Build the base "first.last" (last = final token of the last name).
export function baseUsername(firstName, lastName) {
  const first = normalizeNamePart(firstName).split(' ')[0] || 'user';
  const lastTokens = normalizeNamePart(lastName).split(' ').filter(Boolean);
  const last = lastTokens.length ? lastTokens[lastTokens.length - 1] : '';
  return last ? `${first}.${last}` : first;
}

// exists: async (candidate) => boolean. Returns a unique username.
export async function generateUsername(firstName, lastName, exists) {
  const base = baseUsername(firstName, lastName);
  if (!(await exists(base))) return base;
  for (let i = 2; i < 1000; i++) {
    const cand = `${base}${i}`;
    if (!(await exists(cand))) return cand;
  }
  return `${base}.${Date.now().toString(36)}`;
}

export default { normalizeNamePart, baseUsername, generateUsername };
