import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({ settings: new Map() }));
const prisma = vi.hoisted(() => ({
  setting: {
    findUnique: vi.fn(async ({ where }) => (store.settings.has(where.key) ? { key: where.key, value: store.settings.get(where.key) } : null)),
    upsert: vi.fn(async ({ where, create, update }) => { store.settings.set(where.key, (store.settings.has(where.key) ? update : create).value); }),
    deleteMany: vi.fn(async ({ where }) => { store.settings.delete(where.key); }),
  },
  user: { findUnique: vi.fn(async () => ({ passwordHash: 'h:app-pass' })) },
  employee: { findFirst: vi.fn(), findMany: vi.fn(async () => []) },
  salaryAdvanceRequest: { findUnique: vi.fn(), update: vi.fn(async ({ where }) => ({ id: where.id, status: 'CANCELLED' })), findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/config/env.js', () => ({ env: { jwt: { accessSecret: 'test-secret' } } }));
vi.mock('../src/utils/password.js', () => ({
  hashPassword: vi.fn(async (p) => `h:${p}`),
  comparePassword: vi.fn(async (p, h) => h === `h:${p}`),
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));

import * as privacy from '../src/services/advance/salaryPrivacy.service.js';
import { computeMaxEligibleAmount, limitPercent } from '../src/services/advance/eligibility.service.js';
import { cancelRequest, employeeLimits, myRequests } from '../src/controllers/advance/advanceController.js';

const run = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await handler({ user: { id: 'u1' }, query: {}, params: {}, body: {}, headers: {}, ...req }, res, (e) => { error = e; });
  return { res, error };
};

beforeEach(() => { vi.clearAllMocks(); store.settings.clear(); privacy.resetAttempts(); });

describe('salary PIN and reveal', () => {
  it('needs the app password to set a PIN and refuses easy PINs', async () => {
    await expect(privacy.setPin('u1', { password: 'wrong', pin: '4831' })).rejects.toThrow(/app password/);
    await expect(privacy.setPin('u1', { password: 'app-pass', pin: '1111' })).rejects.toThrow(/harder to guess/);
    await expect(privacy.setPin('u1', { password: 'app-pass', pin: '12' })).rejects.toThrow(/4 to 6 digits/);
    await privacy.setPin('u1', { password: 'app-pass', pin: '4831' });
    expect(await privacy.hasPin('u1')).toBe(true);
    expect(store.settings.get('salaryPin:u1')).toBe('h:4831');
  });

  it('reveals with the PIN or the app password, and the token works only for that user', async () => {
    await privacy.setPin('u1', { password: 'app-pass', pin: '4831' });
    const { token } = await privacy.reveal('u1', { pin: '4831' });
    expect(privacy.isRevealed({ user: { id: 'u1' }, headers: { 'x-salary-reveal': token } })).toBe(true);
    expect(privacy.isRevealed({ user: { id: 'u2' }, headers: { 'x-salary-reveal': token } })).toBe(false);
    expect(privacy.isRevealed({ user: { id: 'u1' }, headers: {} })).toBe(false);
    const byPassword = await privacy.reveal('u1', { password: 'app-pass' });
    expect(byPassword.token).toBeTruthy();
  });

  it('asks for a PIN to be set before using one', async () => {
    await expect(privacy.reveal('u1', { pin: '4831' })).rejects.toThrow(/not set a PIN/);
  });

  it('locks after five wrong tries', async () => {
    await privacy.setPin('u1', { password: 'app-pass', pin: '4831' });
    for (let i = 0; i < 4; i += 1) await expect(privacy.reveal('u1', { pin: '0000' })).rejects.toThrow(/(try|tries) left/);
    await expect(privacy.reveal('u1', { pin: '0000' })).rejects.toThrow(/Too many/);
    await expect(privacy.reveal('u1', { pin: '4831' })).rejects.toMatchObject({ statusCode: 429 });
  });

  it('hides salary figures and the employee record until revealed', () => {
    const preview = { context: { employee: { id: 'e1', nationalId: 'X' }, basicSalary: 1200000, estimatedNet: 900000, existingOutstanding: 180000 }, assessment: { maxEligible: 600000, remainingNet: 800000, cappedAmount: 100000, installment: 33333 } };
    const hidden = privacy.maskPreview(preview, false);
    expect(hidden.masked).toBe(true);
    expect(hidden.context).toMatchObject({ basicSalary: null, estimatedNet: null, existingOutstanding: 180000, employeeId: 'e1' });
    expect(hidden.context.employee).toBeUndefined();
    expect(hidden.assessment).toMatchObject({ maxEligible: null, remainingNet: null, installment: 33333 });
    expect(privacy.maskPreview(preview, true).context.basicSalary).toBe(1200000);
  });
});

describe('HR limit per employee', () => {
  const policy = { maxPercentBasic: 50, maxPercentNet: 40, maxFixedAmount: 1000000 };

  it('replaces the policy percentages but keeps the fixed maximum', () => {
    expect(computeMaxEligibleAmount(policy, { basicSalary: 1000000, estimatedNet: 800000 }).toNumber()).toBe(320000);
    expect(computeMaxEligibleAmount(policy, { basicSalary: 1000000, estimatedNet: 800000, employeePercent: 70 }).toNumber()).toBe(700000);
    expect(computeMaxEligibleAmount(policy, { basicSalary: 2000000, estimatedNet: 1600000, employeePercent: 70 }).toNumber()).toBe(1000000);
    expect(limitPercent(policy, { percent: 30 })).toBe(30);
    expect(limitPercent(policy, null)).toBe(50);
  });

  it('saves, lists and removes a limit for an employee in the company', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
    const { res, error } = await run(employeeLimits.save, { params: { employeeId: 'e1' }, body: { percent: 30, note: 'New starter' }, actingCompanyId: 'c1' });
    expect(error).toBeNull();
    expect(res.body.data).toMatchObject({ percent: 30, note: 'New starter', setById: 'u1' });
    expect(prisma.employee.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'c1' }) }));

    prisma.employee.findMany.mockResolvedValue([{ id: 'e1', employeeNo: 'E-1', firstName: 'Test', lastName: 'Driver', department: { name: 'Transport' } }]);
    const listed = await run(employeeLimits.list, { actingCompanyId: 'c1' });
    expect(listed.res.body.data).toEqual([expect.objectContaining({ employeeId: 'e1', name: 'Test Driver', percent: 30, department: 'Transport' })]);

    await run(employeeLimits.remove, { params: { employeeId: 'e1' } });
    expect(await privacy.employeeLimit('e1')).toBeNull();
  });

  it('refuses a percentage outside 0–100 and an unknown employee', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
    expect((await run(employeeLimits.save, { params: { employeeId: 'e1' }, body: { percent: 120 } })).error.message).toMatch(/at most 100/);
    prisma.employee.findFirst.mockResolvedValue(null);
    expect((await run(employeeLimits.save, { params: { employeeId: 'zz' }, body: { percent: 20 } })).error.statusCode).toBe(404);
  });
});

