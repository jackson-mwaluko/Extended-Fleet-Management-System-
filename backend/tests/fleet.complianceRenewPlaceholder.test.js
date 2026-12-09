import { beforeEach, expect, it, vi } from 'vitest';

// Models the test cares about; any other model answers empty.
const known = {
  complianceDocument: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async ({ data }) => ({ id: 'cd-new', ...data })) },
  driverProfile: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
  driverDocument: { findUnique: vi.fn() },
};
const emptyModel = () => new Proxy({}, { get: (_t, op) => vi.fn(async () => (String(op).startsWith('findMany') ? [] : op === 'count' ? 0 : null)) });
const extra = {};
const prisma = new Proxy(known, {
  get: (target, key) => {
    if (key === '$transaction') return async (fn) => (typeof fn === 'function' ? fn(prisma) : Promise.all(fn));
    if (key === '$executeRaw') return async () => 0;
    if (key in target) return target[key];
    if (typeof key !== 'string' || key === 'then') return undefined;
    extra[key] = extra[key] || emptyModel();
    return extra[key];
  },
});
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), canAccessFleetCompany: vi.fn(async () => true) }));
const { renewDocument } = await import('../src/controllers/fleet/complianceController.js');

const run = async (id, body) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  let error = null;
  await renewDocument({ params: { id }, body, user: { id: 'u1', role: 'COMPLIANCE_MANAGER' }, ip: '::1' }, res, (e) => { error = e; });
  return { res, error };
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.complianceDocument.findUnique.mockResolvedValue(null);
  prisma.driverProfile.findUnique.mockResolvedValue({ id: 'd1', companyId: 'c1', passportNumber: 'TAE000001', licenceNumber: '4002201715' });
});

it('renews a passport that so far exists only on the driver profile', async () => {
  const { res, error } = await run('profile:d1:PASSPORT', { typeCode: 'PASSPORT', number: 'TAE327639', issueDate: '2026-11-28', expiryDate: '2027-03-27', verified: true });
  expect(error).toBeNull();
  expect(res.statusCode).toBe(201);
  expect(prisma.complianceDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({ companyId: 'c1', ownerType: 'DRIVER', driverId: 'd1', typeCode: 'PASSPORT', number: 'TAE327639', isCurrent: true, verificationStatus: 'VERIFIED' }) });
  expect(prisma.driverProfile.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: expect.objectContaining({ passportNumber: 'TAE327639', passportExpiry: new Date('2027-03-27') }) });
});

it('renews a driving licence from the profile and updates the profile licence', async () => {
  const { error } = await run('profile:d1:DRIVING_LICENCE', { typeCode: 'DRIVING_LICENCE', number: '4002201715', issueDate: '2026-11-28', expiryDate: '2031-11-27' });
  expect(error).toBeNull();
  expect(prisma.complianceDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({ typeCode: 'DRIVING_LICENCE', verificationStatus: 'PENDING' }) });
  expect(prisma.driverProfile.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: expect.objectContaining({ licenceExpiry: new Date('2031-11-27'), licenceIssue: new Date('2026-11-28') }) });
});

it('still says not found for an id that is nothing', async () => {
  prisma.driverProfile.findUnique.mockResolvedValue(null);
  const { error } = await run('profile:missing:PASSPORT', { expiryDate: '2027-01-01' });
  expect(error).toMatchObject({ statusCode: 404, message: 'Compliance record not found' });
});
