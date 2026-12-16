/*
 * Treasury phase 4: reports for a period (the companies Treasury runs that
 * the user can see).
 *
 *   payments     what was paid, by currency, by kind of payable, by
 *                department, by paying account; the largest beneficiaries;
 *                lines the bank refused
 *   turnaround   from prepared to released, and from released to paid
 *                (completed payments); releases made by an emergency approver
 *   transfers    completed, by kind and currency
 *   borrowing    drawdowns, principal and interest repaid, charges
 *   cash         each account's opening, money in, money out and closing
 *   paymentsCsv  every paid line, for a spreadsheet
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canViewTreasury } from './access.js';
import { treasuryCompanies } from './treasury.service.js';

const DAY = 864e5;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const bump = (map, key, currency, amount) => {
  const k = `${key}|${currency}`;
  const r = map.get(k) || { key, currency, count: 0, amount: 0 };
  r.count += 1;
  r.amount = round2(r.amount + Number(amount || 0));
  map.set(k, r);
};
const sorted = (map) => [...map.values()].sort((a, b) => b.amount - a.amount);
const avg = (xs) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

/** The period asked for (default: this month so far). */
export function periodOf({ from, to } = {}, now = new Date()) {
  const start = from ? new Date(from) : new Date(now.getFullYear(), now.getMonth(), 1);
  const end = to ? new Date(to) : now;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw ApiError.badRequest('Enter the dates as YYYY-MM-DD.');
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  if (end < start) throw ApiError.badRequest('The end comes before the start.');
  if (end - start > 370 * DAY) throw ApiError.badRequest('Choose a period of at most a year.');
  return { from: start, to: end };
}

async function scope(user, actingCompanyId) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  return treasuryCompanies(user, actingCompanyId);
}

async function paidLines(ids, range) {
  return prisma.paymentBatchItem.findMany({
    where: {
      companyId: { in: ids }, paidAt: { gte: range.from, lte: range.to },
      OR: [{ status: 'PAID' }, { status: 'REVERSED', reversedAt: { gt: range.to } }],
    },
    include: { batch: { select: { id: true, number: true, bankAccountId: true, method: true } } },
    orderBy: { paidAt: 'asc' },
  });
}

