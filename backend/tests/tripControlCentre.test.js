import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ actions: [], trips: [], users: [], notes: [] }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    operationalActionRequest: {
      findMany: vi.fn(async () => db.actions.filter((a) => a.dueAt <= new Date('2026-12-21T10:00:00Z'))),
      updateMany: vi.fn(async ({ where, data }) => {
        const a = db.actions.find((x) => x.id === where.id && x.priority === where.priority && x.dueAt === where.dueAt);
        if (!a) return { count: 0 };
        Object.assign(a, data);
        return { count: 1 };
      }),
    },
    trip: { findMany: vi.fn(async () => db.trips) },
    fleetAccessGrant: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async ({ where }) => db.users.filter((u) => where.role.in.includes(u.role))) },
  },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); }) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => null) }));
vi.mock('../src/services/operationalFlow.service.js', () => ({ createActionRequest: vi.fn() }));

const { nextEscalation, keepEscalated, runTripControlEscalation, tripGaps, remediationCsv } = await import('../src/services/fleet/tripControlCentre.service.js');

const now = new Date('2026-12-21T10:00:00Z');
const HOUR = 36e5;

beforeEach(() => {
  db.actions = []; db.notes = [];
  db.trips = [{ id: 't1', status: 'IN_TRANSIT' }, { id: 'old', status: 'CLOSED', closedAt: new Date(now - 90 * 864e5) }];
  db.users = [{ id: 'tm', role: 'TRANSPORT_MANAGER' }, { id: 'fm', role: 'FINANCE_MANAGER' }, { id: 'gm', role: 'GENERAL_MANAGER' }];
});

describe('escalating overdue trip control items', () => {
  it('raises the priority one step, up to two levels', () => {
    expect(nextEscalation({ dueAt: new Date(now.getTime() + HOUR), priority: 'LOW' }, now)).toBeNull();
    const one = nextEscalation({ dueAt: new Date(now - HOUR), priority: 'MEDIUM' }, now);
    expect(one).toMatchObject({ level: 1, priority: 'HIGH' });
    expect(one.dueAt - now).toBe(24 * HOUR);
    expect(nextEscalation({ dueAt: new Date(now - HOUR), priority: 'HIGH', metadata: { escalationLevel: 1 } }, now)).toMatchObject({ level: 2, priority: 'CRITICAL' });
    expect(nextEscalation({ dueAt: new Date(now - HOUR), priority: 'CRITICAL', metadata: { escalationLevel: 2 } }, now)).toBeNull();
  });

  it("keeps an escalated item's priority when the rule's severity is lower", () => {
    expect(keepEscalated('MEDIUM', { priority: 'CRITICAL', metadata: { escalationLevel: 1 } })).toBe('CRITICAL');
    expect(keepEscalated('MEDIUM', { priority: 'CRITICAL', metadata: {} })).toBe('MEDIUM');
    expect(keepEscalated('CRITICAL', { priority: 'HIGH', metadata: { escalationLevel: 1 } })).toBe('CRITICAL');
  });

  it("tells the department's managers once per run, then senior management, and skips old history", async () => {
    const due = new Date(now - HOUR);
    db.actions = [
      { id: 'a1', companyId: 'c1', tripId: 't1', targetModule: 'FLEET', priority: 'MEDIUM', dueAt: due, title: 'Proof of delivery · T1', metadata: {} },
      { id: 'a2', companyId: 'c1', tripId: 't1', targetModule: 'FLEET', priority: 'HIGH', dueAt: due, title: 'Loaded weight · T1', metadata: { escalationLevel: 1 } },
      { id: 'a3', companyId: 'c1', tripId: 'old', targetModule: 'FINANCE', priority: 'MEDIUM', dueAt: due, title: 'Invoice · OLD', metadata: {} },
    ];
    const r = await runTripControlEscalation(now);
    expect(r).toMatchObject({ checked: 3, escalated: 2 });
    expect(db.actions[0]).toMatchObject({ priority: 'HIGH', metadata: { escalationLevel: 1, escalatedFrom: 'MEDIUM' } });
    expect(db.actions[1]).toMatchObject({ priority: 'CRITICAL', metadata: { escalationLevel: 2 } });
    expect(db.actions[2].priority).toBe('MEDIUM'); // history: left to the remediation report
    const tm = db.notes.find((n) => n.userId === 'tm');
    expect(tm.title).toBe('1 trip control item overdue');
    expect(tm.message).toContain('Proof of delivery');
    const gm = db.notes.find((n) => n.userId === 'gm');
    expect(gm.title).toBe('1 trip control item overdue (escalated to management)');
    expect(gm.severity).toBe('CRITICAL');
    expect(db.notes.find((n) => n.userId === 'fm')).toBeUndefined();
  });
});

describe('historical remediation', () => {
  const reqs = [
    { code: 'RATE', open: true, status: 'MISSING_INFORMATION', severity: 'HIGH', department: 'COMMERCIAL', detail: 'No rate' },
    { code: 'INVOICE', open: true, status: 'OVERDUE', severity: 'HIGH', department: 'FINANCE', amount: 3000, currency: 'USD', detail: 'Delivered 40 days ago and not invoiced.' },
    { code: 'POD', open: false, status: 'CLOSED_INCOMPLETE', severity: 'HIGH', department: 'FLEET', detail: 'No POD, "signed" copy lost' },
    { code: 'FUEL_PLAN', open: false, status: 'COMPLETED', severity: 'INFO', department: 'FUEL' },
    { code: 'FINANCIAL_CLOSE', open: true, status: 'NOT_STARTED', severity: 'INFO', department: 'FINANCE' },
  ];

  it('lists only what was never done', () => {
    expect(tripGaps(reqs).map((g) => g.code)).toEqual(['RATE', 'INVOICE', 'POD']);
    expect(tripGaps(reqs)[1]).toMatchObject({ label: 'Delivered, not invoiced', amount: 3000, currency: 'USD' });
  });

  it('exports one CSV row per trip and gap, quoting text', () => {
    const csv = remediationCsv({ trips: [{ number: 'TRIP-1', date: '2026-03-02T00:00:00Z', status: 'CLOSED', truck: 'T146EQH', driver: 'Ally', client: 'Acme, Ltd', gaps: tripGaps(reqs) }] });
    const lines = csv.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('Trip,Date,Status,Truck,Driver,Customer,Issue,Department,Severity,Amount,Currency,Detail');
    expect(lines[2]).toBe('TRIP-1,2026-03-02,CLOSED,T146EQH,Ally,"Acme, Ltd","Delivered, not invoiced",Finance,HIGH,3000,USD,Delivered 40 days ago and not invoiced.');
    expect(lines[3]).toContain('"No POD, ""signed"" copy lost"');
  });
});
