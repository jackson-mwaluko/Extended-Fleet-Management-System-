/*
 * Payroll → Finance. When a run is locked:
 *  1. a balanced payroll journal on Finance posting keys (exported with the
 *     rest of the Finance journal, mapped to the company's GL codes);
 *  2. statutory payables (PAYE, SDL, NSSF, WCF, HESLB, health) with due dates,
 *     which Finance pays from one of its accounts;
 *  3. driver payroll cost shared across trucks by days on each truck;
 *  4. fleet earnings paid through this payroll are marked paid.
 * Net pay goes out in payment batches (bank file) that Finance marks paid
 * against an account. Treasury is not involved.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { assertPeriodOpen, assertPostingPeriodOpen } from '../finance/guards.js';
import { deductionKind } from './deductionKind.js';
import { driverDays, periodDayCount, splitByDays, earningIdsOf } from './fleetInputs.service.js';

const D = (v) => new Decimal(v == null ? 0 : v);
const money = (d) => D(d).toDecimalPlaces(2).toFixed(2);

// Finance posting keys for payroll (journal.service lists them for GL mapping).
export const PAYROLL_POSTING_KEYS = [
  ['PAYROLL_EXPENSE', 'Payroll: salaries & wages'],
  ['PAYROLL_EMPLOYER', 'Payroll: employer contributions (NSSF, SDL, WCF, health)'],
  ['PAYE_PAYABLE', 'Payroll: PAYE payable (TRA)'],
  ['NSSF_PAYABLE', 'Payroll: NSSF payable'],
  ['SDL_PAYABLE', 'Payroll: SDL payable (TRA)'],
  ['WCF_PAYABLE', 'Payroll: WCF payable'],
  ['HESLB_PAYABLE', 'Payroll: HESLB payable'],
  ['HEALTH_PAYABLE', 'Payroll: health insurance payable'],
  ['NET_PAY_PAYABLE', 'Payroll: net salaries payable'],
  ['STAFF_RECEIVABLE', 'Staff loans & salary advances'],
  ['STAFF_RECOVERIES', 'Staff recoveries & other deductions (fuel loss, fines, assigned)'],
];

// Liability type → posting key, payee and authority type.
export const LIABILITY = {
  PAYE: { key: 'PAYE_PAYABLE', payee: 'TRA', authority: 'TRA' },
  SDL: { key: 'SDL_PAYABLE', payee: 'TRA', authority: 'TRA' },
  NSSF: { key: 'NSSF_PAYABLE', payee: 'NSSF', authority: 'NSSF' },
  WCF: { key: 'WCF_PAYABLE', payee: 'WCF', authority: 'WCF' },
  HESLB: { key: 'HESLB_PAYABLE', payee: 'HESLB', authority: 'HESLB' },
  NHIF: { key: 'HEALTH_PAYABLE', payee: 'Health insurance', authority: 'NHIF' },
};

// Default remittance deadline (day of the following month; 0 = its last day)
// when the authority record has none. Check against current TRA / NSSF / WCF /
// HESLB rules and set remittanceDeadlineDay on each authority to override.
export const DEFAULT_DUE_DAY = { PAYE: 7, SDL: 7, HESLB: 15, NHIF: 15, NSSF: 0, WCF: 0 };

/** Due date in the month after the period ends (pure). day 0 = last day of that month. */
export function dueDateFor(periodEnd, day) {
  const e = new Date(periodEnd);
  const y = e.getUTCFullYear();
  const m = e.getUTCMonth() + 1; // following month
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = !day || day > last ? last : day;
  return new Date(Date.UTC(y, m, d));
}

