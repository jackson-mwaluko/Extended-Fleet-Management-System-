import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  vehicleTrailerAssignment: { findFirst: vi.fn() },
  vehicleComponentReport: { create: vi.fn(async ({ data }) => ({ id: 'l1', ...data })), createMany: vi.fn(async ({ data }) => ({ count: data.length })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));

const { componentStates, normaliseComponent, linkReportToComponent, linkReportToComponents } = await import('../src/services/fleet/truckComponents.service.js');

const link = (reportId, componentCode) => ({ reportId, componentCode });
const report = (id, over = {}) => [id, { id, status: 'SUBMITTED', severity: 'MINOR', ...over }];

describe('the condition of a truck part', () => {
  it('is red for an open serious defect, orange for a minor one', () => {
    const states = componentStates({
      links: [link('r1', 'ENGINE'), link('r2', 'STEER_TYRE_LEFT')],
      reports: new Map([report('r1', { severity: 'SERIOUS' }), report('r2', { severity: 'MODERATE' })]),
    });
    expect(states.ENGINE).toMatchObject({ status: 'CRITICAL', openDefects: 1, worstSeverity: 'SERIOUS' });
    expect(states.STEER_TYRE_LEFT).toMatchObject({ status: 'WARNING', worstSeverity: 'MODERATE' });
  });

  it('is under repair once the workshop has every open defect on it, until the report closes', () => {
    const reports = new Map([report('r1', { severity: 'CRITICAL' }), report('r2')]);
    const links = [link('r1', 'ENGINE'), link('r2', 'ENGINE')];
    expect(componentStates({ links, reports, jobs: [{ sourceReportId: 'r1', status: 'UNDER_REPAIR' }] }).ENGINE.status).toBe('CRITICAL');
    expect(componentStates({ links, reports, jobs: [{ sourceReportId: 'r1', status: 'UNDER_REPAIR' }, { sourceReportId: 'r2', status: 'COMPLETED' }] }).ENGINE.status).toBe('UNDER_REPAIR');
  });

  it('never turns green on an inspection while a defect is open', () => {
    const states = componentStates({
      links: [link('r1', 'ENGINE')],
      reports: new Map([report('r1', { severity: 'CRITICAL' })]),
      checks: [{ componentCode: 'ENGINE', status: 'GOOD', inspectedAt: '2026-11-12T08:00:00Z' }],
    });
    expect(states.ENGINE.status).toBe('CRITICAL');
    expect(states.ENGINE.lastCheck).toMatchObject({ status: 'GOOD' });
  });

  it('follows the latest inspection when nothing is open, and is good once its defects are resolved', () => {
    const states = componentStates({
      links: [link('r1', 'REAR_LIGHTS')],
      reports: new Map([report('r1', { status: 'CLOSED', severity: 'CRITICAL' })]),
      checks: [
        { componentCode: 'HEADLIGHT_LEFT', status: 'GOOD', inspectedAt: '2026-11-01T08:00:00Z' },
        { componentCode: 'HEADLIGHT_LEFT', status: 'WARNING', inspectedAt: '2026-11-10T08:00:00Z', notes: 'Cracked lens' },
      ],
    });
    expect(states.HEADLIGHT_LEFT).toMatchObject({ status: 'WARNING', lastCheck: { status: 'WARNING', notes: 'Cracked lens' } });
    expect(states.REAR_LIGHTS).toMatchObject({ status: 'GOOD', resolved: 1, openDefects: 0 });
    expect(states.FUEL_TANK_LEFT).toBeUndefined(); // nothing on record: the page shows "not inspected"
  });
});

describe('a part as sent by the page', () => {
  it('keeps only a well-formed code, a short name and a known section', () => {
    expect(normaliseComponent({ code: 'steer_tyre_left', name: 'Front Left Tyre', section: 'Tractor' }))
      .toEqual({ code: 'STEER_TYRE_LEFT', name: 'Front Left Tyre', section: 'Tractor' });
    expect(normaliseComponent({ code: 'DROP TABLE', section: 'Roof' })).toBeNull();
    expect(normaliseComponent({ code: 'ENGINE', section: 'Roof' })).toEqual({ code: 'ENGINE', name: null, section: null });
    expect(normaliseComponent(null)).toBeNull();
  });
});

