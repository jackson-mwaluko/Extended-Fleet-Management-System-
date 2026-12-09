import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { reserveSequenceValue, maxNumericSuffix } from '../../utils/numberSequence.js';

// Sequential human-readable references, reserved with one atomic counter
// UPDATE so simultaneous requests never get the same number. (Reading the
// last number and adding 1 let two requests pick the same value; the unique
// column then failed one of them with a 500.)
async function nextSeq(model, field, prefix, sequenceKey) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-`;
  const n = await reserveSequenceValue({ key: sequenceKey, year, seed: () => maxNumericSuffix(model, field, like) });
  return `${like}${String(n).padStart(6, '0')}`;
}

export const nextTripNumber = () => nextSeq('trip', 'number', 'TRIP', 'FLEET_TRIP');
// Own key: SHEQ emergency equipment already counts under 'EMG'.
export const nextEmergencyRef = () => nextSeq('emergencyReport', 'reference', 'EMG', 'FLEET_EMG');

/** Company-scoped monthly shipment numbers: SHP-YYYYMM-0001 (concurrency-safe). */
export async function nextShipmentNumber(companyId) {
  if (!companyId) throw new Error('companyId is required for shipment numbering');
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;

  return prisma.$transaction(async (tx) => {
    const row = await tx.shipmentNumberSequence.upsert({
      where: { companyId_yearMonth: { companyId, yearMonth } },
      create: { companyId, yearMonth, lastValue: 1 },
      update: { lastValue: { increment: 1 } },
      select: { lastValue: true },
    });
    const seq = row.lastValue;
    const shipmentNumber = `SHP-${yearMonth}-${String(seq).padStart(4, '0')}`;

    // Belt-and-braces: unique (companyId, shipmentNumber) will reject races.
    const clash = await tx.trip.findFirst({
      where: { companyId, shipmentNumber },
      select: { id: true },
    });
    if (clash) {
      // Extremely unlikely after sequence increment; retry once with fresh increment.
      const bumped = await tx.shipmentNumberSequence.update({
        where: { companyId_yearMonth: { companyId, yearMonth } },
        data: { lastValue: { increment: 1 } },
        select: { lastValue: true },
      });
      return `SHP-${yearMonth}-${String(bumped.lastValue).padStart(4, '0')}`;
    }
    return shipmentNumber;
  });
}

// Opaque, non-predictable QR token. Carries no data; the public page resolves
// everything from the DB. 32 url-safe bytes → ~43 chars.
export function newQrToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export default { nextTripNumber, nextEmergencyRef, nextShipmentNumber, newQrToken };

/**
 * A shipment number typed by the TC — the same number as in the company's
 * other system. Trimmed, upper-case, letters / digits / - / _ . only.
 * Returns null for a blank value.
 */
export function cleanShipmentNumber(value) {
  const v = String(value ?? '').trim().toUpperCase();
  if (!v) return null;
  if (v.length > 40) throw ApiError.badRequest('The shipment number is too long (40 characters at most)');
  if (!/^[A-Z0-9][A-Z0-9\-_/.]*$/.test(v)) throw ApiError.badRequest('The shipment number can have letters, digits and - _ / . only');
  return v;
}

/** Throws when another shipment of the company already has this number. */
export async function assertShipmentNumberFree(companyId, shipmentNumber, exceptTripId = null) {
  const clash = await prisma.trip.findFirst({
    where: { companyId, shipmentNumber, deletedAt: null, ...(exceptTripId ? { id: { not: exceptTripId } } : {}) },
    select: { id: true, number: true, status: true },
  });
  if (clash) throw ApiError.conflict(`Shipment number ${shipmentNumber} is already used by another shipment`);
}
