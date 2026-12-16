/*
 * Treasury report centre: detailed, filterable reports, on screen or as PDF
 * and Excel.
 *
 *   payments   every Treasury payment line: who it paid, how much, why, who
 *              asked for it, who prepared and released it, and where it is
 *              (awaiting Treasury, prepared, awaiting release, released,
 *              processing, paid, failed, reversed, cancelled, returned).
 *              "Awaiting Treasury" is the queue as it stands today.
 *   requests   every payment request: requester, reason, beneficiaries,
 *              amount, paid and outstanding, and where it is (pending
 *              approval, approved, paid, rejected, returned, cancelled...),
 *              with who decided last and why.
 *   Either one can be grouped (by day, week, month, company, status, kind,
 *   department, beneficiary, requester, account, method or currency): the
 *   summary.
 *
 * Filters: a period (preset or from/to) and the date it applies to,
 * companies, statuses (or the pending / completed / rejected groups), kinds,
 * departments, currencies, methods, paying account, requester, amount range
 * and free-text search.
 */
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canViewTreasury } from './access.js';
import { treasuryCompanies, queue as treasuryQueue } from './treasury.service.js';
import { SOURCES } from './sources.js';
import { letterheadFor, render } from './documents.service.js';
import { REQUEST_TYPES } from '../payments/requestLines.js';

