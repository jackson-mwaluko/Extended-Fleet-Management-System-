import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ employee: { findFirst: vi.fn() }, driverProfile: { updateMany: vi.fn(async () => ({ count: 1 })) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { syncDriverPhoto } = await import('../src/controllers/profileController.js');

describe("a driver's own photo on the Fleet screens", () => {
  it('fills an empty driver photo, or replaces their previous upload, never an official one', async () => {
    db.employee.findFirst.mockResolvedValue({ id: 'e1' });
    expect(await syncDriverPhoto('u1', 'https://x/old.jpg', 'https://x/new.jpg')).toBe(1);
    const { where, data } = db.driverProfile.updateMany.mock.calls[0][0];
    expect(where.employeeId).toBe('e1');
    expect(where.OR).toEqual([{ profilePhotoUrl: null }, { profilePhotoUrl: '' }, { profilePhotoUrl: 'https://x/old.jpg' }]);
    // Only the address is shared: Fleet replacing its photo never deletes the driver's file.
    expect(data).toEqual({ profilePhotoUrl: 'https://x/new.jpg', profilePhotoKey: null });
  });

  it('does nothing for someone who is not an employee driver', async () => {
    db.employee.findFirst.mockResolvedValue(null);
    db.driverProfile.updateMany.mockClear();
    expect(await syncDriverPhoto('u2', null, 'https://x/a.jpg')).toBe(0);
    expect(db.driverProfile.updateMany).not.toHaveBeenCalled();
  });
});
