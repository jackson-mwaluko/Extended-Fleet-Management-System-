import { describe, it, expect } from 'vitest';
import { nameMatchScore, classifyMatch } from '../src/services/payroll/nameMatch.js';
import { buildExceptions } from '../src/services/payroll/exceptions.service.js';

describe('Name matching', () => {
  it('exact match (order-independent)', () => {
    expect(nameMatchScore('John Peter Doe', 'DOE JOHN PETER')).toBe(100);
  });
  it('initial matches full token', () => {
    expect(nameMatchScore('Ramadhani B Masede', 'Ramadhani Bakari Masede')).toBeGreaterThanOrEqual(100);
  });
  it('minor variation (missing middle name) scores partial', () => {
    const s = nameMatchScore('John Doe', 'John Peter Doe');
    expect(s).toBeGreaterThanOrEqual(60);
    expect(s).toBeLessThan(100);
  });
  it('material difference scores low', () => {
    expect(nameMatchScore('John Doe', 'Michael Smith')).toBeLessThan(70);
  });
  it('classification thresholds', () => {
    expect(classifyMatch(100)).toBe('MATCH');
    expect(classifyMatch(80)).toBe('MINOR_VARIATION');
    expect(classifyMatch(40)).toBe('MATERIAL_DIFFERENCE');
  });
});

describe('Exception engine', () => {
  const emp = { firstName: 'John', lastName: 'Doe', nationalId: 'NID1', tin: 'TIN1', socialSecurityNumber: 'NSSF1' };
  const okTotals = { netPay: 500000, nssfEmployee: 50000 };

  it('flags missing salary structure as BLOCKING', () => {
    const ex = buildExceptions([{ employeeId: 'e1', employee: emp, salaryStructureMissing: true, totals: okTotals }]);
    expect(ex.find((e) => e.code === 'MISSING_SALARY_STRUCTURE')?.severity).toBe('BLOCKING');
  });
  it('flags negative net as BLOCKING (a run cannot pay below zero)', () => {
    const ex = buildExceptions([{ employeeId: 'e1', employee: emp, totals: { netPay: -100, nssfEmployee: 0 }, bankAccount: { accountName: 'John Doe', accountNumber: 'A1', verificationStatus: 'VERIFIED' } }]);
    expect(ex.find((e) => e.code === 'NEGATIVE_NET')?.severity).toBe('BLOCKING');
  });
  it('flags bank name mismatch as CRITICAL', () => {
    const ex = buildExceptions([{ employeeId: 'e1', employee: emp, totals: okTotals, bankAccount: { accountName: 'Totally Different', accountNumber: 'A1', verificationStatus: 'VERIFIED' } }]);
    expect(ex.find((e) => e.code === 'BANK_NAME_MISMATCH')?.severity).toBe('CRITICAL');
  });
  it('detects duplicate bank accounts across employees', () => {
    const ex = buildExceptions([
      { employeeId: 'e1', employee: emp, totals: okTotals, bankAccount: { accountName: 'John Doe', accountNumber: 'SAME', verificationStatus: 'VERIFIED' } },
      { employeeId: 'e2', employee: { firstName: 'Jane', lastName: 'Roe', nationalId: 'NID2', tin: 'T2', socialSecurityNumber: 'N2' }, totals: okTotals, bankAccount: { accountName: 'Jane Roe', accountNumber: 'SAME', verificationStatus: 'VERIFIED' } },
    ]);
    expect(ex.some((e) => e.code === 'DUPLICATE_BANK')).toBe(true);
  });
  it('flags unverified bank as HIGH_RISK', () => {
    const ex = buildExceptions([{ employeeId: 'e1', employee: emp, totals: okTotals, bankAccount: { accountName: 'John Doe', accountNumber: 'A1', verificationStatus: 'UNVERIFIED' } }]);
    expect(ex.find((e) => e.code === 'UNVERIFIED_BANK')?.severity).toBe('HIGH_RISK');
  });
});