describe('my requests', () => {
  it('hides salary snapshots unless revealed', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1' });
    prisma.salaryAdvanceRequest.findMany.mockResolvedValue([{ id: 'a1', requestedAmount: 300000, currentSalarySnapshot: 1200000, maxEligibleSnapshot: 600000 }]);
    const { res } = await run(myRequests, {});
    expect(res.body.data[0]).toMatchObject({ requestedAmount: 300000, currentSalarySnapshot: null, maxEligibleSnapshot: null });
  });

  it('lets only the applicant cancel, and only while it is waiting', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1' });
    prisma.salaryAdvanceRequest.findUnique.mockResolvedValue({ id: 'a1', employeeId: 'e2', status: 'PENDING_HR' });
    expect((await run(cancelRequest, { params: { id: 'a1' } })).error.statusCode).toBe(404);
    prisma.salaryAdvanceRequest.findUnique.mockResolvedValue({ id: 'a1', employeeId: 'e1', status: 'DISBURSED' });
    expect((await run(cancelRequest, { params: { id: 'a1' } })).error.message).toMatch(/no longer be cancelled/);
    prisma.salaryAdvanceRequest.findUnique.mockResolvedValue({ id: 'a1', employeeId: 'e1', status: 'PENDING_HR' });
    const ok = await run(cancelRequest, { params: { id: 'a1' } });
    expect(ok.error).toBeNull();
    expect(prisma.salaryAdvanceRequest.update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { status: 'CANCELLED' } });
  });
});
