import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: { employee: { findFirst: vi.fn(), findMany: vi.fn() } } }));
import prisma from '../src/config/prisma.js';
import { resolveCoordinatorEmploymentId } from '../src/services/fleet/coordinatorImportIdentity.js';
const first = { id: 'e1', employeeNo: 'EMP-001', firstName: 'Grace', lastName: 'Kimaro', personalPhone: '0755111222' };
const second = { ...first, id: 'e2', employeeNo: 'EMP-002', personalPhone: '0755333444' };
beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockImplementation(async ({ where }) => [first, second].find((e) => e.employeeNo === where.employeeNo) || null);
  prisma.employee.findMany.mockResolvedValue([first, second]);
});
describe('TC import identity', () => {
  it('distinguishes two coordinators with identical names by Employment ID', async () => {
    expect(await resolveCoordinatorEmploymentId('c1', ' EMP-002 ')).toMatchObject({ employeeId: 'e2', employeeNo: 'EMP-002', name: 'Grace Kimaro' });
    expect(prisma.employee.findFirst.mock.calls[0][0].where).toMatchObject({ companyId: 'c1', deletedAt: null, isActive: true, user: { is: { role: 'TRANSPORT_COORDINATOR', isActive: true } } });
  });
  it('matches a registered phone without needing a name or ID', async () => {
    expect(await resolveCoordinatorEmploymentId('c1', '', '+255 755 333 444')).toMatchObject({ employeeId: 'e2', employeeNo: 'EMP-002', matchedBy: 'registered phone' });
  });
  it('also accepts the linked account phone', async () => {
    prisma.employee.findMany.mockResolvedValue([{ ...first, personalPhone: null, user: { phone: '+255755111222' } }]);
    expect(await resolveCoordinatorEmploymentId('c1', '', '0755111222')).toMatchObject({ employeeId: 'e1' });
  });
  it('rejects unknown IDs instead of falling back to another identifier', async () => {
    await expect(resolveCoordinatorEmploymentId('c1', 'EMP-999', '0755111222')).rejects.toThrow('No active Transport Coordinator');
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });
  it('rejects conflicting ID and phone', async () => {
    await expect(resolveCoordinatorEmploymentId('c1', 'EMP-001', '0755333444')).rejects.toThrow('different coordinators');
  });
  it('rejects ambiguous registered phone numbers', async () => {
    prisma.employee.findMany.mockResolvedValue([first, { ...second, personalPhone: first.personalPhone }]);
    await expect(resolveCoordinatorEmploymentId('c1', '', first.personalPhone)).rejects.toThrow('more than one');
  });
  it('rejects an unregistered phone', async () => {
    await expect(resolveCoordinatorEmploymentId('c1', '', '0755000000')).rejects.toThrow('not registered');
  });
  it('requires at least one identifier', async () => {
    await expect(resolveCoordinatorEmploymentId('c1', '', '')).rejects.toThrow('Employment ID or registered TC Phone');
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });
});
