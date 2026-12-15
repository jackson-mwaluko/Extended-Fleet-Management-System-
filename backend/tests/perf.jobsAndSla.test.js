import { describe, it, expect, vi, beforeEach } from 'vitest';

const prisma = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  serviceReport: { findMany: vi.fn(), updateMany: vi.fn() },
  sheqCaseResponse: { create: vi.fn() },
  user: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => null) },
  $transaction: vi.fn(async (fn) => fn(prisma)),
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma, prisma }));
vi.mock('../src/config/logger.js', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));

const { claimTicks, tickOf } = await import('../src/services/jobLease.js');
const { runSheqSlaEscalations } = await import('../src/services/sheq/slaEscalation.service.js');

beforeEach(() => { vi.clearAllMocks(); });

describe('claimTicks — one run per job per tick across instances', () => {
  it('floors to the minute', () => {
    expect(tickOf(new Date('2026-12-12T10:15:42.500Z'))).toBe('2026-12-12T10:15:00.000Z');
  });

  it('claims several jobs in one conditional upsert and runs only the returned jobs', async () => {
    prisma.$queryRaw.mockResolvedValue([{ key: 'job.tick.notes' }]);
    const minute = '2026-12-12T10:15:00.000Z';
    await expect(claimTicks(['notes', 'sla', 'notes'], minute)).resolves.toEqual(new Set(['notes']));
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const [sql, tick, keys] = prisma.$queryRaw.mock.calls[0];
    expect(sql.join('')).toContain('ON CONFLICT ("key") DO UPDATE');
    expect(sql.join('')).toContain('WHERE "Setting"."value" < EXCLUDED."value"');
    expect(tick).toBe(minute);
    expect(keys.values).toEqual(['job.tick.notes', 'job.tick.sla']);
  });

  it('skips jobs already claimed and avoids a query with no jobs ready', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(claimTicks(['sla'])).resolves.toEqual(new Set());
    await expect(claimTicks([])).resolves.toEqual(new Set());
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('fails open on a database error', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('down'));
    await expect(claimTicks(['sla', 'notes'])).resolves.toEqual(new Set(['sla', 'notes']));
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
