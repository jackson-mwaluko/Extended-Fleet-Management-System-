import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries([
  'vehicle', 'vehicleTrailerAssignment', 'trailer', 'driverProfile', 'fleetSetting',
  'workshopJob', 'serviceReport', 'operationalHold', 'complianceDocument',
  'driverDocument', 'fleetComplianceType', 'fleetComplianceRequirement', 'asset', 'route',
  // Readiness also checks the driver's mandatory SHEQ training (sheq/trainingEligibility.service).
  'sheqTrainingCourse', 'sheqTrainingRequirement',
].map(name => [name, Object.fromEntries(['findMany', 'findFirst', 'findUnique', 'createMany'].map(method => [method, vi.fn()]))])) }));

import prisma from '../src/config/prisma.js';
import { getControlTowerReadiness, getOperationalReadiness } from '../src/services/connectedOperations.service.js';
import { evaluateTripCompliance } from '../src/services/fleet/compliance.service.js';

const vehicle = { id: 'v1', companyId: 'c1', assignedDriverId: 'd1', isActive: true, status: 'AVAILABLE' };
const driver = { id: 'd1', companyId: 'c1', isActive: true, licenceNumber: '123', licenceExpiry: new Date('2099-01-01') };
const trailer = { id: 't1', status: 'AVAILABLE' };

beforeEach(() => {
  vi.resetAllMocks();
  for (const model of Object.values(prisma)) {
    model.findMany.mockResolvedValue([]);
    model.findFirst.mockResolvedValue(null);
    model.findUnique.mockResolvedValue(null);
    model.createMany.mockResolvedValue({ count: 0 });
  }
  prisma.vehicle.findMany.mockResolvedValue([vehicle]);
  prisma.vehicle.findFirst.mockResolvedValue(vehicle);
  prisma.driverProfile.findMany.mockResolvedValue([driver]);
  prisma.driverProfile.findFirst.mockResolvedValue(driver);
  prisma.vehicleTrailerAssignment.findMany.mockResolvedValue([{ vehicleId: 'v1', trailerId: 't1' }]);
  prisma.vehicleTrailerAssignment.findFirst.mockResolvedValue({ trailerId: 't1' });
  prisma.trailer.findMany.mockResolvedValue([trailer]);
  prisma.trailer.findUnique.mockResolvedValue(trailer);
  prisma.fleetComplianceRequirement.findMany.mockResolvedValue([
    { ownerType: 'VEHICLE', kind: 'INSURANCE', isActive: true, required: true, blocksTrip: true, operationScopes: 'ALL' },
  ]);
});

it('preserves readiness results, including compliance, trailer and driver holds', async () => {
  prisma.operationalHold.findMany.mockResolvedValue([
    { id: 'h1', trailerId: 't1', sourceModule: 'WORKSHOP', holdType: 'REPAIR', blocksTrip: true, reason: 'Repair' },
    { id: 'h2', driverId: 'd1', sourceModule: 'SHEQ', holdType: 'TRAINING', blocksTrip: true, reason: 'Training' },
  ]);
  const live = await getOperationalReadiness({ companyId: 'c1', vehicleId: 'v1', driverId: 'd1' });
  const [batch] = await getControlTowerReadiness('c1', ['v1']);
  for (const key of ['vehicle', 'status', 'score', 'eligible', 'blockers', 'warnings', 'compliance']) {
    expect(batch[key]).toEqual(live[key]);
  }
  expect(batch.blockers.map(b => b.source)).toEqual(expect.arrayContaining(['COMPLIANCE', 'WORKSHOP', 'SHEQ']));
});

it('keeps database reads constant as the fleet grows to 300 trucks', async () => {
  const count = () => Object.values(prisma).reduce((n, m) => n + m.findMany.mock.calls.length + m.findFirst.mock.calls.length + m.findUnique.mock.calls.length, 0);
  await getControlTowerReadiness('c1', ['v1']);
  const singleReads = count();
  vi.clearAllMocks();
  const vehicles = Array.from({ length: 300 }, (_, i) => ({ ...vehicle, id: `v${i}` }));
  prisma.vehicle.findMany.mockResolvedValue(vehicles);
  const rows = await getControlTowerReadiness('c1', vehicles.map(v => v.id));
  expect(rows).toHaveLength(300);
  expect(count()).toBe(singleReads);
  expect(prisma.asset.findMany).not.toHaveBeenCalled();
  expect(prisma.vehicle.findFirst).not.toHaveBeenCalled();
});

it('does not query for an empty fleet', async () => {
  expect(await getControlTowerReadiness('c1', [])).toEqual([]);
  expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
});

it('rejects cross-company or audited use of a snapshot', async () => {
  await expect(evaluateTripCompliance({ companyId: 'c2', context: { companyId: 'c1' } })).rejects.toThrow('Invalid readiness snapshot');
  await expect(evaluateTripCompliance({ companyId: 'c1', context: { companyId: 'c1' }, writeAudit: true })).rejects.toThrow('Invalid readiness snapshot');
});

it('evaluates the live trip driver and cross-border route for My Fleet without per-truck queries', async () => {
  const tripDriver = { id: 'd2', companyId: 'c1', isActive: true, licenceNumber: '9', licenceExpiry: new Date('2099-01-01'), passportNumber: null };
  prisma.driverProfile.findMany.mockResolvedValue([driver, tripDriver]);
  const route = { id: 'r1', companyId: 'c1', isActive: true, isCrossBorder: true, complianceOperation: 'CROSS_BORDER' };
  const overrides = new Map([['v1', { driverId: 'd2', routeId: 'r1' }]]);
  const [row] = await getControlTowerReadiness('c1', ['v1'], { overrides, routes: new Map([['r1', route]]) });
  expect(row.driver.id).toBe('d2');
  expect(row.operation).toBe('CROSS_BORDER');
  // Cross-border needs the trip driver's passport, which is missing.
  expect(row.blockers.map((b) => b.code)).toContain('PASSPORT_MISSING');
  expect(prisma.route.findFirst).not.toHaveBeenCalled();
  expect(prisma.driverProfile.findFirst).not.toHaveBeenCalled();
});

it('reuses My Fleet vehicle and trailer-assignment reads', async () => {
  const rows = await getControlTowerReadiness('c1', ['v1'], {
    vehicles: [vehicle], assignments: [{ vehicleId: 'v1', trailerId: 't1' }],
  });

  expect(rows).toHaveLength(1);
  expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
  expect(prisma.vehicleTrailerAssignment.findMany).not.toHaveBeenCalled();
});