describe('pinning a report to a part', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('pins a tractor part to the truck alone', async () => {
    await linkReportToComponent({ report: { id: 'r1', companyId: 'c1', relatedVehicleId: 'v1' }, component: { code: 'ENGINE', name: 'Engine', section: 'Tractor' }, userId: 'u1' });
    expect(db.vehicleTrailerAssignment.findFirst).not.toHaveBeenCalled();
    expect(db.vehicleComponentReport.create.mock.calls[0][0].data).toMatchObject({ reportId: 'r1', vehicleId: 'v1', trailerId: null, componentCode: 'ENGINE', createdById: 'u1' });
  });

  it('pins a trailer part to the trailer hooked now, so it follows the trailer', async () => {
    db.vehicleTrailerAssignment.findFirst.mockResolvedValue({ trailerId: 't9' });
    await linkReportToComponent({ report: { id: 'r2', companyId: 'c1', relatedVehicleId: 'v1' }, component: { code: 'TRAILER_DOORS_LOCKS', section: 'Trailer' } });
    expect(db.vehicleComponentReport.create.mock.calls[0][0].data).toMatchObject({ trailerId: 't9', section: 'Trailer' });
  });

  it('does nothing for a report with no truck, or a part that is not one', async () => {
    expect(await linkReportToComponent({ report: { id: 'r3', companyId: 'c1', relatedVehicleId: null }, component: { code: 'ENGINE' } })).toBeNull();
    expect(await linkReportToComponent({ report: { id: 'r4', companyId: 'c1', relatedVehicleId: 'v1' }, component: { code: '' } })).toBeNull();
    expect(db.vehicleComponentReport.create).not.toHaveBeenCalled();
  });
});

const { checksFromPostTrip, partsForItem, cleanPartCodes } = await import('../src/services/fleet/truckComponents.service.js');

describe('a post-trip checklist, as inspections of parts', () => {
  const inspection = (items, over = {}) => ({ id: 'pt1', tripId: 'trip1', status: 'SUBMITTED', submittedAt: '2026-11-11T10:00:00Z', items, ...over });
  const answer = (itemCode, over = {}) => ({ itemCode, label: itemCode, maintenanceRequired: false, critical: false, ...over });

  it('maps each answer onto the parts its question checks', () => {
    const checks = checksFromPostTrip([inspection([answer('TYRES_FRONT_LEFT'), answer('HEADLIGHTS', { maintenanceRequired: true, notes: 'Left lamp out' })])]);
    const byPart = Object.fromEntries(checks.map((c) => [c.componentCode, c]));
    expect(byPart.STEER_TYRE_LEFT).toMatchObject({ status: 'GOOD', source: 'POST_TRIP', inspectedByName: 'Post-trip checklist' });
    expect(byPart.HEADLIGHT_LEFT).toMatchObject({ status: 'WARNING', notes: 'HEADLIGHTS — Left lamp out' });
    expect(byPart.HEADLIGHT_RIGHT.status).toBe('WARNING');
  });

  it('gives a part the worst of the answers about it', () => {
    const checks = checksFromPostTrip([inspection([answer('ENGINE'), answer('OIL_LEAK', { critical: true, maintenanceRequired: true, label: 'Oil leaks' })])]);
    expect(checks.filter((c) => c.componentCode === 'ENGINE')).toEqual([expect.objectContaining({ status: 'CRITICAL', notes: 'Oil leaks' })]);
  });

  it("follows SHEQ's own mapping where there is one, and skips checklists still pending", () => {
    const mapping = new Map([['CUSTOM_LAMP', ['REAR_LIGHTS']]]);
    expect(checksFromPostTrip([inspection([answer('CUSTOM_LAMP', { maintenanceRequired: true })])], mapping).map((c) => c.componentCode)).toEqual(['REAR_LIGHTS']);
    expect(checksFromPostTrip([inspection([answer('ENGINE')], { status: 'PENDING' })])).toEqual([]);
    expect(checksFromPostTrip([inspection([answer('FIRST_AID')])])).toEqual([]); // not a part of the truck
  });

  it('shows a failed answer sent to the workshop as in the workshop, then good once released', () => {
    const checks = checksFromPostTrip([inspection([answer('ENGINE', { maintenanceRequired: true, workshopJobId: 'j1' })])]);
    expect(componentStates({ checks, jobStatusById: new Map([['j1', 'UNDER_REPAIR']]) }).ENGINE.status).toBe('UNDER_REPAIR');
    expect(componentStates({ checks, jobStatusById: new Map([['j1', 'RELEASED']]) }).ENGINE.status).toBe('GOOD');
    expect(componentStates({ checks }).ENGINE.status).toBe('WARNING');
  });
});

