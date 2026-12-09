// Payroll dashboard: names side by side, display settings, and this month against last month.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  return {
    default: {
      payrollRun: { findMany: fn() },
      payrollPeriod: { findMany: fn() },
      payrollRunEmployee: { findMany: fn() },
      employee: { groupBy: fn(), findMany: fn() },
      employeeIdentityRecord: { findMany: fn(), upsert: fn() },
      employeeNameVariation: { create: fn() },
      driverProfile: { findMany: fn() },
      employeeBankAccount: { findMany: fn() },
      setting: { findUnique: fn(), upsert: fn() },
    },
  };
});

import prisma from '../src/config/prisma.js';
import { describeDifference, namesFor, needsReview, acceptDifference, ACCOUNT_CONTEXT } from '../src/services/payroll/names.service.js';
import { cleanDisplay, getDisplaySettings, DEFAULT_DISPLAY } from '../src/services/payroll/displaySettings.service.js';
import { dashboard, changeReasons, monthsEnding, previousMonth } from '../src/services/payroll/dashboard.service.js';

beforeEach(() => vi.clearAllMocks());

describe('name differences in words', () => {
  it.each([
    ['John A. Mnyonge', 'JOHN A MNYONGE', null],
    ['John A. Mnyonge', 'John A. Mnyongee', 'Spelling (extra "e")'],
    ['Ally H. Msangi', 'Ally H. Msang', 'Missing "i"'],
    ['Emmanuel P. Komba', 'Emanuel P. Komba', 'Missing "m"'],
    ['Peter Juma', 'Petro Juma', 'Spelling (2 letters)'],
    ['Asha Rajab Ali', 'Asha Ali', 'Missing name "Rajab"'],
    ['Juma Ally', 'Ally Juma', 'Names in a different order'],
    ['Ramadhani Bakari Masede', 'Ramadhani B Masede', 'Bakari shortened to "B"'],
    ['Neema Said', 'Grace Mollel', 'Different names'],
    ['Asha Juma Ali', 'Asha Ally Hassan', 'Spelling (2 letters), Missing name "Juma", Extra name "Hassan"'],
  ])('%s vs %s', (registered, account, issue) => {
    const d = describeDifference(registered, account);
    expect(d.issue).toBe(issue);
    expect(d.same).toBe(issue == null);
  });
});

describe('names for payroll', () => {
  beforeEach(() => {
    prisma.employee.findMany.mockResolvedValue([
      { id: 'd1', firstName: 'John', middleName: 'A', lastName: 'Mnyonge', staffType: 'DRIVER' },
      { id: 's1', firstName: 'Asha', lastName: 'Ali', staffType: 'STAFF' },
      { id: 's2', firstName: 'Neema', lastName: 'Said', staffType: 'STAFF' },
    ]);
    prisma.employeeIdentityRecord.findMany.mockResolvedValue([
      { employeeId: 's1', nidaName: 'Asha Rajab Ali', payrollName: 'Asha Ali', nameVariations: [{ sourceName: 'ASHA RAJAB ALI', comparedName: 'Asha Ali' }] },
    ]);
    prisma.driverProfile.findMany.mockResolvedValue([{ employeeId: 'd1', licenceName: 'John A. Mnyonge' }]);
    prisma.employeeBankAccount.findMany.mockResolvedValue([
      { employeeId: 'd1', accountName: 'John A. Mnyongee', paymentMethod: 'BANK_TRANSFER' },
      { employeeId: 's1', accountName: 'Asha Ali', paymentMethod: 'BANK_TRANSFER' },
      { employeeId: 's2', accountName: 'xx', mobileRegisteredName: 'Neema Said', paymentMethod: 'MOBILE_MONEY' },
    ]);
  });

  it('uses the licence for drivers, NIDA for staff, and the mobile money name for mobile payments', async () => {
    const names = await namesFor(['d1', 's1', 's2']);
    expect(names.get('d1')).toMatchObject({ registeredName: 'John A. Mnyonge', registeredSource: 'LICENCE', accountName: 'John A. Mnyongee', accountSource: 'BANK', issue: 'Spelling (extra "e")', accepted: false });
    expect(names.get('s1')).toMatchObject({ registeredSource: 'NIDA', issue: 'Missing name "Rajab"', accepted: true });
    expect(names.get('s2')).toMatchObject({ registeredSource: 'LEGAL', accountName: 'Neema Said', accountSource: 'MOBILE', same: true });
    expect([...names.values()].filter(needsReview)).toHaveLength(1);
  });

  it('stores an accepted difference as a verified variation', async () => {
    prisma.employeeIdentityRecord.upsert.mockResolvedValue({ id: 'idr1' });
    prisma.employeeNameVariation.create.mockImplementation(async ({ data }) => data);
    const v = await acceptDifference('c1', 'd1', { userId: 'u1', reason: 'Bank typo, letter on file' });
    expect(prisma.employeeIdentityRecord.upsert.mock.calls[0][0].create).toMatchObject({ companyId: 'c1', employeeId: 'd1', licenceName: 'John A. Mnyonge', bankAccountName: 'John A. Mnyongee' });
    expect(v).toMatchObject({ identityRecordId: 'idr1', context: ACCOUNT_CONTEXT, sourceName: 'John A. Mnyonge', comparedName: 'John A. Mnyongee', status: 'VERIFIED_VARIATION', approved: true, approvedById: 'u1', reason: 'Bank typo, letter on file' });
  });
});

