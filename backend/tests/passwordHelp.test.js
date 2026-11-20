import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  employee: { findFirst: vi.fn(), findUnique: vi.fn() },
  driverProfile: { findFirst: vi.fn() },
  vehicle: { findUnique: vi.fn() },
  user: { findMany: vi.fn() },
}));
const notify = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify, default: { notify } }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({ operationalCoordinatorIdForVehicle: vi.fn(async () => 'tcEmp') }));

const { canReceiveEmail, passwordHelpers, askForPasswordReset, _resetPasswordHelpThrottle } = await import('../src/services/passwordHelp.service.js');

beforeEach(() => {
  vi.clearAllMocks(); _resetPasswordHelpThrottle();
  db.employee.findFirst.mockResolvedValue({ id: 'emp1', companyId: 'c1' });
  db.driverProfile.findFirst.mockResolvedValue({ companyId: 'c1', assignedVehicleId: 'v1', assignedCoordinatorId: null });
  db.vehicle.findUnique.mockResolvedValue({ assignedCoordinatorId: 'tcEmp' });
  db.employee.findUnique.mockResolvedValue({ userId: 'tcUser' });
  db.user.findMany.mockImplementation(async ({ where }) => (where.role?.in ? [{ id: 'tm1' }, { id: 'om1' }] : [{ id: 'admin1' }]));
});

describe('who can receive a reset email', () => {
  it('real addresses yes; drivers’ stand-in addresses no', () => {
    expect(canReceiveEmail('jane@sixcontinental.africa')).toBe(true);
    expect(canReceiveEmail('t168eqh@driver.fleetops.local')).toBe(false);
    expect(canReceiveEmail('')).toBe(false);
    expect(canReceiveEmail('not-an-email')).toBe(false);
  });
});

describe('asking for a reset', () => {
  const driver = { id: 'd1', role: 'DRIVER', username: 'T168EQH', firstName: 'Ali', companyId: 'c1' };

  it("a driver's TC (who runs the truck now) and the Transport / Operations Managers", async () => {
    const helpers = await passwordHelpers(driver);
    expect(helpers.map((h) => h.userId)).toEqual(['tcUser', 'tm1', 'om1']);
    expect(helpers[0].link).toBe('/fleet/drivers');
  });

  it('anyone else: the ICT and Super Admins', async () => {
    const helpers = await passwordHelpers({ id: 'u9', role: 'EMPLOYEE', companyId: 'c1' });
    expect(helpers).toEqual([{ userId: 'admin1', link: '/users' }]);
  });

  it('tells them once, and not again within 15 minutes', async () => {
    expect(await askForPasswordReset(driver, 0)).toBe(3);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'tcUser', title: 'Password reset requested', message: expect.stringContaining('T168EQH') }));
    expect(await askForPasswordReset(driver, 60_000)).toBe(0);
    expect(await askForPasswordReset(driver, 16 * 60_000)).toBe(3);
  });
});