/** Which liability a deduction or employer contribution belongs to. */
function deductionBucket(d) {
  const kind = deductionKind(d);
  if (d.code === 'PAYE') return 'PAYE';
  if (d.code === 'NSSF') return 'NSSF';
  if (d.code === 'HESLB' || kind === 'HESLB') return 'HESLB';
  if (d.statutory) return 'NHIF';
  if (kind === 'LOAN' || kind === 'ADVANCE') return 'STAFF_RECEIVABLE';
  return 'STAFF_RECOVERIES';
}
function contributionBucket(c) {
  if (c.code === 'NSSF_ER') return 'NSSF';
  if (c.code === 'SDL') return 'SDL';
  if (c.code === 'WCF') return 'WCF';
  return 'NHIF';
}

/**
 * The payroll journal for a run (pure). lines carry deductions and
 * employerContributions; fleetTripTotal is the part of gross that pays fleet
 * earnings Finance already expensed (it clears FLEET_PAYABLE instead of
 * being a second salary cost).
 */
export function payrollJournalLegs(lines, fleetTripTotal = 0) {
  let gross = D(0); let net = D(0); let employer = D(0);
  const credit = new Map();
  const add = (k, v) => credit.set(k, D(credit.get(k) || 0).plus(D(v)));
  for (const l of lines) {
    gross = gross.plus(D(l.grossPay));
    net = net.plus(D(l.netPay));
    for (const d of l.deductions || []) add(deductionBucket(d), d.amount);
    for (const c of l.employerContributions || []) { employer = employer.plus(D(c.amount)); add(contributionBucket(c), c.amount); }
  }
  const fleet = Decimal.min(D(fleetTripTotal), gross);
  const legs = [
    { key: 'PAYROLL_EXPENSE', description: 'Gross salaries and wages', debit: gross.minus(fleet), credit: D(0) },
    { key: 'FLEET_PAYABLE', description: 'Driver trip earnings paid through payroll', debit: fleet, credit: D(0) },
    { key: 'PAYROLL_EMPLOYER', description: 'Employer contributions', debit: employer, credit: D(0) },
  ];
  const order = ['PAYE', 'NSSF', 'SDL', 'WCF', 'HESLB', 'NHIF', 'STAFF_RECEIVABLE', 'STAFF_RECOVERIES'];
  const label = { PAYE: 'PAYE to TRA', NSSF: 'NSSF employee + employer', SDL: 'Skills Development Levy', WCF: 'Workers Compensation Fund', HESLB: 'HESLB loan repayments', NHIF: 'Health insurance employee + employer', STAFF_RECEIVABLE: 'Loan and advance recoveries', STAFF_RECOVERIES: 'Fuel loss, fines and other deductions' };
  for (const b of order) if (credit.has(b)) legs.push({ key: LIABILITY[b]?.key || b, description: label[b], debit: D(0), credit: credit.get(b) });
  legs.push({ key: 'NET_PAY_PAYABLE', description: 'Net salaries payable', debit: D(0), credit: net });
  const out = legs.filter((l) => !l.debit.eq(0) || !l.credit.eq(0)).map((l) => ({ ...l, debit: money(l.debit), credit: money(l.credit) }));
  const liabilities = order.filter((b) => LIABILITY[b] && credit.has(b) && credit.get(b).gt(0)).map((b) => ({ type: b, amount: money(credit.get(b)) }));
  return { legs: out, liabilities };
}

const runLines = (client, runId) => client.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { deductions: true, employerContributions: true } });

/** Fleet earnings paid through this run, by employee. */
async function fleetInputsOf(client, runId) {
  const inputs = await client.driverTripPayrollInput.findMany({ where: { payrollRunId: runId } });
  const fleet = inputs.filter((i) => earningIdsOf(i).length);
  const byEmployee = new Map();
  for (const i of fleet) byEmployee.set(i.employeeId, D(byEmployee.get(i.employeeId) || 0).plus(D(i.grossAmount)));
  return { inputs: fleet, byEmployee, total: fleet.reduce((s, i) => s.plus(D(i.grossAmount)), D(0)), earningIds: fleet.flatMap(earningIdsOf) };
}

