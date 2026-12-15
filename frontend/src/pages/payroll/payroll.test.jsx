import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { canOpenNavItem } from '../../utils/navAccess.js';
import { pathBlockedByModulePolicy } from '../../utils/moduleAccess.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  perms: ['payroll.run.review', 'payroll.statutory.configure', 'payroll.configure', 'payroll.payslip.view.all', 'payroll.salary.view', 'payroll.salary.manage'],
}));

const nssf = { id: 's1', companyId: 'c1', type: 'NSSF', variant: null, ruleName: 'NSSF 10/10', calculationBasis: 'GROSS', employeeRate: '10', employerRate: '10', fixedEmployee: '0', effectiveFrom: '2024-01-01', effectiveTo: null, isActive: true };
const paye = { id: 't1', companyId: null, name: 'PAYE resident (monthly)', effectiveFrom: '2022-07-01', effectiveTo: null, isActive: true, bands: [
  { id: 'b0', lowerBound: '0', upperBound: '270000', rate: '0', baseTax: '0' },
  { id: 'b1', lowerBound: '270000', upperBound: null, rate: '8', baseTax: '0' },
] };
const run = { id: 'r1', reference: 'PR-2026-11-0001', status: 'REVIEW_REQUIRED', employeeCount: 1, employeeIds: [], category: null, departmentId: null, totalGross: '1000000', totalNet: '800000' };
const line = { id: 'l1', names: { payrollName: 'Asha Mussa', registeredName: 'Asha Rajab Mussa', registeredSource: 'NIDA', accountName: 'Asha R. Musa', accountSource: 'BANK', same: false, issue: 'Spelling (1 letter)', accepted: false }, employee: { employeeNo: 'EMP-1', firstName: 'Asha', lastName: 'Mussa' }, category: 'NORMAL_STAFF', basicSalary: '1000000', grossPay: '1000000', nssfEmployee: '100000', taxableIncome: '900000', paye: '93000', heslb: '0', loanDeduction: '0', advanceDeduction: '0', otherDeductions: '10000', totalDeductions: '203000', netPay: '797000', employerCost: '1140000', prorationFactor: '1' };

