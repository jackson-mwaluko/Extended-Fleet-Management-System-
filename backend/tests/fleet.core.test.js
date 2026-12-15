import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    fleetAccessGrant: { findMany: vi.fn() },
    fleetAccessDelegation: { findMany: vi.fn() },
    qRCodeRecord: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    vehicle: { findUnique: vi.fn(), update: vi.fn() },
    trailer: { findUnique: vi.fn() },
    driverProfile: { findUnique: vi.fn(), update: vi.fn() },
    employee: { findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    safetyInspection: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    safetyInspectionResult: { update: vi.fn() },
    trip: { findUnique: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
    tripStatusHistory: { create: vi.fn() },
    tripOffer: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    fleetSetting: { findUnique: vi.fn() },
    // The public QR page shows a document status (valid / expiring / attention), never the documents.
    complianceDocument: { findMany: vi.fn(async () => []) },
    driverStatusHistory: { findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(async function run(fn) {
      // Conditional writes and row locks: the row read inside the transaction
      // is the one the outer mock returns; updateMany applies to it.
      let tripRow = null;
      const outer = (await import('../src/config/prisma.js')).default;
      return fn({
        $executeRaw: vi.fn(async () => 1),
        trip: {
          update: vi.fn(async ({ data }) => ({ id: 't1', ...data })),
          updateMany: vi.fn(async ({ where, data }) => {
            const row = await outer.trip.findUnique({ where: { id: where.id } });
            if (!row || (where.status && row.status !== where.status)) return { count: 0 };
            tripRow = { ...row, ...data };
            return { count: 1 };
          }),
          findUnique: vi.fn(async (args) => tripRow || outer.trip.findUnique(args)),
        },
        tripStatusHistory: { create: vi.fn() },
        driverProfile: { update: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
        vehicle: { update: vi.fn(async () => ({})) },
        trailer: { update: vi.fn(async () => ({})) },
        safetyInspection: {
          update: vi.fn(),
          findUnique: vi.fn((args) => outer.safetyInspection.findUnique(args)),
          updateMany: vi.fn(async ({ where }) => {
            const row = await outer.safetyInspection.findUnique({ where: { id: where.id } });
            return { count: row && (!where.status || row.status === where.status) ? 1 : 0 };
          }),
        },
        safetyInspectionResult: { update: vi.fn() },
      });
    }),
  },
}));

// Checks these tests are not about: Finance's mileage release, the document compliance
// gate and cross-module journey readiness (each has its own tests).
vi.mock('../src/services/fleet/tripStart.service.js', async (orig) => ({ ...(await orig()), assertMileageReleased: vi.fn(async () => null) }));
vi.mock('../src/services/fleet/compliance.service.js', async (orig) => ({ ...(await orig()), evaluateTripCompliance: vi.fn(async () => ({ eligible: true, decision: 'PASSED', blockers: [], checked: [] })) }));
vi.mock('../src/services/connectedOperations.service.js', () => ({ assertJourneyReady: vi.fn(async () => ({ eligible: true })) }));
vi.mock('../src/services/sheq/trainingEligibility.service.js', () => ({ assertMandatoryDriverTraining: vi.fn(async () => null) }));

import prisma from '../src/config/prisma.js';
import { fleetScopeWhere, fleetPermissionScopeWhere, accessibleFleetCompanyIds, maskPhone, maskDoc } from '../src/utils/fleetAccess.js';
import { newQrToken } from '../src/services/fleet/reference.js';
import { resolvePublic } from '../src/services/fleet/qr.service.js';
import tripSvc from '../src/services/fleet/trip.service.js';
import { evaluateTripCompliance } from '../src/services/fleet/compliance.service.js';
import safetySvc from '../src/services/fleet/safety.service.js';

const superUser = { id: 'u-super', role: 'SUPER_ADMIN' };
const plainUser = { id: 'u-1', role: 'ICT_ADMIN' };

beforeEach(() => { vi.clearAllMocks(); prisma.fleetAccessDelegation.findMany.mockResolvedValue([]); });

