/*
 * Finance's view ahead: what renewals are coming and what they will cost,
 * for the budget and cash-flow plan.
 *
 *   upcoming   current compliance documents expiring in the window, by month,
 *              each priced at what the same document type cost the company
 *              over the last year (paid renewal requests), or at the amount
 *              already requested for it
 *   committed  approved payment requests not yet fully paid, by due month,
 *              inside the same window (overdue or undated ones count now)
 */
import prisma from '../../config/prisma.js';

const monthOf = (d) => new Date(d).toISOString().slice(0, 7);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Average paid amount per (company, document type, currency) from paid renewal requests (pure). */
export function averageCosts(paid, docsById) {
  const acc = new Map();
  for (const r of paid) {
    const doc = docsById.get(r.sourceRecordId);
    if (!doc) continue;
    const k = `${r.companyId}|${doc.typeCode || doc.kind}|${r.currency}`;
    const a = acc.get(k) || { sum: 0, n: 0 };
    a.sum += Number(r.totalAmount); a.n += 1;
    acc.set(k, a);
  }
  return new Map([...acc.entries()].map(([k, a]) => [k, round2(a.sum / a.n)]));
}

export async function renewalForecast(companyWhere, { days = 120, now = new Date() } = {}) {
  const until = new Date(now.getTime() + days * 864e5);
  const docs = await prisma.complianceDocument.findMany({
    where: { ...companyWhere, isCurrent: true, expiryDate: { not: null, lte: until } },
    select: { id: true, companyId: true, ownerType: true, vehicleId: true, trailerId: true, driverId: true, typeCode: true, kind: true, number: true, expiryDate: true },
    orderBy: { expiryDate: 'asc' }, take: 2000,
  });
  const yearAgo = new Date(now.getTime() - 365 * 864e5);
  const paid = await prisma.paymentRequest.findMany({ where: { ...companyWhere, sourceRecordType: 'COMPLIANCE_DOCUMENT', status: 'PAID', createdAt: { gte: yearAgo }, deletedAt: null }, select: { companyId: true, sourceRecordId: true, totalAmount: true, currency: true } });
  const paidDocs = paid.length ? await prisma.complianceDocument.findMany({ where: { id: { in: [...new Set(paid.map((p) => p.sourceRecordId).filter(Boolean))] } }, select: { id: true, typeCode: true, kind: true } }) : [];
  const avg = averageCosts(paid, new Map(paidDocs.map((d) => [d.id, d])));
  const open = docs.length ? await prisma.paymentRequest.findMany({ where: { sourceRecordType: 'COMPLIANCE_DOCUMENT', sourceRecordId: { in: docs.map((d) => d.id) }, status: { notIn: ['REJECTED', 'CANCELLED'] }, deletedAt: null }, select: { sourceRecordId: true, totalAmount: true, currency: true, status: true, number: true } }) : [];
  const requested = new Map();
  for (const r of open) requested.set(r.sourceRecordId, [...(requested.get(r.sourceRecordId) || []), r]);
  const [vehicles, trailers, drivers] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: docs.map((d) => d.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    prisma.trailer.findMany({ where: { id: { in: docs.map((d) => d.trailerId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }).catch(() => []),
    prisma.driverProfile.findMany({ where: { id: { in: docs.map((d) => d.driverId).filter(Boolean) } }, select: { id: true, operationalName: true, licenceName: true } }),
  ]);
  const owner = new Map([...vehicles.map((v) => [v.id, v.registrationNumber]), ...trailers.map((t) => [t.id, t.registrationNumber]), ...drivers.map((d) => [d.id, d.operationalName || d.licenceName])]);
  const rows = docs.map((d) => {
    const reqs = requested.get(d.id) || [];
    const ccy = reqs[0]?.currency || 'TZS';
    const estimate = reqs.length ? round2(reqs.reduce((s, r) => s + Number(r.totalAmount), 0)) : avg.get(`${d.companyId}|${d.typeCode || d.kind}|${ccy}`) ?? null;
    return {
      documentId: d.id, companyId: d.companyId, owner: owner.get(d.vehicleId || d.trailerId || d.driverId) || null, ownerType: d.ownerType,
      typeCode: d.typeCode || d.kind, number: d.number, expiryDate: d.expiryDate, expired: new Date(d.expiryDate) < now,
      month: new Date(d.expiryDate) < now ? monthOf(now) : monthOf(d.expiryDate), currency: ccy,
      estimate, basis: reqs.length ? 'REQUESTED' : estimate == null ? 'NO_HISTORY' : 'AVERAGE', requests: reqs.map((r) => ({ number: r.number, status: r.status })),
    };
  });
  const months = new Map();
  for (const r of rows) {
    const m = months.get(r.month) || { month: r.month, documents: 0, estimated: {}, unpriced: 0 };
    m.documents += 1;
    if (r.estimate == null) m.unpriced += 1; else m.estimated[r.currency] = round2((m.estimated[r.currency] || 0) + r.estimate);
    months.set(r.month, m);
  }
  const committedRows = await prisma.paymentRequest.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'] }, deletedAt: null }, select: { dueDate: true, createdAt: true, outstandingAmount: true, currency: true } });
  const committed = new Map();
  for (const r of committedRows) {
    // Beyond the window it is not part of this forecast.
    if (r.dueDate && new Date(r.dueDate) > until) continue;
    const m = monthOf(r.dueDate && new Date(r.dueDate) > now ? r.dueDate : now);
    const c = committed.get(m) || { month: m, outstanding: {}, requests: 0 };
    c.requests = (c.requests || 0) + 1;
    c.outstanding[r.currency] = round2((c.outstanding[r.currency] || 0) + Number(r.outstandingAmount));
    committed.set(m, c);
  }
  return {
    days, rows,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    committed: [...committed.values()].sort((a, b) => a.month.localeCompare(b.month)),
  };
}
