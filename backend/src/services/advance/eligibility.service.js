import Decimal from 'decimal.js';
import { REPAYMENT_TERMS, nextTerm } from './terms.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });
const D = (v) => new Decimal(v == null || v === '' ? 0 : v);
const round2 = (d) => new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pct = (base, rate) => D(base).times(D(rate)).div(100);
export { D, round2 };

/**
 * Map an insufficient-net rule to the payroll-exception severity it raises when
 * an employee's net pay cannot cover a scheduled advance/loan recovery.
 * DEDUCT_PARTIAL returns null (silent — the engine already deducts what it can).
 */
export function insufficientNetSeverity(rule) {
  const map = { DEDUCT_PARTIAL: null, CARRY_FORWARD: 'INFORMATION', RAISE_EXCEPTION: 'WARNING', REQUIRE_APPROVAL: 'HIGH_RISK', PREVENT_FINALIZATION: 'BLOCKING' };
  return rule in map ? map[rule] : 'WARNING';
}

/** Build the configured advance approval stages (pure). */
export function buildAdvanceStages(policy, requiresGceo) {
  const stages = [];
  if (policy?.requireManager !== false) stages.push('MANAGER');
  if (policy?.requireHr !== false) stages.push('HR');
  if (policy?.requireFinance !== false) stages.push('FINANCE');
  stages.push('FINAL'); // GCFO, or GCEO when the amount exceeds the threshold
  return stages;
}

