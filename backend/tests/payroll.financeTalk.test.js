import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ comments: [], grants: [], run: null, notified: [] }));
const prisma = vi.hoisted(() => ({
  payrollAccessGrant: { findMany: vi.fn(async ({ where }) => db.grants.filter((g) => where.permission.in.includes(g.permission))) },
  operationalComment: {
    findMany: vi.fn(async ({ distinct }) => (distinct ? [...new Map(db.comments.map((c) => [c.userId, { userId: c.userId }])).values()] : db.comments)),
    create: vi.fn(async ({ data }) => { const row = { id: `c${db.comments.length + 1}`, createdAt: new Date(), ...data }; db.comments.push(row); return row; }),
  },
  user: { findUnique: vi.fn(async () => ({ firstName: 'Asha', lastName: 'HR' })), findMany: vi.fn(async () => []) },
  payrollRun: { findUnique: vi.fn(async () => db.run) },
  payrollApproval: { findMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notified.push(n); return n; }) }));

const { mergePayrollLines } = await import('../src/services/finance/payrollPrivacy.service.js');
const { foldSmallTeams, monthsBack } = await import('../src/services/finance/payrollInsights.service.js');
const { addNote, announceStatus, announcePosted, holders } = await import('../src/services/payroll/talk.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  db.comments = []; db.notified = [];
  db.grants = [
    { userId: 'hr1', permission: 'payroll.hr.approve' },
    { userId: 'fin1', permission: 'payroll.finance.approve' },
    { userId: 'pay1', permission: 'payroll.payment.mark' },
  ];
  db.run = { id: 'run1', companyId: 'c1', reference: 'PR-2026-12', status: 'PENDING_FINANCE_REVIEW', preparedById: 'prep1' };
});

describe('salaries stay private in Finance', () => {
  it('merges driver payroll per truck and month, without who was paid', () => {
    const lines = [
      { source: 'PAYROLL', vehicleId: 'v1', driverId: 'd1', employeeId: 'e1', amount: 400000, currency: 'TZS', date: '2026-11-30', label: 'Driver payroll 2026-11 · 20 days' },
      { source: 'PAYROLL', vehicleId: 'v1', driverId: 'd2', employeeId: 'e2', amount: 150000, currency: 'TZS', date: '2026-11-30', label: 'Driver payroll 2026-11 · 10 days' },
      { source: 'FUEL', vehicleId: 'v1', amount: 90000, currency: 'TZS', date: '2026-11-12' },
    ];
    const out = mergePayrollLines(lines);
    expect(out).toHaveLength(2);
    const pay = out.find((l) => l.source === 'PAYROLL');
    expect(pay).toMatchObject({ amount: 550000, driverId: null, employeeId: null, label: 'Driver payroll 2026-11 (combined)' });
    expect(out.reduce((s, l) => s + l.amount, 0)).toBe(640000); // totals unchanged
  });

  it('folds teams smaller than three people together', () => {
    const rows = [
      { department: 'Fleet', headcount: 12, gross: 9e6, employerCost: 1.1e7 },
      { department: 'ICT', headcount: 1, gross: 2e6, employerCost: 2.4e6 },
      { department: 'Legal', headcount: 2, gross: 3e6, employerCost: 3.5e6 },
    ];
    const out = foldSmallTeams(rows);
    expect(out.map((r) => r.department)).toEqual(['Fleet', 'Smaller teams']);
    expect(out[1]).toMatchObject({ headcount: 3, employerCost: 5.9e6 });
    // A lone small team is not shown on its own, even folded.
    expect(foldSmallTeams([rows[0], rows[1]])[1]).toMatchObject({ department: 'Other', employerCost: null, hidden: true });
    expect(foldSmallTeams(rows, true)).toHaveLength(3);
    expect(monthsBack('2026-01', 1)).toBe('2025-12');
  });
});

describe('HR and Finance on a payroll run', () => {
  it('posts a note and tells the reviewers of the waiting stage and the preparer', async () => {
    const note = await addNote(db.run, { id: 'hr1' }, 'NSSF for drivers rose 8% — new hires in Fleet.');
    expect(note).toMatchObject({ body: 'NSSF for drivers rose 8% — new hires in Fleet.', stage: 'FINANCE_REVIEW' });
    expect(db.comments[0]).toMatchObject({ entityType: 'PAYROLL_RUN', entityId: 'run1', isInternal: true });
    expect(db.notified.map((n) => n.userId).sort()).toEqual(['fin1', 'prep1']);
    expect(db.notified[0].link).toBe('/payroll/runs/run1');
  });

  it('refuses an empty note', async () => {
    await expect(addNote(db.run, { id: 'hr1' }, '   ')).rejects.toThrow('Write a message first.');
  });

  it('tells Finance when the run reaches finance review, and payers once it is posted', async () => {
    expect(await announceStatus('run1', 'hr1')).toBe(1);
    expect(db.notified[0]).toMatchObject({ userId: 'fin1', title: 'PR-2026-12 is waiting for Finance' });
    db.notified = [];
    expect(await announcePosted('run1', 'lock1')).toBe(1);
    expect(db.notified[0]).toMatchObject({ userId: 'pay1', title: 'PR-2026-12 is posted to Finance' });
  });

  it('routes ordered final approval notifications to the executive currently needed', async () => {
    db.run = { ...db.run, status: 'PENDING_FINAL_APPROVAL', finalApprovalMode: 'GCFO_THEN_GCEO' };
    db.grants.push({ userId: 'gcfo1', permission: 'payroll.final.approve' }, { userId: 'gceo1', permission: 'payroll.final.approve' });
    prisma.payrollApproval.findMany.mockResolvedValueOnce([
      { stage: 'GCFO_FINAL_APPROVAL', decision: 'APPROVED' },
      { stage: 'GCEO_FINAL_APPROVAL', decision: 'PENDING' },
    ]);
    prisma.user.findMany.mockResolvedValueOnce([{ id: 'gceo1' }]);
    await announceStatus('run1', 'gcfo1');
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['gcfo1', 'gceo1'] }, role: { in: ['GCEO'] }, isActive: true } }));
    expect(db.notified.map((notice) => notice.userId)).toEqual(['gceo1']);
  });

  it('tells the preparer when a run is returned', async () => {
    db.run = { ...db.run, status: 'CALCULATED' };
    await announceStatus('run1', 'fin1', { decision: 'RETURNED', comment: 'Overtime for Nov missing' });
    expect(db.notified[0]).toMatchObject({ userId: 'prep1', title: 'PR-2026-12 was returned for changes', severity: 'WARNING' });
    expect(await holders(['payroll.finance.approve'], 'c1')).toEqual(['fin1']);
  });
});
