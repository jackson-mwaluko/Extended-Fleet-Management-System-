import { describe, it, expect } from 'vitest';
import { checkEligibility, computeMaxEligibleAmount, computeInstallmentPlan, assessAdvance, addPeriods } from '../src/services/advance/eligibility.service.js';
import { generateSchedule } from '../src/services/advance/amortization.service.js';
import { buildAdvanceStages } from '../src/services/advance/eligibility.service.js';

const policy = {
  minServiceMonths: 6, allowDuringProbation: false, allowWithOutstanding: false, allowDuringNotice: false,
  maxAdvancesPerYear: 2, waitingPeriodDays: 30, maxPercentBasic: 50, maxPercentNet: 40, maxFixedAmount: 400000,
  minRemainingNet: 200000, maxRecoveryPeriods: 6, adminFeePercent: 0, adminFeeFixed: 0, gceoThreshold: 1000000,
  requireManager: true, requireHr: true, requireFinance: true,
};

describe('advance eligibility', () => {
  it('blocks on probation', () => {
    const r = checkEligibility(policy, { serviceMonths: 12, onProbation: true, existingOutstanding: 0 });
    expect(r.eligible).toBe(false);
    expect(r.reasons.join()).toMatch(/probation/i);
  });
  it('blocks when service period not met', () => {
    expect(checkEligibility(policy, { serviceMonths: 3, existingOutstanding: 0 }).eligible).toBe(false);
  });
  it('blocks with existing outstanding when not allowed', () => {
    expect(checkEligibility(policy, { serviceMonths: 12, existingOutstanding: 50000 }).eligible).toBe(false);
  });
  it('blocks inside the waiting period', () => {
    expect(checkEligibility(policy, { serviceMonths: 12, existingOutstanding: 0, daysSinceLastAdvance: 5 }).eligible).toBe(false);
  });
  it('passes a clean applicant', () => {
    expect(checkEligibility(policy, { serviceMonths: 12, existingOutstanding: 0, advancesThisYear: 0, daysSinceLastAdvance: 90 }).eligible).toBe(true);
  });
});

describe('maximum eligible amount', () => {
  it('takes the minimum ceiling and subtracts existing exposure', () => {
    // min(50% of 1,000,000 = 500k, 40% of 800,000 = 320k, fixed 400k) = 320k; minus 100k outstanding = 220k
    const max = computeMaxEligibleAmount(policy, { basicSalary: 1000000, estimatedNet: 800000, existingOutstanding: 100000 });
    expect(max.toNumber()).toBe(220000);
  });
  it('never goes negative', () => {
    const max = computeMaxEligibleAmount(policy, { basicSalary: 100000, estimatedNet: 100000, existingOutstanding: 999999 });
    expect(max.toNumber()).toBe(0);
  });
});

describe('installment calculation', () => {
  it('splits evenly over the preferred periods', () => {
    const p = computeInstallmentPlan(policy, { amount: 300000, recoveryType: 'MULTIPLE', preferredPeriods: 3, estimatedNet: 800000, firstPeriod: '2026-02' });
    expect(p.numberOfInstallments).toBe(3);
    expect(p.installment.toNumber()).toBe(100000);
    expect(p.lastRecoveryPeriod).toBe('2026-04');
    expect(p.affordable).toBe(true);
  });
  it('recovers one-time when requested', () => {
    const p = computeInstallmentPlan(policy, { amount: 300000, recoveryType: 'ONE_TIME', preferredPeriods: 1, estimatedNet: 800000, firstPeriod: '2026-02' });
    expect(p.numberOfInstallments).toBe(1);
    expect(p.installment.toNumber()).toBe(300000);
  });
  it('grows periods to satisfy the minimum-remaining-net rule', () => {
    // net 400k, min remaining 200k => affordability cap 200k. 600k over 2 => 300k (too high) grows to 3 => 200k
    const p = computeInstallmentPlan(policy, { amount: 600000, recoveryType: 'MULTIPLE', preferredPeriods: 2, estimatedNet: 400000, firstPeriod: '2026-02' });
    expect(p.installment.toNumber()).toBe(200000);
    expect(p.affordable).toBe(true);
  });
});

describe('assessAdvance', () => {
  it('caps the requested amount at the maximum and flags GCEO threshold', () => {
    const ctx = { basicSalary: 3000000, estimatedNet: 2500000, existingOutstanding: 0 };
    const a = assessAdvance({ ...policy, maxFixedAmount: 1500000, maxPercentBasic: 60, maxPercentNet: 80, minRemainingNet: 0 }, ctx, { amount: 1400000, recoveryType: 'MULTIPLE', preferredPeriods: 3, firstPeriod: '2026-03' });
    expect(a.cappedAmount.toNumber()).toBeLessThanOrEqual(1500000);
    expect(a.requiresGceo).toBe(true); // 1.4M > 1M threshold
  });
});

describe('amortization', () => {
  it('reducing balance clears the principal exactly', () => {
    const s = generateSchedule({ principal: 1200000, interestMethod: 'REDUCING_BALANCE', interestRate: 12, numberOfInstallments: 12, startPeriod: '2026-01' });
    const sumPrincipal = s.rows.reduce((a, r) => a + Number(r.principalDue), 0);
    expect(Math.round(sumPrincipal)).toBe(1200000);
    expect(Number(s.rows[11].closingBalance)).toBe(0);
    expect(s.totalInterest.toNumber()).toBeGreaterThan(0);
  });
  it('flat rate charges the expected total interest', () => {
    const s = generateSchedule({ principal: 1000000, interestMethod: 'FLAT_RATE', interestRate: 10, numberOfInstallments: 12, startPeriod: '2026-01' });
    expect(s.totalInterest.toNumber()).toBe(100000);
    expect(s.totalPayable.toNumber()).toBe(1100000);
  });
  it('no-interest deducts the processing fee upfront', () => {
    const s = generateSchedule({ principal: 600000, interestMethod: 'INTEREST_FREE', numberOfInstallments: 6, processingFee: 6000, startPeriod: '2026-01' });
    expect(s.installment.toNumber()).toBe(100000);
    expect(s.totalInterest.toNumber()).toBe(0);
    expect(s.netDisbursed.toNumber()).toBe(594000);
    expect(Number(s.rows[5].closingBalance)).toBe(0);
  });
});

describe('approval routing', () => {
  it('builds the full manager→hr→finance→final chain', () => {
    expect(buildAdvanceStages(policy, false)).toEqual(['MANAGER', 'HR', 'FINANCE', 'FINAL']);
  });
  it('omits disabled stages', () => {
    expect(buildAdvanceStages({ ...policy, requireHr: false, requireFinance: false }, false)).toEqual(['MANAGER', 'FINAL']);
  });
  it('period arithmetic rolls over the year', () => {
    expect(addPeriods('2026-11', 3)).toBe('2027-02');
  });
});

import { insufficientNetSeverity } from '../src/services/advance/eligibility.service.js';
describe('insufficient net salary rule', () => {
  it('deduct-partial stays silent (engine already deducts what it can)', () => {
    expect(insufficientNetSeverity('DEDUCT_PARTIAL')).toBeNull();
  });
  it('carry-forward is informational', () => {
    expect(insufficientNetSeverity('CARRY_FORWARD')).toBe('INFORMATION');
  });
  it('require-approval forces review', () => {
    expect(insufficientNetSeverity('REQUIRE_APPROVAL')).toBe('HIGH_RISK');
  });
  it('prevent-finalization blocks the run', () => {
    expect(insufficientNetSeverity('PREVENT_FINALIZATION')).toBe('BLOCKING');
  });
});
