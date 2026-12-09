// The payroll engine against the Tanzania payroll specification: every PAYE
// band edge, flat PAYE, HESLB, health insurance, assigned deductions, the
// deduction cap, proration before statutory deductions, rounding, and the rule
// that net pay is never negative.
import { describe, it, expect } from 'vitest';
import { computePaye, computeFlatPaye, computeNssf, prorationFactor, calculateEmployee } from '../src/services/payroll/calcEngine.js';

// The seeded resident bands (migration 20261209140000_payroll_engine).
const BANDS = [
  { lowerBound: 0, upperBound: 270000, rate: 0, baseTax: 0 },
  { lowerBound: 270000, upperBound: 520000, rate: 8, baseTax: 0 },
  { lowerBound: 520000, upperBound: 760000, rate: 20, baseTax: 20000 },
  { lowerBound: 760000, upperBound: 1000000, rate: 25, baseTax: 68000 },
  { lowerBound: 1000000, upperBound: null, rate: 30, baseTax: 128000 },
];
const NSSF = { employeeRate: 10, employerRate: 10 };
const base = (over = {}) => ({ basicSalary: 1000000, taxBands: BANDS, nssfRule: NSSF, nssfArrangement: '10_10', ...over });

describe('PAYE at every band edge (monthly, resident, primary)', () => {
  const cases = [
    [0, 0], [269999, 0], [270000, 0], [270001, 0.08],
    [519999, 19999.92], [520000, 20000], [520001, 20000.2],
    [759999, 67999.8], [760000, 68000], [760001, 68000.25],
    [999999, 127999.75], [1000000, 128000], [1000001, 128000.3],
    [2500000, 578000],
  ];
  it.each(cases)('taxable %d pays %d', (income, expected) => {
    expect(computePaye(income, BANDS).toNumber()).toBe(expected);
  });

  it('bands are continuous: one shilling either side of an edge moves PAYE by at most the higher rate', () => {
    for (const edge of [270000, 520000, 760000, 1000000]) {
      const below = computePaye(edge - 1, BANDS);
      const at = computePaye(edge, BANDS);
      const above = computePaye(edge + 1, BANDS);
      expect(at.minus(below).toNumber()).toBeLessThanOrEqual(0.3);
      expect(above.minus(at).toNumber()).toBeLessThanOrEqual(0.3);
      expect(above.gte(at)).toBe(true);
    }
  });

  it('no bands means no PAYE rather than an invented rate', () => {
    expect(computePaye(900000, []).toNumber()).toBe(0);
  });
});

describe('Flat PAYE', () => {
  it('non-resident 15% of taxable income', () => {
    const r = calculateEmployee(base({ flatPaye: { rate: 15, basis: 'TAXABLE' } }));
    // gross 1,000,000, NSSF 100,000, taxable 900,000
    expect(r.totals.paye.toNumber()).toBe(135000);
  });
  it('secondary employment 30%, on gross when the rule says so', () => {
    const r = calculateEmployee(base({ flatPaye: { rate: 30, basis: 'GROSS' } }));
    expect(r.totals.paye.toNumber()).toBe(300000);
  });
  it('computeFlatPaye never goes negative', () => {
    expect(computeFlatPaye(-10, 15).toNumber()).toBe(0);
  });
});

describe('The 13-step order', () => {
  it('NSSF comes off before PAYE, employer costs sit on top of gross, net = gross - deductions', () => {
    const r = calculateEmployee(base({
      components: [{ code: 'HOUSE', name: 'Housing', type: 'EARNING', calcBasis: 'FIXED', amount: 200000, isPensionable: false }],
      sdl: { rate: 3.5, headcount: 25, threshold: 10 }, wcf: { rate: 0.5 },
    }));
    const t = r.totals;
    expect(t.grossPay.toNumber()).toBe(1200000);
    expect(t.nssfEmployee.toNumber()).toBe(100000);
    expect(t.taxableIncome.toNumber()).toBe(1100000);
    expect(t.paye.toNumber()).toBe(158000);
    expect(t.netPay.toNumber()).toBe(t.grossPay.minus(t.totalDeductions).toNumber());
    expect(t.employerCost.toNumber()).toBe(1200000 + 100000 + 42000 + 6000);
    // Employer contributions never reduce net pay.
    expect(t.netPay.toNumber()).toBe(942000);
    expect(r.deductions.map((d) => d.code)).toEqual(['NSSF', 'PAYE']);
  });

  it('SDL and WCF are not charged when no rule supplies a rate', () => {
    const r = calculateEmployee(base());
    expect(r.totals.sdl.toNumber()).toBe(0);
    expect(r.totals.wcf.toNumber()).toBe(0);
  });

  it('SDL is exempt below the headcount threshold', () => {
    const r = calculateEmployee(base({ sdl: { rate: 3.5, headcount: 9, threshold: 10 } }));
    expect(r.totals.sdl.toNumber()).toBe(0);
  });
});

