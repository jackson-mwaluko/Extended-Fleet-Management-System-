import { describe, it, expect, vi, beforeEach } from 'vitest';

const prisma = vi.hoisted(() => ({
  setting: { updateMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  serviceReport: { findMany: vi.fn(), updateMany: vi.fn() },
  sheqCaseResponse: { create: vi.fn() },
  user: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => null) },
  $transaction: vi.fn(async (fn) => fn(prisma)),
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma, prisma }));
vi.mock('../src/config/logger.js', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));

const { claimTick, tickOf } = await import('../src/services/jobLease.js');
const { runSheqSlaEscalations } = await import('../src/services/sheq/slaEscalation.service.js');

beforeEach(() => { vi.clearAllMocks(); });

describe('claimTick — one run per tick across instances', () => {
  it('floors to the minute', () => {
    expect(tickOf(new Date('2026-12-12T10:15:42.500Z'))).toBe('2026-12-12T10:15:00.000Z');
  });

  it('runs when it moves the tick forward', async () => {
    prisma.setting.updateMany.mockResolvedValue({ count: 1 });
    await expect(claimTick('job', '2026-12-12T10:15:00.000Z')).resolves.toBe(true);
    expect(prisma.setting.updateMany).toHaveBeenCalledWith({
      where: { key: 'job.tick.job', value: { lt: '2026-12-12T10:15:00.000Z' } },
      data: { value: '2026-12-12T10:15:00.000Z' },
    });
  });

  it('skips when another instance already has the tick', async () => {
    prisma.setting.updateMany.mockResolvedValue({ count: 0 });
    prisma.setting.findUnique.mockResolvedValue({ key: 'job.tick.job' });
    await expect(claimTick('job')).resolves.toBe(false);
    expect(prisma.setting.create).not.toHaveBeenCalled();
  });

  it('creates the row the first time, and loses a simultaneous create', async () => {
    prisma.setting.updateMany.mockResolvedValue({ count: 0 });
    prisma.setting.findUnique.mockResolvedValue(null);
    prisma.setting.create.mockResolvedValueOnce({});
    await expect(claimTick('job')).resolves.toBe(true);
    prisma.setting.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(claimTick('job')).resolves.toBe(false);
  });

  it('fails open on a database error', async () => {
    prisma.setting.updateMany.mockRejectedValue(new Error('down'));
    await expect(claimTick('job')).resolves.toBe(true);
  });
});

describe('SHEQ SLA sweep — one query a minute', () => {
  const now = new Date('2026-12-12T10:00:00.000Z');
  const min = (m) => new Date(now.getTime() + m * 60000);
  const base = { companyId: 'c1', assignedToId: null, reportNumber: 'R', acknowledgedAt: null,
    slaAckRemindedAt: null, slaAckEscalatedAt: null, slaResolveRemindedAt: null, slaResolveEscalatedAt: null };

  it('reads once and splits into reminders and escalations', async () => {
    prisma.serviceReport.findMany.mockResolvedValue([
      { ...base, id: 'ackSoon', status: 'SUBMITTED', severity: 'CRITICAL', slaAckBy: min(1), slaResolveBy: min(600) },
      { ...base, id: 'ackLate', status: 'SUBMITTED', severity: 'MINOR', slaAckBy: min(-5), slaResolveBy: min(2000), slaAckEscalatedAt: null },
      { ...base, id: 'resLate', status: 'IN_PROGRESS', severity: 'MINOR', acknowledgedAt: min(-100), slaAckBy: min(-200), slaResolveBy: min(-1) },
      { ...base, id: 'resTooEarly', status: 'IN_PROGRESS', severity: 'CRITICAL', slaResolveBy: min(61) },
      { ...base, id: 'done', status: 'IN_PROGRESS', severity: 'MINOR', acknowledgedAt: min(-100), slaAckBy: min(-200), slaResolveBy: min(-1), slaResolveEscalatedAt: min(-1) },
    ]);
    prisma.serviceReport.updateMany.mockResolvedValue({ count: 1 });

    const out = await runSheqSlaEscalations(now);

    expect(prisma.serviceReport.findMany).toHaveBeenCalledTimes(1);
    const args = prisma.serviceReport.findMany.mock.calls[0][0];
    expect(args.select.id).toBe(true);
    expect(args.where.AND[1].OR).toHaveLength(4);
    expect(args.where.AND[1].OR[1].OR).toEqual(expect.arrayContaining([
      { severity: 'CRITICAL', slaResolveBy: { gt: now, lte: min(60) } },
      { severity: 'MINOR', slaResolveBy: { gt: now, lte: min(720) } },
    ]));
    expect(out).toMatchObject({ acknowledgementReminded: 1, acknowledgementEscalated: 1, resolutionEscalated: 1, resolutionReminded: 0 });
    const claimed = prisma.serviceReport.updateMany.mock.calls.map((c) => c[0].where.id);
    expect(claimed).not.toContain('done');
    expect(claimed).not.toContain('resTooEarly');
  });
});
