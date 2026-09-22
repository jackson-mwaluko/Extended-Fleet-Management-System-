/** Uppercase operational master labels; trim and collapse whitespace. */
export function normalizeMasterText(value) {
  if (value == null) return null;
  const s = String(value).trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.toUpperCase();
}

export function masterTextKey(value) {
  return normalizeMasterText(value) || '';
}