export async function report(user, { actingCompanyId = null, from, to } = {}) {
  const range = periodOf({ from, to });
  const companies = await scope(user, actingCompanyId);
  const ids = companies.map((c) => c.id);
  const empty = { period: { from: range.from, to: range.to }, companies, payments: { totals: [], bySource: [], byDepartment: [], byAccount: [], beneficiaries: [], failed: [] }, turnaround: {}, transfers: [], borrowing: [], cash: [] };
  if (!ids.length) return empty;
  const within = { gte: range.from, lte: range.to };
  const [lines, failed, batches, xfers, moves, accounts] = await Promise.all([
    paidLines(ids, range),
    prisma.paymentBatchItem.findMany({ where: { companyId: { in: ids }, status: 'FAILED', updatedAt: within }, include: { batch: { select: { number: true } } }, take: 200 }),
    prisma.paymentBatch.findMany({ where: { companyId: { in: ids }, status: 'COMPLETED', completedAt: within } }),
    prisma.treasuryTransfer.findMany({ where: { status: 'COMPLETED', valueDate: within, OR: [{ fromCompanyId: { in: ids } }, { toCompanyId: { in: ids } }] } }).catch(() => []),
    prisma.treasuryFacilityMovement.findMany({ where: { companyId: { in: ids }, date: within } }).catch(() => []),
    prisma.finAccount.findMany({ where: { companyId: { in: ids } }, orderBy: [{ companyId: 'asc' }, { name: 'asc' }] }),
  ]);
  const accName = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));

  const totals = new Map(); const bySource = new Map(); const byDept = new Map(); const byAccount = new Map(); const byPayee = new Map();
  for (const l of lines) {
    bump(totals, 'ALL', l.currency, l.amount);
    bump(bySource, l.sourceType, l.currency, l.amount);
    bump(byDept, l.department || 'GENERAL', l.currency, l.amount);
    bump(byAccount, l.batch?.bankAccountId || 'NONE', l.currency, l.amount);
    bump(byPayee, (l.beneficiaryName || 'Unnamed').trim(), l.currency, l.amount);
  }

  const hours = (a, b) => (a && b ? (new Date(b) - new Date(a)) / 3600000 : null);
  const toRelease = batches.map((b) => hours(b.releaseSubmittedAt, b.approvedAt)).filter((x) => x != null && x >= 0);
  const toPay = batches.map((b) => hours(b.approvedAt, b.completedAt)).filter((x) => x != null && x >= 0);
  const endToEnd = batches.map((b) => hours(b.createdAt, b.completedAt)).filter((x) => x != null && x >= 0);
  const emergency = batches.filter((b) => (Array.isArray(b.releaseApprovals) ? b.releaseApprovals : []).some((a) => a.emergency)).length;

  const tmap = new Map();
  for (const t of xfers) bump(tmap, t.kind, t.currency, t.amount);
  const borrow = new Map();
  for (const m of moves) {
    const k = m.currency;
    const r = borrow.get(k) || { currency: k, drawn: 0, principalRepaid: 0, interest: 0, fees: 0 };
    if (m.kind === 'DRAWDOWN') r.drawn = round2(r.drawn + Number(m.principal));
    if (m.kind === 'REPAYMENT') r.principalRepaid = round2(r.principalRepaid + Number(m.principal));
    r.interest = round2(r.interest + Number(m.interest));
    r.fees = round2(r.fees + Number(m.fees));
    borrow.set(k, r);
  }

  // Each account: opening (everything before the period), in, out, closing.
  const accIds = accounts.map((a) => a.id);
  const [before, during] = accIds.length ? await Promise.all([
    prisma.finCashTransaction.groupBy({ by: ['accountId', 'direction'], where: { accountId: { in: accIds }, txnDate: { lt: range.from } }, _sum: { amount: true } }),
    prisma.finCashTransaction.groupBy({ by: ['accountId', 'direction'], where: { accountId: { in: accIds }, txnDate: within }, _sum: { amount: true } }),
  ]) : [[], []];
  const sum = (rows, id, dir) => Number(rows.find((r) => r.accountId === id && r.direction === dir)?._sum?.amount || 0);
  const cash = accounts.map((a) => {
    const opening = round2(Number(a.openingBalance || 0) + sum(before, a.id, 'IN') - sum(before, a.id, 'OUT'));
    const moneyIn = round2(sum(during, a.id, 'IN'));
    const moneyOut = round2(sum(during, a.id, 'OUT'));
    return { id: a.id, name: a.name, company: cname[a.companyId], currency: a.currency, isActive: a.isActive, opening, in: moneyIn, out: moneyOut, closing: round2(opening + moneyIn - moneyOut) };
  }).filter((a) => a.isActive || a.opening || a.in || a.out);

  return {
    period: { from: range.from, to: range.to },
    companies,
    payments: {
      count: lines.length,
      totals: sorted(totals).map(({ currency, count, amount }) => ({ currency, count, amount })),
      bySource: sorted(bySource),
      byDepartment: sorted(byDept),
      byAccount: sorted(byAccount).map((r) => ({ ...r, account: accName[r.key] || 'No account' })),
      beneficiaries: sorted(byPayee).slice(0, 10),
      failed: failed.map((f) => ({ id: f.id, number: f.batch?.number, sourceNumber: f.sourceNumber, beneficiary: f.beneficiaryName, amount: Number(f.amount), currency: f.currency, reason: f.failureReason, at: f.updatedAt })),
    },
    turnaround: {
      completed: batches.length, emergencyReleases: emergency,
      releaseHours: avg(toRelease), payHours: avg(toPay), endToEndHours: avg(endToEnd),
    },
    transfers: sorted(tmap),
    borrowing: [...borrow.values()],
    cash,
  };
}

/** Every paid line in the period as CSV. */
export async function paymentsCsv(user, { actingCompanyId = null, from, to } = {}) {
  const range = periodOf({ from, to });
  const companies = await scope(user, actingCompanyId);
  const lines = companies.length ? await paidLines(companies.map((c) => c.id), range) : [];
  const accounts = await prisma.finAccount.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.batch?.bankAccountId).filter(Boolean))] } }, select: { id: true, name: true } });
  const acc = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['Paid on', 'Company', 'Payment', 'Kind', 'Department', 'Source number', 'Beneficiary', 'Bank', 'Account number', 'Amount', 'Currency', 'Paid from', 'Method', 'Bank reference', 'Description']];
  for (const l of lines) {
    rows.push([new Date(l.paidAt).toISOString().slice(0, 10), cname[l.companyId], l.batch?.number, l.sourceType, l.department, l.sourceNumber, l.beneficiaryName, l.bankName, l.accountNumber, Number(l.amount).toFixed(2), l.currency, acc[l.batch?.bankAccountId] || '', l.batch?.method, l.reference, l.description]);
  }
  const ymd = (d) => d.toISOString().slice(0, 10);
  return { csv: rows.map((r) => r.map(q).join(',')).join('\r\n'), name: `treasury-payments-${ymd(range.from)}-to-${ymd(range.to)}.csv` };
}