const DAY = 864e5;
const MAX_ROWS = 10000;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((s) => String(s).trim()).filter(Boolean);
const norm = (s) => String(s ?? '').toLowerCase();
const nameOf = (u) => (u ? [u.firstName, u.middleName, u.lastName].filter(Boolean).join(' ') || u.email || null : null);
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// The local calendar day (not UTC, which is a day early before 03:00 in East Africa).
const ymd = (d) => { if (!d) return ''; const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const dayLabel = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

export const DEPARTMENT_LABEL = { COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', ICT: 'ICT', WORKSHOP: 'Workshop', PROCUREMENT: 'Procurement', FINANCE: 'Finance', HR: 'HR & Payroll', OPERATIONS: 'Operations', ADMINISTRATION: 'Administration', TREASURY: 'Treasury', GENERAL: 'General', FLEET: 'Fleet', SALES: 'Sales' };
export const METHOD_LABEL = { BANK_TRANSFER: 'Bank transfer', MOBILE_MONEY: 'Mobile money', CHEQUE: 'Cheque', CASH: 'Cash', INTERNAL_TRANSFER: 'Internal transfer', INTERNATIONAL_TRANSFER: 'International transfer', CORPORATE_CARD: 'Corporate card', OTHER: 'Other' };

/* ── Statuses ─────────────────────────────────────────────────────────── */

export const PAYMENT_STAGES = {
  AWAITING_TREASURY: { label: 'Awaiting Treasury', group: 'pending' },
  PREPARED: { label: 'Prepared', group: 'pending' },
  RETURNED: { label: 'Returned for changes', group: 'rejected' },
  AWAITING_RELEASE: { label: 'Awaiting release', group: 'pending' },
  RELEASED: { label: 'Released', group: 'pending' },
  PROCESSING: { label: 'Processing', group: 'pending' },
  PAID: { label: 'Paid', group: 'completed' },
  FAILED: { label: 'Failed at the bank', group: 'rejected' },
  REVERSED: { label: 'Reversed', group: 'rejected' },
  CANCELLED: { label: 'Cancelled', group: 'rejected' },
};
export const REQUEST_STAGES = {
  DRAFT: { label: 'Draft', group: 'pending', statuses: ['DRAFT'] },
  PENDING_APPROVAL: { label: 'Pending approval', group: 'pending', statuses: ['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL'] },
  RETURNED: { label: 'Returned', group: 'rejected', statuses: ['RETURNED', 'RETURNED_BY_FINANCE', 'RETURNED_BY_GM', 'RETURNED_BY_FINAL_APPROVER'] },
  APPROVED: { label: 'Approved, awaiting payment', group: 'pending', statuses: ['APPROVED', 'SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT', 'PROCESSING_PAYMENT'] },
  PARTIALLY_PAID: { label: 'Partially paid', group: 'pending', statuses: ['PARTIALLY_PAID'] },
  PAID: { label: 'Paid', group: 'completed', statuses: ['PAID', 'CLOSED'] },
  FAILED: { label: 'Payment failed', group: 'rejected', statuses: ['PAYMENT_FAILED'] },
  REJECTED: { label: 'Rejected', group: 'rejected', statuses: ['REJECTED'] },
  CANCELLED: { label: 'Cancelled', group: 'rejected', statuses: ['CANCELLED'] },
  REVERSED: { label: 'Reversed', group: 'rejected', statuses: ['REVERSAL_REQUESTED', 'REVERSED'] },
};
const REQUEST_STAGE_OF = Object.fromEntries(Object.entries(REQUEST_STAGES).flatMap(([k, v]) => v.statuses.map((s) => [s, k])));
export const STATUS_GROUPS = { pending: 'Pending', completed: 'Completed', rejected: 'Rejected, failed or cancelled' };

/** The stages a status filter means ('pending' etc. expand to their stages). */
function wantedStages(stages, status) {
  const asked = list(status);
  if (!asked.length) return null;
  return new Set(asked.flatMap((s) => (STATUS_GROUPS[s] ? Object.keys(stages).filter((k) => stages[k].group === s) : stages[s] ? [s] : [])));
}

export function paymentStage(item) {
  const b = item.batch || {};
  if (item.status === 'PAID') return 'PAID';
  if (item.status === 'REVERSED') return 'REVERSED';
  if (item.status === 'FAILED') return 'FAILED';
  if (item.status === 'REMOVED' || b.status === 'CANCELLED') return 'CANCELLED';
  if (item.status === 'PROCESSING' || b.status === 'SUBMITTED') return 'PROCESSING';
  if (b.status === 'DRAFT') return b.returnedReason ? 'RETURNED' : 'PREPARED';
  if (b.status === 'PENDING_APPROVAL') return 'AWAITING_RELEASE';
  if (['APPROVED', 'FILE_GENERATED'].includes(b.status)) return 'RELEASED';
  return 'PROCESSING';
}

/* ── Period ───────────────────────────────────────────────────────────── */

export const PERIODS = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This week', last_week: 'Last week', this_month: 'This month', last_month: 'Last month',
  this_quarter: 'This quarter', last_quarter: 'Last quarter', this_year: 'This year', last_year: 'Last year', custom: 'Custom dates',
};

/** The period asked for: a preset, or from/to (YYYY-MM-DD). Default: this month so far. */
export function periodFor({ period, from, to } = {}, now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth(); const d = now.getDate();
  const wd = (now.getDay() + 6) % 7; // days since Monday
  const D = (yy, mm, dd) => new Date(yy, mm, dd);
  const presets = {
    today: [D(y, m, d), D(y, m, d)],
    yesterday: [D(y, m, d - 1), D(y, m, d - 1)],
    this_week: [D(y, m, d - wd), D(y, m, d)],
    last_week: [D(y, m, d - wd - 7), D(y, m, d - wd - 1)],
    this_month: [D(y, m, 1), D(y, m, d)],
    last_month: [D(y, m - 1, 1), D(y, m, 0)],
    this_quarter: [D(y, m - (m % 3), 1), D(y, m, d)],
    last_quarter: [D(y, m - (m % 3) - 3, 1), D(y, m - (m % 3), 0)],
    this_year: [D(y, 0, 1), D(y, m, d)],
    last_year: [D(y - 1, 0, 1), D(y - 1, 11, 31)],
  };
  const key = presets[period] ? period : (from || to ? 'custom' : 'this_month');
  let [start, end] = presets[key] || [from ? new Date(from) : D(y, m, 1), to ? new Date(to) : D(y, m, d)];
  start = new Date(start); end = new Date(end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw ApiError.badRequest('Enter the dates as YYYY-MM-DD.');
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  if (end < start) throw ApiError.badRequest('The end comes before the start.');
  if (end - start > 2 * 366 * DAY) throw ApiError.badRequest('Choose a period of at most two years.');
  return { key, label: PERIODS[key], from: start, to: end };
}

/* ── Filters ──────────────────────────────────────────────────────────── */

export function filtersOf(query = {}) {
  const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  return {
    report: query.report === 'requests' ? 'requests' : 'payments',
    period: periodFor(query),
    dateBy: String(query.dateBy || ''),
    companyIds: list(query.companyId),
    status: query.status || '',
    kinds: list(query.kind),
    departments: list(query.department),
    currencies: list(query.currency).map((c) => c.toUpperCase()),
    methods: list(query.method),
    accountIds: list(query.accountId),
    requester: String(query.requester || '').trim(),
    q: String(query.q || '').trim(),
    minAmount: num(query.minAmount),
    maxAmount: num(query.maxAmount),
    groupBy: String(query.groupBy || ''),
    sort: String(query.sort || 'date_desc'),
    page: Math.max(1, parseInt(query.page, 10) || 1),
    pageSize: Math.min(200, Math.max(10, parseInt(query.pageSize, 10) || 25)),
  };
}

async function companiesFor(user, actingCompanyId, wanted) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const all = await treasuryCompanies(user, actingCompanyId);
  return wanted.length ? all.filter((c) => wanted.includes(c.id)) : all;
}

/* ── Who asked for each payment ───────────────────────────────────────── */

const byId = async (model, ids, select) => (ids.length ? prisma[model].findMany({ where: { id: { in: ids } }, select }).catch(() => []) : []);

/** sourceType:sourceId → the name of whoever asked for it. */
async function requestersFor(rows) {
  const ids = (type) => [...new Set(rows.filter((r) => r.kind === type && r.sourceId).map((r) => r.sourceId))];
  const [reqs, reqLines, bills, payrollBatches, liabilities, advances, loans, tripExpenses, earnings, expenses, funds] = await Promise.all([
    byId('paymentRequest', ids('PAYMENT_REQUEST'), { id: true, requesterId: true, createdById: true }),
    byId('paymentRequestLine', ids('PAYMENT_REQUEST_LINE'), { id: true, request: { select: { requesterId: true, createdById: true } } }),
    byId('finSupplierBill', ids('SUPPLIER_BILL'), { id: true, createdById: true }),
    byId('payrollPaymentBatch', ids('PAYROLL_NET_PAY'), { id: true, createdById: true }),
    byId('payrollLiability', ids('PAYROLL_STATUTORY'), { id: true, payrollRunId: true }),
    byId('salaryAdvanceRequest', ids('SALARY_ADVANCE'), { id: true, employeeId: true }),
    byId('employeeLoan', ids('STAFF_LOAN'), { id: true, employeeId: true }),
    byId('tripExpense', ids('TRIP_EXPENSE'), { id: true, createdById: true }),
    byId('fleetEarning', ids('DRIVER_EARNING'), { id: true, createdById: true }),
    byId('finExpense', ids('FINANCE_EXPENSE'), { id: true, createdById: true }),
    byId('pettyCashFund', ids('PETTY_CASH_TOPUP'), { id: true, custodianId: true }),
  ]);
  const runs = await byId('payrollRun', [...new Set(liabilities.map((l) => l.payrollRunId).filter(Boolean))], { id: true, preparedById: true, createdById: true });
  const runBy = Object.fromEntries(runs.map((r) => [r.id, r.preparedById || r.createdById]));
  const userOf = new Map(); const employeeOf = new Map();
  const put = (type, list2, pick) => list2.forEach((x) => userOf.set(`${type}:${x.id}`, pick(x)));
  put('PAYMENT_REQUEST', reqs, (x) => x.requesterId || x.createdById);
  put('PAYMENT_REQUEST_LINE', reqLines, (x) => x.request?.requesterId || x.request?.createdById);
  put('SUPPLIER_BILL', bills, (x) => x.createdById);
  put('PAYROLL_NET_PAY', payrollBatches, (x) => x.createdById);
  put('PAYROLL_STATUTORY', liabilities, (x) => runBy[x.payrollRunId]);
  put('TRIP_EXPENSE', tripExpenses, (x) => x.createdById);
  put('DRIVER_EARNING', earnings, (x) => x.createdById);
  put('FINANCE_EXPENSE', expenses, (x) => x.createdById);
  put('PETTY_CASH_TOPUP', funds, (x) => x.custodianId);
  advances.forEach((x) => employeeOf.set(`SALARY_ADVANCE:${x.id}`, x.employeeId));
  loans.forEach((x) => employeeOf.set(`STAFF_LOAN:${x.id}`, x.employeeId));
  const [users, employees] = await Promise.all([
    byId('user', [...new Set([...userOf.values()].filter(Boolean))], { id: true, firstName: true, lastName: true, email: true }),
    byId('employee', [...new Set([...employeeOf.values()].filter(Boolean))], { id: true, firstName: true, middleName: true, lastName: true }),
  ]);
  const uName = Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
  const eName = Object.fromEntries(employees.map((e) => [e.id, nameOf(e)]));
  const out = new Map();
  for (const [k, v] of userOf) out.set(k, uName[v] || null);
  for (const [k, v] of employeeOf) out.set(k, eName[v] || null);
  return out;
}

/* ── Payments ─────────────────────────────────────────────────────────── */

async function paymentRows(user, f, actingCompanyId) {
  const companies = await companiesFor(user, actingCompanyId, f.companyIds);
  const ids = companies.map((c) => c.id);
  if (!ids.length) return { companies, rows: [] };
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const within = { gte: f.period.from, lte: f.period.to };
  const dateBy = ['prepared', 'paid', 'due'].includes(f.dateBy) ? f.dateBy : 'activity';
  const when = {
    activity: { OR: [{ createdAt: within }, { paidAt: within }, { updatedAt: within }] },
    prepared: { createdAt: within },
    paid: { paidAt: within },
    due: { dueDate: within },
  }[dateBy];
  const stages = wantedStages(PAYMENT_STAGES, f.status);
  const items = await prisma.paymentBatchItem.findMany({
    where: { companyId: { in: ids }, ...when },
    include: { batch: { select: { id: true, number: true, status: true, method: true, bankAccountId: true, createdById: true, createdAt: true, approvedAt: true, releaseApprovals: true, returnedReason: true, cancelReason: true, cancelledAt: true, completedAt: true } } },
    orderBy: { createdAt: 'desc' }, take: MAX_ROWS,
  });
  const live = items.filter((i) => i.status !== 'REMOVED' || i.batch?.status === 'CANCELLED');
  const [accounts, preparers] = await Promise.all([
    byId('finAccount', [...new Set(live.map((i) => i.batch?.bankAccountId).filter(Boolean))], { id: true, name: true }),
    byId('user', [...new Set(live.map((i) => i.batch?.createdById).filter(Boolean))], { id: true, firstName: true, lastName: true, email: true }),
  ]);
  const acc = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const who = Object.fromEntries(preparers.map((u) => [u.id, nameOf(u)]));
  const rows = live.map((i) => {
    const b = i.batch || {};
    const stage = paymentStage(i);
    const releasers = (Array.isArray(b.releaseApprovals) ? b.releaseApprovals : []).map((a) => a?.by?.name).filter(Boolean);
    const note = stage === 'FAILED' ? i.failureReason : stage === 'REVERSED' ? i.reversalReason : stage === 'CANCELLED' ? b.cancelReason : stage === 'RETURNED' ? b.returnedReason : null;
    return {
      key: i.id, stage, companyId: i.companyId, company: cname[i.companyId],
      date: i.paidAt || (stage === 'CANCELLED' ? b.cancelledAt : null) || i.createdAt,
      payment: b.number, paymentId: b.id, kind: i.sourceType, sourceId: i.sourceId, number: i.sourceNumber,
      reason: i.description, department: i.department || 'GENERAL', beneficiary: i.beneficiaryName || i.cashRecipientName || null,
      bank: i.bankName, accountNumber: i.accountNumber, amount: round2(i.amount), currency: i.currency, method: b.method,
      accountId: b.bankAccountId || null, paidFrom: acc[b.bankAccountId] || null,
      preparedBy: who[b.createdById] || null, preparedAt: i.createdAt, releasedBy: releasers.join(', ') || null, releasedAt: b.approvedAt,
      paidAt: i.paidAt, dueDate: i.dueDate, reference: i.reference, note,
    };
  });

  // What is still in the queue: nothing has been prepared for it yet.
  if ((!stages || stages.has('AWAITING_TREASURY')) && ['activity', 'due'].includes(dateBy)) {
    const { rows: waiting } = await treasuryQueue(user, { actingCompanyId }).catch(() => ({ rows: [] }));
    for (const r of waiting) {
      if (!ids.includes(r.companyId) || r.instruction || !['AWAITING_TREASURY', 'PARTIALLY_PAID'].includes(r.status)) continue;
      if (dateBy === 'due' && !(r.dueDate && new Date(r.dueDate) >= f.period.from && new Date(r.dueDate) <= f.period.to)) continue;
      rows.push({
        key: `Q:${r.sourceType}:${r.sourceId}`, stage: 'AWAITING_TREASURY', companyId: r.companyId, company: cname[r.companyId], date: r.dueDate || null,
        payment: null, paymentId: null, kind: r.sourceType, sourceId: r.sourceId, number: r.number, reason: r.description, department: r.department || 'GENERAL',
        beneficiary: r.beneficiary, bank: r.bankName || null, accountNumber: r.accountNumber || r.mobileMoneyNumber || null, amount: round2(r.outstanding), currency: r.currency,
        method: r.paymentMethod || null, accountId: null, paidFrom: null, preparedBy: null, preparedAt: null, releasedBy: null, releasedAt: null, paidAt: null,
        dueDate: r.dueDate, reference: null, note: r.priority && r.priority !== 'NORMAL' ? r.priority.toLowerCase() : null,
      });
    }
  }
  const requesters = await requestersFor(rows);
  for (const r of rows) r.requestedBy = requesters.get(`${r.kind}:${r.sourceId}`) || (r.kind === 'FACILITY_REPAYMENT' ? 'Treasury' : null);
  return { companies, rows: rows.filter((r) => !stages || stages.has(r.stage)) };
}

/* ── Payment requests ─────────────────────────────────────────────────── */

async function requestRows(user, f, actingCompanyId) {
  const companies = await companiesFor(user, actingCompanyId, f.companyIds);
  const ids = companies.map((c) => c.id);
  if (!ids.length) return { companies, rows: [] };
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const within = { gte: f.period.from, lte: f.period.to };
  const dateBy = ['due', 'paid', 'updated'].includes(f.dateBy) ? f.dateBy : 'raised';
  const when = { raised: { createdAt: within }, due: { dueDate: within }, paid: { paymentDate: within }, updated: { updatedAt: within } }[dateBy];
  const stages = wantedStages(REQUEST_STAGES, f.status);
  const statuses = stages ? [...stages].flatMap((s) => REQUEST_STAGES[s].statuses) : null;
  const reqs = await prisma.paymentRequest.findMany({
    where: { companyId: { in: ids }, deletedAt: null, ...when, ...(statuses ? { status: { in: statuses } } : {}) },
    include: {
      lines: { select: { sequence: true, beneficiaryName: true, amount: true, status: true, paymentMethod: true, bankName: true, accountNumber: true, mobileNumber: true, purpose: true }, orderBy: { sequence: 'asc' } },
      approvals: { select: { stage: true, decision: true, decidedById: true, decidedAt: true, comment: true }, orderBy: { decidedAt: 'asc' } },
      beneficiary: { select: { name: true } },
      category: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' }, take: MAX_ROWS,
  });
  const userIds = new Set();
  for (const r of reqs) { [r.requesterId, r.createdById].forEach((x) => x && userIds.add(x)); r.approvals.forEach((a) => a.decidedById && userIds.add(a.decidedById)); }
  const users = await byId('user', [...userIds], { id: true, firstName: true, lastName: true, email: true });
  const uName = Object.fromEntries(users.map((u) => [u.id, nameOf(u)]));
  const rows = reqs.map((r) => {
    const meta = r.riskFlags && typeof r.riskFlags === 'object' && !Array.isArray(r.riskFlags) ? r.riskFlags : {};
    const decided = r.approvals.filter((a) => a.decidedAt && a.decision !== 'PENDING');
    const last = decided.at(-1);
    const stop = [...decided].reverse().find((a) => ['REJECTED', 'RETURNED'].includes(a.decision));
    const payees = r.lines.length ? [...new Set(r.lines.map((l) => l.beneficiaryName).filter(Boolean))] : [meta.payee || r.beneficiary?.name].filter(Boolean);
    return {
      key: r.id, id: r.id, stage: REQUEST_STAGE_OF[r.status] || 'PENDING_APPROVAL', rawStatus: r.status, companyId: r.companyId, company: cname[r.companyId],
      date: r.createdAt, number: r.number, kind: r.requestType || 'PAYMENT', category: r.category?.name || null, department: meta.department || 'GENERAL',
      requestedBy: uName[r.requesterId] || uName[r.createdById] || null, reason: r.description, justification: r.businessJustification || null,
      beneficiary: payees.length > 3 ? `${payees.slice(0, 3).join(', ')} +${payees.length - 3} more` : payees.join(', ') || null, beneficiaries: payees.length,
      amount: round2(r.totalAmount), paid: round2(r.paidAmount), outstanding: round2(r.outstandingAmount), currency: r.currency, method: r.paymentMethod,
      priority: meta.emergency ? 'EMERGENCY' : r.priority, dueDate: r.dueDate, paidAt: r.paymentDate, reference: r.paymentReference,
      decidedBy: last ? uName[last.decidedById] || null : null, decidedAt: last?.decidedAt || null,
      note: stop?.comment || null,
      lines: r.lines.map((l) => ({ ...l, amount: round2(l.amount) })),
    };
  });
  return { companies, rows };
}

/* ── Filtering, totals, groups ────────────────────────────────────────── */

const GROUPS = {
  day: { label: 'Day', of: (r) => (r.date ? ymd(r.date) : 'No date'), name: (k) => (k === 'No date' ? k : dayLabel(k)) },
  week: {
    label: 'Week',
    of: (r) => { if (!r.date) return 'No date'; const d = new Date(r.date); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); },
    name: (k) => (k === 'No date' ? k : `Week of ${dayLabel(k)}`),
  },
  month: { label: 'Month', of: (r) => (r.date ? ymd(r.date).slice(0, 7) : 'No date'), name: (k) => (k === 'No date' ? k : new Date(`${k}-15`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })) },
  company: { label: 'Company', of: (r) => r.company || 'Unknown' },
  status: { label: 'Status', of: (r) => r.stage },
  kind: { label: 'Kind', of: (r) => r.kind },
  department: { label: 'Department', of: (r) => r.department || 'GENERAL', name: (k) => DEPARTMENT_LABEL[k] || k },
  beneficiary: { label: 'Beneficiary', of: (r) => r.beneficiary || 'Not named' },
  requester: { label: 'Requested by', of: (r) => r.requestedBy || 'Not recorded' },
  account: { label: 'Paid from', of: (r) => r.paidFrom || 'Not yet chosen' },
  method: { label: 'Method', of: (r) => r.method || 'OTHER', name: (k) => METHOD_LABEL[k] || k },
  currency: { label: 'Currency', of: (r) => r.currency },
};
const kindLabel = (report, k) => (report === 'requests' ? REQUEST_TYPES[k]?.label || k : SOURCES[k]?.label || k);
const stageLabel = (report, k) => (report === 'requests' ? REQUEST_STAGES : PAYMENT_STAGES)[k]?.label || k;
const groupName = (report, by, k) => (by === 'status' ? stageLabel(report, k) : by === 'kind' ? kindLabel(report, k) : GROUPS[by]?.name ? GROUPS[by].name(k) : k);

