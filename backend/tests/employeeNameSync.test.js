import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ employee: { updateMany: vi.fn(async () => ({ count: 1 })) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { syncEmployeeName } = await import('../src/services/employeeNameSync.js');

describe("a person's name on their employee record", () => {
  it('follows the name changed on their login', async () => {
    expect(await syncEmployeeName('u1', { firstName: ' Edwin ', lastName: 'Ngoya' })).toBe(1);
    expect(db.employee.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', deletedAt: null }, data: { firstName: 'Edwin', lastName: 'Ngoya' } });
  });

  it('never blanks a name', async () => {
    db.employee.updateMany.mockClear();
    expect(await syncEmployeeName('u1', { firstName: '', lastName: undefined })).toBe(0);
    expect(db.employee.updateMany).not.toHaveBeenCalled();
  });
});
