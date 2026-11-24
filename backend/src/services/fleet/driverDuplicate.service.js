/*
 * One driver, one profile.
 *
 * A driving licence or a passport identifies exactly one person, so the same
 * value appearing on two live profiles in one company is always an error —
 * whether it arrived from a bulk import, the Drivers screen or the HR sync.
 *
 * A phone number does NOT identify a person: this fleet really does run two
 * drivers on one number. So a phone only counts as evidence when the name
 * matches too.
 *
 * The database holds the final word via the unique index on
 * (companyId, licenceNumber) — see 20261110090000_driver_identity_uniqueness.
 * This service exists so the operator gets "Licence 4000312908 already belongs
 * to SEIF SAID NCHIMBWA" instead of a raw constraint violation, and so the
 * cases the index cannot cover (passport, name + phone) are caught too.
 */

import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { nearbyMatches } from './plateSanity.service.js';

/* Punctuation and case never distinguish two licences: 4006844'682 is 4006844682. */
export const normalizeIdentifier = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* Names arrive from spreadsheets, so "HONDE." and "HONDE" are one person. */
export const normalizeDriverName = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/*
 * Somebody typing "don't know yet" into a licence box. Treating these as real
 * would make every such driver a duplicate of every other.
 */
const PLACEHOLDER = new Set(['TBA', 'TBD', 'NA', 'NIL', 'NONE', 'NULL', 'UNKNOWN', 'PENDING', '0', '00', '000']);
export const realIdentifier = (value) => {
  const normalized = normalizeIdentifier(value);
  return normalized && !PLACEHOLDER.has(normalized) ? normalized : '';
};

const displayName = (profile) => profile.externalName || profile.licenceName || profile.operationalName || 'another driver';
const mask = (value) => { const v = normalizeIdentifier(value); return v.length > 4 ? `****${v.slice(-4)}` : v; };

/**
 * Find a live profile in this company that is already the same person.
 *
 * @param {object} candidate  licenceNumber / passportNumber / externalPhone / name
 * @param {string} [excludeId]  the profile being edited, so it never clashes with itself
 * @returns {Promise<{profile: object, reason: string} | null>}
 */
export async function findDuplicateDriver(companyId, candidate, excludeId = null) {
  if (!companyId) return null;
  const licence = realIdentifier(candidate.licenceNumber);
  const passport = realIdentifier(candidate.passportNumber);
  const phone = realIdentifier(candidate.externalPhone || candidate.phone);
  const nameKey = normalizeDriverName(candidate.name || candidate.externalName || candidate.licenceName);
  if (!licence && !passport && !(phone && nameKey)) return null;

  /*
   * Over-fetch on the raw columns and compare normalized in JS. Postgres
   * cannot use an index on a normalized expression unless one was declared for
   * it, and a driver roster is small enough that this stays cheap.
   */
  const candidates = await prisma.driverProfile.findMany({
    where: {
      companyId,
      deletedAt: null,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      OR: [
        ...(licence ? [{ licenceNumber: { not: null } }] : []),
        ...(passport ? [{ passportNumber: { not: null } }] : []),
        ...(phone ? [{ externalPhone: { not: null } }] : []),
      ],
    },
    select: {
      id: true, externalName: true, licenceName: true, operationalName: true,
      licenceNumber: true, passportNumber: true, externalPhone: true,
    },
  });

  for (const profile of candidates) {
    if (licence && realIdentifier(profile.licenceNumber) === licence) {
      return { profile, reason: `Licence number ${mask(licence)} already belongs to ${displayName(profile)}.` };
    }
    if (passport && realIdentifier(profile.passportNumber) === passport) {
      return { profile, reason: `Passport number ${mask(passport)} already belongs to ${displayName(profile)}.` };
    }
    if (phone && nameKey && realIdentifier(profile.externalPhone) === phone) {
      const names = [profile.externalName, profile.licenceName, profile.operationalName].map(normalizeDriverName).filter(Boolean);
      if (names.includes(nameKey)) {
        return { profile, reason: `${displayName(profile)} is already on this fleet with the same phone number.` };
      }
    }
  }
  return null;
}

/** Same check, but refuses the write. */
export async function assertNoDuplicateDriver(companyId, candidate, excludeId = null) {
  const duplicate = await findDuplicateDriver(companyId, candidate, excludeId);
  if (duplicate) {
    throw new ApiError(409, `${duplicate.reason} Open that driver and update it instead of adding a second record.`);
  }
  await assertDistinguishableDriver(companyId, candidate, excludeId);
}

/*
 * Refuse a driver who cannot be told apart from one already on the fleet:
 * same name, and nothing — licence, passport, phone, HR code — to separate
 * them. Defined below findIndistinguishableDriver's rules; see that comment.
 */
