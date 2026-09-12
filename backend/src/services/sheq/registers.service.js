import prisma from '../../config/prisma.js';

// Expiry status for any dated register item (§27/§28/§26). Pure + tested.
// VALID, EXPIRING (within `warnDays`), EXPIRED, or NONE when no date.
export function expiryStatus(date, now = new Date(), warnDays = 30) {
  if (!date) return 'NONE';
  const d = new Date(date);
  const days = Math.floor((d.getTime() - now.getTime()) / 864e5);
  if (days < 0) return 'EXPIRED';
  if (days <= warnDays) return 'EXPIRING';
  return 'VALID';
}

export async function nextAuditNumber() {
  const year = new Date().getFullYear();
  const like = `AUD-${year}-`;
  const last = await prisma.sheqAudit.findFirst({ where: { auditNumber: { startsWith: like } }, orderBy: { auditNumber: 'desc' }, select: { auditNumber: true } });
  const n = last?.auditNumber ? (parseInt(last.auditNumber.split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(6, '0')}`;
}

export async function nextDocumentNumber() {
  const year = new Date().getFullYear();
  const like = `DOC-${year}-`;
  const last = await prisma.controlledDocument.findFirst({ where: { documentNumber: { startsWith: like } }, orderBy: { documentNumber: 'desc' }, select: { documentNumber: true } });
  const n = last?.documentNumber ? (parseInt(last.documentNumber.split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(6, '0')}`;
}

// Audit findings that count as nonconformities (for audit KPIs).
export function isNonconformity(classification) {
  return classification === 'MAJOR_NONCONFORMITY' || classification === 'MINOR_NONCONFORMITY';
}

export default { expiryStatus, nextAuditNumber, nextDocumentNumber, isNonconformity };
