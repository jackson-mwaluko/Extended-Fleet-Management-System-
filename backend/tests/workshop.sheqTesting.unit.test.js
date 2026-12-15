import { describe, it, expect, vi, beforeEach } from 'vitest';

// Every model method resolves like Prisma does.
const db = vi.hoisted(() => {
  const fn = () => vi.fn(async () => null);
  return {
    workshopJob: { findUnique: fn(), update: fn(), count: fn() },
    workshopJobStatusHistory: { create: fn() },
    workshopLink: { updateMany: fn() },
    operationalHold: { updateMany: fn() },
    postTripInspection: { count: fn() },
    vehicle: { findUnique: fn(), update: fn() },
    user: { findMany: vi.fn(async () => []) },
    setting: { findUnique: fn() },
    serviceReportComment: { create: fn() },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (work) => work(db)),
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));
const holds = vi.hoisted(() => ({ releaseVehicleFromCaseHold: vi.fn(async () => null), reapplyVehicleHoldStatus: vi.fn(async () => null), activeHoldsFor: vi.fn(async () => []) }));
vi.mock('../src/services/sheq/dispatchHold.service.js', () => holds);

const { sheqDecideJob } = await import('../src/services/workshop/sheqTesting.service.js');
const sheq = { id: 'sheq1', role: 'SHEQ_OFFICER' };
const job = { id: 'j1', jobNumber: 'WJ-1', companyId: 'c1', vehicleId: 'v1', status: 'COMPLETED', sourceReportId: 'r1', assignedToId: 'mech' };

describe('sheqDecideJob', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.workshopJob.findUnique.mockResolvedValue(job);
    db.workshopJob.update.mockImplementation(async ({ data }) => ({ ...job, ...data }));
    db.workshopJob.count.mockResolvedValue(0);
    db.postTripInspection.count.mockResolvedValue(0);
  });

  it('only SHEQ can decide', async () => {
    await expect(sheqDecideJob('j1', { decision: 'RELEASE' }, { id: 'm', role: 'DEPARTMENT_MANAGER' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('release closes the job, frees the truck and lifts the case truck hold', async () => {
    const out = await sheqDecideJob('j1', { decision: 'RELEASE', comment: 'Road test fine' }, sheq);
    expect(out).toMatchObject({ status: 'RELEASED', testPassed: true, sheqReleasedById: 'sheq1' });
    expect(db.vehicle.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { status: 'AVAILABLE' } });
    expect(holds.releaseVehicleFromCaseHold).toHaveBeenCalledWith('r1', expect.objectContaining({ actorId: 'sheq1' }));
  });

  it('send back reopens the same job card with the reason', async () => {
    const out = await sheqDecideJob('j1', { decision: 'SEND_BACK', comment: 'Brake still pulling left' }, sheq);
    expect(db.workshopJob.update).toHaveBeenCalledWith({ where: { id: 'j1' }, data: expect.objectContaining({ status: 'UNDER_REPAIR', reworkCount: { increment: 1 }, sheqReturnReason: 'Brake still pulling left' }) });
    expect(out.status).toBe('UNDER_REPAIR');
    expect(db.vehicle.update).not.toHaveBeenCalled();
  });

  it('will not release a completed rework job with a pre-rework inspection', async () => {
    db.workshopJob.findUnique.mockResolvedValue({
      ...job, sheqReturnedAt: new Date('2026-12-15T10:00:00Z'),
      finalInspection: { at: '2026-12-15T09:59:00Z', passed: true },
    });
    await expect(sheqDecideJob('j1', { decision: 'RELEASE' }, sheq)).rejects.toThrow(/new final inspection/i);
    expect(db.workshopJob.update).not.toHaveBeenCalled();
  });

  it('send back without a reason is refused', async () => {
    await expect(sheqDecideJob('j1', { decision: 'SEND_BACK', comment: '' }, sheq)).rejects.toMatchObject({ statusCode: 400 });
  });
});
