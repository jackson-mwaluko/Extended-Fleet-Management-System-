import Decimal from 'decimal.js';
import { addPeriods } from '../advance/eligibility.service.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });
const D = (v) => new Decimal(v == null || v === '' ? 0 : v);
const round2 = (d) => new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * Generate a repayment schedule.
 * interestMethod: 'INTEREST_FREE' | 'FLAT_RATE' | 'REDUCING_BALANCE'
 * interestRate is an ANNUAL percentage. Processing fee is charged upfront
 * (deducted from disbursement), not spread across the schedule.
 * Returns { rows, totalInterest, totalPayable, installment, netDisbursed }.
 */
export function generateSchedule({ principal, interestMethod = 'INTEREST_FREE', interestRate = 0, numberOfInstallments = 1, processingFee = 0, startPeriod }) {
  const P = D(principal);
  const n = Math.max(1, Number(numberOfInstallments) || 1);
  const annual = D(interestRate).div(100);
  const rows = [];
  let totalInterest = D(0);

  if (interestMethod === 'REDUCING_BALANCE' && annual.gt(0)) {
    const r = annual.div(12); // monthly rate
    // installment = P*r / (1 - (1+r)^-n)
    const factor = D(1).minus(D(1).plus(r).pow(-n));
    const inst = round2(P.times(r).div(factor));
    let balance = P;
    for (let i = 0; i < n; i += 1) {
      const opening = balance;
      const interestDue = round2(opening.times(r));
      let principalDue = round2(inst.minus(interestDue));
      if (i === n - 1) principalDue = round2(opening); // clear residual on last row
      const closing = round2(opening.minus(principalDue));
      totalInterest = totalInterest.plus(interestDue);
      rows.push(row(i, startPeriod, opening, principalDue, interestDue, closing));
      balance = closing;
    }
  } else {
    // NO interest or FLAT rate (interest spread evenly)
    if (interestMethod === 'FLAT_RATE' && annual.gt(0)) totalInterest = round2(P.times(annual).times(D(n).div(12)));
    const principalEach = round2(P.div(n));
    const interestEach = round2(totalInterest.div(n));
    let balance = P;
    for (let i = 0; i < n; i += 1) {
      const opening = balance;
      let principalDue = principalEach;
      if (i === n - 1) principalDue = round2(opening); // residual
      const interestDue = i === n - 1 ? round2(totalInterest.minus(interestEach.times(n - 1))) : interestEach;
      const closing = round2(opening.minus(principalDue));
      rows.push(row(i, startPeriod, opening, principalDue, interestDue, closing));
      balance = closing;
    }
  }

  const installment = rows.length ? round2(D(rows[0].totalDue)) : round2(0);
  const totalPayable = round2(P.plus(totalInterest));
  const netDisbursed = round2(P.minus(D(processingFee)));
  return { rows, totalInterest: round2(totalInterest), totalPayable, installment, netDisbursed };
}

function row(i, startPeriod, opening, principalDue, interestDue, closing) {
  return {
    sequence: i + 1,
    period: addPeriods(startPeriod, i),
    openingBalance: round2(opening).toFixed(2),
    principalDue: round2(principalDue).toFixed(2),
    interestDue: round2(interestDue).toFixed(2),
    feeDue: '0.00',
    totalDue: round2(D(principalDue).plus(interestDue)).toFixed(2),
    closingBalance: round2(closing).toFixed(2),
  };
}

export default { generateSchedule };