/** Add `n` months to a "YYYY-MM" period string. */
export function addPeriods(period, n) {
  if (!period) return null;
  const [y, m] = period.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

/**
 * Eligibility gate.
 * ctx: { serviceMonths, onProbation, inNoticePeriod, existingOutstanding,
 *        advancesThisYear, daysSinceLastAdvance }
 * Returns { eligible, reasons: [] }.
 */
export function checkEligibility(policy, ctx) {
  const reasons = [];
  if (!policy) return { eligible: true, reasons: ['No policy configured — defaults applied'] };
  if (ctx.serviceMonths != null && policy.minServiceMonths && ctx.serviceMonths < policy.minServiceMonths) reasons.push(`Minimum service ${policy.minServiceMonths} months not met (${ctx.serviceMonths}).`);
  if (ctx.onProbation && !policy.allowDuringProbation) reasons.push('Not allowed during probation.');
  if (ctx.inNoticePeriod && !policy.allowDuringNotice) reasons.push('Not allowed during notice period.');
  if (D(ctx.existingOutstanding).gt(0) && !policy.allowWithOutstanding) reasons.push('An existing advance balance is outstanding.');
  if (policy.maxAdvancesPerYear && ctx.advancesThisYear != null && ctx.advancesThisYear >= policy.maxAdvancesPerYear) reasons.push(`Maximum ${policy.maxAdvancesPerYear} advances per year reached.`);
  if (policy.waitingPeriodDays && ctx.daysSinceLastAdvance != null && ctx.daysSinceLastAdvance < policy.waitingPeriodDays) reasons.push(`Waiting period of ${policy.waitingPeriodDays} days not elapsed.`);
  return { eligible: reasons.length === 0, reasons };
}

/** The percentage of salary an employee may borrow, for the page's "up to N%" line. */
export function limitPercent(policy, employeeLimit) {
  if (employeeLimit?.percent != null) return Number(employeeLimit.percent);
  return policy?.maxPercentBasic != null ? Number(policy.maxPercentBasic) : null;
}

/**
 * Maximum eligible advance amount given ceilings and existing exposure.
 * Returns a Decimal.
 */
export function computeMaxEligibleAmount(policy, { basicSalary, estimatedNet, existingOutstanding = 0, employeePercent = null }) {
  const caps = [];
  // HR's percentage for this one employee replaces the policy's percentage
  // ceilings; the policy's fixed maximum still applies.
  if (employeePercent != null) caps.push(pct(basicSalary, employeePercent));
  else {
    if (policy?.maxPercentBasic != null) caps.push(pct(basicSalary, policy.maxPercentBasic));
    if (policy?.maxPercentNet != null) caps.push(pct(estimatedNet, policy.maxPercentNet));
  }
  if (policy?.maxFixedAmount != null) caps.push(D(policy.maxFixedAmount));
  let max = caps.length ? Decimal.min(...caps) : D(basicSalary); // default: one month basic
  // Cap total exposure: reduce by any existing outstanding balance.
  max = max.minus(D(existingOutstanding));
  return round2(Decimal.max(max, 0));
}

/**
 * Installment plan + affordability.
 * Returns { adminFee, netDisbursed, recoveryTotal, numberOfInstallments, installment,
 *           firstRecoveryPeriod, lastRecoveryPeriod, remainingNet, affordable }.
 */
export function computeInstallmentPlan(policy, { amount, recoveryType, preferredPeriods, estimatedNet, firstPeriod }) {
  const amt = D(amount);
  const adminFee = round2(pct(amt, policy?.adminFeePercent || 0).plus(D(policy?.adminFeeFixed || 0)));
  const netDisbursed = round2(amt.minus(adminFee));
  const recoveryTotal = amt; // employee repays the advanced principal
  const minRemaining = D(policy?.minRemainingNet || 0);
  const maxPeriods = Math.max(1, policy?.maxRecoveryPeriods || 6);

  let periods = recoveryType === 'ONE_TIME' ? 1 : Math.min(Math.max(1, preferredPeriods || 1), maxPeriods);
  const affordCap = D(estimatedNet).minus(minRemaining); // max installment that still leaves min net

  // Grow the number of periods until the installment fits the affordability cap.
  // A term picked from the list (3, 6, 9 months …) grows to the next term on it.
  const onList = REPAYMENT_TERMS.includes(periods);
  let installment = round2(recoveryTotal.div(periods));
  if (affordCap.gt(0) && recoveryType !== 'ONE_TIME') {
    while (installment.gt(affordCap) && periods < maxPeriods) {
      periods = (onList && nextTerm(periods, maxPeriods)) || periods + 1;
      installment = round2(recoveryTotal.div(periods));
    }
  }
  const affordable = installment.lte(affordCap.gt(0) ? affordCap : D(estimatedNet));

  const firstRecoveryPeriod = firstPeriod || null;
  const lastRecoveryPeriod = addPeriods(firstRecoveryPeriod, periods - 1);
  const remainingNet = round2(D(estimatedNet).minus(installment));

  return {
    adminFee, netDisbursed, recoveryTotal: round2(recoveryTotal), numberOfInstallments: periods,
    installment, firstRecoveryPeriod, lastRecoveryPeriod, remainingNet, affordable,
  };
}

/** Full assessment used by the request preview / self-service page. */
export function assessAdvance(policy, ctx, request) {
  const eligibility = checkEligibility(policy, ctx);
  const maxEligible = computeMaxEligibleAmount(policy, { basicSalary: ctx.basicSalary, estimatedNet: ctx.estimatedNet, existingOutstanding: ctx.existingOutstanding, employeePercent: ctx.employeeLimit?.percent ?? null });
  const requested = D(request.amount || 0);
  const cappedAmount = round2(Decimal.min(requested.gt(0) ? requested : maxEligible, maxEligible));
  const plan = computeInstallmentPlan(policy, { amount: cappedAmount, recoveryType: request.recoveryType, preferredPeriods: request.preferredPeriods, estimatedNet: ctx.estimatedNet, firstPeriod: request.firstPeriod });
  const requiresGceo = policy?.gceoThreshold != null && cappedAmount.gt(D(policy.gceoThreshold));
  return { eligibility, maxEligible, cappedAmount, requiresGceo, ...plan, exceedsMax: requested.gt(maxEligible) };
}

export default { addPeriods, checkEligibility, computeMaxEligibleAmount, computeInstallmentPlan, assessAdvance, D, round2 };
