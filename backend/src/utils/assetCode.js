import prisma from '../config/prisma.js';
import { reserveSequenceValue, maxNumericSuffix } from './numberSequence.js';

/*
 * Generates human-readable asset codes like:  SCG-HQ-LAP-0001
 *   COMPANY  – company shortName (or first letters of the name)
 *   SITE     – short slug of the site/location, skipped if none
 *   CATEGORY – the category's abbr (or first letters of its name)
 *   NNNN     – running number, unique within company+category
 *
 * The sequence is derived by counting existing codes with the same
 * company+category prefix, then bumping until we hit a free code — so it stays
 * correct even with gaps, and never collides thanks to the unique constraint
 * (we retry on the rare race).
 */

const clean = (s, len) =>
  (s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, len);

function companyPart(company) {
  if (!company) return 'GEN';
  return clean(company.shortName, 4) || clean(company.name, 3) || 'GEN';
}

function categoryPart(category) {
  if (!category) return 'AST';
  return clean(category.abbr, 4) || clean(category.name, 3) || 'AST';
}

// Site slug from an explicit site value or the free-text location.
export function sitePart(site, location) {
  const src = site || location || '';
  if (!src) return '';
  // Take the first word, letters/numbers only, up to 4 chars.
  const first = src.trim().split(/[\s,·/-]+/)[0];
  return clean(first, 4);
}

/**
 * Build the next asset code for a company + category (+ optional site).
 * Returns e.g. "SCG-HQ-LAP-0001" (or "SCG-LAP-0001" when no site).
 */
export async function generateAssetCode({ company, category, site, location }) {
  const co = companyPart(company);
  const cat = categoryPart(category);
  const st = sitePart(site, location);
  const prefix = [co, st, cat].filter(Boolean).join('-');

  // Reserve from an atomic per-prefix counter: count()+1 gave two
  // simultaneous creates the same code. The probe below only skips codes
  // someone typed in by hand.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const n = await reserveSequenceValue({ key: `ASSET:${prefix}`, seed: () => maxNumericSuffix('asset', 'assetCode', `${prefix}-`) });
    const code = `${prefix}-${String(n).padStart(4, '0')}`;
    // eslint-disable-next-line no-await-in-loop
    const clash = await prisma.asset.findUnique({ where: { assetCode: code }, select: { id: true } });
    if (!clash) return code;
  }
  // Extremely unlikely fallback: timestamp suffix guarantees uniqueness.
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}
