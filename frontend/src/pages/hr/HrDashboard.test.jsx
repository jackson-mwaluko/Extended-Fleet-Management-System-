import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const DASH = {
  total: 230, pendingLeave: 3, openOnboarding: 0,
  headcount: { total: 217, drivers: 128, staff: 89, lastMonth: 212, change: 2.4, joined: 6, left: 1 },
  today: { present: 203, absent: 6, onLeave: 8, off: 1, notRecorded: 0, presentPct: 93.5, absentPct: 2.8, onLeavePct: 3.7, offPct: 0.5 },
  leave: { month: '2026-12', byType: [{ id: 'al', name: 'Annual Leave', count: 14 }, { id: 'sl', name: 'Sick Leave', count: 5 }, { id: null, name: 'Other Leave', count: 1 }] },
  byDepartment: [{ id: 'd1', name: 'Fleet Operations', count: 128 }, { id: 'd2', name: 'Administration', count: 28 }],
  events: [{ date: '2026-12-25T00:00:00.000Z', title: 'Public holiday – Christmas', kind: 'holiday', link: '/leave/config' }],
  payroll: { awaiting: 1, reviewRunId: 'r9', discrepancies: 7, summary: { periodCode: '2026-12', currency: 'TZS', gross: 1034200000, change: 5.1, stage: 2, stages: ['Preparation', 'Review', 'Approval', 'Payment'], paid: false } },
};

const state = vi.hoisted(() => ({ payroll: true, nav: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({
  useApiData: (url) => ({ data: url === '/hr/dashboard' ? DASH : url === '/leave/type-icons' ? { al: 'beach' } : [], loading: false, error: null }),
}));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', firstName: 'Sam', role: 'HR_MANAGER' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));
vi.mock('../../utils/hrPermissions.js', () => ({ hasHrPermission: () => true }));
vi.mock('../../utils/payrollPermissions.js', () => ({ usePayrollPermissions: () => ({ can: () => state.payroll }) }));

const { default: HrDashboard, greeting, monthName } = await import('./HrDashboard.jsx');
const { textAtScales, textSizeProblems, unsizedText } = await import('../../theme/textScaleProbe.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><HrDashboard /></MemoryRouter></ThemeProvider>);

describe('HR dashboard', () => {
  beforeEach(() => { state.payroll = true; state.nav.mockClear(); });

  it('greets by the time of day', () => {
    expect(greeting(new Date(2026, 11, 10, 8))).toBe('Good Morning');
    expect(greeting(new Date(2026, 11, 10, 14))).toBe('Good Afternoon');
    expect(greeting(new Date(2026, 11, 10, 19))).toBe('Good Evening');
  });

  it('shows headcount, today, leave, payroll stage, departments, events and alerts', () => {
    show();
    expect(screen.getByText(/, Sam$/)).toBeInTheDocument();
    expect(screen.getAllByText('217').length).toBeGreaterThan(0);
    expect(screen.getByText('Drivers: 128 | Staff: 89')).toBeInTheDocument();
    expect(screen.getByText('+2.4%')).toBeInTheDocument();
    expect(screen.getAllByText('203').length).toBeGreaterThan(0);
    expect(screen.getAllByText('93.5%').length).toBeGreaterThan(0);
    expect(screen.getByText('Annual Leave')).toBeInTheDocument();
    expect(screen.getByText('Other Leave')).toBeInTheDocument();
    expect(screen.getAllByText('TZS 1,034,200,000').length).toBe(2);
    const stages = screen.getByRole('list', { name: 'Payroll stage' });
    expect(within(stages).getByText('Approval').closest('[role="listitem"]')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('Fleet Operations')).toBeInTheDocument();
    expect(screen.getByText('Public holiday – Christmas')).toBeInTheDocument();
    expect(screen.getByText('7 driver/account name discrepancies')).toBeInTheDocument();
    expect(screen.getByText('3 leave requests pending approval')).toBeInTheDocument();
    expect(screen.getByText('Payroll run ready for review')).toBeInTheDocument();
  });

  it('opens the right page from alerts and quick actions', () => {
    show();
    fireEvent.click(screen.getByText('7 driver/account name discrepancies'));
    expect(state.nav).toHaveBeenLastCalledWith('/payroll?tab=names');
    fireEvent.click(screen.getByText('Payroll run ready for review'));
    expect(state.nav).toHaveBeenLastCalledWith('/payroll/runs/r9');
    fireEvent.click(screen.getByText('Add Employee'));
    expect(state.nav).toHaveBeenLastCalledWith('/hr/employees?new=1');
  });

  it('hides payroll for people without payroll access', () => {
    state.payroll = false;
    show();
    expect(screen.queryByText('Payroll Summary')).not.toBeInTheDocument();
    expect(screen.queryByText('TZS 1,034,200,000')).not.toBeInTheDocument();
    expect(screen.queryByText('Run Payroll')).not.toBeInTheDocument();
    expect(screen.queryByText(/name discrepanc/)).not.toBeInTheDocument();
  });
  it('names a payroll period without a month code by its name, never "Invalid Date"', () => {
    expect(monthName('2026-12', { month: 'short', year: 'numeric' })).toMatch(/2026/);
    expect(monthName('PAY-W49', { month: 'short' }, 'Week 49 payroll')).toBe('Week 49 payroll');
    expect(monthName(undefined, { month: 'short' }, 'Latest payroll')).toBe('Latest payroll');
    const code = DASH.payroll.summary.periodCode;
    DASH.payroll.summary.periodCode = 'W49-2026';
    DASH.payroll.summary.periodName = 'Week 49';
    try {
      show();
      expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
      expect(screen.getByText('Payroll · Week 49')).toBeInTheDocument();
    } finally { DASH.payroll.summary.periodCode = code; delete DASH.payroll.summary.periodName; }
  });

  it('follows the Text size setting everywhere, with the shared sizes', async () => {
    const ready = async () => { await screen.findAllByText('Attendance Overview'); };
    const lists = await textAtScales(<HrDashboard />, ready);
    expect(textSizeProblems(lists)).toEqual([]);
    const [normal] = await textAtScales(<HrDashboard />, ready, [1]);
    expect(unsizedText(normal)).toEqual([]);
  });
});
