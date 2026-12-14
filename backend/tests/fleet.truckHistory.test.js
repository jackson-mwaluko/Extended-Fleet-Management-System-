import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {} }));
// A coordinator with whole-register access is not limited to their own trucks (fleetAccess.seesWholeRegister).
vi.mock('../src/utils/fleetAccess.js', () => ({ canAccessFleetCompany: vi.fn(), seesWholeRegister: vi.fn(async () => false) }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({ canCoordinatorViewVehicle: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { canAccessFleetCompany, seesWholeRegister } from '../src/utils/fleetAccess.js';
import { canCoordinatorViewVehicle } from '../src/services/fleet/responsibility.service.js';
import { getTruckHistory, historyRange, mergeHistoryPages } from '../src/controllers/fleet/truckHistoryController.js';

const models = ['trip', 'tripBilling', 'loadingRecord', 'offloadingRecord', 'workshopJob', 'vehicleDriverAssignment', 'tripDailyUpdate', 'fine', 'tripExpense', 'vehicleOdometerEntry', 'fuelTransaction', 'driverProfile', 'employee'];
const request = (query = {}) => ({ params: { id: 'v1' }, query, user: { id: 'u1', role: 'TRANSPORT_COORDINATOR' }, actingCompanyId: 'c1' });
beforeEach(() => {
  vi.clearAllMocks();
  for (const model of models) prisma[model] = { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []), findFirst: vi.fn(async () => null) };
  prisma.vehicle = { findUnique: vi.fn(async () => ({ id: 'v1', companyId: 'c1', registrationNumber: 'T123ABC', currentOdometer: 90000 })) };
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
  canAccessFleetCompany.mockResolvedValue(true);
  canCoordinatorViewVehicle.mockResolvedValue(true);
});

describe('truck history access and completeness', () => {
  it('rejects a truck outside the TC responsibility before reading its history', async () => {
    canCoordinatorViewVehicle.mockResolvedValue(false);
    const next = vi.fn();
    await getTruckHistory(request(), {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'This truck is outside your Fleet responsibility' }));
    expect(prisma.trip.findMany).not.toHaveBeenCalled();
  });
  it('lets a coordinator with whole-register access read any truck in the company', async () => {
    canCoordinatorViewVehicle.mockResolvedValue(false);
    seesWholeRegister.mockResolvedValueOnce(true);
    const next = vi.fn();
    await getTruckHistory(request(), { json: vi.fn() }, next);
    expect(next).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'This truck is outside your Fleet responsibility' }));
    expect(canCoordinatorViewVehicle).not.toHaveBeenCalled();
  });
  it('rejects a truck outside the focused company', async () => {
    const next = vi.fn();
    await getTruckHistory({ ...request(), actingCompanyId: 'other-company' }, {}, next);
    expect(next).toHaveBeenCalled();
    expect(prisma.trip.findMany).not.toHaveBeenCalled();
  });
  it('returns all categories with company and truck scoping and paginated records', async () => {
    prisma.vehicleOdometerEntry.count.mockResolvedValue(60);
    prisma.vehicleOdometerEntry.findMany.mockResolvedValue([{ id: 'o1', createdAt: '2026-09-20T10:00:00Z', odometer: 90000, source: 'DRIVER', note: 'Recorded on arrival' }]);
    const res = { json: vi.fn() }, next = vi.fn();
    await getTruckHistory(request({ category: 'odometer', page: 2, from: '2026-09-01', to: '2026-09-24' }), res, next);
    expect(next).not.toHaveBeenCalled();
    const result = res.json.mock.calls[0][0].data;
    expect(result).toMatchObject({ total: 60, page: 2, limit: 25, counts: { trips: 0, loading: 0, offloading: 0, maintenance: 0, drivers: 0, updates: 0, fines: 0, expenses: 0, revenue: 0, odometer: 60, fuel: 0 } });
    expect(result.records[0]).toMatchObject({ category: 'odometer', title: '90,000 km' });
    expect(prisma.vehicleOdometerEntry.findMany.mock.calls[0][0]).toMatchObject({ skip: 25, take: 25, where: { companyId: 'c1', vehicleId: 'v1', createdAt: { lt: new Date('2026-09-25T00:00:00Z') } } });
  });
  it('includes dispatch billing and cargo revenue without double-counting a billed trip or mixing currencies', async () => {
    prisma.trip.findMany.mockImplementation(async ({ select, where }) => select ? [{ id: 't1', number: 'TRIP-1' }] : where.actualRevenue ? [{ id: 't2', number: 'TRIP-2', createdAt: '2026-09-20', actualRevenue: 200, currency: 'USD' }] : []);
    prisma.tripBilling.findMany.mockImplementation(async ({ select }) => select ? [{ tripId: 't1' }] : [{ id: 'b1', tripId: 't1', createdAt: '2026-09-21', revenue: 300000, currency: 'TZS', invoiceNumber: 'INV1' }]);
    prisma.trip.groupBy.mockResolvedValue([{ currency: 'USD', _sum: { actualRevenue: 200 } }]);
    prisma.tripBilling.groupBy.mockResolvedValue([{ currency: 'TZS', _sum: { revenue: 300000 } }]);
    prisma.trip.count.mockImplementation(async ({ where }) => where.actualRevenue ? 1 : 2);
    prisma.tripBilling.count.mockResolvedValue(1);
    const res = { json: vi.fn() }, next = vi.fn();
    await getTruckHistory(request({ category: 'revenue' }), res, next);
    expect(next).not.toHaveBeenCalled();
    const result = res.json.mock.calls[0][0].data;
    expect(result.total).toBe(2);
    expect(result.records.map((r) => r.amount)).toEqual([300000, 200]);
    expect(result.finances.revenue).toEqual([{ currency: 'USD', amount: 200 }, { currency: 'TZS', amount: 300000 }]);
    expect(prisma.trip.groupBy.mock.calls[0][0].where.id).toEqual({ notIn: ['t1'] });
  });
  it('surfaces database failures instead of claiming an empty history', async () => {
    prisma.workshopJob.count.mockRejectedValue(new Error('Database unavailable'));
    const next = vi.fn(), res = { json: vi.fn() };
    await getTruckHistory(request(), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Database unavailable' }));
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('history filters and timeline ordering', () => {
  it('merges pages from multiple categories in stable date order', () => {
    const groups = [[{ id: 'a', at: '2026-09-24' }, { id: 'c', at: '2026-09-22' }], [{ id: 'b', at: '2026-09-23' }, { id: 'd', at: '2026-09-21' }]];
    expect(mergeHistoryPages(groups, 2, 2).map((r) => r.id)).toEqual(['c', 'd']);
  });
  it('includes the full end date and rejects invalid ranges', () => {
    expect(historyRange({ to: '2026-09-24' }).lt).toEqual(new Date('2026-09-25T00:00:00Z'));
    expect(() => historyRange({ from: '2026-09-25', to: '2026-09-24' })).toThrow();
    expect(() => historyRange({ from: '2026-02-30' })).toThrow();
  });
});
