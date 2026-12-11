// The modernized pages size text from the shared scale (theme/typeScale.js), so
// they follow the Text size setting the same way as the rest of the app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildTheme } from './theme.js';

const PAGES = [
  '../pages/hr/HrDashboard.jsx', '../pages/hr/Employees.jsx', '../pages/hr/OrgChart.jsx', '../components/hr/EmployeeFormDialog.jsx',
  '../pages/leave/MyLeave.jsx', '../pages/leave/LeaveApprovals.jsx', '../pages/leave/LeaveConfig.jsx', '../pages/attendance/MyAttendance.jsx', '../pages/attendance/AttendanceDashboard.jsx',
  '../pages/attendance/ShiftConfig.jsx', '../components/attendance/ClockDialog.jsx', '../pages/payroll/PayrollDashboard.jsx',
  '../pages/hr/WorkflowBoard.jsx', '../pages/hr/Onboarding.jsx', '../pages/hr/Offboarding.jsx', '../components/hr/StepDocumentDialog.jsx', '../pages/payroll/PayrollRuns.jsx',
  '../pages/advance/MyAdvances.jsx', '../pages/advance/MyLoans.jsx', '../components/advance/advanceUi.jsx', '../pages/hr/EmployeeDetail.jsx',
];
const source = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('text sizes on the modernized pages', () => {
  it.each(PAGES)('%s uses the shared sizes', (p) => {
    const s = source(p);
    // Strings ('20px') are not scaled by the Text size setting.
    expect(s).not.toMatch(/fontSize:\s*['`"]\d/);
    // One size per element, from the shared scale — no oversized hand-picked headings.
    expect(s).not.toMatch(/fontSize:\s*\{\s*xs:/);
    const textSizes = [...s.matchAll(/<Typography[^>]*fontSize:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(textSizes.filter((n) => n > 26)).toEqual([]);
  });

  it('lets the biggest Text size levels grow', () => {
    const big = buildTheme('light', { fontScale: 1.5 });
    const normal = buildTheme('light', { fontScale: 0.8 });
    expect(parseFloat(big.typography.body1.fontSize)).toBeGreaterThan(parseFloat(buildTheme('light', { fontScale: 1.3 }).typography.body1.fontSize));
    expect(parseFloat(big.typography.body1.fontSize)).toBeGreaterThan(parseFloat(normal.typography.body1.fontSize));
  });
});