const names = (registeredName, accountName, issue, extra = {}) => ({ payrollName: registeredName, registeredName, registeredSource: 'LICENCE', accountName, accountSource: 'BANK', same: !issue, issue, score: issue ? 90 : 100, accepted: false, ...extra });
const display = { names: { payroll: true, registered: true, account: true }, cards: { personnel: true, gross: true, net: true, review: true }, sections: { trend: true, personnel: true, movement: true, runs: true, discrepancies: true, actions: true }, population: 'ALL', months: 6 };
const dashboardData = (population = 'ALL', shown = display) => ({
  currency: 'TZS', population, period: '2026-12', previousPeriod: '2026-11', final: false, display: shown,
  personnel: { total: 217, drivers: 128, staff: 89 },
  current: { headcount: 216, drivers: 128, staff: 88, gross: 1248500000, net: 1034200000 },
  previous: { headcount: 215, drivers: 127, staff: 88, gross: 1192000000, net: 983600000 },
  movement: {
    joinedCount: 2, leftCount: 1, continuingCount: 214, changedCount: 1, increased: 1, decreased: 0,
    bridge: { previousGross: 1192000000, joinedGross: 3200000, leftGross: -1500000, changeGross: 54800000, currentGross: 1248500000 },
    joined: [{ employeeId: 'e9', employeeNo: 'DR-0901', name: 'Juma Ali', type: 'DRIVER', gross: 1600000, reason: 'Joined on 2026-12-03', names: names('Juma Ali', 'Juma Ally', 'Spelling (2 letters)') }],
    left: [{ employeeId: 'e8', employeeNo: 'ST-0102', name: 'Paul Mrema', type: 'STAFF', gross: 1500000, reason: 'Resigned on 2026-11-30', exited: true, names: names('Paul Mrema', 'Paul Mrema', null, { registeredSource: 'NIDA' }) }],
    changed: [{ employeeId: 'e7', employeeNo: 'DR-0456', name: 'John A. Mnyonge', type: 'DRIVER', grossBefore: 900000, grossNow: 1150000, grossChange: 250000, netBefore: 700000, netNow: 880000, netChange: 180000, reasons: ['Trip pay, allowances and overtime +250,000'], names: names('John A. Mnyonge', 'John A. Mnyongee', 'Spelling (extra "e")') }],
  },
  trend: [{ period: '2026-11', gross: 1192000000, net: 983600000, driversGross: 800000000, staffGross: 392000000, hasData: true, final: true }, { period: '2026-12', gross: 1248500000, net: 1034200000, driversGross: 812300000, staffGross: 436200000, hasData: true, final: false }],
  recentRuns: [{ id: 'r1', reference: 'PR-0261', period: '2026-12', category: null, status: 'PENDING_HR_REVIEW', employeeCount: 216, gross: 1248500000, net: 1034200000 }, { id: 'r0', reference: 'PR-0260', period: '2026-11', category: 'DRIVER', status: 'COMPLETED', employeeCount: 127, gross: 812300000, net: 673400000 }],
  review: { runs: 7, names: 1 },
  discrepancies: [{ employeeId: 'e7', employeeNo: 'DR-0456', name: 'John Mnyonge', type: 'DRIVER', ...names('John A. Mnyonge', 'John A. Mnyongee', 'Spelling (extra "e")') }],
});
state.dashboard = dashboardData;
state.display = display;

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url, config) => {
      if (url === '/payroll/dashboard') return { data: { data: state.dashboard(config?.params?.population || 'ALL', state.display) } };
      if (url === '/payroll/display-settings') return { data: { data: state.display } };
      if (url === '/payroll/statutory-rules') return { data: { data: [nssf] } };
      if (url === '/payroll/tax-rules') return { data: { data: [paye] } };
      if (url === '/payroll/runs/r1/preview') return { data: { data: { run: state.run || run, approvalWorkflow: state.approvalWorkflow, lines: [line], exceptions: state.approvalWorkflow ? [] : [
        { id: 'x1', severity: 'BLOCKING', status: 'OPEN', message: 'No SDL rule in effect for the period.' },
        { id: 'x2', severity: 'WARNING', status: 'OPEN', message: 'Net pay changed 60% vs last period.' },
      ] } } };
      if (url === '/payroll/payslips') return { data: { data: [] } };
      if (url === '/payroll/deductions') return { data: { data: [{ id: 'd1', code: 'UNIFORM', name: 'Uniform recovery', method: 'FIXED', amount: '10000', frequency: 'INSTALMENT', totalAmount: '60000', recovered: '20000', startPeriod: '2026-10', isActive: true, employee: { employeeNo: 'EMP-1', firstName: 'Asha', lastName: 'Mussa' } }] } };
      if (url === '/payroll/runs/r1/finance') return { data: { data: {
        journal: { reference: 'JV-PR-1', postingDate: '2026-11-30', totalDebit: '1140000', totalCredit: '1140000', lines: [
          { id: 'j1', account: 'PAYROLL_EXPENSE', description: 'Gross salaries and wages', debit: '1000000', credit: '0' },
          { id: 'j2', account: 'PAYE_PAYABLE', description: 'PAYE to TRA', debit: '0', credit: '93000' },
        ] },
        liabilities: [{ id: 'lb1', type: 'PAYE', payee: 'TRA', dueDate: '2026-12-07', amount: '93000', status: 'PENDING' }],
        batches: [],
        trucks: [{ vehicleId: 'v1', registration: 'T 123 ABC', drivers: 1, days: 30, amount: 1140000 }],
      } } };
      if (url === '/payroll/fines') return { data: { data: [{ id: 'fn1', category: 'SPEEDING', reference: 'TP-1', amount: '90000', currency: 'TZS', employeeId: 'e1', employee: { employeeNo: 'EMP-2', firstName: 'Juma', lastName: 'Ali' }, plan: null }] } };
      if (url.startsWith('/payroll/reports/paye')) return { data: { data: { title: 'PAYE return', runs: ['PR-2026-11-0001'], columns: [{ header: 'Emp No', key: 'employeeNo' }, { header: 'Name', key: 'name' }, { header: 'TIN', key: 'tin' }, { header: 'PAYE', key: 'paye' }], rows: [{ employeeNo: 'EMP-1', name: 'Asha Mussa', tin: '100-200-300', paye: 93000 }, { employeeNo: '', name: 'TOTAL', paye: 93000 }] } } };
      if (url === '/payroll/payslips/me') return { data: { data: [{ id: 'ps1', number: 'PS-2026-11-0001', netPay: '797000', data: { period: 'November 2026' } }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  fetchBlobUrl: vi.fn(async () => 'blob:payslip'),
  downloadFile: vi.fn(async () => {}),
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'HR_MANAGER', hrPermissions: [] } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('../../utils/payrollPermissions.js', () => ({ usePayrollPermissions: () => ({ perms: state.perms, can: (k) => state.perms.includes(k), loading: false }) }));

const { default: PayrollConfig } = await import('./PayrollConfig.jsx');
const { default: PayrollRunDetail } = await import('./PayrollRunDetail.jsx');
const { default: Deductions } = await import('./Deductions.jsx');
const { default: MyPayslips } = await import('./MyPayslips.jsx');
const { default: PayrollReports } = await import('./PayrollReports.jsx');
const { default: PayrollDashboard } = await import('./PayrollDashboard.jsx');
const { api, fetchBlobUrl, downloadFile } = await import('../../api/client.js');

const show = (el, path = '/') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[path]}><Routes><Route path="/payroll/runs/:id" element={el} /><Route path="*" element={el} /></Routes></MemoryRouter>
  </ThemeProvider>,
);

beforeEach(() => { vi.clearAllMocks(); window.open = vi.fn(); state.display = display; state.run = null; state.approvalWorkflow = null; state.perms = ['payroll.run.review', 'payroll.statutory.configure', 'payroll.configure', 'payroll.payslip.view.all', 'payroll.salary.view', 'payroll.salary.manage']; });

describe('final payroll approval', () => {
  it('shows who already approved and submits only the current executive decision', async () => {
    state.perms.push('payroll.final.approve', 'payroll.lock');
    state.run = { ...run, status: 'PENDING_FINAL_APPROVAL' };
    state.approvalWorkflow = { mode: 'GCFO_THEN_GCEO', restartRequired: false, steps: [
      { stage: 'GCFO_FINAL_APPROVAL', decision: 'APPROVED', pending: false, eligible: false },
      { stage: 'GCEO_FINAL_APPROVAL', decision: 'PENDING', pending: true, eligible: true },
    ] };
    show(<PayrollRunDetail />, '/payroll/runs/r1');
    expect(await screen.findByText('GCFO approval · Approved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Record GCEO approval decision' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/r1/decide', { stage: 'GCEO_FINAL_APPROVAL', decision: 'APPROVED', comment: '' }));
  });

  it('offers to restart an older run whose approvals are incomplete', async () => {
    state.perms.push('payroll.lock');
    state.run = { ...run, status: 'APPROVED' };
    state.approvalWorkflow = { mode: 'BOTH_REQUIRED', restartRequired: true, steps: [] };
    show(<PayrollRunDetail />, '/payroll/runs/r1');
    fireEvent.click(await screen.findByRole('button', { name: 'Restart approval' }));
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/r1/submit'));
  });
});

describe('Statutory settings', () => {
  it('lists the PAYE bands and rates, and makes a change a new version from a date', async () => {
    show(<PayrollConfig />);
    expect(await screen.findByText('PAYE resident (monthly)')).toBeInTheDocument();
    expect(screen.getByText('Shared template')).toBeInTheDocument();
    const row = (await screen.findByText('NSSF 10/10')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'New version' }));
    fireEvent.change(screen.getByLabelText('Employee %'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/statutory-rules/s1/supersede', expect.objectContaining({ employeeRate: 12, employerRate: 10 })));
  });
});

describe('Payroll dashboard', () => {
  it('shows drivers and staff, this month against last, recent runs and name discrepancies', async () => {
    show(<PayrollDashboard />);
    expect(await screen.findAllByText('217')).toHaveLength(2); // the card and the donut centre
    expect(screen.getByText('Drivers: 128 | Staff: 89')).toBeInTheDocument();
    expect(screen.getAllByText('TZS 1,248,500,000').length).toBeGreaterThanOrEqual(2); // the card, the trend and the run
    expect(screen.getByText('+4.7%')).toBeInTheDocument(); // gross
    expect(screen.getByText('+5.1%')).toBeInTheDocument(); // net
    expect(screen.getByText('1 name mismatch')).toBeInTheDocument();
    expect(screen.getByText('PR-0261')).toBeInTheDocument();
    expect(screen.getByText('Drivers only')).toBeInTheDocument();
    expect(screen.getByText('HR review')).toBeInTheDocument();
    expect(screen.getByText('John A. Mnyongee')).toBeInTheDocument();
    expect(screen.getByText('Spelling (extra "e")')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review name discrepancies/ })).toBeInTheDocument();
  });

  it('switches between drivers, staff and everyone', async () => {
    show(<PayrollDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Drivers' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/payroll/dashboard', expect.objectContaining({ params: { population: 'DRIVERS' } })));
    expect(await screen.findByRole('button', { name: 'Drivers', pressed: true })).toBeInTheDocument();
  });

  it('explains this month against last: new, left and changed, with both names', async () => {
    show(<PayrollDashboard />);
    fireEvent.click(await screen.findByRole('tab', { name: /This month vs last month/ }));
    expect(screen.getByText('New people (2)')).toBeInTheDocument();
    expect(screen.getByText('+TZS 3,200,000')).toBeInTheDocument();
    expect(screen.getByText('−TZS 1,500,000')).toBeInTheDocument();
    expect(screen.getByText('Joined on 2026-12-03')).toBeInTheDocument();
    expect(screen.getByText('Resigned on 2026-11-30')).toBeInTheDocument();
    expect(screen.getByText('TZS 900,000 → TZS 1,150,000')).toBeInTheDocument();
    expect(screen.getByText('Trip pay, allowances and overtime +250,000')).toBeInTheDocument();
    expect(screen.getByText('Juma Ally')).toBeInTheDocument(); // account name shown beside the licence name
    expect(screen.getByText(/is not locked yet/)).toBeInTheDocument();
  });

  it('hides the names the company switched off', async () => {
    state.display = { ...display, names: { payroll: true, registered: false, account: true } };
    show(<PayrollDashboard />);
    fireEvent.click(await screen.findByRole('tab', { name: /This month vs last month/ }));
    expect(screen.getByText('Juma Ally')).toBeInTheDocument();
    expect(screen.queryByText('Licence:')).not.toBeInTheDocument();
  });

  it('lets HR accept a name difference with a reason', async () => {
    state.perms = [...state.perms, 'payroll.identity.verify'];
    show(<PayrollDashboard />);
    fireEvent.click(await screen.findByRole('tab', { name: /Name discrepancies/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const dialog = screen.getByRole('dialog', { name: 'Accept name difference' });
    const accept = within(dialog).getByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Why/), { target: { value: 'Bank letter on file' } });
    fireEvent.click(accept);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/name-discrepancies/e7/accept', { reason: 'Bank letter on file' }));
  });

  it('customizes the cards and names for everyone', async () => {
    show(<PayrollDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Customize' }));
    const dialog = screen.getByRole('dialog', { name: 'Customize payroll' });
    fireEvent.click(within(dialog).getByLabelText('Net pay'));
    fireEvent.click(within(dialog).getByLabelText('Account name (bank or mobile money)'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/payroll/display-settings', expect.objectContaining({
      cards: expect.objectContaining({ net: false, gross: true }),
      names: { payroll: true, registered: true, account: false },
    })));
  });
});

