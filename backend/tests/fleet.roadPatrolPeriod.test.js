import { describe, expect, it } from 'vitest';
import { periodFigures, coverageSeries, todayBreakdown, followUpSplit, truckPatrolFacts, pctChange, ppChange } from '../src/services/fleet/roadPatrolPeriod.service.js';

const d = (day, h = 10) => new Date(2026, 10, day, h);
const from = d(1, 0);
const to = d(16, 0);
const coverageIds = new Set(['v1', 'v2', 'v3', 'v4']);
const inspections = [
  { vehicleId: 'v1', createdAt: d(2), outcome: 'CLEAR' },
  { vehicleId: 'v2', createdAt: d(5), outcome: 'OBSERVATION', complianceConcern: true },
  { vehicleId: 'v2', createdAt: d(9), outcome: 'CLEAR' },
  { vehicleId: 'v9', createdAt: d(9), outcome: 'HELD' }, // not in coverage
  { vehicleId: 'v3', createdAt: new Date(2026, 9, 20), outcome: 'CLEAR' }, // before the period
];

describe('road patrol period figures', () => {
  it('counts patrols, incidents, compliance issues, response time and coverage', () => {
    const cases = [
      { createdAt: d(3, 10), arrivedAt: new Date(2026, 10, 3, 10, 30) }, // 30 min to reach
      { createdAt: d(4, 10), acknowledgedAt: new Date(2026, 10, 4, 10, 10) }, // 10 min to acknowledge
      { createdAt: d(6) }, // not reached yet
    ];
    expect(periodFigures({ inspections, cases, coverageIds, from, to })).toEqual({
      patrols: 4, incidents: 3, complianceIssues: 1, findings: 2, responseMinutes: 20, coveragePercent: 50,
    });
  });

  it('builds coverage up across the period', () => {
    const series = coverageSeries({ inspections, coverageIds, from, to });
    expect(series[0].percent).toBeLessThanOrEqual(series.at(-1).percent);
    expect(series.at(-1)).toEqual({ date: '2026-11-15', percent: 50 });
    expect(coverageSeries({ inspections, coverageIds: new Set(), from, to })).toEqual([]);
  });

  it('splits today\'s coverage by each truck\'s latest inspection', () => {
    const since = d(9, 0);
    const today = [
      { vehicleId: 'v1', createdAt: d(9, 8), outcome: 'OBSERVATION' },
      { vehicleId: 'v1', createdAt: d(9, 12), outcome: 'CLEAR' }, // latest wins
      { vehicleId: 'v2', createdAt: d(9, 9), outcome: 'HELD' },
      { vehicleId: 'v3', createdAt: d(9, 9), outcome: 'OBSERVATION', escalated: true },
    ];
    expect(todayBreakdown({ inspections: today, coverageIds, since })).toEqual({ total: 4, notYet: 1, clear: 1, findings: 1, escalated: 1 });
  });

  it('splits follow-ups into due and overdue', () => {
    expect(followUpSplit([{ followUpDueAt: d(1) }, { followUpDueAt: d(30) }, {}], d(10))).toEqual({ open: 3, pendingVerification: 2, overdue: 1 });
  });

  it('gives each truck its last patrol and its findings in the period', () => {
    const facts = truckPatrolFacts(inspections, from);
    expect(facts.get('v2')).toEqual({ lastPatrolAt: d(9), findings: 1 });
    expect(facts.get('v3').findings).toBe(0);
  });

  it('measures change in percent, or points for percentages', () => {
    expect(pctChange(312, 279)).toBe(11.8);
    expect(pctChange(3, 0)).toBeNull();
    expect(ppChange(96.8, 95.2)).toBe(1.6);
  });
});
