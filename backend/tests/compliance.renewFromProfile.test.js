import { beforeEach, describe, expect, it, vi } from 'vitest';

// A driver's licence or passport known only from the driver profile (or an
// older driver-document upload) is shown with an id like
// "profile:<driverId>:PASSPORT". Renewing it must record the first real
// compliance document instead of failing with "Compliance record not found".
const db = vi.hoisted(() => {
  const tx = { $executeRaw: vi.fn(async () => 1), complianceDocument: { updateMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async ({ data }) => ({ id: 'new1', ...data })) } };
  return {
    tx,
    complianceDocument: { findUnique: vi.fn(async () => null) },
    driverProfile: { findUnique: vi.fn(), update: vi.fn(async ({ data }) => data) },
    driverDocument: { findUnique: vi.fn() },
    fleetComplianceRequirement: { findFirst: vi.fn(async () => ({ required: true })) },
    $transaction: vi.fn(async (fn) => fn(tx)),
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), canAccessFleetCompany: vi.fn(async () => true) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/fleet/compliance.service.js', async (orig) => ({ ...(await orig()), ensureDefaultRequirements: vi.fn(async () => {}) }));

const { renewDocument } = await import('../src/controllers/fleet/complianceController.js');

const call = async (id, body) => {
  let status = 200;
  let json;
  let error;
  const res = { status: (s) => { status = s; return res; }, json: (b) => { json = b; return res; } };
  await new Promise((resolve) => {
    renewDocument({ params: { id }, body, user: { id: 'u1', role: 'SUPER_ADMIN' }, ip: '::1' }, res, (e) => { error = e; resolve(); });
    setTimeout(resolve, 30);
  });
  return { status, json, error };
};

beforeEach(() => {
  vi.clearAllMocks();
  db.driverProfile.findUnique.mockResolvedValue({ id: 'd1', companyId: 'c1', passportNumber: 'TAE327639', licenceNumber: '4002201715' });
});

describe('renewing a driver document that so far lives on the profile', () => {
  it('records the first passport compliance document from the profile', async () => {
    const { status, json, error } = await call('profile:d1:PASSPORT', { number: 'TAE327639', issueDate: '2026-11-28', expiryDate: '2027-03-27', verified: true });
    expect(error).toBeUndefined();
    expect(status).toBe(201);
    expect(db.tx.complianceDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({ companyId: 'c1', ownerType: 'DRIVER', driverId: 'd1', typeCode: 'PASSPORT', number: 'TAE327639', isCurrent: true, verificationStatus: 'VERIFIED' }) });
    expect(json.data.id).toBe('new1');
  });

  it('works for the driving licence too, keeping the profile number when none is typed', async () => {
    await call('profile:d1:DRIVING_LICENCE', { expiryDate: '2029-01-01' });
    expect(db.tx.complianceDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({ typeCode: 'DRIVING_LICENCE', number: '4002201715' }) });
  });

  it('renews from an older driver-document upload', async () => {
    db.driverDocument.findUnique.mockResolvedValue({ id: 'dd1', driverId: 'd1', type: 'MEDICAL_CERTIFICATE', number: 'MED-9' });
    await call('driverdoc:dd1', { expiryDate: '2027-06-01' });
    expect(db.tx.complianceDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({ driverId: 'd1', typeCode: 'MEDICAL', number: 'MED-9' }) });
  });

  it('still reports a record that does not exist', async () => {
    const { error } = await call('nope', { expiryDate: '2027-01-01' });
    expect(error?.message).toBe('Compliance record not found');
    db.driverProfile.findUnique.mockResolvedValue(null);
    expect((await call('profile:gone:PASSPORT', { expiryDate: '2027-01-01' })).error?.message).toBe('Compliance record not found');
  });
});
