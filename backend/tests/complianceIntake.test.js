import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  vehicle: { findMany: vi.fn() },
  trailer: { findMany: vi.fn() },
  driverProfile: { findMany: vi.fn() },
  employee: { findMany: vi.fn() },
  user: { findMany: vi.fn(), findUnique: vi.fn(async () => ({ firstName: 'Jared', lastName: 'Mukuyu' })) },
  fleetBundleAssignment: { findMany: vi.fn() },
  complianceDocument: { findMany: vi.fn() },
}));
const notify = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify, default: { notify } }));
vi.mock('../src/config/logger.js', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const intake = await import('../src/services/fleet/complianceIntake.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ['vehicle', 'trailer', 'driverProfile']) db[m].findMany.mockResolvedValue([]);
  // Compliance staff by role; Transport / Operations Managers by role; the duty holders by bundle.
  db.user.findMany.mockImplementation(async ({ where }) => (where?.role?.in?.includes('COMPLIANCE_MANAGER') ? [{ id: 'cm' }, { id: 'co' }] : where?.role ? [{ id: 'tm' }] : []));
  db.fleetBundleAssignment.findMany.mockResolvedValue([{ userId: 'ao' }]);
  db.employee.findMany.mockResolvedValue([]);
  db.complianceDocument.findMany.mockResolvedValue([]);
});

describe('telling Compliance about new trucks, trailers and drivers', () => {
  it('sends one notice per person for a single new truck, linking to its compliance page', async () => {
    await intake.announceNewAssets('VEHICLE', 'c1', [{ id: 'v1', label: 'T123ABC' }]);
    expect(db.user.findMany.mock.calls.some(([q]) => JSON.stringify(q.where.role) === JSON.stringify({ in: ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'] }))).toBe(true);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'cm', title: 'New truck added: T123ABC', link: '/compliance/trucks/v1', severity: 'ACTION_REQUIRED',
    }));
    // The fleet people hear too, with a link to the truck page.
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'tm', link: '/fleet/vehicles/v1/360' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'ao', link: '/fleet/vehicles/v1/360' }));
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it('gathers a bulk import into one notice', async () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, label: `T${i}` }));
    await intake.announceNewAssets('TRAILER', 'c1', items);
    const call = notify.mock.calls.map(([c]) => c).find((c) => c.userId === 'cm');
    expect(call.title).toBe('7 new trailers added');
    expect(call.message).toContain('and 2 more');
    expect(call.link).toBe('/compliance/trailers?new=1');
  });

  it('sends nothing when nobody is there to tell', async () => {
    db.user.findMany.mockResolvedValue([]);
    db.fleetBundleAssignment.findMany.mockResolvedValue([]);
    expect(await intake.announceNewAssets('DRIVER', 'c1', [{ id: 'd1', label: 'Juma' }])).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('only announces rows that were really saved, grouped by company', async () => {
    intake.queueNewAsset('VEHICLE', 'v1');
    intake.queueNewAsset('VEHICLE', 'v2');
    intake.queueNewAsset('VEHICLE', 'gone'); // rolled back
    db.vehicle.findMany.mockResolvedValue([
      { id: 'v1', companyId: 'c1', registrationNumber: 'T1' },
      { id: 'v2', companyId: 'c2', registrationNumber: 'T2' },
    ]);
    await intake.flushNewAssets();
    const titles = notify.mock.calls.map((c) => c[0].title);
    expect(titles).toContain('New truck added: T1');
    expect(titles).toContain('New truck added: T2');
  });

  it('watches creates through Prisma middleware', async () => {
    let mw;
    const client = { $use: (fn) => { mw = fn; } };
    expect(intake.installNewAssetWatch(client)).toBe(true);
    expect(intake.installNewAssetWatch(client)).toBe(false);
    const out = await mw({ model: 'Trailer', action: 'create' }, async () => ({ id: 'tr9' }));
    expect(out).toEqual({ id: 'tr9' });
    db.trailer.findMany.mockResolvedValue([{ id: 'tr9', companyId: 'c1', registrationNumber: 'T9TR' }]);
    await intake.flushNewAssets();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'New trailer added: T9TR', link: '/compliance/trailers/tr9' }));
  });
});

describe('the list of new ones still without documents', () => {
  it('leaves out those that already have a document, and names drivers', async () => {
    db.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T1', createdAt: new Date() }, { id: 'v2', registrationNumber: 'T2', createdAt: new Date() }]);
    db.driverProfile.findMany.mockResolvedValue([{ id: 'd1', employeeId: 'e1', createdAt: new Date() }]);
    db.employee.findMany.mockResolvedValue([{ id: 'e1', firstName: 'Juma', lastName: 'Ali' }]);
    db.complianceDocument.findMany.mockImplementation(async ({ where }) => (where.vehicleId ? [{ vehicleId: 'v2' }] : []));
    const out = await intake.newAssetsAwaitingCompliance('c1');
    expect(out.trucks.map((t) => t.label)).toEqual(['T1']);
    expect(out.trucks[0].path).toBe('/compliance/trucks/v1');
    expect(out.drivers[0].label).toBe('Juma Ali');
    expect(out.total).toBe(2);
  });
});

describe('asking Compliance to check an uploaded document', () => {
  it('tells Compliance, not the person who uploaded it', async () => {
    db.user.findMany.mockResolvedValue([{ id: 'cm' }, { id: 'u1' }]);
    await intake.askComplianceToCheck({ companyId: 'c1', ownerType: 'TRAILER', ownerId: 't1', label: 'T538ETQ', document: 'registration card', uploaderId: 'u1' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'cm', title: 'New registration card to check: T538ETQ', link: '/compliance/trailers/t1', severity: 'ACTION_REQUIRED' }));
    expect(notify.mock.calls[0][0].message).toContain('by Jared Mukuyu');
  });
});
