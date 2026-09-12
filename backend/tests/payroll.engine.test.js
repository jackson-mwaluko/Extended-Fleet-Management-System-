import { describe, it, expect } from 'vitest';
import { computePaye, computeNssf, computeSdl, computeWcf, prorationFactor, calculateEmployee } from '../src/services/payroll/calcEngine.js';

const BANDS = [
  { lowerBound: 0, upperBound: 270000, rate: 0, baseTax: 0 },
  { lowerBound: 270000, upperBound: 520000, rate: 8, baseTax: 0 },
  { lowerBound: 520000, upperBound: 760000, rate: 20, baseTax: 20000 },
  { lowerBound: 760000, upperBound: 1000000, rate: 25, baseTax: 68000 },
  { lowerBound: 1000000, upperBound: null, rate: 30, baseTax: 128000 },
];

describe('PAYE progressive bands (Tanzania)', () => {
  const cases = [[200000, 0], [270000, 0], [400000, 10400], [520000, 20000], [600000, 36000], [760000, 68000], [1000000, 128000], [1500000, 278000]];
  it.each(cases)('taxable %d → PAYE %d', (income, expected) => {
    expect(computePaye(income, BANDS).toNumber()).toBe(expected);
  });
  it('never negative', () => expect(computePaye(-500, BANDS).toNumber()).toBe(0));
});

describe('NSSF', () => {
  it('10/10 arrangement splits evenly', () => {
    const r = computeNssf({ base: 800000, employeeRate: 10, employerRate: 10, arrangement: '10_10' });
    expect(r.employee.toNumber()).toBe(80000);
    expect(r.employer.toNumber()).toBe(80000);
  });
  it('5/15 arrangement overrides rates', () => {
    const r = computeNssf({ base: 1000000, employeeRate: 10, employerRate: 10, arrangement: '5_15' });
    expect(r.employee.toNumber()).toBe(50000);
    expect(r.employer.toNumber()).toBe(150000);
  });
  it('respects a max cap', () => {
    const r = computeNssf({ base: 5000000, employeeRate: 10, employerRate: 10, maxAmount: 200000 });
    expect(r.employee.toNumber()).toBe(200000);
  });
});

describe('SDL & WCF (employer-only)', () => {
  it('SDL 3.5% above threshold', () => expect(computeSdl({ qualifyingGross: 1000000, rate: 3.5, headcount: 20, threshold: 10 }).toNumber()).toBe(35000));
  it('SDL zero below headcount threshold', () => expect(computeSdl({ qualifyingGross: 1000000, rate: 3.5, headcount: 4, threshold: 10 }).toNumber()).toBe(0));
  it('SDL zero when exempt', () => expect(computeSdl({ qualifyingGross: 1000000, rate: 3.5, headcount: 20, threshold: 10, exempt: true }).toNumber()).toBe(0));
  it('WCF 0.5%', () => expect(computeWcf({ qualifyingGross: 1000000, rate: 0.5 }).toNumber()).toBe(5000));
});

describe('Proration', () => {
  it('full month = 1', () => expect(prorationFactor({ method: 'CALENDAR_DAYS', periodStart: '2026-01-01', periodEnd: '2026-01-31' }).toNumber()).toBe(1));
  it('join mid-month (FIXED_30)', () => expect(prorationFactor({ method: 'FIXED_30', periodStart: '2026-01-01', periodEnd: '2026-01-31', joinDate: '2026-01-16', fixedMonthDays: 30 }).toNumber()).toBeCloseTo(0.533333, 5));
  it('unpaid leave reduces factor', () => {
    const f = prorationFactor({ method: 'FIXED_30', periodStart: '2026-01-01', periodEnd: '2026-01-31', unpaidLeaveDays: 3, fixedMonthDays: 30 }).toNumber();
    expect(f).toBeCloseTo(0.9, 5);
  });
});

describe('Full employee calculation', () => {
  it('computes gross, NSSF, PAYE, net, SDL, WCF and employer cost', () => {
    const r = calculateEmployee({
      basicSalary: 1000000,
      components: [{ code: 'HOUSING', name: 'Housing', type: 'EARNING', calcBasis: 'FIXED', amount: 200000, isPensionable: false }],
      taxBands: BANDS, nssfRule: { employeeRate: 10, employerRate: 10 }, nssfArrangement: '10_10',
      sdl: { rate: 3.5, headcount: 20, threshold: 10 }, wcf: { rate: 0.5 },
    });
    const t = r.totals;
    expect(t.grossPay.toNumber()).toBe(1200000);
    expect(t.pensionable.toNumber()).toBe(1000000);
    expect(t.nssfEmployee.toNumber()).toBe(100000);
    expect(t.taxableIncome.toNumber()).toBe(1100000);
    expect(t.paye.toNumber()).toBe(158000);
    expect(t.netPay.toNumber()).toBe(942000);
    expect(t.sdl.toNumber()).toBe(42000);
    expect(t.wcf.toNumber()).toBe(6000);
    expect(t.employerCost.toNumber()).toBe(1348000);
  });

  it('caps loan recovery at outstanding and never drives net negative', () => {
    const r = calculateEmployee({
      basicSalary: 300000, taxBands: BANDS, nssfRule: { employeeRate: 10, employerRate: 10 }, nssfArrangement: '10_10',
      loans: [{ code: 'LN1', installment: 500000, outstanding: 40000 }],
      advances: [{ code: 'AD1', installment: 999999, outstanding: 999999 }],
    });
    // Loan capped at 40k outstanding; advance can only take remaining net, never below 0.
    expect(r.totals.loanDeduction.toNumber()).toBe(40000);
    expect(r.totals.netPay.toNumber()).toBeGreaterThanOrEqual(0);
  });

  it('PAYE-exempt employee pays no PAYE', () => {
    const r = calculateEmployee({ basicSalary: 2000000, taxBands: BANDS, payeExempt: true, nssfRule: { employeeRate: 10, employerRate: 10 } });
    expect(r.totals.paye.toNumber()).toBe(0);
  });
});
