import { describe, expect, it, vi } from 'vitest';

// The ICT dashboard counts both kinds of ICT issue: legacy tickets and unified issues (SR-…).
const db = vi.hoisted(() => {
  const now = new Date('2026-12-15T10:00:00Z');
  const d = (days) => new Date(now.getTime() - days * 864e5);
  return {
    now,
    ticket: {
      findMany: vi.fn(async ({ where }) => (where?.status?.in ? [{ status: 'OPEN' }, { status: 'IN_PROGRESS' }] : [
        { id: 't1', ticketNo: 'ICT-4187', subject: 'Laptop screen not working', category: 'COMPUTER', priority: 'HIGH', status: 'IN_PROGRESS', createdAt: d(1), resolvedAt: null, requesterId: 'u1' },
        { id: 't2', ticketNo: 'ICT-4180', subject: 'VPN access', category: 'NETWORK', priority: 'HIGH', status: 'RESOLVED', createdAt: d(5), resolvedAt: d(2), requesterId: 'u2' },
        { id: 't3', ticketNo: 'ICT-4100', subject: 'Old printer', category: 'PRINTER', priority: 'LOW', status: 'RESOLVED', createdAt: d(45), resolvedAt: d(40), requesterId: 'u2' },
      ])),
      count: vi.fn(async () => 1),
    },
    serviceReport: {
      findMany: vi.fn(async ({ where }) => (JSON.stringify(where).includes('notIn') ? [{ status: 'SUBMITTED' }] : [
        { id: 'r1', reportNumber: 'SR-2026-000010', categoryCode: 'USER_ACCOUNT_ACCESS', categoryLabel: 'New user account', description: 'x', urgency: 'MEDIUM', status: 'SUBMITTED', createdAt: d(0.5), resolvedAt: null, closedAt: null, reporterId: 'u3' },
      ])),
    },
    asset: {
      groupBy: vi.fn(async () => [{ type: 'LAPTOP', _count: { _all: 142 } }, { type: 'ROUTER', _count: { _all: 10 } }, { type: 'SWITCH', _count: { _all: 8 } }, { type: 'PRINTER', _count: { _all: 24 } }]),
      count: vi.fn(async ({ where }) => (JSON.stringify(where || {}).includes('ASSIGNED') ? 120 : 184)),
    },
    user: {
      count: vi.fn(async () => 128),
      findMany: vi.fn(async () => [
        { id: 'u1', firstName: 'Ops', lastName: 'Lead', department: { name: 'Operations' } },
        { id: 'u3', firstName: 'Rehema', lastName: 'J', department: { name: 'HR' } },
      ]),
    },
    subscription: { findMany: vi.fn(async () => [{ status: 'ACTIVE', seats: 50 }, { status: 'EXPIRING_SOON', seats: 10 }]) },
  };
});
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const D = await import('../src/services/ict/dashboard.service.js');

describe('counting rules', () => {
  it('puts both kinds of issue into open, in progress and resolved', () => {
    expect(D.statusGroup('TICKET', 'OPEN')).toBe('OPEN');
    expect(D.statusGroup('TICKET', 'WAITING_USER')).toBe('IN_PROGRESS');
    expect(D.statusGroup('TICKET', 'CLOSED')).toBe('RESOLVED');
    expect(D.statusGroup('REPORT', 'SUBMITTED')).toBe('OPEN');
    expect(D.statusGroup('REPORT', 'ASSIGNED')).toBe('IN_PROGRESS');
    expect(D.statusGroup('REPORT', 'RESOLVED')).toBe('RESOLVED');
    expect(D.statusGroup('REPORT', 'REJECTED')).toBe('CLOSED');
  });

  it('groups categories from either kind into five buckets', () => {
    expect(D.categoryBucket('COMPUTER')).toBe('HARDWARE');
    expect(D.categoryBucket('PRINTER')).toBe('HARDWARE');
    expect(D.categoryBucket('ERP')).toBe('SOFTWARE');
    expect(D.categoryBucket('INTERNET')).toBe('NETWORK');
    expect(D.categoryBucket('USER_ACCOUNT_ACCESS')).toBe('ACCESS');
    expect(D.categoryBucket('OTHER_ICT_ISSUE')).toBe('OTHER');
    expect(D.categoryBucket(null)).toBe('OTHER');
  });

  it('gives the change in per cent, or nothing to compare', () => {
    expect(D.changePct(24, 20)).toBe(20);
    expect(D.changePct(5, 0)).toBeNull();
  });

  it('drops the no-company branch for unified issues, whose company is required', () => {
    expect(D.requiredCompanyScope({ OR: [{ companyId: { in: ['c1'] } }, { companyId: null }] })).toEqual({ companyId: { in: ['c1'] } });
    expect(D.requiredCompanyScope({ companyId: 'c1' })).toEqual({ companyId: 'c1' });
  });

  it('counts opened and resolved per day', () => {
    const rows = D.dailyTrend([{ createdAt: '2026-12-14T08:00:00Z', resolvedAt: '2026-12-15T08:00:00Z' }, { createdAt: '2026-12-14T09:00:00Z' }], 7, new Date('2026-12-15T10:00:00Z'));
    expect(rows).toHaveLength(7);
    expect(rows.at(-2)).toMatchObject({ day: '2026-12-14', opened: 2, resolved: 0 });
    expect(rows.at(-1)).toMatchObject({ day: '2026-12-15', opened: 0, resolved: 1 });
  });
});

describe('the dashboard', () => {
  it('combines legacy tickets and unified issues', async () => {
    const d = await D.ictDashboard({}, { days: 30, now: db.now });
    expect(d.cards).toMatchObject({ openIssues: 3, inProgress: 1, raised: 3, totalAssets: 184, assignedAssets: 120, activeUsers: 128, activeLicences: 2, licenceSeats: 60, expiringLicences: 1, slaBreached: 1 });
    expect(d.trend).toHaveLength(30);
    expect(d.byCategory.map((c) => [c.label, c.value])).toEqual([['Hardware', 1], ['Network', 1], ['Access & accounts', 1]]);
    expect(d.assetStatus.find((a) => a.key === 'NETWORK').value).toBe(18); // routers and switches
    expect(d.recent[0]).toMatchObject({ number: 'SR-2026-000010', subject: 'New user account', status: 'OPEN', requestedBy: 'HR', link: '/ict/issues/r1' });
    expect(d.recent[1]).toMatchObject({ number: 'ICT-4187', priority: 'HIGH', status: 'IN_PROGRESS', requestedBy: 'Operations' });
  });

  it('accepts 7, 30 or 90 days, and 30 otherwise', async () => {
    expect((await D.ictDashboard({}, { days: 7, now: db.now })).trend).toHaveLength(7);
    expect((await D.ictDashboard({}, { days: 12, now: db.now })).range).toBe(30);
  });
});