/** Write (or rewrite) the run's journal. */
export async function writeRunJournal(client, run, period, lines, fleetTotal) {
  const postingDate = new Date(period.endDate);
  await assertPostingPeriodOpen(client, run.companyId, postingDate);
  const { legs, liabilities } = payrollJournalLegs(lines, fleetTotal);
  const totalDebit = legs.reduce((s, l) => s.plus(D(l.debit)), D(0));
  const totalCredit = legs.reduce((s, l) => s.plus(D(l.credit)), D(0));
  if (!totalDebit.eq(totalCredit)) throw ApiError.badRequest(`Payroll journal does not balance (${totalDebit.toFixed(2)} / ${totalCredit.toFixed(2)})`);
  await client.payrollJournal.deleteMany({ where: { payrollRunId: run.id } });
  const journal = await client.payrollJournal.create({
    data: {
      companyId: run.companyId, payrollRunId: run.id, reference: `JV-${run.reference}`, currency: run.currency || 'TZS',
      postingDate, totalDebit: money(totalDebit), totalCredit: money(totalCredit),
      lines: { create: legs.map((l) => ({ account: l.key, description: l.description, debit: l.debit, credit: l.credit })) },
    },
    include: { lines: true },
  });
  return { journal, liabilities };
}

/** Driver payroll cost by truck for a run (excludes fleet earnings, already a truck cost). */
async function allocations(client, run, period, lines, fleetByEmployee) {
  const start = new Date(period.startDate);
  const end = new Date(period.endDate);
  const profiles = await client.driverProfile.findMany({ where: { employeeId: { in: lines.map((l) => l.employeeId) } }, select: { id: true, employeeId: true } });
  if (!profiles.length) return [];
  const driverOf = new Map(profiles.map((p) => [p.employeeId, p.id]));
  const days = await driverDays(run.companyId, profiles.map((p) => p.id), start, end);
  const periodDays = periodDayCount(start, end);
  const rows = [];
  for (const l of lines) {
    const driverId = driverOf.get(l.employeeId);
    if (!driverId) continue;
    const base = D(l.employerCost).minus(fleetByEmployee.get(l.employeeId) || 0);
    if (base.lte(0)) continue;
    for (const part of splitByDays(base.toNumber(), days.get(driverId) || [{ vehicleId: null, days: periodDays }])) {
      if (!part.amount) continue;
      rows.push({ companyId: run.companyId, payrollRunId: run.id, employeeId: l.employeeId, driverId, vehicleId: part.vehicleId, periodCode: period.periodCode, days: part.days, periodDays, amount: part.amount.toFixed(2), currency: run.currency || 'TZS', postingDate: end });
    }
  }
  return rows;
}

/**
 * Hand a locked run to Finance. Runs inside the lock transaction (tx), after
 * trip inputs were consumed, so the journal, payables and cost allocation
 * stand or fall with the lock.
 */
export async function postRunToFinance(tx, run, period) {
  const lines = await runLines(tx, run.id);
  const fleet = await fleetInputsOf(tx, run.id);
  const { journal, liabilities } = await writeRunJournal(tx, run, period, lines, fleet.total);

  const authorities = await tx.payrollStatutoryAuthority.findMany({ where: { companyId: run.companyId, isActive: true } });
  await tx.payrollLiability.deleteMany({ where: { payrollRunId: run.id } });
  if (liabilities.length) {
    await tx.payrollLiability.createMany({
      data: liabilities.map((l) => {
        const meta = LIABILITY[l.type];
        const auth = authorities.find((a) => a.type === meta.authority);
        const day = auth?.remittanceDeadlineDay ?? DEFAULT_DUE_DAY[l.type];
        return { companyId: run.companyId, payrollRunId: run.id, type: l.type, authorityId: auth?.id || null, amount: l.amount, periodCode: period.periodCode, payee: auth?.name || meta.payee, currency: run.currency || 'TZS', dueDate: dueDateFor(period.endDate, day) };
      }),
    });
  }

  await tx.payrollCostAllocation.deleteMany({ where: { payrollRunId: run.id } });
  const alloc = await allocations(tx, run, period, lines, fleet.byEmployee);
  if (alloc.length) await tx.payrollCostAllocation.createMany({ data: alloc });

  // Fleet earnings paid through this payroll are paid.
  if (fleet.earningIds.length) await tx.fleetEarning.updateMany({ where: { id: { in: fleet.earningIds } }, data: { status: 'PAID' } });

  return { journal: journal.reference, liabilities: liabilities.length, allocations: alloc.length, fleetEarningsPaid: fleet.earningIds.length };
}