function applyFilters(rows, f) {
  const q = norm(f.q); const who = norm(f.requester);
  return rows.filter((r) => (!f.kinds.length || f.kinds.includes(r.kind))
    && (!f.departments.length || f.departments.includes(r.department))
    && (!f.currencies.length || f.currencies.includes(r.currency))
    && (!f.methods.length || f.methods.includes(r.method))
    && (!f.accountIds.length || f.accountIds.includes(r.accountId))
    && (!who || norm(r.requestedBy).includes(who))
    && (f.minAmount == null || r.amount >= f.minAmount)
    && (f.maxAmount == null || r.amount <= f.maxAmount)
    && (!q || norm([r.number, r.payment, r.beneficiary, r.reason, r.justification, r.reference, r.accountNumber, r.bank, r.requestedBy, r.company, r.note,
      ...(r.lines || []).map((l) => `${l.beneficiaryName} ${l.accountNumber || ''} ${l.mobileNumber || ''}`)].filter(Boolean).join(' ')).includes(q)));
}

const SORTS = {
  date_desc: (a, b) => new Date(b.date || 0) - new Date(a.date || 0),
  date_asc: (a, b) => new Date(a.date || 0) - new Date(b.date || 0),
  amount_desc: (a, b) => b.amount - a.amount,
  amount_asc: (a, b) => a.amount - b.amount,
  beneficiary: (a, b) => String(a.beneficiary || '').localeCompare(String(b.beneficiary || '')),
};

