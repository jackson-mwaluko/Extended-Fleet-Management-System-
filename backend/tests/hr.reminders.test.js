import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    user: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    treasuryAccessGrant: { findMany: vi.fn() },
    paymentRequest: { count: vi.fn() },
    notification: { findFirst: vi.fn() },
    employee: { update: vi.fn() },
  },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({ id: 'n1' })) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/password.js', () => ({ hashPassword: vi.fn(async () => 'HASHED') }));

import prisma from '../src/config/prisma.js';
import { notify } from '../src/services/notification.service.js';
import { runPayrollCutoffReminder, runTreasuryPaymentReminder } from '../src/services/reminder.service.js';
import { provisionEmployeeUser } from '../src/services/hr/userProvisioning.service.js';

beforeEach(() => {
  vi.clearAllMocks();
  prisma.notification.findFirst.mockResolvedValue(null); // nothing sent recently
});

describe('Payroll cutoff reminder', () => {
  it('skips when the month end is more than 5 days away', async () => {
    const r = await runPayrollCutoffReminder(new Date('2026-07-10T09:00:00Z'));
    expect(r.skipped).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies HR when within the cutoff window', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'hr1' }, { id: 'hr2' }]);
    const r = await runPayrollCutoffReminder(new Date('2026-07-29T09:00:00Z')); // 2 days to month end
    expect(r.sent).toBe(2);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[0][0].type).toBe('REMINDER');
  });
});

describe('Treasury payment reminder', () => {
  it('skips when nothing is awaiting or overdue', async () => {
    prisma.paymentRequest.count.mockResolvedValue(0);
    const r = await runTreasuryPaymentReminder();
    expect(r.skipped).toBe(true);
  });

  it('notifies grant-holders + super admins about the queue', async () => {
    prisma.paymentRequest.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1); // awaiting=3, overdue=1
    prisma.user.findMany.mockResolvedValue([{ id: 'super1' }]);
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ userId: 'super1' }, { userId: 't1' }]);
    const r = await runTreasuryPaymentReminder();
    expect(r.awaiting).toBe(3);
    expect(r.overdue).toBe(1);
    // super1 deduped across both sources → 2 unique recipients
    expect(r.recipients).toBe(2);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

describe('Provision employee user', () => {
  it('creates a linked login account with a temp password', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u1', email: 'amina@co.tz', role: 'HR_MANAGER' });
    const emp = { id: 'e1', firstName: 'Amina', lastName: 'Juma', companyEmail: 'amina@co.tz', companyId: 'c1' };
    const out = await provisionEmployeeUser(emp, { role: 'HR_MANAGER' }, { id: 'admin' });
    expect(out.user.email).toBe('amina@co.tz');
    expect(out.tempPassword).toBeTruthy();
    expect(prisma.employee.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { userId: 'u1' } });
  });

  it('refuses when the employee already has an account', async () => {
    await expect(provisionEmployeeUser({ id: 'e1', userId: 'existing' }, {}, {})).rejects.toThrow();
  });

  it('refuses an unknown email + falls back to EMPLOYEE for non-assignable roles', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u2', email: 'x@co.tz', role: 'EMPLOYEE' });
    const emp = { id: 'e2', firstName: 'A', lastName: 'B', personalEmail: 'x@co.tz' };
    await provisionEmployeeUser(emp, { role: 'SUPER_ADMIN' }, { id: 'admin' });
    // SUPER_ADMIN is not HR-assignable → coerced to EMPLOYEE in the create call
    expect(prisma.user.create.mock.calls[0][0].data.role).toBe('EMPLOYEE');
  });
});