/** Refuse to reverse a run Finance has already paid anything on. */
export async function assertNothingPaid(runId) {
  const [paidLiabilities, paidBatches] = await Promise.all([
    prisma.payrollLiability.count({ where: { payrollRunId: runId, status: { in: ['PAID', 'RECONCILED'] } } }),
    prisma.payrollPaymentBatch.count({ where: { payrollRunId: runId, status: 'PAID' } }),
  ]);
  if (paidLiabilities || paidBatches) {
    throw Object.assign(new Error('Finance has already paid net pay or statutory amounts for this payroll. Reverse those payments in Finance before reversing the payroll.'), { status: 409 });
  }
}

/** Undo the Finance hand-off inside the reversal transaction. The journal stays: the export posts its reversal. */
export async function undoRunFinance(tx, run) {
  const inputs = await tx.driverTripPayrollInput.findMany({ where: { payrollRunId: run.id } });
  const ids = inputs.flatMap(earningIdsOf);
  if (ids.length) await tx.fleetEarning.updateMany({ where: { id: { in: ids }, status: 'PAID' }, data: { status: 'APPROVED' } });
  await tx.payrollLiability.deleteMany({ where: { payrollRunId: run.id, status: { notIn: ['PAID', 'RECONCILED'] } } });
  await tx.payrollPaymentBatch.updateMany({ where: { payrollRunId: run.id, status: { not: 'PAID' } }, data: { status: 'CANCELLED' } });
  await tx.payrollCostAllocation.deleteMany({ where: { payrollRunId: run.id } });
}

const PAYABLE_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PAID'];

/** Pay one statutory liability from a Finance account. */
export async function payLiability(id, { accountId, paidAt, reference }, user, canAccess) {
  const row = await prisma.payrollLiability.findUnique({ where: { id } });
  if (!row || !(await canAccess(row.companyId))) throw ApiError.notFound('Payable not found');
  if (row.status === 'PAID' || row.status === 'RECONCILED') throw ApiError.conflict('Already paid');
  if (!accountId) throw ApiError.badRequest('Choose the account it was paid from');
  const run = await prisma.payrollRun.findUnique({ where: { id: row.payrollRunId } });
  if (!run || !PAYABLE_RUN.includes(run.status)) throw ApiError.conflict('The payroll is not locked, or was reversed');
  const when = paidAt ? new Date(paidAt) : new Date();
  if (Number.isNaN(when.getTime())) throw ApiError.badRequest('Payment date is not valid');
  await assertPeriodOpen(row.companyId, when);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payrollLiability.updateMany({ where: { id, status: { notIn: ['PAID', 'RECONCILED'] } }, data: { status: 'PAID', paidAt: when, accountId, paymentReference: reference || null, paidById: user.id } });
    if (claimed.count !== 1) throw ApiError.conflict('Already paid');
    const cash = await recordCashMovement(tx, {
      companyId: row.companyId, accountId, direction: 'OUT', amount: money(row.amount), currency: row.currency || 'TZS', txnDate: when,
      description: `${row.type} ${row.periodCode || ''} · ${row.payee || ''} · payroll ${run.reference}`.replace(/\s+/g, ' ').trim(), reference, sourceType: 'PAYROLL_REMITTANCE', sourceId: row.id, userId: user.id,
    });
    return tx.payrollLiability.update({ where: { id }, data: { cashTransactionId: cash.id } });
  });
}