describe('Unpaid leave and absence are prorated before statutory deductions', () => {
  it('three unpaid days on FIXED_30 cut basic, NSSF and PAYE', () => {
    const factor = prorationFactor({ method: 'FIXED_30', periodStart: '2026-11-01', periodEnd: '2026-11-30', unpaidLeaveDays: 3 });
    expect(factor.toNumber()).toBe(0.9);
    const r = calculateEmployee(base({ proration: factor }));
    expect(r.totals.basicSalary.toNumber()).toBe(900000);
    expect(r.totals.nssfEmployee.toNumber()).toBe(90000);
    expect(r.totals.taxableIncome.toNumber()).toBe(810000);
    expect(r.totals.paye.toNumber()).toBe(80500); // 68,000 + 25% of 50,000
  });

  it('WORKING_DAYS counts Monday to Friday only', () => {
    // Nov 2026 has 21 weekdays; joining Monday 16 Nov leaves 11.
    const f = prorationFactor({ method: 'WORKING_DAYS', periodStart: '2026-11-01', periodEnd: '2026-11-30', joinDate: '2026-11-16' });
    expect(f.toNumber()).toBeCloseTo(11 / 21, 6);
  });

  it('a leaver before the period starts earns nothing', () => {
    expect(prorationFactor({ periodStart: '2026-11-01', periodEnd: '2026-11-30', exitDate: '2026-10-20' }).toNumber()).toBe(0);
  });
});

describe('NSSF arrangements', () => {
  it('employer-funded moves the whole contribution to the employer', () => {
    const r = computeNssf({ base: 1000000, employeeRate: 10, employerRate: 10, arrangement: 'EMPLOYER_FUNDED' });
    expect(r.employee.toNumber()).toBe(0);
    expect(r.employer.toNumber()).toBe(200000);
  });
});

describe('HESLB', () => {
  it('15% of basic for a beneficiary', () => {
    const r = calculateEmployee(base({ heslb: { applicable: true, rate: 15, basis: 'BASIC', balance: 5000000 } }));
    expect(r.totals.heslb.toNumber()).toBe(150000);
    expect(r.deductions.map((d) => d.code)).toEqual(['NSSF', 'PAYE', 'HESLB']);
  });
  it('an authorised higher rate is used as given', () => {
    const r = calculateEmployee(base({ heslb: { applicable: true, rate: 20, basis: 'BASIC', balance: 5000000 } }));
    expect(r.totals.heslb.toNumber()).toBe(200000);
  });
  it('never more than the balance owed', () => {
    const r = calculateEmployee(base({ heslb: { applicable: true, rate: 15, basis: 'BASIC', balance: 42000 } }));
    expect(r.totals.heslb.toNumber()).toBe(42000);
  });
  it('stops at zero and says so', () => {
    const r = calculateEmployee(base({ heslb: { applicable: true, rate: 15, basis: 'BASIC', balance: 0 } }));
    expect(r.totals.heslb.toNumber()).toBe(0);
    expect(r.flags.heslbStopped).toBe(true);
  });
  it('non-beneficiaries pay nothing', () => {
    expect(calculateEmployee(base({ heslb: { applicable: false, rate: 15 } })).totals.heslb.toNumber()).toBe(0);
  });
  it('is tagged so locking can reduce the balance', () => {
    const r = calculateEmployee(base({ heslb: { applicable: true, rate: 15, basis: 'BASIC', balance: 900000 } }));
    expect(r.deductions.find((d) => d.code === 'HESLB').sourceType).toBe('HESLB');
  });
});

describe('Health insurance', () => {
  it('employee share is deducted after PAYE, employer share is a cost only', () => {
    const plain = calculateEmployee(base());
    const r = calculateEmployee(base({ health: { applicable: true, code: 'NHIF', name: 'NHIF', employeeRate: 3, employerRate: 3, basis: 'BASIC' } }));
    expect(r.totals.paye.toNumber()).toBe(plain.totals.paye.toNumber());
    expect(r.totals.healthEmployee.toNumber()).toBe(30000);
    expect(r.totals.netPay.toNumber()).toBe(plain.totals.netPay.toNumber() - 30000);
    expect(r.employerContributions.find((c) => c.code === 'NHIF_ER').amount.toNumber()).toBe(30000);
    expect(r.totals.employerCost.toNumber()).toBe(plain.totals.employerCost.toNumber() + 30000);
  });
  it('respects a maximum', () => {
    const r = calculateEmployee(base({ health: { applicable: true, code: 'NHIF', employeeRate: 3, employerRate: 3, basis: 'BASIC', maxAmount: 20000 } }));
    expect(r.totals.healthEmployee.toNumber()).toBe(20000);
  });
});

