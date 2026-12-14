import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries(
  ['vehicle', 'driverProfile', 'trailer', 'employee', 'vehicleTrailerAssignment', 'trip', 'client']
    .map(name => [name, { findUnique: vi.fn(), findFirst: vi.fn() }]),
) }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({ operationalCoordinatorIdForVehicle: vi.fn().mockResolvedValue('tc1') }));
vi.mock('../src/services/fleet/tripRisk.service.js', () => ({ detectTripRisks: vi.fn().mockResolvedValue({ blocking: [], warnings: [], risks: [] }), riskReviewReason: vi.fn() }));
vi.mock('../src/services/fleet/compliance.service.js', () => ({ evaluateTripCompliance: vi.fn().mockResolvedValue({ eligible: true }), describeComplianceIssue: vi.fn() }));
vi.mock('../src/services/connectedOperations.service.js', () => ({ assertJourneyReady: vi.fn() }));
// The driver's mandatory SHEQ training has its own tests.
vi.mock('../src/services/sheq/trainingEligibility.service.js', () => ({ assertMandatoryDriverTraining: vi.fn(async () => null) }));
vi.mock('../src/services/sheq/dispatchHold.service.js', () => ({ assertNoSheqHold: vi.fn(async () => null) }));
vi.mock('../src/services/fleet/reference.js', () => ({ cleanShipmentNumber: (v) => (String(v ?? '').trim().toUpperCase() || null), assertShipmentNumberFree: vi.fn(async () => {}), nextTripNumber: vi.fn().mockResolvedValue('NEW') }));
import prisma from '../src/config/prisma.js';
import { createTrip } from '../src/services/fleet/trip.service.js';

let tx;
beforeEach(() => {
  vi.clearAllMocks();
  prisma.vehicle.findUnique.mockResolvedValue({ id: 'v1', companyId: 'c1', assignedDriverId: 'd1', assignedCoordinatorId: 'tc1', isActive: true, status: 'AVAILABLE' });
  prisma.driverProfile.findUnique.mockResolvedValue({ id: 'd1', companyId: 'c1', isActive: true, licenceExpiry: new Date('2099-01-01') });
  prisma.trailer.findUnique.mockResolvedValue({ id: 'tr1', companyId: 'c1', isActive: true, status: 'AVAILABLE' });
  prisma.vehicleTrailerAssignment.findFirst.mockResolvedValue({ trailerId: 'tr1' });
  prisma.employee.findUnique.mockResolvedValue({ id: 'tc1' });
  prisma.trip.findFirst.mockResolvedValue(null);
  prisma.client.findFirst.mockResolvedValue({ id: 'cl1' }); // a trip is billed to a client of the company
  // Inside the transaction the driver, truck and trailer are re-checked against the locked rows.
  tx = { $executeRaw: vi.fn(), driverProfile: prisma.driverProfile, vehicle: prisma.vehicle, trailer: prisma.trailer, trip: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'new', ...data })) }, tripStatusHistory: { create: vi.fn() } };
  prisma.$transaction = vi.fn(fn => fn(tx));
});

it('blocks individual creation if another request allocated the truck after preflight', async () => {
  tx.trip.findFirst.mockResolvedValue({ id: 'old', number: 'ABC', status: 'OFFLOADED' });
  await expect(createTrip({ companyId: 'c1', vehicleId: 'v1', clientId: 'cl1' }, { id: 'u1' })).rejects.toThrow('still in trip ABC');
  expect(tx.trip.create).not.toHaveBeenCalled();
});

it('creates the trip and its history inside the checked transaction', async () => {
  const trip = await createTrip({ companyId: 'c1', vehicleId: 'v1', clientId: 'cl1' }, { id: 'u1' });
  expect(trip).toMatchObject({ number: 'NEW', status: 'DRAFT', vehicleId: 'v1' });
  expect(tx.tripStatusHistory.create).toHaveBeenCalled();
  expect(tx.trip.findFirst.mock.invocationCallOrder[0]).toBeLessThan(tx.trip.create.mock.invocationCallOrder[0]);
});
