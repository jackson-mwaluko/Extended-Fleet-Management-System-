import { describe, expect, it } from 'vitest';
import { assigneeOptions, inPeriod, isOverdue, metSla, queueSummary, TABS } from './issueQueueModel.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime(); // 15 Dec 2026, local time
const d = (day, month = 11) => new Date(2026, month, day, 9, 0).toISOString();

const issues = [
  { status: 'SUBMITTED', createdAt: d(14), resolutionDueAt: d(20) },
  { status: 'IN_PROGRESS', createdAt: d(10), resolutionDueAt: d(12) }, // overdue
  { status: 'ASSIGNED', createdAt: d(9), slaBreached: true, assignee: { id: 'u2', firstName: 'Zed', lastName: 'Tech' } },
  { status: 'RESOLVED', createdAt: d(2), resolutionDueAt: d(5), resolvedAt: d(4), assignee: { id: 'u1', firstName: 'Amina', lastName: 'Juma' } }, // on time
  { status: 'CLOSED', createdAt: d(3), resolutionDueAt: d(4), resolvedAt: d(6) }, // late
  { status: 'RESOLVED', createdAt: d(5, 10), resolutionDueAt: d(8, 10), resolvedAt: d(7, 10) }, // November, on time
  { status: 'CANCELLED', createdAt: d(20, 10) },
];

describe('ICT issue queue figures', () => {
  it('counts open, in progress, overdue and resolved this month, with changes against last month', () => {
    const s = queueSummary(issues, NOW);
    expect(s.open).toBe(3);
    expect(s.inProgress).toBe(2);
    expect(s.overdue).toBe(2);
    expect(s.resolvedThisMonth).toBe(2);
    expect(s.resolvedChangePct).toBe(100); // 2 this month against 1 in November
    expect(s.raisedChangePct).toBe(150); // 5 raised this month against 2
    expect(s.slaPct).toBe(50); // one of the two resolved this month was on time
    expect(s.slaChangePts).toBe(-50); // November was 100%
  });

  it('judges the SLA only for resolved issues with a due time', () => {
    expect(metSla(issues[3])).toBe(true);
    expect(metSla(issues[4])).toBe(false);
    expect(metSla(issues[0])).toBeNull();
    expect(isOverdue(issues[1], NOW)).toBe(true);
    expect(isOverdue(issues[4], NOW)).toBe(false);
  });

  it('pills, periods and the assignee list', () => {
    const count = (key) => issues.filter((i) => TABS.find((t) => t.key === key).test(i, NOW)).length;
    expect([count('all'), count('open'), count('progress'), count('resolved'), count('overdue')]).toEqual([7, 3, 2, 3, 2]);
    expect(issues.filter((i) => inPeriod(i, '7', NOW))).toHaveLength(3);
    expect(issues.filter((i) => inPeriod(i, 'month', NOW))).toHaveLength(5);
    expect(assigneeOptions(issues)).toEqual([['UNASSIGNED', 'Unassigned'], ['u1', 'Amina Juma'], ['u2', 'Zed Tech']]);
  });
});