function totalsOf(rows, report) {
  const by = new Map();
  for (const r of rows) {
    const t = by.get(r.currency) || { currency: r.currency, count: 0, amount: 0, completed: 0, pending: 0, rejected: 0 };
    t.count += 1;
    t.amount = round2(t.amount + r.amount);
    const group = (report === 'requests' ? REQUEST_STAGES : PAYMENT_STAGES)[r.stage]?.group;
    if (report === 'requests') {
      t.completed = round2(t.completed + (r.paid || 0));
      if (group === 'pending') t.pending = round2(t.pending + (r.outstanding || 0));
      if (group === 'rejected') t.rejected = round2(t.rejected + r.amount);
    } else if (group) t[group] = round2(t[group] + r.amount);
    by.set(r.currency, t);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

function groupRows(rows, by, report) {
  const spec = GROUPS[by];
  if (!spec) return [];
  const map = new Map();
  for (const r of rows) {
    const key = spec.of(r);
    const g = map.get(key) || { key, label: groupName(report, by, key), count: 0, amounts: {} };
    g.count += 1;
    g.amounts[r.currency] = round2((g.amounts[r.currency] || 0) + r.amount);
    map.set(key, g);
  }
  const out = [...map.values()].map((g) => ({ ...g, amounts: Object.entries(g.amounts).map(([currency, amount]) => ({ currency, amount })) }));
  const timeline = ['day', 'week', 'month'].includes(by);
  return out.sort((a, b) => (timeline ? String(b.key).localeCompare(String(a.key)) : (b.amounts[0]?.amount || 0) - (a.amounts[0]?.amount || 0)));
}

function byStage(rows, report) {
  const stages = report === 'requests' ? REQUEST_STAGES : PAYMENT_STAGES;
  return Object.entries(stages).map(([key, s]) => {
    const mine = rows.filter((r) => r.stage === key);
    return { key, label: s.label, group: s.group, count: mine.length, amounts: totalsOf(mine, report).map(({ currency, amount }) => ({ currency, amount })) };
  }).filter((s) => s.count);
}

/** Everything a report needs, filtered (all rows, not a page). */
async function build(user, query, actingCompanyId) {
  const f = filtersOf(query);
  const { companies, rows: all } = f.report === 'requests' ? await requestRows(user, f, actingCompanyId) : await paymentRows(user, f, actingCompanyId);
  const rows = applyFilters(all, f).sort(SORTS[f.sort] || SORTS.date_desc);
  return { f, companies, rows };
}

/** The report on screen: totals, statuses, groups and one page of rows. */
export async function centre(user, query = {}, { actingCompanyId = null } = {}) {
  const { f, companies, rows } = await build(user, query, actingCompanyId);
  const start = (f.page - 1) * f.pageSize;
  return {
    report: f.report,
    period: { key: f.period.key, label: f.period.label, from: f.period.from, to: f.period.to },
    companies,
    totals: totalsOf(rows, f.report),
    stages: byStage(rows, f.report),
    groupBy: GROUPS[f.groupBy] ? f.groupBy : null,
    groups: groupRows(rows, f.groupBy, f.report),
    total: rows.length,
    truncated: rows.length >= MAX_ROWS,
    page: f.page, pageSize: f.pageSize,
    rows: rows.slice(start, start + f.pageSize).map(({ lines, sourceId, ...r }) => ({ ...r, kindLabel: kindLabel(f.report, r.kind), stageLabel: stageLabel(f.report, r.stage), lines: lines?.length > 1 ? lines : undefined })),
  };
}

/** What the filters can choose from. */
export async function centreOptions(user, { actingCompanyId = null } = {}) {
  const companies = await companiesFor(user, actingCompanyId, []);
  const ids = companies.map((c) => c.id);
  const accounts = ids.length ? await prisma.finAccount.findMany({ where: { companyId: { in: ids } }, select: { id: true, name: true, currency: true, companyId: true, isActive: true }, orderBy: { name: 'asc' } }) : [];
  return {
    companies,
    periods: Object.entries(PERIODS).map(([key, label]) => ({ key, label })),
    groups: Object.entries(STATUS_GROUPS).map(([key, label]) => ({ key, label })),
    payments: {
      stages: Object.entries(PAYMENT_STAGES).map(([key, s]) => ({ key, ...s })),
      kinds: Object.entries(SOURCES).map(([key, s]) => ({ key, label: s.label })),
      dateBy: [{ key: 'activity', label: 'Any activity' }, { key: 'prepared', label: 'Date prepared' }, { key: 'paid', label: 'Date paid' }, { key: 'due', label: 'Due date' }],
    },
    requests: {
      stages: Object.entries(REQUEST_STAGES).map(([key, s]) => ({ key, label: s.label, group: s.group })),
      kinds: Object.entries(REQUEST_TYPES).map(([key, t]) => ({ key, label: t.label })),
      dateBy: [{ key: 'raised', label: 'Date raised' }, { key: 'updated', label: 'Last updated' }, { key: 'paid', label: 'Date paid' }, { key: 'due', label: 'Due date' }],
    },
    groupBy: Object.entries(GROUPS).map(([key, g]) => ({ key, label: g.label })),
    departments: Object.entries(DEPARTMENT_LABEL).map(([key, label]) => ({ key, label })),
    methods: Object.entries(METHOD_LABEL).map(([key, label]) => ({ key, label })),
    currencies: [...new Set(['TZS', 'USD', ...accounts.map((a) => a.currency)])],
    accounts: accounts.filter((a) => a.isActive).map(({ id, name, currency, companyId }) => ({ id, name, currency, companyId })),
  };
}

/* ── Exports ──────────────────────────────────────────────────────────── */

const TITLE = { payments: 'Treasury payments report', requests: 'Payment requests report' };

/** The filters in words, for the top of an export. */
function describe(f, companies, opts) {
  const pick = (keys, all) => keys.map((k) => all.find((x) => x.key === k || x.id === k)?.label || all.find((x) => x.id === k)?.name || k).join(', ');
  const side = f.report === 'requests' ? opts.requests : opts.payments;
  const status = list(f.status).map((s) => STATUS_GROUPS[s] || side.stages.find((x) => x.key === s)?.label || s).join(', ');
  return [
    ['Period', `${f.period.label}: ${dayLabel(f.period.from)} to ${dayLabel(f.period.to)}`],
    ['Dates by', side.dateBy.find((d) => d.key === f.dateBy)?.label || side.dateBy[0].label],
    ['Companies', companies.map((c) => c.name).join(', ') || 'None'],
    ['Status', status || 'All'],
    f.kinds.length && ['Kinds', pick(f.kinds, side.kinds)],
    f.departments.length && ['Departments', pick(f.departments, opts.departments)],
    f.currencies.length && ['Currencies', f.currencies.join(', ')],
    f.methods.length && ['Methods', pick(f.methods, opts.methods)],
    f.accountIds.length && ['Paid from', pick(f.accountIds, opts.accounts)],
    f.requester && ['Requested by', f.requester],
    (f.minAmount != null || f.maxAmount != null) && ['Amount', `${f.minAmount ?? 0} to ${f.maxAmount ?? 'any'}`],
    f.q && ['Search', f.q],
  ].filter(Boolean);
}

const PAYMENT_COLUMNS = [
  ['Date', (r) => r.date, 'date', 12], ['Company', (r) => r.company, null, 22], ['Status', (r) => r.stageLabel, null, 18], ['Kind', (r) => r.kindLabel, null, 20],
  ['Reference', (r) => r.number, null, 20], ['Treasury payment', (r) => r.payment, null, 16], ['Beneficiary', (r) => r.beneficiary, null, 28],
  ['Bank', (r) => r.bank, null, 18], ['Account / phone', (r) => r.accountNumber, null, 18], ['Reason', (r) => r.reason, null, 40],
  ['Department', (r) => DEPARTMENT_LABEL[r.department] || r.department, null, 14], ['Requested by', (r) => r.requestedBy, null, 22],
  ['Prepared by', (r) => r.preparedBy, null, 20], ['Released by', (r) => r.releasedBy, null, 24], ['Method', (r) => METHOD_LABEL[r.method] || r.method, null, 15],
  ['Paid from', (r) => r.paidFrom, null, 22], ['Currency', (r) => r.currency, null, 9], ['Amount', (r) => r.amount, 'money', 16],
  ['Due', (r) => r.dueDate, 'date', 12], ['Paid on', (r) => r.paidAt, 'date', 12], ['Bank reference', (r) => r.reference, null, 18], ['Note', (r) => r.note, null, 30],
];
const REQUEST_COLUMNS = [
  ['Raised', (r) => r.date, 'date', 12], ['Number', (r) => r.number, null, 16], ['Company', (r) => r.company, null, 22], ['Status', (r) => r.stageLabel, null, 22],
  ['Kind', (r) => r.kindLabel, null, 18], ['Requested by', (r) => r.requestedBy, null, 22], ['Department', (r) => DEPARTMENT_LABEL[r.department] || r.department, null, 14],
  ['Reason', (r) => r.reason, null, 40], ['Justification', (r) => r.justification, null, 30], ['Beneficiaries', (r) => r.beneficiary, null, 32],
  ['Method', (r) => METHOD_LABEL[r.method] || r.method, null, 15], ['Priority', (r) => ({ NORMAL: 'Normal', LOW: 'Low', HIGH: 'High', URGENT: 'Urgent', CRITICAL: 'Critical', EMERGENCY: 'Emergency' }[r.priority] || r.priority), null, 11], ['Currency', (r) => r.currency, null, 9],
  ['Amount', (r) => r.amount, 'money', 16], ['Paid', (r) => r.paid, 'money', 16], ['Outstanding', (r) => r.outstanding, 'money', 16],
  ['Due', (r) => r.dueDate, 'date', 12], ['Paid on', (r) => r.paidAt, 'date', 12], ['Payment reference', (r) => r.reference, null, 18],
  ['Last decision by', (r) => r.decidedBy, null, 22], ['Decided on', (r) => r.decidedAt, 'date', 12], ['Rejection / return reason', (r) => r.note, null, 34],
];

async function excel({ f, companies, rows, opts, user }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FleetOps Treasury';
  wb.created = new Date();
  const head = (ws, cols) => {
    const r = ws.getRow(1);
    r.values = cols.map((c) => c[0]);
    r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
    r.alignment = { vertical: 'middle' };
    r.height = 20;
    ws.columns = cols.map((c) => ({ width: c[3] || 16 }));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  const put = (ws, cols, list2) => {
    for (const r of list2) {
      const row = ws.addRow(cols.map(([, get, type]) => { const v = get(r); return type === 'date' ? (v ? new Date(v) : null) : v ?? ''; }));
      cols.forEach(([, , type], i) => {
        if (type === 'date') row.getCell(i + 1).numFmt = 'dd mmm yyyy';
        if (type === 'money') row.getCell(i + 1).numFmt = '#,##0.00';
      });
    }
  };

  // Summary sheet: the filters, totals, statuses and the grouping asked for.
  const s = wb.addWorksheet('Summary');
  s.columns = [{ width: 34 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }];
  s.addRow([TITLE[f.report]]).font = { bold: true, size: 16 };
  s.addRow([`Prepared by ${nameOf(user) || 'Treasury'} on ${dayLabel(new Date())}`]).font = { italic: true, color: { argb: 'FF6B7280' } };
  s.addRow([]);
  for (const [k, v] of describe(f, companies, opts)) { const r = s.addRow([k, v]); r.getCell(1).font = { bold: true }; }
  const section = (title, header) => {
    s.addRow([]);
    s.addRow([title]).font = { bold: true, size: 12 };
    const h = s.addRow(header);
    h.font = { bold: true };
    h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
  };
  const moneyRow = (values, from) => { const r = s.addRow(values); for (let i = from; i <= values.length; i += 1) r.getCell(i).numFmt = '#,##0.00'; };
  section('Totals', f.report === 'requests' ? ['Currency', 'Requests', 'Requested', 'Paid', 'Outstanding (open)', 'Rejected / cancelled'] : ['Currency', 'Lines', 'Total', 'Paid', 'Pending', 'Rejected / failed']);
  for (const t of totalsOf(rows, f.report)) moneyRow([t.currency, t.count, t.amount, t.completed, t.pending, t.rejected], 3);
  if (f.groupBy !== 'status') {
    section('By status', ['Status', 'Count', 'Currency', 'Amount']);
    for (const st of byStage(rows, f.report)) for (const a of st.amounts) moneyRow([st.label, st.count, a.currency, a.amount], 4);
  }
  if (GROUPS[f.groupBy]) {
    section(`By ${GROUPS[f.groupBy].label.toLowerCase()}`, [GROUPS[f.groupBy].label, 'Count', 'Currency', 'Amount']);
    for (const g of groupRows(rows, f.groupBy, f.report)) for (const a of g.amounts) moneyRow([g.label, g.count, a.currency, a.amount], 4);
  }

  // Details: every row, with every column.
  const cols = f.report === 'requests' ? REQUEST_COLUMNS : PAYMENT_COLUMNS;
  const shaped = rows.map((r) => ({ ...r, kindLabel: kindLabel(f.report, r.kind), stageLabel: stageLabel(f.report, r.stage) }));
  const d = wb.addWorksheet('Details');
  head(d, cols);
  put(d, cols, shaped);
  if (f.report === 'requests') {
    const lineCols = [
      ['Request', (l) => l.number, null, 16], ['Company', (l) => l.company, null, 22], ['Status', (l) => l.stageLabel, null, 20], ['Requested by', (l) => l.requestedBy, null, 22],
      ['Line', (l) => l.sequence, null, 6], ['Beneficiary', (l) => l.beneficiaryName, null, 28], ['Method', (l) => METHOD_LABEL[l.paymentMethod] || l.paymentMethod, null, 15],
      ['Bank', (l) => l.bankName, null, 18], ['Account / phone', (l) => l.accountNumber || l.mobileNumber, null, 18], ['Purpose', (l) => l.purpose, null, 30],
      ['Currency', (l) => l.currency, null, 9], ['Amount', (l) => l.amount, 'money', 16], ['Line status', (l) => l.status, null, 14],
    ];
    const ls = wb.addWorksheet('Beneficiary lines');
    head(ls, lineCols);
    put(ls, lineCols, shaped.flatMap((r) => (r.lines || []).map((l) => ({ ...l, number: r.number, company: r.company, stageLabel: r.stageLabel, requestedBy: r.requestedBy, currency: r.currency }))));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function pdf({ f, companies, rows, opts, user }, actingCompanyId) {
  const lh = await letterheadFor(actingCompanyId || companies[0]?.id || null);
  const shaped = rows.slice(0, 3000).map((r) => ({ ...r, kindLabel: kindLabel(f.report, r.kind), stageLabel: stageLabel(f.report, r.stage) }));
  const number = `${ymd(f.period.from)} to ${ymd(f.period.to)}`;
  return render(lh, { title: TITLE[f.report], number, numberLabel: 'Period', date: new Date(), landscape: true }, (doc) => {
    doc.facts([...describe(f, companies, opts), ['Prepared by', nameOf(user) || 'Treasury'], ['Rows', `${rows.length}${rows.length > shaped.length ? ` (first ${shaped.length} listed; use Excel for all)` : ''}`]]);
    doc.gap(6);
    doc.heading('Totals');
    const totals = totalsOf(rows, f.report);
    doc.table(f.report === 'requests'
      ? [{ label: 'Currency', w: 80 }, { label: 'Requests', w: 70, align: 'right' }, { label: 'Requested', align: 'right' }, { label: 'Paid', align: 'right' }, { label: 'Outstanding (open)', align: 'right' }, { label: 'Rejected / cancelled', align: 'right' }]
      : [{ label: 'Currency', w: 80 }, { label: 'Lines', w: 70, align: 'right' }, { label: 'Total', align: 'right' }, { label: 'Paid', align: 'right' }, { label: 'Pending', align: 'right' }, { label: 'Rejected / failed', align: 'right' }],
    totals.length ? totals.map((t) => [t.currency, String(t.count), money(t.amount, t.currency), money(t.completed, t.currency), money(t.pending, t.currency), money(t.rejected, t.currency)]) : [['-', '0', '-', '-', '-', '-']]);
    doc.gap(4);
    if (f.groupBy !== 'status') {
      doc.heading('By status');
      doc.table([{ label: 'Status' }, { label: 'Count', w: 70, align: 'right' }, { label: 'Amount', w: 260, align: 'right' }],
        byStage(rows, f.report).map((s) => [s.label, String(s.count), s.amounts.map((a) => money(a.amount, a.currency)).join('  ·  ')]));
      doc.gap(4);
    }
    if (GROUPS[f.groupBy]) {
      doc.heading(`By ${GROUPS[f.groupBy].label.toLowerCase()}`);
      doc.table([{ label: GROUPS[f.groupBy].label }, { label: 'Count', w: 70, align: 'right' }, { label: 'Amount', w: 260, align: 'right' }],
        groupRows(rows, f.groupBy, f.report).map((g) => [g.label, String(g.count), g.amounts.map((a) => money(a.amount, a.currency)).join('  ·  ')]));
    }
    doc.gap(4);
    doc.heading('Details');
    if (f.report === 'requests') {
      doc.table([
        { label: 'Raised', w: 66 }, { label: 'Number', w: 78 }, { label: 'Requested by', w: 88 }, { label: 'Reason' }, { label: 'Beneficiaries', w: 120 },
        { label: 'Status', w: 92 }, { label: 'Decision / note', w: 110 }, { label: 'Amount', w: 88, align: 'right', bold: true },
      ], shaped.map((r) => [dayLabel(r.date), `${r.number}\n${r.company || ''}`, r.requestedBy || '-', [r.reason, r.justification].filter(Boolean).join('\n'), r.beneficiary || '-',
        `${r.stageLabel}${r.paid > 0 && r.paid < r.amount ? `\nPaid ${money(r.paid, r.currency)}` : ''}`, [r.decidedBy, r.note].filter(Boolean).join(': ') || '-', money(r.amount, r.currency)]));
    } else {
      doc.table([
        { label: 'Date', w: 66 }, { label: 'Reference', w: 90 }, { label: 'Beneficiary', w: 120 }, { label: 'Reason' }, { label: 'Requested by', w: 84 },
        { label: 'Status', w: 84 }, { label: 'Paid from / ref', w: 96 }, { label: 'Amount', w: 88, align: 'right', bold: true },
      ], shaped.map((r) => [dayLabel(r.date), [r.number, r.payment].filter(Boolean).join('\n'), [r.beneficiary, [r.bank, r.accountNumber].filter(Boolean).join(' ')].filter(Boolean).join('\n') || '-',
        [r.reason, r.kindLabel].filter(Boolean).join('\n'), r.requestedBy || '-', [r.stageLabel, r.note].filter(Boolean).join('\n'), [r.paidFrom, r.reference].filter(Boolean).join('\n') || '-', money(r.amount, r.currency)]));
    }
  });
}

/** The report as a file: format pdf or xlsx. */
export async function exportReport(user, query = {}, { actingCompanyId = null } = {}) {
  const format = query.format === 'pdf' ? 'pdf' : 'xlsx';
  const [{ f, companies, rows }, opts] = await Promise.all([build(user, query, actingCompanyId), centreOptions(user, { actingCompanyId })]);
  const input = { f, companies, rows, opts, user };
  const buffer = format === 'pdf' ? await pdf(input, actingCompanyId) : await excel(input);
  const name = `${f.report === 'requests' ? 'payment-requests' : 'treasury-payments'}-${ymd(f.period.from)}-to-${ymd(f.period.to)}.${format}`;
  return { buffer, name, type: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', rows: rows.length };
}
