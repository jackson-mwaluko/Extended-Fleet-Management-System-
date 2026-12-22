import { describe, expect, it, vi } from 'vitest';

const features = { tasks: true, appointments: true, notices: true, serviceDesk: false };
vi.mock('../src/services/docCentre/officeSettings.service.js', () => ({ settingsFor: vi.fn(async () => ({ features })), requestCompany: () => 'c1' }));
vi.mock('../src/services/docCentre/actionCentre.service.js', () => ({
  actionCentre: vi.fn(async () => ({ counts: { TASK: 1 }, items: [{ id: 'a1', dueAt: '2026-12-23T08:00:00Z' }, { id: 'a2', dueAt: '2027-02-01T08:00:00Z' }, { id: 'a3' }] })),
}));
const calendar = vi.fn(async () => ({ events: [{ kind: 'MEETING', start: '2026-12-23T08:00:00Z' }, { kind: 'TASK', start: '2026-12-23T08:00:00Z' }] }));
vi.mock('../src/services/docCentre/appointments.service.js', () => ({ calendar: (...a) => calendar(...a), list: vi.fn(async () => ({ rows: [{ id: 'ap1' }] })) }));
vi.mock('../src/services/docCentre/tasks.service.js', () => ({ list: vi.fn(async () => ({ rows: [{ id: 't1' }], counts: { mine: 1 } })) }));
vi.mock('../src/services/docCentre/notices.service.js', () => ({ feed: vi.fn(async () => { throw new Error('boom'); }) }));
const sdList = vi.fn();
vi.mock('../src/services/docCentre/serviceDesk.service.js', () => ({ list: (...a) => sdList(...a) }));
vi.mock('../src/services/docCentre/signing.service.js', () => ({ listDocuments: vi.fn(async () => ({ rows: [{ id: 'd1' }], total: 3 })) }));
vi.mock('../src/services/docCentre/builder.service.js', () => ({ listComposed: vi.fn(async () => []) }));
vi.mock('../src/services/docCentre/stamps.service.js', () => ({ personName: (u) => `${u.firstName} ${u.lastName}` }));

const { workspace, greeting } = await import('../src/services/docCentre/workspace.service.js');

describe('My Workspace', () => {
  it('greets by the time of day in the office', () => {
    expect(greeting('Neema', new Date('2026-12-22T05:00:00Z'))).toMatch(/^Good morning, Neema/);
    expect(greeting('Neema', new Date('2026-12-22T12:00:00Z'))).toMatch(/^Good afternoon/);
    expect(greeting('Neema', new Date('2026-12-22T17:00:00Z'))).toMatch(/^Good evening/);
  });

  it('collects the day, leaves out switched-off parts, and survives a failing part', async () => {
    const now = new Date('2026-12-22T06:00:00Z');
    const out = await workspace({ user: { id: 'u1', firstName: 'Neema', lastName: 'Ali', companyId: 'c1' } }, now);
    expect(out.date).toBe('2026-12-22');
    expect(calendar.mock.calls[0][1]).toEqual({ from: '2026-12-22', to: '2026-12-22' });
    expect(calendar.mock.calls[1][1]).toEqual({ from: '2026-12-22', to: '2026-12-29' });
    expect(out.deadlines.map((d) => d.id)).toEqual(['a1']);
    expect(out.upcoming).toHaveLength(1);
    expect(out.signing.total).toBe(3);
    expect(out.tasks.rows).toHaveLength(1);
    expect(out.requests).toBeNull();
    expect(sdList).not.toHaveBeenCalled();
    expect(out.notices).toBeTruthy();
  });
});
