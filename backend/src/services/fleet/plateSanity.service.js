/*
 * Catch a mistyped registration before the import turns it into a new asset.
 *
 * 10 Nov 2026: an OPS sheet introduced 13 trailers that do not exist. Twelve
 * were one keyboard-adjacent character from a real trailer — T835EMV for
 * T835EMW, T710QTQ for T710ETQ, T726EEH for T726EEN — and the thirteenth was
 * the word "UNALLOCATED" typed into the trailer column. The importer could
 * not match them, so it did what it is designed to do and created them. The
 * real trailers were left sitting idle while phantoms held their trucks.
 *
 * Nothing here blocks an import. An OPS sheet is a dispatch list for a fleet
 * that already exists, so a row that CREATES an asset is worth a second look,
 * and a created plate one character from an existing one is worth a hard
 * stare. The job of this module is to put that in front of the operator at
 * preview, while it still costs nothing to fix.
 *
 * A placeholder is different: "UNALLOCATED" is never a registration, so it is
 * rejected rather than queried.
 */

/** Collapse to the characters a plate is actually made of. */
export const normalizePlate = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/*
 * Words operators type when there is nothing to type. Kept deliberately short:
 * a real plate that happened to match one of these would be rejected, so only
 * values that cannot be a Tanzanian registration belong here.
 */
const PLACEHOLDERS = new Set([
  'UNALLOCATED', 'UNALLOCATED1', 'NOTALLOCATED', 'UNASSIGNED', 'NONE', 'NIL', 'NA', 'N0NE',
  'TBA', 'TBD', 'UNKNOWN', 'PENDING', 'SPARE', 'VACANT', 'EMPTY', 'BLANK', 'NOTRAILER',
  'NOTAVAILABLE', 'XXX', 'XXXX', 'TEST', '0', '00', '000',
]);
// A cell of pure punctuation ("-", "--", "/") normalizes to nothing, so it
// falls through to the blank case below and reads as "no trailer" — which is
// what the operator meant by typing a dash.

/**
 * True when the value is a stand-in rather than a registration.
 * A plate of one or two characters is also never real.
 */
export function isPlaceholderPlate(value) {
  const plate = normalizePlate(value);
  if (!plate) return false; // empty is "no trailer", which is legitimate
  if (plate.length <= 2) return true;
  if (PLACEHOLDERS.has(plate)) return true;
  if (/^X+$/.test(plate) || /^0+$/.test(plate)) return true;
  return false;
}

/**
 * Index the plates already on the fleet so a near-miss lookup is a hash probe
 * rather than a scan.
 *
 * Two strings are within one edit exactly when they share a "deletion
 * variant" — the string with one character removed. Indexing every plate by
 * its own variants turns the comparison into a handful of map lookups, which
 * matters at 600 rows against 1,200 plates.
 */
export function buildPlateIndex(plates) {
  const index = new Map();
  const known = new Set();
  const add = (key, plate) => {
    const bucket = index.get(key);
    if (bucket) bucket.add(plate); else index.set(key, new Set([plate]));
  };
  for (const raw of plates) {
    const plate = normalizePlate(raw);
    if (!plate) continue;
    known.add(plate);
    add(plate, plate);
    for (let i = 0; i < plate.length; i += 1) add(plate.slice(0, i) + plate.slice(i + 1), plate);
  }
  return { index, known };
}

/** Levenshtein, capped at 1 — anything further is not a typo worth reporting. */
function withinOneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Plates already on the fleet that are one character from this one.
 *
 * Returns ALL of them, not a best guess. Tanzanian plates run in sequential
 * blocks, so T341ETQ and T361ETQ are often both one edit away, and presenting
 * one of them as "the" answer would be a guess dressed up as a correction.
 */
export function nearbyPlates({ index, known }, value, limit = 3) {
  const plate = normalizePlate(value);
  if (!plate || known.has(plate)) return [];
  const seen = new Set();
  const probe = (key) => {
    const bucket = index.get(key);
    if (!bucket) return;
    for (const candidate of bucket) if (candidate !== plate && withinOneEdit(plate, candidate)) seen.add(candidate);
  };
  probe(plate);
  for (let i = 0; i < plate.length; i += 1) probe(plate.slice(0, i) + plate.slice(i + 1));
  return [...seen].sort().slice(0, limit);
}

/**
 * The sentence an operator reads at preview, or null when the plate looks
 * like an ordinary new asset.
 */
export function describeNewPlate(kind, value, plateIndex, { idle } = {}) {
  const plate = normalizePlate(value);
  const near = nearbyPlates(plateIndex, plate);
  if (!near.length) return `${kind} ${plate} is new to this fleet and will be created.`;
  const idleNote = idle && near.some((p) => idle.has(p))
    ? ` ${near.filter((p) => idle.has(p)).join(', ')} ${near.filter((p) => idle.has(p)).length === 1 ? 'is' : 'are'} currently unhooked, which is what a mistyped plate looks like.`
    : '';
  return `${kind} ${plate} is new to this fleet, but ${near.length === 1 ? 'an existing one is' : 'existing ones are'} one character away: ${near.join(', ')}. Check the spelling before importing — a typo here creates a ${kind.toLowerCase()} that does not exist.${idleNote}`;
}

/*
 * The index above is not really about plates: it answers "which of these
 * strings is one character from that one?" for any set of strings. Driver
 * names need the same question asked — MUSSA YUSUFU HONDE. and MUSSA YUSUFU
 * HONDE are one character apart — so the generic names are exported too.
 */
export const buildSimilarityIndex = buildPlateIndex;
export const nearbyMatches = nearbyPlates;