describe('display settings', () => {
  it('defaults what is missing, drops unknown keys and keeps at least one name on', async () => {
    expect(cleanDisplay({ names: { payroll: false, registered: false, account: false }, cards: { gross: false, junk: true }, population: 'DRIVERS', months: 12 }))
      .toEqual({ ...DEFAULT_DISPLAY, names: { payroll: true, registered: false, account: false }, cards: { ...DEFAULT_DISPLAY.cards, gross: false }, population: 'DRIVERS', months: 12 });
    prisma.setting.findUnique.mockResolvedValue({ value: '{"months":5,"names":{"account":false}}' });
    expect(await getDisplaySettings('c1')).toEqual({ ...DEFAULT_DISPLAY, names: { ...DEFAULT_DISPLAY.names, account: false } });
  });
});

describe('this month against last month', () => {
  it('counts months back across the year', () => {
    expect(previousMonth('2026-01')).toBe('2025-12');
    expect(monthsEnding('2026-02', 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('says why one person\'s pay moved', () => {
    expect(changeReasons(
      { category: 'DRIVER', basicSalary: 500000, grossPay: 900000, totalDeductions: 100000, prorationFactor: 1 },
      { category: 'DRIVER', basicSalary: 550000, grossPay: 700000, totalDeductions: 100000, prorationFactor: 0.5 },
    )).toEqual(['Paid for 50% of the month (was 100%)', 'Basic salary +50,000', 'Trip pay, allowances and overtime −250,000']);
  });

  const line = (employeeId, run, category, gross, net, extra = {}) => ({ employeeId, payrollRunId: run, category, basicSalary: gross / 2, grossPay: gross, netPay: net, totalDeductions: gross - net, employerCost: gross * 1.1, prorationFactor: 1, ...extra });

  beforeEach(() => {
    prisma.payrollRun.findMany.mockResolvedValue([
      { id: 'rDec2', periodId: 'pDec', reference: 'PR-4', category: null, status: 'CALCULATED', currency: 'TZS', employeeCount: 1, totalGross: 0, totalNet: 0, createdAt: new Date('2026-12-20') },
      { id: 'rDec', periodId: 'pDec', reference: 'PR-3', category: null, status: 'PENDING_HR_REVIEW', currency: 'TZS', employeeCount: 3, totalGross: 0, totalNet: 0, createdAt: new Date('2026-12-15') },
      { id: 'rNov', periodId: 'pNov', reference: 'PR-2', category: null, status: 'PAID', currency: 'TZS', employeeCount: 3, totalGross: 0, totalNet: 0, createdAt: new Date('2026-11-15') },
      { id: 'rDraft', periodId: 'pJan', reference: 'PR-5', category: null, status: 'DRAFT', currency: 'TZS', employeeCount: 0, totalGross: 0, totalNet: 0, createdAt: new Date('2026-12-21') },
    ]);
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'pNov', periodCode: '2026-11' }, { id: 'pDec', periodCode: '2026-12' }, { id: 'pJan', periodCode: '2027-01' }]);
    prisma.employee.groupBy.mockResolvedValue([{ staffType: 'DRIVER', _count: { _all: 128 } }, { staffType: 'STAFF', _count: { _all: 80 } }, { staffType: 'CASUAL', _count: { _all: 9 } }]);
    prisma.payrollRunEmployee.findMany.mockImplementation(async ({ where, distinct }) => {
      if (distinct) return [{ employeeId: 'back' }]; // paid in an earlier month
      return [
        line('stay', 'rNov', 'DRIVER', 1000, 800), line('gone', 'rNov', 'NORMAL_STAFF', 600, 500), line('same', 'rNov', 'NORMAL_STAFF', 400, 300),
        line('stay', 'rDec', 'DRIVER', 1200, 950), line('new', 'rDec', 'DRIVER', 700, 600), line('same', 'rDec', 'NORMAL_STAFF', 400, 300),
        line('back', 'rDec', 'NORMAL_STAFF', 300, 250),
        line('stay', 'rDec2', 'DRIVER', 1300, 1000), // a later re-run for one person wins
      ].filter((l) => where.payrollRunId.in.includes(l.payrollRunId));
    });
    prisma.employee.findMany.mockResolvedValue([
      { id: 'new', employeeNo: 'DR-1', firstName: 'Juma', lastName: 'Ali', staffType: 'DRIVER', status: 'ACTIVE', employmentStartDate: new Date('2026-12-03') },
      { id: 'back', employeeNo: 'ST-9', firstName: 'Rehema', lastName: 'K', staffType: 'STAFF', status: 'ACTIVE', employmentStartDate: new Date('2024-01-01') },
      { id: 'gone', employeeNo: 'ST-2', firstName: 'Paul', lastName: 'M', staffType: 'STAFF', status: 'RESIGNED', terminationDate: new Date('2026-11-30') },
      { id: 'stay', employeeNo: 'DR-7', firstName: 'Hamisi', lastName: 'S', staffType: 'DRIVER', status: 'ACTIVE' },
    ]);
    prisma.employeeIdentityRecord.findMany.mockResolvedValue([]);
    prisma.driverProfile.findMany.mockResolvedValue([{ employeeId: 'stay', licenceName: 'Hamisi Seif' }]);
    prisma.employeeBankAccount.findMany.mockResolvedValue([{ employeeId: 'stay', accountName: 'Hamisi Sefu', paymentMethod: 'BANK_TRANSFER' }]);
  });

  it('adds up from last month to this month: new, left and changed, with reasons', async () => {
    const d = await dashboard({ companyId: 'c1' }, { months: 3 });
    expect(d.period).toBe('2026-12');
    expect(d.previousPeriod).toBe('2026-11');
    expect(d.final).toBe(false);
    expect(d.personnel).toEqual({ total: 217, drivers: 128, staff: 89 });
    expect(d.current).toMatchObject({ headcount: 4, drivers: 2, staff: 2, gross: 2700, net: 2150 });
    expect(d.previous).toMatchObject({ headcount: 3, gross: 2000, net: 1600 });
    expect(d.movement).toMatchObject({ joinedCount: 2, leftCount: 1, continuingCount: 2, changedCount: 1, increased: 1, decreased: 0 });
    expect(d.movement.bridge).toEqual({ previousGross: 2000, joinedGross: 1000, leftGross: -600, changeGross: 300, currentGross: 2700 });
    const b = d.movement.bridge;
    expect(b.previousGross + b.joinedGross + b.leftGross + b.changeGross).toBe(b.currentGross);
    expect(d.movement.joined.map((p) => [p.employeeNo, p.reason])).toEqual([['DR-1', 'Joined on 2026-12-03'], ['ST-9', 'Back on payroll (not paid in 2026-11)']]);
    expect(d.movement.left).toEqual([expect.objectContaining({ employeeNo: 'ST-2', reason: 'Resigned on 2026-11-30', exited: true, gross: 600 })]);
    expect(d.movement.changed[0]).toMatchObject({ employeeNo: 'DR-7', grossBefore: 1000, grossNow: 1300, grossChange: 300, reasons: ['Basic salary +150', 'Trip pay, allowances and overtime +150', 'Deductions +100'] });
    expect(d.trend.map((t) => [t.period, t.gross, t.hasData])).toEqual([['2026-10', 0, false], ['2026-11', 2000, true], ['2026-12', 2700, true]]);
    expect(d.review.runs).toBe(1);
    expect(d.discrepancies).toEqual([expect.objectContaining({ employeeNo: 'DR-7', registeredName: 'Hamisi Seif', accountName: 'Hamisi Sefu', issue: 'Spelling (2 letters)' })]);
    expect(d.recentRuns.map((r) => r.reference)).toEqual(['PR-4', 'PR-3', 'PR-2', 'PR-5']);
  });

  it('narrows the figures to drivers or staff', async () => {
    const drivers = await dashboard({ companyId: 'c1' }, { population: 'DRIVERS' });
    expect(drivers.current).toMatchObject({ headcount: 2, gross: 2000 });
    expect(drivers.movement).toMatchObject({ joinedCount: 1, leftCount: 0 });
    const staff = await dashboard({ companyId: 'c1' }, { population: 'STAFF' });
    expect(staff.current).toMatchObject({ headcount: 2, gross: 700 });
    expect(staff.movement).toMatchObject({ joinedCount: 1, leftCount: 1 });
    expect(staff.discrepancies).toEqual([]);
  });
});
