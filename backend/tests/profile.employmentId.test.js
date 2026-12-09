import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  user: { findUnique: vi.fn(), update: vi.fn() },
  employee: { findFirst: vi.fn(async () => null), updateMany: vi.fn(async () => ({ count: 0 })) },
  driverProfile: { updateMany: vi.fn(async () => ({ count: 0 })) },
} }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/storage.service.js', () => ({ storeFile: vi.fn(), deleteFile: vi.fn(), keyFromUrl: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { getProfile, updateProfile, updateNotificationPrefs } from '../src/controllers/profileController.js';

const account = { id: 'u1', role: 'TRANSPORT_COORDINATOR', employee: { employeeNo: 'EMP-0231', deletedAt: null } };
beforeEach(() => {
  vi.clearAllMocks();
  prisma.user.findUnique.mockResolvedValue(account);
  prisma.user.update.mockResolvedValue(account);
});
it('returns the signed-in user’s linked Employment ID', async () => {
  const res = { json: vi.fn() }, next = vi.fn();
  await getProfile({ user: { id: 'u1' } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(prisma.user.findUnique.mock.calls[0][0]).toMatchObject({ where: { id: 'u1' }, include: { employee: { select: { employeeNo: true } } } });
  expect(res.json.mock.calls[0][0].data.employeeNo).toBe('EMP-0231');
});
it('keeps Employment ID read-only during profile edits', async () => {
  const res = { json: vi.fn() }, next = vi.fn();
  await updateProfile({ user: { id: 'u1' }, body: { firstName: 'Grace', employeeNo: 'EMP-OTHER' } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(prisma.user.update.mock.calls[0][0].data).toEqual({ firstName: 'Grace' });
  expect(res.json.mock.calls[0][0].data.employeeNo).toBe('EMP-0231');
});
it('preserves Employment ID when notification preferences are saved', async () => {
  const res = { json: vi.fn() }, next = vi.fn();
  await updateNotificationPrefs({ user: { id: 'u1' }, body: { notifyEmail: false } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].data.employeeNo).toBe('EMP-0231');
});
it.each([null, { employeeNo: 'OLD', deletedAt: new Date() }])('does not invent an Employment ID for a missing or deleted employee link', async (employee) => {
  prisma.user.findUnique.mockResolvedValue({ ...account, employee });
  const res = { json: vi.fn() };
  await getProfile({ user: { id: 'u1' } }, res, vi.fn());
  expect(res.json.mock.calls[0][0].data.employeeNo).toBeNull();
});