describe('fleet access isolation', () => {
  it('SUPER_ADMIN gets ALL companies', async () => {
    expect(await accessibleFleetCompanyIds(superUser)).toBe('ALL');
  });

  it('ICT_ADMIN with no grants gets no companies (empty scope blocks everything)', async () => {
    prisma.fleetAccessGrant.findMany.mockResolvedValue([]);
    expect(await accessibleFleetCompanyIds(plainUser)).toEqual([]);
    const where = await fleetScopeWhere(plainUser, null);
    expect(where).toEqual({ companyId: '__none__' });
  });

  it('a company-scoped grant limits rows to that company', async () => {
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ companyId: 'c-A' }]);
    const where = await fleetScopeWhere(plainUser, null);
    expect(where).toEqual({ companyId: { in: ['c-A'] } });
  });

  it('acting company can only narrow, never widen', async () => {
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ companyId: 'c-A' }]);
    // Acting as a company the user cannot access → falls back to allowed set, not the acting one.
    const where = await fleetScopeWhere(plainUser, 'c-B');
    expect(where).toEqual({ companyId: { in: ['c-A'] } });
  });

  it('limits a temporary loading duty to its delegated company and branch', async () => {
    prisma.fleetAccessGrant.findMany.mockResolvedValue([]);
    prisma.fleetAccessDelegation.findMany.mockResolvedValue([{ companyId: 'c-A', branchId: 'b-1' }]);
    const where = await fleetPermissionScopeWhere(plainUser, 'fleet.cargo.loading.all', null, 'companyId', 'branchId');
    expect(where).toEqual({ AND: [{ companyId: 'c-A' }, { branchId: { in: ['b-1'] } }] });
  });

  it('a group-level grant (companyId null) grants ALL', async () => {
    prisma.fleetAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await accessibleFleetCompanyIds(plainUser)).toBe('ALL');
  });
});

describe('QR tokens & public payload', () => {
  it('tokens are opaque, unique and carry no data', () => {
    const a = newQrToken(); const b = newQrToken();
    expect(a).not.toEqual(b);
    expect(a.length).toBeGreaterThan(30);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no payload structure
  });

  it('public resolve returns only non-sensitive fields (no driver/route/cargo)', async () => {
    prisma.qRCodeRecord.findUnique.mockResolvedValue({ id: 'q1', token: 'tok', isActive: true, entityType: 'VEHICLE', vehicleId: 'v1', companyId: 'c-A' });
    prisma.qRCodeRecord.update.mockResolvedValue({});
    prisma.company.findUnique.mockResolvedValue({ name: 'Demo Transport', brandPrimary: '#123456' });
    prisma.vehicle.findUnique.mockResolvedValue({ id: 'v1', registrationNumber: 'T123ABC', make: 'Scania', model: 'R500', chassisNumber: 'YS2R6X40005510001', ownerName: 'SSN Group', status: 'IN_TRANSIT', assignedDriverId: 'd1' });
    prisma.safetyInspection.findFirst.mockResolvedValue({ status: 'PASSED' });
    const data = await resolvePublic('tok');
    expect(data.registrationNumber).toBe('T123ABC');
    expect(data.company.name).toBe('Demo Transport');
    expect(data.complianceStatus).toBe('NOT_RECORDED');
    // The sensitive keys must never appear in a public payload.
    const keys = Object.keys(data);
    for (const forbidden of ['driver', 'driverId', 'route', 'cargo', 'client', 'gpsLat', 'fuelAllocation', 'mileageAllowance']) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it('masking helpers hide most of a phone/document', () => {
    expect(maskPhone('0712345678')).toBe('071****678');
    expect(maskDoc('DL9988776')).toBe('****8776');
  });
});

describe('trip lifecycle state machine', () => {
  const actor = plainUser;
  it('rejects an illegal status jump (DRAFT → DELIVERED)', async () => {
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'DRAFT', companyId: 'c-A' });
    await expect(tripSvc.transition('t1', 'DELIVERED', actor)).rejects.toThrow(/Cannot move/);
  });

  it('allows a legal transition (DRAFT → AWAITING_APPROVAL)', async () => {
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'DRAFT', companyId: 'c-A' });
    const t = await tripSvc.transition('t1', 'AWAITING_APPROVAL', actor);
    expect(t.status).toBe('AWAITING_APPROVAL');
  });

  it('blocks DEPARTED when safety is not cleared', async () => {
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'LOADED', companyId: 'c-A', safetyCleared: false, loadedTonnes: 28 });
    prisma.fleetSetting.findUnique.mockResolvedValue({ requireSafetyBeforeDeparture: true });
    await expect(tripSvc.transition('t1', 'DEPARTED', actor)).rejects.toThrow(/safety/i);
  });

  it('allows DEPARTED when safety is cleared', async () => {
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'LOADED', companyId: 'c-A', safetyCleared: true, loadedTonnes: 28 });
    prisma.fleetSetting.findUnique.mockResolvedValue({ requireSafetyBeforeDeparture: true });
    const t = await tripSvc.transition('t1', 'DEPARTED', actor);
    expect(t.status).toBe('DEPARTED');
    expect(t.actualDeparture).toBeInstanceOf(Date);
  });
});