export async function assertDistinguishableDriver(companyId, candidate, excludeId = null) {
  const nameKey = normalizeDriverName(candidate.name || candidate.externalName || candidate.licenceName);
  if (!companyId || !nameKey || isPlaceholderDriverName(nameKey)) return;
  if (realIdentifier(candidate.licenceNumber) || realIdentifier(candidate.passportNumber)
    || realIdentifier(candidate.externalPhone || candidate.phone)) return;

  const sameName = await prisma.driverProfile.findMany({
    where: {
      companyId,
      deletedAt: null,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      licenceNumber: null,
      passportNumber: null,
      OR: [{ externalPhone: null }, { externalPhone: '' }],
    },
    select: {
      id: true, externalName: true, licenceName: true, operationalName: true,
      licenceNumber: true, passportNumber: true, externalPhone: true, hrEmployeeCode: true,
    },
  });
  const twin = sameName.find((profile) => [profile.externalName, profile.licenceName, profile.operationalName]
    .map(normalizeDriverName).filter(Boolean).includes(nameKey));
  if (!twin) return;
  throw new ApiError(409, `${displayName(twin)} is already on this fleet, and there is no licence number, passport or phone to tell the two apart. Add one of those if this is a different person, or open the existing driver instead.`);
}

/**
 * Turn the database's own refusal into something an operator can act on.
 * Re-throw anything that is not the driver uniqueness constraint.
 */
export function rethrowDriverUniqueViolation(error) {
  const target = String(error?.meta?.target || '');
  if (error?.code === 'P2002' && target.includes('licenceNumber')) {
    throw new ApiError(409, 'That licence number is already on a driver in this company. Open that driver and update it instead of adding a second record.');
  }
  throw error;
}

/**
 * A one-line explanation for a failed driver write, or null if the error is
 * not about driver identity and should be reported as-is.
 */
export function describeDriverImportError(error) {
  if (error?.code !== 'P2002') return null;
  const target = String(error?.meta?.target || '');
  if (target.includes('licenceNumber')) {
    return 'this licence number is already on another driver in this company — the row was skipped rather than creating a second record for the same person';
  }
  if (target.includes('employeeId')) {
    return 'this employee already has a driver profile';
  }
  return null;
}

/*
 * ── Names ──────────────────────────────────────────────────────────────────
 *
 * A licence or passport settles identity outright. A name does not, so the
 * rules below are deliberately narrower than the ones above.
 *
 * BLOCKED: a second profile whose name matches an existing one exactly, when
 * neither carries anything to tell the two apart. That is not two people, it
 * is one person entered twice — ALISTIDE EMANUELI MTAKI sat on truck T783ETR
 * as two records for exactly this reason. If they really are two drivers,
 * giving one a licence number or a phone distinguishes them and the block
 * lifts by itself.
 *
 * FLAGGED, never blocked: a name one character away from an existing one.
 * MOHAMED/MOHAMMED OMARY WISSI and RAPHAEL DOMINIC/DOMINICK MSHAMI are almost
 * certainly one person each, but brothers on one fleet can have names that
 * close, so this is a question put to the operator rather than a refusal.
 */

/*
 * Operational stand-ins, not people. A yard needs one per truck — three
 * trucks under accident means three records — so these are exempt from the
 * duplicate-name block.
 */
const PLACEHOLDER_DRIVER_NAMES = new Set([
  'shunting', 'underaccident', 'accident', 'spare', 'nodriver', 'unallocated',
  'unassigned', 'workshop', 'garage', 'parked', 'standby', 'relief', 'vacant',
  'tba', 'na', 'none', 'unknown', 'driver',
]);

export const isPlaceholderDriverName = (value) => PLACEHOLDER_DRIVER_NAMES.has(normalizeDriverName(value));

/** Anything that could tell two same-named drivers apart. */
const hasDistinguisher = (profile) => Boolean(
  realIdentifier(profile.licenceNumber)
  || realIdentifier(profile.passportNumber)
  || realIdentifier(profile.externalPhone || profile.phone)
  || realIdentifier(profile.hrEmployeeCode),
);

/**
 * An existing driver this one is indistinguishable from, or null.
 * `existing` is the in-memory roster the caller already holds.
 */
export function findIndistinguishableDriver(candidate, existing) {
  const nameKey = normalizeDriverName(candidate.name || candidate.externalName || candidate.licenceName);
  if (!nameKey || isPlaceholderDriverName(nameKey)) return null;
  if (hasDistinguisher(candidate)) return null; // it can be told apart; let the identifier rules decide
  return existing.find((profile) => {
    if (hasDistinguisher(profile)) return false;
    return [profile.externalName, profile.licenceName, profile.operationalName]
      .map(normalizeDriverName).filter(Boolean).includes(nameKey);
  }) || null;
}

/**
 * The sentence shown when a new driver's name is one character from somebody
 * already on the fleet, or null when it reads as an ordinary new name.
 */
export function describeNameNearMiss(name, nameIndex, displayNames = null) {
  if (!name || isPlaceholderDriverName(name)) return null;
  const near = nearbyMatches(nameIndex, normalizeDriverName(name));
  if (!near.length) return null;
  // Name who is close, so the operator can check without hunting for them.
  const who = displayNames ? near.map((key) => displayNames.get(key)).filter(Boolean) : [];
  const named = who.length ? `: ${who.map((n) => `"${n}"`).join(', ')}` : '';
  return `Driver "${String(name).trim()}" is new, but ${near.length === 1 ? 'a driver already on this fleet is' : 'drivers already on this fleet are'} one character away${named}. If it is the same person, copy that spelling into your sheet; otherwise it is created as a new driver.`;
}
