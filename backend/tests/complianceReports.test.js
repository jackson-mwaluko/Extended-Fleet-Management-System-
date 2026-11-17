import { describe, expect, it } from 'vitest';
import { buildComplianceReport, problemsOf } from '../src/services/fleet/complianceReports.service.js';

const truck = (reg, status, extra = {}) => ({ registrationNumber: reg, overallStatus: status, compliancePercent: status === 'COMPLIANT' ? 100 : 50, items: [], ...extra });
const registers = {
  VEHICLE: [
    truck('T100AAA', 'COMPLIANT', { nextExpiryDate: '2026-12-01', items: [{ required: true, label: 'Insurance', status: 'EXPIRING', daysLeft: 13, document: { number: 'INS-1', expiryDate: '2026-12-01' } }] }),
    truck('T200BBB', 'EXPIRED', {
      expiredCount: 1, missingCount: 1, blockingCount: 2,
      items: [
        { required: true, label: 'Road licence', status: 'EXPIRED', daysLeft: -5, document: { number: 'RL-9', expiryDate: '2026-11-13' } },
        { required: true, label: 'Fire extinguisher', status: 'MISSING', daysLeft: null, document: null },
        { required: true, label: 'Inspection', status: 'VALID', daysLeft: 200, document: { expiryDate: '2027-06-01' } },
      ],
    }),
  ],
  TRAILER: [truck('T793EPU', 'COMPLIANT', { hookedTruckNumber: 'T100AAA' })],
  DRIVER: [{ name: 'Juma Ali', registrationNumber: 'T100AAA', overallStatus: 'MISSING', compliancePercent: 0, missingCount: 2, items: [] }],
};
const now = new Date('2026-11-18T09:00:00Z');

describe('the Compliance reports', () => {
  it('complete: a headline summary and one section per kind, worst first', () => {
    const r = buildComplianceReport('complete', registers, { now });
    expect(r.title).toBe('Complete Compliance Report');
    expect(r.reportPeriod).toContain('18 Nov 2026');
    expect(r.summary['Trucks compliant']).toBe('1 of 2 (50%)');
    expect(r.summary['Overall compliance']).toBe('50%');
    expect(r.summary['Blocking dispatch']).toBe(1);
    expect(r.sections.map((s) => s.title)).toEqual(['Trucks', 'Trailers', 'Drivers']);
    expect(r.sections[0].rows[0].name).toBe('T200BBB');
    expect(r.sections[1].rows[0].truck).toBe('T100AAA');
    expect(r.sections[2].columns.map((c) => c.header)).toContain('Truck');
  });

  it('non-compliant: only those not compliant, saying what needs doing', () => {
    const r = buildComplianceReport('noncompliant', registers, { now });
    expect(r.sections[0].rows.map((x) => x.name)).toEqual(['T200BBB']);
    expect(r.sections[0].rows[0].problems).toBe('Road licence: expired 5d ago; Fire extinguisher: missing');
    expect(r.sections[1].rows).toHaveLength(0);
    expect(r.summary['Drivers not compliant']).toBe('1 of 1');
  });

  it('expiry: documents expired or due within the horizon, soonest first', () => {
    const r = buildComplianceReport('expiry', registers, { days: 30, now });
    expect(r.title).toBe('Document Expiry Schedule — next 30 days');
    expect(r.rows.map((x) => x.document)).toEqual(['Road licence', 'Insurance']);
    expect(r.rows[0].days).toBe('5 overdue');
    expect(r.rows[1]).toMatchObject({ type: 'Truck', name: 'T100AAA', number: 'INS-1', days: 13, status: 'Expiring' });
    expect(r.summary['Already expired']).toBe(1);
  });

  it('new: the recent additions without documents', () => {
    const r = buildComplianceReport('new', {}, { now, fresh: { trucks: [{ label: 'T9', createdAt: '2026-11-17' }], trailers: [], drivers: [] } });
    expect(r.summary['New trucks']).toBe(1);
    expect(r.sections[0].rows[0]).toMatchObject({ name: 'T9', docs: 'None yet' });
  });

  it('words each problem briefly', () => {
    expect(problemsOf({ items: [{ required: true, label: 'Permit', status: 'UNVERIFIED' }, { required: false, label: 'X', status: 'MISSING' }] })).toEqual(['Permit: not verified']);
  });
});