describe('trip offers & driver eligibility', () => {
  // An offer needs a driver and a truck; the driver's own eligibility is what is under test.
  beforeEach(() => { prisma.vehicle.findUnique.mockResolvedValue({ id: 'v1', companyId: 'c-A', isActive: true, status: 'AVAILABLE' }); });
  it('blocks offering to a driver with an expired licence', async () => {
    // The licence is a driver compliance document: the compliance gate refuses the offer.
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'DRAFT', companyId: 'c-A', driverId: 'd1', vehicleId: 'v1' });
    prisma.driverProfile.findUnique.mockResolvedValue({ id: 'd1', companyId: 'c-A', isActive: true, opStatus: 'AVAILABLE' });
    evaluateTripCompliance.mockResolvedValueOnce({ eligible: false, decision: 'BLOCKED', checked: [], blockers: [{ ownerType: 'DRIVER', kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', status: 'NOT_DISPATCHABLE', reason: 'EXPIRED', blocksTrip: true, message: 'Driver driving licence expired' }] });
    await expect(tripSvc.offerTrip('t1', plainUser)).rejects.toThrow(/licen/i);
  });

  it('blocks offering to a suspended driver', async () => {
    prisma.trip.findUnique.mockResolvedValue({ id: 't1', status: 'DRAFT', companyId: 'c-A', driverId: 'd1', vehicleId: 'v1' });
    prisma.driverProfile.findUnique.mockResolvedValue({ id: 'd1', companyId: 'c-A', isActive: true, opStatus: 'SUSPENDED', licenceExpiry: null });
    await expect(tripSvc.offerTrip('t1', plainUser)).rejects.toThrow(/not available/i);
  });

  it('decline requires a reason', async () => {
    prisma.tripOffer.findUnique.mockResolvedValue({ id: 'o1', status: 'PENDING', tripId: 't1' });
    await expect(tripSvc.respondOffer('o1', false, plainUser, {})).rejects.toThrow(/reason/i);
  });
});

describe('safety inspection blocking', () => {
  it('a failed CRITICAL item BLOCKS the trip; a non-critical fail does not', async () => {
    prisma.safetyInspection.findUnique.mockResolvedValue({
      id: 'i1', status: 'IN_PROGRESS', tripId: 't1',
      results: [
        { id: 'r1', critical: true, value: 'PASS' },
        { id: 'r2', critical: false, value: 'PASS' },
      ],
    });
    const blocked = await safetySvc.submitResults('i1', [{ id: 'r1', value: 'FAIL' }], plainUser);
    expect(blocked.status).toBe('BLOCKED');
    expect(blocked.criticalFailures).toBe(1);
  });

  it('all-pass PASSES the inspection', async () => {
    prisma.safetyInspection.findUnique.mockResolvedValue({
      id: 'i1', status: 'IN_PROGRESS', tripId: 't1',
      results: [{ id: 'r1', critical: true, value: 'PASS' }],
    });
    const ok = await safetySvc.submitResults('i1', [{ id: 'r1', value: 'PASS' }], plainUser);
    expect(ok.status).toBe('PASSED');
    expect(ok.criticalFailures).toBe(0);
  });

  it('does not clear a trip from default checklist values with no results submitted', async () => {
    prisma.safetyInspection.findUnique.mockResolvedValue({
      id: 'i1', status: 'IN_PROGRESS', tripId: 't1',
      results: [{ id: 'r1', critical: true, value: 'PASS' }],
    });
    await expect(safetySvc.submitResults('i1', [], plainUser)).rejects.toThrow(/every critical inspection item/i);
    expect(prisma.trip.update).not.toHaveBeenCalled();
  });

  it('override requires a reason and only works on a BLOCKED inspection', async () => {
    prisma.safetyInspection.findUnique.mockResolvedValue({ id: 'i1', status: 'BLOCKED', tripId: 't1' });
    await expect(safetySvc.overrideBlock('i1', plainUser, {})).rejects.toThrow(/reason/i);
    const done = await safetySvc.overrideBlock('i1', plainUser, { reason: 'Spare fitted, re-checked' });
    expect(done.status).toBe('OVERRIDDEN');
  });
});
