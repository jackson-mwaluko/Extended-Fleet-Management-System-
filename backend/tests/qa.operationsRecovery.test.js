import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Fixes from the operations and recovery QA run (13 Dec 2026):
 *  - a driver fine can be recovered from pay only after its final approval;
 *  - paying an approved trip expense (facilitation) or a garage writes only fields
 *    that model has (TripExpense has no payrollExported; a job's status is its repair stage);
 *  - notifications with a caller's own type (FUEL_LOSS, LOAN, ...) are stored, not lost.
 */
const P = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => null) }));
vi.mock('../src/services/notificationVisibility.service.js', () => ({ canReceiveNotification: vi.fn(async () => true) }));
vi.mock('../src/services/queue.js', () => ({ enqueueEmail: vi.fn() }));
vi.mock('../src/services/push.service.js', () => ({ sendPush: vi.fn() }));
vi.mock('../src/services/eventBus.js', () => ({ publish: vi.fn() }));
vi.mock('../src/utils/payrollAccess.js', () => ({ payrollScopeWhere: vi.fn(async () => ({})), canAccessPayrollCompany: vi.fn(async () => true) }));

const { markPayablePaid } = await import('../src/services/fleet/payables.service.js');
const { notify, toNotificationType } = await import('../src/services/notification.service.js');

beforeEach(() => { for (const k of Object.keys(P)) delete P[k]; });

describe('paying an approved fleet payable', () => {
  const capture = () => { const calls = []; return { calls, updateMany: async (a) => { calls.push(a); return { count: 1 }; } }; };

  it('an approved trip expense (facilitation) is paid without payroll fields', async () => {
    const m = capture(); P.tripExpense = m;
    await expect(markPayablePaid({ model: 'tripExpense', record: { id: 'e1', status: 'APPROVED' } }, { id: 'u1' })).rejects.toThrow(/payment reference/);
    await markPayablePaid({ model: 'tripExpense', record: { id: 'e1', status: 'APPROVED' } }, { id: 'u1' }, { reference: 'RCPT-77', evidenceKey: 'uploads/r.jpg', paymentMethod: 'CASH', paidOn: '2026-12-01' });
    expect(m.calls[0].data).toEqual({ paymentRequestId: null, status: 'PAID', paidAt: new Date('2026-12-01'), paidById: 'u1', paidVia: 'DIRECT', paymentReference: 'RCPT-77', paymentEvidenceKey: 'uploads/r.jpg', paidAccountId: null });
    expect(m.calls[0].where).toEqual({ id: 'e1', status: { in: ['APPROVED', 'SENT_TO_TREASURY'] } });
  });

  it('a driver earning still clears its payroll flag', async () => {
    const m = capture(); P.fleetEarning = m;
    await markPayablePaid({ model: 'fleetEarning', record: { id: 'm1', status: 'APPROVED', payrollExported: false } }, { id: 'u1' }, { reference: 'RCPT-77', evidenceKey: 'uploads/r.jpg', paymentMethod: 'CASH', paidOn: '2026-12-01' });
    expect(m.calls[0].data).toMatchObject({ paymentRequestId: null, payrollExported: false, status: 'PAID', paidVia: 'DIRECT', paymentMethod: 'CASH' });
  });

  it('a garage payment on a job marks the payment, not the repair stage', async () => {
    const m = capture(); P.workshopJob = m;
    await markPayablePaid({ model: 'workshopJob', record: { id: 'j1', status: 'RELEASED', approvalStatus: 'APPROVED' } }, { id: 'u1' });
    expect(m.calls[0].data).toEqual({ paymentRequestId: null, approvalStatus: 'PAID' });
  });
});

describe('notifications with a caller\'s own type', () => {
  it('maps every type to one the database accepts', () => {
    expect(['FLEET', 'SHEQ', 'LEAVE', 'SYSTEM'].map(toNotificationType)).toEqual(['FLEET', 'SHEQ', 'LEAVE', 'SYSTEM']);
    expect(['FUEL_LOSS', 'COMPLIANCE', 'WORKSHOP_JOB', 'TRIP_OVER_BUDGET'].map(toNotificationType)).toEqual(['FLEET', 'FLEET', 'FLEET', 'FLEET']);
    expect(['LOAN', 'ADVANCE', 'OVERTIME', undefined].map(toNotificationType)).toEqual(['SYSTEM', 'SYSTEM', 'SYSTEM', 'SYSTEM']);
  });

  it('the driver\'s fuel-loss notice is stored (it used to be rejected by the database)', async () => {
    const stored = [];
    P.user = { findUnique: async () => ({ email: null, notifyInApp: true, notifyEmail: false }) };
    P.notification = { create: async ({ data }) => { stored.push(data); return { id: 'n1', ...data }; } };
    const n = await notify({ userId: 'drv', type: 'FUEL_LOSS', severity: 'WARNING', title: 'Fuel used above expected on trip TRIP-7', message: 'Please explain', link: '/fuel?tab=loss&case=c1' });
    expect(n).toBeTruthy();
    expect(stored[0]).toMatchObject({ userId: 'drv', type: 'FLEET', severity: 'WARNING', title: 'Fuel used above expected on trip TRIP-7' });
  });
});

describe('recovering a driver fine from pay', () => {
  const run = async (approvalStatus) => {
    P.fine = { findUnique: async () => ({ id: 'f1', companyId: 'c1', responsibleParty: 'DRIVER', status: 'CONFIRMED', approvalStatus, currency: 'TZS', amount: 30000, driverId: 'd1' }) };
    P.driverProfile = { findUnique: async () => null }; // stops the handler just after the approval gate
    const { recoverFine } = await import('../src/controllers/payroll/deductionController.js');
    const next = vi.fn();
    await recoverFine({ params: { fineId: 'f1' }, user: { id: 'hr', role: 'SUPER_ADMIN' }, body: { instalments: 2 } }, { status: vi.fn().mockReturnThis(), json: vi.fn() }, next);
    return next.mock.calls[0]?.[0]?.message || '';
  };

  it('refuses a fine still waiting for its manager or final review', async () => {
    expect(await run('SUBMITTED')).toMatch(/not been fully approved/);
    expect(await run('MANAGER_APPROVED')).toMatch(/not been fully approved/);
    expect(await run('REJECTED')).toMatch(/cancelled or rejected/);
  });

  it('lets a finally approved fine through the gate', async () => {
    // Past the gate, the handler moves on to the driver's employee link.
    expect(await run('SENT_TO_TREASURY')).toMatch(/not linked to an employee/);
    expect(await run('GM_APPROVED')).toMatch(/not linked to an employee/);
  });
});