describe('Payroll run detail', () => {
  it('shows the spec columns and does not offer to override a blocking exception', async () => {
    show(<PayrollRunDetail />, '/payroll/runs/r1');
    expect(await screen.findByText('Asha Mussa')).toBeInTheDocument();
    expect(screen.getByText('Asha Rajab Mussa')).toBeInTheDocument(); // NIDA name
    expect(screen.getByText('Asha R. Musa')).toBeInTheDocument(); // account name
    const headers = screen.getAllByRole('columnheader').map((c) => c.textContent);
    expect(headers).toEqual(expect.arrayContaining(['Basic', 'Gross', 'NSSF', 'Taxable', 'PAYE', 'HESLB', 'Other ded.', 'Total ded.', 'Net', 'Employer cost']));
    fireEvent.click(screen.getByRole('tab', { name: /Exceptions/ }));
    const blocking = screen.getByText('No SDL rule in effect for the period.').closest('div').parentElement;
    expect(within(blocking).queryByRole('button', { name: 'Override' })).toBeNull();
    const warning = screen.getByText('Net pay changed 60% vs last period.').closest('div').parentElement;
    expect(within(warning).getByRole('button', { name: 'Override' })).toBeInTheDocument();
  });
});

describe('Deductions', () => {
  it('shows instalment progress and stops a deduction', async () => {
    window.confirm = vi.fn(() => true);
    show(<Deductions />);
    expect(await screen.findByText('20,000 of 60,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/deductions/d1'));
  });
});

