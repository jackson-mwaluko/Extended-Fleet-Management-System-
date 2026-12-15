import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const chain = { currency: null, bands: [{ upTo: null, levels: [{ roles: ['OPERATIONS_MANAGER'], userIds: [] }, { roles: ['DIRECTOR'], userIds: ['d1'] }] }], emergency: { roles: [], userIds: [] } };
const http = vi.hoisted(() => ({ depts: { COMPLIANCE: null, INSURANCE: null }, put: null }));
http.put = vi.fn(async (_u, body) => { if (body.paymentDepartments) Object.assign(http.depts, body.paymentDepartments); return { data: { data: { expense: body.expense } } }; });
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/approvals/people'
      ? [{ id: 'd1', name: 'Grace Director', role: 'EMPLOYEE' }, { id: 'o1', name: 'Peter Ops', role: 'OPERATIONS_MANAGER' }]
      : { companyId: 'cA', expense: chain, payment: chain, paymentDepartments: { ...http.depts }, roles: { OPERATIONS_MANAGER: 'Operations Manager', DIRECTOR: 'Director', WORKSHOP_MANAGER: 'Workshop Manager' },
        operationalRoles: { stockIssue: ['WORKSHOP_MANAGER'] }, companies: [{ id: 'cA', name: 'Alpha' }],
        hr: {
          leave: [{ id: 'lp1', name: 'Annual leave', leaveType: 'Annual', shared: true, requiresManagerApproval: true, requiresHrApproval: false, requiresFinalApproval: false }],
          advance: { source: 'shared', name: 'Default', gceoThreshold: 1000000, requireManager: true, requireHr: true, requireFinance: true },
          loan: { requireManager: true, requireFinance: true },
          overtime: { source: 'company', requireOvertimeManager: true, requireOvertimeHr: false },
          correction: { source: 'company', requireCorrectionSupervisor: true, requireCorrectionHr: true },
        } } } })),
    put: (...a) => http.put(...a),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN', id: 'sa', companyId: 'cA' } }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { default: ApprovalChains } = await import('./ApprovalChains.jsx');

describe('approval chains (Super Admin)', () => {
  it('shows each band’s path with named people, adds a band and saves', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('Path: Operations Manager → Grace Director')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add amount band' }));
    expect(screen.getByText('Up to 100,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    const body = http.put.mock.calls[0][1];
    expect(body.companyId).toBe('cA');
    expect(body.expense.bands.map((b) => b.upTo)).toEqual([100000, null]);
  });

  it('gives Compliance its own payment chain, or sends it back to the shared one', async () => {
    http.put.mockClear();
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: 'Compliance' }));
    expect(screen.getByText('Compliance payment requests follow the Payment requests chain.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Give Compliance its own chain' }));
    expect(screen.getByLabelText('Escalate after (hours)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    expect(Object.keys(http.put.mock.calls[0][1].paymentDepartments)).toEqual(['COMPLIANCE']);
    fireEvent.click(screen.getByRole('button', { name: 'Use the Payment requests chain' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledTimes(2));
    expect(http.put.mock.calls[1][1].paymentDepartments).toEqual({ COMPLIANCE: null });
  });

  it('uses the company payroll configuration and shows the separate operational workflows', async () => {
    http.put.mockClear();
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: 'HR' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'HR review' }));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Final approval mode' }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Group CFO then Group CEO' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/approvals/chains', { companyId: 'cA', payroll: expect.objectContaining({ requireHrReview: false, approvalMode: 'GCFO_THEN_GCEO' }) }, { _silent: true }));
    for (const [tab, label] of [['Workshop', 'Parts and tools from Stores'], ['ICT', 'Asset requests'], ['SHEQ', 'Controlled documents']]) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.getByRole('combobox', { name: 'Workflow' })).toHaveTextContent(label);
    }
  });

  it('puts leave, advances, loans and the other HR approvals under HR', async () => {
    http.put.mockClear();
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: 'HR' }));
    const pickWorkflow = (name) => {
      fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Workflow' }));
      fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }));
    };
    pickWorkflow('Leave');
    expect(screen.getByText('Shared by all companies')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'HR' }));
    expect(screen.getByText('Line manager → HR')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/approvals/chains', { companyId: 'cA', hr: { leave: { lp1: { requiresManagerApproval: true, requiresHrApproval: true, requiresFinalApproval: false } } } }, { _silent: true }));

    pickWorkflow('Salary advances');
    expect(screen.getByText('Line manager → HR → Finance → Group CFO, or Group CEO above 1,000,000')).toBeInTheDocument();
    expect(screen.getByText(/gives this company its own copy/)).toBeInTheDocument();

    pickWorkflow('Loans');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Line manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenLastCalledWith('/approvals/chains', { companyId: 'cA', hr: { loan: { requireManager: false, requireFinance: true } } }, { _silent: true }));
  });

  it('saves ordered Stores withdrawal levels without changing the purchase chain', async () => {
    http.put.mockClear();
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: 'Stores' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Set approval chain' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Role(s)' }), { target: { value: 'Workshop' } });
    fireEvent.click(await screen.findByRole('option', { name: 'Workshop Manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/approvals/chains', { companyId: 'cA', operational: { stockIssue: [{ roles: ['WORKSHOP_MANAGER'], userIds: [], label: '' }] } }, { _silent: true }));
  });
});