describe('which parts a checklist question checks', () => {
  it("uses SHEQ's choice, else the standard mapping", () => {
    expect(partsForItem({ code: 'HEADLIGHTS' })).toEqual(['HEADLIGHT_LEFT', 'HEADLIGHT_RIGHT']);
    expect(partsForItem({ code: 'HEADLIGHTS', componentCodes: ['HEADLIGHT_LEFT'] })).toEqual(['HEADLIGHT_LEFT']);
    expect(partsForItem({ code: 'FIRST_AID' })).toEqual([]);
  });
  it('cleans what the editor sends', () => {
    expect(cleanPartCodes(['engine', 'ENGINE', 'bad code!', null])).toEqual(['ENGINE']);
    expect(cleanPartCodes('ENGINE')).toEqual([]);
  });
});

describe('a question SHEQ says checks no part', () => {
  it('stays unmapped, rather than falling back to the standard mapping', () => {
    expect(partsForItem({ code: 'HEADLIGHTS', componentCodes: ['NONE'] })).toEqual([]);
    expect(checksFromPostTrip([{ id: 'p', status: 'SUBMITTED', submittedAt: '2026-11-11', items: [{ itemCode: 'HEADLIGHTS', maintenanceRequired: true }] }], new Map([['HEADLIGHTS', []]])))
      .toHaveLength(0); // the checklist's mapping is already resolved: empty means none
    // A question no longer on the checklist (an older answer) still uses the standard mapping.
    expect(checksFromPostTrip([{ id: 'p', status: 'SUBMITTED', submittedAt: '2026-11-11', items: [{ itemCode: 'HEADLIGHTS', maintenanceRequired: true }] }], new Map()))
      .toHaveLength(2);
  });
});

describe('a report about several parts', () => {
  it('pins each part once, and the trailer parts to the hooked trailer', async () => {
    db.vehicleTrailerAssignment.findFirst.mockResolvedValue({ trailerId: 'tr1' });
    const report = { id: 'r1', companyId: 'c1', relatedVehicleId: 'v1' };
    const parts = await linkReportToComponents({ report, components: [
      { code: 'STEER_TYRE_LEFT', name: 'Front Left Tyre', section: 'Tractor' },
      { code: 'steer_tyre_left', name: 'Front Left Tyre', section: 'Tractor' },
      { code: 'TRAILER_LIGHTS', name: 'Trailer lights', section: 'Trailer' },
    ] });
    expect(parts.map((p) => p.code)).toEqual(['STEER_TYRE_LEFT', 'TRAILER_LIGHTS']);
    const rows = db.vehicleComponentReport.createMany.mock.calls[0][0].data;
    expect(rows.map((r) => [r.componentCode, r.trailerId])).toEqual([['STEER_TYRE_LEFT', null], ['TRAILER_LIGHTS', 'tr1']]);
  });
});