describe('Loans, advances and assigned deductions', () => {
  it('each takes the lesser of its instalment and the balance', () => {
    const r = calculateEmployee(base({
      loans: [{ id: 'l1', code: 'LN-1', installment: 100000, outstanding: 35000 }],
      advances: [{ id: 'a1', code: 'ADV-1', installment: 50000, outstanding: 400000 }],
    }));
    expect(r.totals.loanDeduction.toNumber()).toBe(35000);
    expect(r.totals.advanceDeduction.toNumber()).toBe(50000);
    expect(r.deductions.find((d) => d.code === 'LN-1')).toMatchObject({ sourceType: 'LOAN', sourceId: 'l1' });
  });

  it('assigned deductions: fixed, percent of basic, percent of gross, and an instalment balance', () => {
    const r = calculateEmployee(base({
      components: [{ code: 'TRANS', name: 'Transport', type: 'EARNING', calcBasis: 'FIXED', amount: 100000 }],
      assignments: [
        { id: 'd1', code: 'UNION', name: 'Union dues', method: 'PERCENT_BASIC', percentage: 2 },
        { id: 'd2', code: 'WELF', name: 'Welfare', method: 'FIXED', amount: 10000 },
        { id: 'd3', code: 'SACCO', name: 'SACCO', method: 'PERCENT_GROSS', percentage: 5 },
        { id: 'd4', code: 'UNIFORM', name: 'Uniform recovery', method: 'FIXED', amount: 30000, remaining: 12000 },
      ],
    }));
    const amt = (c) => r.deductions.find((d) => d.code === c)?.amount.toNumber();
    expect(amt('UNION')).toBe(20000);
    expect(amt('WELF')).toBe(10000);
    expect(amt('SACCO')).toBe(55000);
    expect(amt('UNIFORM')).toBe(12000);
    expect(r.totals.otherDeductions.toNumber()).toBe(97000);
  });

  it('the deduction cap limits voluntary deductions, never statutory ones', () => {
    const r = calculateEmployee(base({
      maxDeductionPercent: 10, // 100,000 of a 1,000,000 gross
      loans: [{ id: 'l1', code: 'LN-1', installment: 80000, outstanding: 800000 }],
      assignments: [{ id: 'd1', code: 'SACCO', name: 'SACCO', method: 'FIXED', amount: 50000 }],
    }));
    expect(r.totals.nssfEmployee.toNumber()).toBe(100000);
    expect(r.totals.loanDeduction.toNumber()).toBe(80000);
    expect(r.deductions.find((d) => d.code === 'SACCO').amount.toNumber()).toBe(20000);
    expect(r.shortfalls).toEqual([expect.objectContaining({ code: 'SACCO', capped: true })]);
  });

  it('net pay is never negative, whatever is scheduled', () => {
    const r = calculateEmployee(base({
      basicSalary: 300000,
      loans: [{ id: 'l1', code: 'LN-1', installment: 500000, outstanding: 900000 }],
      adjustments: [{ type: 'DEDUCTION', code: 'FINE', name: 'Traffic fine', amount: 400000 }],
    }));
    expect(r.totals.netPay.toNumber()).toBe(0);
    expect(r.shortfalls.map((s) => s.code)).toEqual(['LN-1', 'FINE']);
  });

  it('a deduction awaiting approval is not taken', () => {
    const r = calculateEmployee(base({ adjustments: [{ type: 'DEDUCTION', code: 'DMG', name: 'Damage', amount: 50000, requiresApproval: true, approved: false }] }));
    expect(r.deductions.find((d) => d.code === 'DMG')).toBeUndefined();
  });
});

describe('Exemptions and rounding', () => {
  it('a PAYE-exempt employee still pays NSSF', () => {
    const r = calculateEmployee(base({ payeExempt: true }));
    expect(r.totals.paye.toNumber()).toBe(0);
    expect(r.totals.nssfEmployee.toNumber()).toBe(100000);
  });
  it('ROUND_0 gives whole shillings', () => {
    const r = calculateEmployee(base({ basicSalary: 300001, rounding: 'ROUND_0' }));
    // taxable 270,000.90 → PAYE 0.07 → 0
    expect(r.totals.nssfEmployee.toNumber()).toBe(30000);
    expect(Number.isInteger(r.totals.netPay.toNumber())).toBe(true);
  });
});
