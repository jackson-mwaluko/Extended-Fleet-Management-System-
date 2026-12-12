/*
 * Losses and recoveries for the Finance dashboard, in the reporting currency:
 * fuel lost on trips (loss cases opened in the period, by where they stand),
 * money recovered in the period (payroll, cash or by hand), what is still to
 * recover, what was waived or written off, and fines (company-paid and
 * drivers', with how many drivers' fines are being recovered from pay).
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from './money.js';

const REVIEW = ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED', 'READY_FOR_HR'];

/** Add an amount to a running total, or to the unconverted list when there is no rate (pure). */
function adder(convert) {
  const t = { total: D(0), unconverted: {} };
  const add = (amount, currency, date) => {
    const v = convert(Number(amount || 0), currency, date);
    if (v == null) t.unconverted[currency] = round2(D(t.unconverted[currency] || 0).plus(D(amount || 0)));
    else t.total = t.total.plus(D(v));
  };
  return [t, add];
}

/** The figures from loaded rows (pure). */
export function summariseLosses({ cases = [], recoveries = [], openBalances = [], fines = [], recoveredFineIds = [] }, convert) {
  const [lost, addLost] = adder(convert);
  const [review, addReview] = adder(convert);
  const [recovering, addRecovering] = adder(convert);
  const [waived, addWaived] = adder(convert);
  const [written, addWritten] = adder(convert);
  const [recovered, addRecovered] = adder(convert);
  const [outstanding, addOutstanding] = adder(convert);
  for (const c of cases) {
    if (c.status === 'SENT_TO_WORKSHOP') continue; // a fault on the truck, not a loss
    addLost(c.excessAmount, c.currency, c.createdAt);
    if (REVIEW.includes(c.status)) addReview(c.excessAmount, c.currency, c.createdAt);
    else if (c.status === 'WAIVED') addWaived(c.excessAmount, c.currency, c.createdAt);
    else if (c.status === 'WRITTEN_OFF') addWritten(c.balance ?? c.excessAmount, c.currency, c.createdAt);
    else if (['RECOVERING', 'RECOVERED'].includes(c.status)) addRecovering(c.recoveryAmount ?? c.excessAmount, c.currency, c.createdAt);
  }
  const bySource = {};
  for (const r of recoveries) {
    addRecovered(r.amount, r.currency, r.createdAt);
    bySource[r.source] = (bySource[r.source] || 0) + 1;
  }
  for (const c of openBalances) addOutstanding(c.balance, c.currency, new Date());

  const [companyFines, addCompany] = adder(convert);
  const [driverFines, addDriver] = adder(convert);
  const [driverRecovering, addDriverRecovering] = adder(convert);
  const plans = new Set(recoveredFineIds);
  let companyCount = 0; let driverCount = 0; let planCount = 0;
  for (const f of fines) {
    const date = f.fineDate || f.createdAt;
    if (f.responsibleParty === 'COMPANY') { companyCount += 1; addCompany(f.amount, f.currency, date); }
    else if (f.responsibleParty === 'DRIVER') {
      driverCount += 1; addDriver(f.amount, f.currency, date);
      if (plans.has(f.id)) { planCount += 1; addDriverRecovering(f.amount, f.currency, date); }
    }
  }
  const out = (t) => round2(t.total);
  const unconverted = {};
  for (const t of [lost, recovered, outstanding, companyFines, driverFines]) {
    for (const [c, a] of Object.entries(t.unconverted)) unconverted[c] = round2(D(unconverted[c] || 0).plus(D(a)));
  }
  const lostAmount = out(lost);
  return {
    fuel: {
      cases: cases.filter((c) => c.status !== 'SENT_TO_WORKSHOP').length,
      lost: lostAmount,
      underReview: out(review),
      beingRecovered: out(recovering),
      waived: out(waived),
      writtenOff: out(written),
      recovered: out(recovered),
      recoveredBy: bySource,
      outstanding: out(outstanding),
      // Share of the period's loss already recovered.
      recoveredPct: lostAmount > 0 ? round2(Math.min(100, (out(recovered) / lostAmount) * 100)) : null,
    },
    fines: {
      company: { count: companyCount, amount: out(companyFines) },
      driver: { count: driverCount, amount: out(driverFines), beingRecovered: planCount, beingRecoveredAmount: out(driverRecovering) },
    },
    unconverted,
  };
}

export async function lossesSummary(companyWhere, from, to, convert) {
  const range = { gte: from, lte: to };
  const [cases, recoveries, openBalances, fines, plans] = await Promise.all([
    prisma.fuelLossCase.findMany({ where: { ...companyWhere, createdAt: range }, select: { status: true, excessAmount: true, recoveryAmount: true, balance: true, currency: true, createdAt: true } }),
    prisma.fuelLossRecovery.findMany({ where: { ...companyWhere, createdAt: range }, select: { amount: true, source: true, createdAt: true, lossCase: { select: { currency: true } } } }),
    prisma.fuelLossCase.findMany({ where: { ...companyWhere, status: 'RECOVERING', balance: { gt: 0 } }, select: { balance: true, currency: true } }),
    prisma.fine.findMany({ where: { ...companyWhere, createdAt: range, status: { not: 'CANCELLED' }, approvalStatus: { notIn: ['REJECTED', 'DRAFT'] } }, select: { id: true, amount: true, currency: true, responsibleParty: true, fineDate: true, createdAt: true } }),
    prisma.employeeDeductionAssignment.findMany({ where: { ...companyWhere, sourceType: 'FINE' }, select: { sourceId: true } }).catch(() => []),
  ]);
  return summariseLosses({
    cases,
    recoveries: recoveries.map((r) => ({ ...r, currency: r.lossCase?.currency || 'TZS' })),
    openBalances,
    fines,
    recoveredFineIds: plans.map((p) => p.sourceId).filter(Boolean),
  }, convert);
}
