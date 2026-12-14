import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Operations and HR document alerts: which mandatory documents need attention,
 * itemised with who each renewal waits on; sent when the list changes or every
 * repeatDays; long-expired dispatch blockers escalated.
 */
const db = vi.hoisted(() => ({ settings: new Map(), notes: [], rows: {}, requests: [], fleetSetting: null }));

vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: {
      findUnique: vi.fn(async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, create, update }) => { db.settings.set(where.key, (db.settings.has(where.key) ? update : create).value); return {}; }),
    },
    fleetSetting: { findUnique: vi.fn(async () => db.fleetSetting) },
    paymentRequest: { findMany: vi.fn(async ({ where }) => db.requests.filter((r) => where.sourceRecordId.in.includes(r.sourceRecordId))) },
    vehicle: { findMany: vi.fn(async () => [{ companyId: 'cA' }]) },
    driverProfile: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({ companyUsers: vi.fn(async (_c, roles) => roles.map((r) => ({ id: `u-${r}`, role: r }))) }));
vi.mock('../src/services/fleet/compliance.service.js', () => ({
  buildComplianceAssetRows: vi.fn(async ({ ownerType }) => db.rows[ownerType] || []),
  buildComplianceDriverRows: vi.fn(async () => db.rows.DRIVER || []),
}));
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({
  describeRequests: vi.fn(async (rows) => rows.map((r) => ({ number: r.number, status: r.status, source: { id: r.sourceRecordId }, pendingOwner: { who: 'Finance Manager', action: 'approve' } }))),
}));

const alerts = await import('../src/services/fleet/documentAlerts.service.js');
const item = (over) => ({ kind: 'INSURANCE', label: 'Insurance', required: true, blocksTrip: true, status: 'VALID', daysLeft: 200, minimumValidityDays: null, document: { id: 'doc1' }, ...over });

beforeEach(() => {
  db.settings = new Map(); db.notes = []; db.requests = []; db.fleetSetting = { complianceDispatchMinValidityDays: 30, complianceRequireVerifiedDocuments: false };
  db.rows = {
    VEHICLE: [{ id: 'v1', ownerType: 'VEHICLE', registrationNumber: 'T 100 AAA', items: [item({ daysLeft: -5, status: 'EXPIRED' }), item({ kind: 'PERMIT', label: 'Road permit', daysLeft: 400, document: { id: 'doc2' } })] }],
    TRAILER: [{ id: 't1', ownerType: 'TRAILER', registrationNumber: 'T 300 CCC', items: [item({ kind: 'INSPECTION', label: 'Inspection', daysLeft: 20, status: 'EXPIRING', document: { id: 'doc3' } })] }],
    DRIVER: [{ id: 'd1', ownerType: 'DRIVER', name: 'Juma Ali', items: [item({ kind: 'DRIVING_LICENCE', label: 'Driving licence', status: 'MISSING', daysLeft: null, document: null })] }],
  };
});

describe('document alert rules', () => {
  it('classifies only mandatory dispatch documents', () => {
    expect(alerts.alertState(item({ daysLeft: -1 }))).toBe('EXPIRED');
    expect(alerts.alertState(item({ daysLeft: 30 }), { minDays: 30 })).toBe('HOLD');
    expect(alerts.alertState(item({ daysLeft: 45 }), { minDays: 30, soonDays: 60 })).toBe('SOON');
    expect(alerts.alertState(item({ daysLeft: 90 }), { minDays: 30 })).toBeNull();
    expect(alerts.alertState(item({ status: 'UNVERIFIED', daysLeft: 300 }), { requireVerified: false })).toBeNull();
    expect(alerts.alertState(item({ status: 'UNVERIFIED', daysLeft: 300 }), { requireVerified: true })).toBe('UNVERIFIED');
    expect(alerts.alertState(item({ daysLeft: -9, blocksTrip: false }))).toBeNull();
    expect(alerts.alertState(item({ status: 'MISSING', daysLeft: null }))).toBe('MISSING');
  });

  it('sends a new or worse list at once, the same list again only after repeatDays, a shorter one quietly', () => {
    const now = new Date('2027-05-10T07:00:00Z');
    const prev = { fp: 'A|B', sentAt: '2027-05-08T07:00:00Z' };
    expect(alerts.shouldSend(null, 'A', now, 7)).toBe(true);
    expect(alerts.shouldSend(prev, 'A|B', now, 7)).toBe(false);
    expect(alerts.shouldSend(prev, 'A|B|C', now, 7)).toBe(true);
    expect(alerts.shouldSend(prev, 'A', now, 7)).toBe(false); // B renewed: not news
    expect(alerts.shouldSend({ ...prev, sentAt: '2027-05-01T07:00:00Z' }, 'A|B', now, 7)).toBe(true);
  });
});

describe('Operations, HR and escalation alerts', () => {
  it('itemises the documents with the renewal each waits on; HR gets drivers; expired over the limit escalates', async () => {
    db.requests = [{ id: 'pr1', number: 'PR-2027-00012', status: 'SUBMITTED', sourceRecordId: 'doc1' }];
    const now = new Date('2027-05-10T07:00:00Z');
    const r = await alerts.runDocumentAlerts({ now, companyIds: ['cA'] });
    expect(r).toMatchObject({ operations: 2, hr: 1, escalated: 3 });
    const ops = db.notes.find((n) => n.userId === 'u-TRANSPORT_MANAGER');
    expect(ops.title).toBe('Documents blocking dispatch');
    expect(ops.message).toContain('1 expired, 1 missing, 1 on dispatch hold.');
    expect(ops.message).toContain('Truck T 100 AAA · Insurance: expired 5 day(s) ago · renewal PR-2027-00012: Finance Manager to approve');
    expect(ops.message).toContain('Trailer T 300 CCC · Inspection: 20 day(s) left — on dispatch hold (needs 30)');
    expect(ops.message).not.toContain('Road permit');
    const hr = db.notes.find((n) => n.userId === 'u-HR_MANAGER');
    expect(hr.message).toContain('Driver Juma Ali · Driving licence: missing');
    expect(hr.message).not.toContain('T 100 AAA');
    expect(db.notes.find((n) => n.userId === 'u-GENERAL_MANAGER' && n.title.startsWith('Escalation'))?.message).toContain('T 100 AAA');

    db.notes = [];
    await alerts.runDocumentAlerts({ now: new Date('2027-05-11T07:00:00Z'), companyIds: ['cA'] });
    expect(db.notes).toHaveLength(0); // nothing changed

    db.rows.TRAILER[0].items[0].daysLeft = -1;
    await alerts.runDocumentAlerts({ now: new Date('2027-05-12T07:00:00Z'), companyIds: ['cA'] });
    expect(db.notes.map((n) => n.userId).sort()).toEqual(['u-OPERATIONS_MANAGER', 'u-TRANSPORT_MANAGER']); // worse: Operations told again, HR's list unchanged
  });

  it('escalation and repeat follow the company settings', async () => {
    await alerts.saveDepartmentAlertSettings('cA', { escalateAfterDays: 0, alertRepeatDays: 2 });
    expect(await alerts.departmentAlertSettings('cA')).toEqual({ repeatDays: 2, escalateAfterDays: 0 });
    const r = await alerts.runDocumentAlerts({ now: new Date('2027-05-10T07:00:00Z'), companyIds: ['cA'] });
    expect(r.escalated).toBe(0);
    db.notes = [];
    await alerts.runDocumentAlerts({ now: new Date('2027-05-12T08:00:00Z'), companyIds: ['cA'] });
    expect(db.notes.length).toBeGreaterThan(0); // the same list, two days on
  });
});
