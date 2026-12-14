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
 *   payroll    locked payroll not yet paid, by due month: net salaries (on the
 *              period's pay date) and statutory amounts owed to TRA, NSSF, WCF,
 *              HESLB and the health fund (on their remittance due dates).
 *              Company totals only, never per employee. Payroll is not raised
 *              as payment requests, so nothing here is also in committed.
 */
import prisma from '../../config/prisma.js';

const monthOf = (d) => new Date(d).toISOString().slice(0, 7);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Locked payroll whose net pay may still be owed (reversed, cancelled and fully paid runs are not). */
export const UNPAID_PAYROLL_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID', 'STATUTORY_REMITTANCE_PENDING'];
const NET_PAY_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID'];

/**
 * Group unpaid payroll into months (pure).
 * items: { kind: 'NET_PAY' | <statutory type>, amount, currency, dueDate }
 * Due after the window: left out. Overdue or undated: this month.
 */
export function payrollMonths(items, { now, until }) {
  const months = new Map();
  for (const it of items) {
    const amount = round2(it.amount);
    if (!(amount > 0)) continue;
    if (it.dueDate && new Date(it.dueDate) > until) continue;
    const m = monthOf(it.dueDate && new Date(it.dueDate) > now ? it.dueDate : now);
    const row = months.get(m) || { month: m, netPay: {}, statutory: {}, byType: {}, total: {} };
    const ccy = it.currency || 'TZS';
    if (it.kind === 'NET_PAY') row.netPay[ccy] = round2((row.netPay[ccy] || 0) + amount);
    else {
      row.statutory[ccy] = round2((row.statutory[ccy] || 0) + amount);
      row.byType[it.kind] = round2((row.byType[it.kind] || 0) + amount);
    }
    row.total[ccy] = round2((row.total[ccy] || 0) + amount);
    months.set(m, row);
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Unpaid net pay and statutory liabilities of locked payroll, as forecast items. */
export async function payrollItems(companyWhere) {
  const runs = await prisma.payrollRun.findMany({
    where: { ...companyWhere, status: { in: UNPAID_PAYROLL_RUN } },
    select: { id: true, periodId: true, status: true, totalNet: true, currency: true },
  }).catch(() => []);
  if (!runs.length) return [];
  const ids = runs.map((r) => r.id);
  const [periods, paidBatches, liabilities] = await Promise.all([
    prisma.payrollPeriod.findMany({ where: { id: { in: [...new Set(runs.map((r) => r.periodId))] } }, select: { id: true, payDate: true, endDate: true } }),
    prisma.payrollPaymentBatch.findMany({ where: { payrollRunId: { in: ids }, status: 'PAID' }, select: { payrollRunId: true, totalAmount: true } }),
    prisma.payrollLiability.findMany({ where: { payrollRunId: { in: ids }, status: { in: ['PENDING', 'FILED'] } }, select: { type: true, amount: true, currency: true, dueDate: true } }),
  ]);
  const period = new Map(periods.map((p) => [p.id, p]));
  const paid = new Map();
  for (const b of paidBatches) paid.set(b.payrollRunId, (paid.get(b.payrollRunId) || 0) + Number(b.totalAmount));
  const items = [];
  for (const r of runs) {
    if (!NET_PAY_RUN.includes(r.status)) continue;
    const owed = Number(r.totalNet) - (paid.get(r.id) || 0);
    const p = period.get(r.periodId);
    if (owed > 0.005) items.push({ kind: 'NET_PAY', amount: owed, currency: r.currency || 'TZS', dueDate: p?.payDate || p?.endDate || null });
  }
  for (const l of liabilities) items.push({ kind: l.type, amount: Number(l.amount), currency: l.currency || 'TZS', dueDate: l.dueDate });
  return items;
}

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
  const payroll = payrollMonths(await payrollItems(companyWhere), { now, until });
  return {
    days, rows, payroll,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    committed: [...committed.values()].sort((a, b) => a.month.localeCompare(b.month)),
  };
}
