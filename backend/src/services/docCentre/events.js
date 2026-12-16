/*
 * The signing record of a document: every step (created, submitted, viewed,
 * signed, stamped, returned, completed…) is one SignEvent whose hash covers
 * the previous event's hash. Changing or removing any past event breaks the
 * chain, which verifyChain() reports.
 */
import crypto from 'crypto';
import { clientIp } from '../attendance/clockGuard.service.js';

// JSON with object keys sorted: the database (jsonb) does not keep key order.
export const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : JSON.stringify(v ?? null));

const digest = (prevHash, e) => crypto.createHash('sha256').update(canonical([
  prevHash || '', e.documentId, new Date(e.at).toISOString(), e.userId || '', e.action, e.detail ?? null,
])).digest('hex');

/** Adds an event after the record's latest one (SignEvent, or CorrespondenceEvent with table 'correspondenceEvent'). Call inside the transaction that holds the record's lock. */
export async function addEvent(db, documentId, { userId = null, action, detail = null, at = new Date() }, table = 'signEvent') {
  const last = await db[table].findFirst({ where: { documentId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { hash: true } });
  const prevHash = last?.hash || null;
  const clean = detail == null ? null : JSON.parse(JSON.stringify(detail));
  const hash = digest(prevHash, { documentId, at, userId, action, detail: clean });
  return db[table].create({ data: { documentId, at, userId, action, detail: clean ?? undefined, prevHash, hash } });
}

/** True when the events, oldest first, form an unbroken chain. */
export function verifyChain(events) {
  let prev = null;
  for (const e of events) {
    if ((e.prevHash || null) !== prev) return false;
    if (digest(prev, e) !== e.hash) return false;
    prev = e.hash;
  }
  return true;
}

/** Where a request came from, for the record. */
export const origin = (req) => ({
  ip: (req?.headers ? clientIp(req) : null) || req?.ip || null,
  device: String(req?.get?.('user-agent') || '').slice(0, 160) || null,
});
