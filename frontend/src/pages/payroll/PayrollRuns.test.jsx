import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() }, perms: ['payroll.run.create', 'payroll.run.review', 'payroll.lock', 'payroll.driverinput.manage'] }));

const jan = { id: 'p1', name: 'January 2026', periodCode: '2026-01', startDate: '2026-01-01', endDate: '2026-01-31', payDate: '2026-01-31', isClosed: false, runCount: 1, employees: 217, totalGross: 842350000, totalNet: 721680000 };
const dec = { id: 'p0', name: 'December 2025', periodCode: '2025-12', startDate: '2025-12-01', endDate: '2025-12-31', isClosed: true, runCount: 1, employees: 168, totalGross: 623400000, totalNet: 536700000 };
const runs = [
  { id: 'r1', reference: 'PR-2026-01-0001', periodId: 'p1', period: jan, employeeIds: [], status: 'CALCULATED', employeeCount: 217, totalGross: '842350000', totalNet: '721680000', currency: 'TZS', covers: 'Whole company', createdByName: 'Super Admin', createdAt: '2026-01-10T08:00:00Z' },
  { id: 'r2', reference: 'PR-2025-12-DRIVER-0002', periodId: 'p0', period: dec, employeeIds: [], category: 'DRIVER', status: 'APPROVED', employeeCount: 168, totalGross: '623400000', totalNet: '536700000', currency: 'TZS', covers: 'Driver only', createdByName: 'Hr Manager', createdAt: '2025-12-10T08:00:00Z' },
  { id: 'r3', reference: 'PR-2025-11-0003', periodId: 'p0', period: dec, employeeIds: [], status: 'CANCELLED', employeeCount: 49, totalGross: '0', totalNet: '0', currency: 'TZS', covers: 'Whole company', createdByName: 'Payroll Officer', createdAt: '2025-11-10T08:00:00Z' },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/payroll/runs') return { data: { data: runs } };
      if (url === '/payroll/periods') return { data: { data: [jan, dec] } };
      if (url === '/departments') return { data: { data: [] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (url) => (url === '/payroll/runs' ? { data: { data: { id: 'r9', reference: 'PR-NEW' } } } : { data: { data: { imported: 4, skipped: [] } } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
  },
  downloadFile: vi.fn(async () => {}),
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('../../utils/payrollPermissions.js', () => ({ usePayrollPermissions: () => ({ can: (p) => state.perms.includes(p), perms: state.perms }) }));
vi.mock('./payrollLookups.js', () => ({ useEmployeeOptions: () => [], useDepartments: () => [], empName: (e) => e?.firstName || '' }));

const { default: PayrollRuns, runsThisYear, periodFromCode, periodText } = await import('./PayrollRuns.jsx');
const { api, downloadFile } = await import('../../api/client.js');

const show = (path = '/payroll/runs') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/payroll/runs" element={<PayrollRuns />} /><Route path="/payroll/runs/:id" element={<div>Run detail</div>} /></Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

beforeEach(() => vi.clearAllMocks());

describe('helpers', () => {
  it('counts this year\'s live runs against the same point last year', () => {
    const now = new Date('2026-06-01T00:00:00Z');
    const list = [
      { status: 'PAID', createdAt: '2026-01-10' }, { status: 'PAID', createdAt: '2026-02-10' }, { status: 'CANCELLED', createdAt: '2026-03-10' },
      { status: 'PAID', createdAt: '2025-01-10' }, { status: 'PAID', createdAt: '2025-09-10' },
    ];
    expect(runsThisYear(list, now)).toEqual({ count: 2, change: 100 });
    expect(runsThisYear([], now)).toEqual({ count: 0, change: null });
  });
  it('fills a period from its month', () => {
    expect(periodFromCode('2026-02')).toEqual({ name: 'February 2026', startDate: '2026-02-01', endDate: '2026-02-28', payDate: '2026-02-28' });
    expect(periodFromCode('2026-13')).toBeNull();
    expect(periodText({ periodCode: '2025-12' })).toBe('Dec 2025');
  });
});

describe('Payroll Runs page', () => {
  it('shows the latest run, the runs with their details, and filters them', async () => {
    show();
    expect(await screen.findByLabelText('Open PR-2026-01-0001')).toBeInTheDocument();
    expect(screen.getByText('TZS 842,350,000')).toBeInTheDocument();
    expect(screen.getByText('Latest run · Jan 2026')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 3 of 3 runs')).toBeInTheDocument();
    expect(screen.getByText('Super Admin')).toBeInTheDocument();
    expect(screen.getByText('Calculated')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search runs'), { target: { value: 'driver' } });
    expect(screen.queryByLabelText('Open PR-2026-01-0001')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Open PR-2025-12-DRIVER-0002')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Open PR-2026-01-0001')).toBeInTheDocument();
  });

  it('cancels a run that is not approved yet, with a reason', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('More for PR-2026-01-0001'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel run' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Cancel run' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Wrong period' } });
    fireEvent.click(go);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/r1/cancel', { reason: 'Wrong period' }, { _silent: true }));
  });

  it('offers no cancel on an approved run', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('More for PR-2025-12-DRIVER-0002'));
    await screen.findByRole('menuitem', { name: 'Open run' });
    expect(screen.queryByRole('menuitem', { name: 'Cancel run' })).not.toBeInTheDocument();
  });

  it('creates a run in an open period and opens it', async () => {
    show();
    await screen.findByLabelText('Open PR-2026-01-0001');
    fireEvent.click(screen.getByRole('button', { name: 'New Run' }));
    const panel = await screen.findByRole('presentation');
    fireEvent.click(within(panel).getByRole('button', { name: 'Create Run' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs', { periodId: 'p1' }, { _silent: true }));
    expect(await screen.findByText('Run detail')).toBeInTheDocument();
  });

  it('exports and imports driver trip pay', async () => {
    show();
    await screen.findByLabelText('Open PR-2026-01-0001');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('/payroll/runs/export.xlsx', 'payroll-runs.xlsx'));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/trip-inputs/import-fleet', { periodId: 'p1' }, { _silent: true }));
  });

  it('lists periods and closes one', async () => {
    show('/payroll/runs?tab=periods');
    expect(await screen.findByText('January 2026')).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/periods/p1', { isClosed: true }, { _silent: true }));
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findByLabelText('Open PR-2026-01-0001'); await new Promise((r) => setTimeout(r, 150)); };
    const lists = await textAtScales(<Routes><Route path="*" element={<PayrollRuns />} /></Routes>, ready);
    expect(textSizeProblems(lists)).toEqual([]);
    const [normal] = await textAtScales(<Routes><Route path="*" element={<PayrollRuns />} /></Routes>, ready, [1]);
    expect(unsizedText(normal)).toEqual([]);
  });
});