/** Pay a net pay batch from a Finance account; the run is PAID once all net pay is paid. */
export async function payBatch(id, { accountId, paidAt, reference }, user, canAccess) {
  const batch = await prisma.payrollPaymentBatch.findUnique({ where: { id } });
  if (!batch || !(await canAccess(batch.companyId))) throw ApiError.notFound('Payment batch not found');
  if (batch.status === 'PAID') throw ApiError.conflict('Already paid');
  if (batch.status === 'CANCELLED') throw ApiError.conflict('This batch was cancelled');
  if (!accountId) throw ApiError.badRequest('Choose the account it was paid from');
  const run = await prisma.payrollRun.findUnique({ where: { id: batch.payrollRunId } });
  if (!run || !PAYABLE_RUN.includes(run.status)) throw ApiError.conflict('The payroll is not locked, or was reversed');
  const when = paidAt ? new Date(paidAt) : new Date();
  if (Number.isNaN(when.getTime())) throw ApiError.badRequest('Payment date is not valid');
  await assertPeriodOpen(batch.companyId, when);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payrollPaymentBatch.updateMany({ where: { id, status: { notIn: ['PAID', 'CANCELLED'] } }, data: { status: 'PAID', paidAt: when, accountId, paymentReference: reference || null, paidById: user.id } });
    if (claimed.count !== 1) throw ApiError.conflict('Already paid');
    const cash = await recordCashMovement(tx, {
      companyId: batch.companyId, accountId, direction: 'OUT', amount: money(batch.totalAmount), currency: batch.currency || 'TZS', txnDate: when,
      description: `Net salaries ${batch.reference} · payroll ${run.reference}`, reference, sourceType: 'PAYROLL_NET_PAY', sourceId: batch.id, userId: user.id,
    });
    await tx.payrollPaymentInstruction.updateMany({ where: { batchId: id }, data: { status: 'PAID' } });
    const paid = await tx.payrollPaymentBatch.aggregate({ where: { payrollRunId: run.id, status: 'PAID' }, _sum: { totalAmount: true } });
    const allPaid = D(paid._sum.totalAmount).gte(D(run.totalNet));
    if (allPaid) await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'PAID' } });
    const updated = await tx.payrollPaymentBatch.update({ where: { id }, data: { cashTransactionId: cash.id } });
    return { ...updated, runPaid: allPaid };
  });
}

/** Open payroll payables for Finance: statutory amounts and net pay batches. */
export async function payrollPayables(companyWhere, { status = 'OPEN' } = {}) {
  const open = status !== 'ALL';
  const [liabilities, batches] = await Promise.all([
    prisma.payrollLiability.findMany({ where: { ...companyWhere, ...(open ? { status: { in: ['PENDING', 'FILED'] } } : {}) }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }], take: 500 }),
    prisma.payrollPaymentBatch.findMany({ where: { ...companyWhere, ...(open ? { status: { in: ['GENERATED', 'SUBMITTED'] } } : { status: { not: 'CANCELLED' } }) }, orderBy: { createdAt: 'desc' }, take: 200 }),
  ]);
  const runIds = [...new Set([...liabilities, ...batches].map((r) => r.payrollRunId))];
  const runs = await prisma.payrollRun.findMany({ where: { id: { in: runIds } }, select: { id: true, reference: true, status: true } });
  const ref = new Map(runs.map((r) => [r.id, r]));
  const live = (r) => ref.get(r.payrollRunId) && ref.get(r.payrollRunId).status !== 'REVERSED';
  return {
    liabilities: liabilities.filter(live).map((l) => ({ ...l, runReference: ref.get(l.payrollRunId).reference })),
    batches: batches.filter(live).map((b) => ({ ...b, runReference: ref.get(b.payrollRunId).reference })),
  };
}

export default { PAYROLL_POSTING_KEYS, LIABILITY, DEFAULT_DUE_DAY, dueDateFor, payrollJournalLegs, writeRunJournal, postRunToFinance, assertNothingPaid, undoRunFinance, payLiability, payBatch, payrollPayables };