describe('My payslips', () => {
  it('opens the payslip PDF', async () => {
    show(<MyPayslips />);
    fireEvent.click(await screen.findByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(fetchBlobUrl).toHaveBeenCalledWith('/payroll/payslips/ps1/pdf'));
    expect(window.open).toHaveBeenCalledWith('blob:payslip', '_blank', 'noopener');
  });
});

describe('Payroll navigation', () => {
  const item = { path: '/payroll/runs', payrollAnyPerm: ['payroll.run.review'] };
  const ctx = { user: { role: 'HR_MANAGER' }, can: () => true, canAny: () => true, canFleet: () => true };
  it('payroll items follow grants, and stay hidden while grants load', () => {
    expect(canOpenNavItem(item, { ...ctx, payrollPerms: ['payroll.run.review'] })).toBe(true);
    expect(canOpenNavItem(item, { ...ctx, payrollPerms: [] })).toBe(false);
    expect(canOpenNavItem(item, { ...ctx, payrollPerms: null })).toBe(false);
  });
  it('route guards leave payroll checks to the page gate', () => {
    expect(canOpenNavItem(item, ctx)).toBe(true);
  });
  it('everyone reaches their own payslips while HR is on', () => {
    expect(pathBlockedByModulePolicy({ path: '/payroll/payslips', user: { role: 'TRANSPORT_MANAGER' }, moduleVisibility: { hr: true } })).toBe(false);
  });
});

