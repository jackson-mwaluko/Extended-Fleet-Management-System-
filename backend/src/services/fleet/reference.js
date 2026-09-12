import crypto from 'crypto';
import prisma from '../../config/prisma.js';

// Sequential human-readable references; DB unique columns make races fail-safe.
async function nextSeq(model, field, prefix) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-`;
  const last = await prisma[model].findFirst({ where: { [field]: { startsWith: like } }, orderBy: { [field]: 'desc' }, select: { [field]: true } });
  let n = 1;
  if (last?.[field]) n = (parseInt(String(last[field]).split('-').pop(), 10) || 0) + 1;
  return `${like}${String(n).padStart(6, '0')}`;
}

export const nextTripNumber = () => nextSeq('trip', 'number', 'TRIP');
export const nextEmergencyRef = () => nextSeq('emergencyReport', 'reference', 'EMG');

// Opaque, non-predictable QR token. Carries no data; the public page resolves
// everything from the DB. 32 url-safe bytes → ~43 chars.
export function newQrToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export default { nextTripNumber, nextEmergencyRef, newQrToken };