describe('Phase 4 hand-offs', () => {
  it('shows what a locked payroll handed to Finance', async () => {
    show(<PayrollRunDetail />, '/payroll/runs/r1');
    fireEvent.click(await screen.findByRole('tab', { name: 'Finance' }));
    expect(await screen.findByText('Journal JV-PR-1')).toBeInTheDocument();
    expect(screen.getByText('Salaries & wages')).toBeInTheDocument();
    expect(screen.getByText('PAYE payable')).toBeInTheDocument();
    expect(screen.getByText('T 123 ABC')).toBeInTheDocument();
  });

  it('raises a fine recovery plan only when HR asks for it', async () => {
    show(<Deductions />);
    expect(await screen.findByText('Driver fines')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recover from pay' }));
    fireEvent.change(screen.getByLabelText('Number of monthly instalments'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Raise plan' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/fines/fn1/recover', expect.objectContaining({ instalments: '3' })));
  });
});


describe('Phase 5 reports', () => {
  it('shows a monthly PAYE return and exports it to Excel', async () => {
    show(<PayrollReports />);
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('100-200-300')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/payroll/reports/paye?periodCode=2026-11');
    expect(screen.getByText('PR-2026-11-0001')).toBeInTheDocument();
    expect(screen.getAllByText('93,000')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('/payroll/reports/paye?periodCode=2026-11&export=xlsx', 'payroll-paye.xlsx'));
  });
});
