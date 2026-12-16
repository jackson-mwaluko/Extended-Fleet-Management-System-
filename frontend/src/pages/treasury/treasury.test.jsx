import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: TreasuryQueue } = await import('./TreasuryQueue.jsx');
const { default: TreasuryPayment } = await import('./TreasuryPayment.jsx');
const { default: TreasuryDashboard } = await import('./TreasuryDashboard.jsx');
const { default: TreasuryPettyCash } = await import('./TreasuryPettyCash.jsx');
const { default: TreasuryRecurring } = await import('./TreasuryRecurring.jsx');

const wrap = (ui, path = '/x', route = '/x') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>);
const row = (n, extra = {}) => ({ sourceType: 'PAYMENT_REQUEST', sourceId: `pr${n}`, companyId: 'co1', company: 'Test Co', number: `PR-2026-0000${n}`, description: 'Road licence', department: 'COMPLIANCE', beneficiary: 'TRA', approved: 500000, outstanding: 500000, currency: 'TZS', dueDate: '2026-12-20', priority: 'NORMAL', status: 'AWAITING_TREASURY', instruction: null, overdue: false, ...extra });
const PAYMENT = {
  id: 'tp1', number: 'TP-2026-00001', name: 'PR-2026-00001 · TRA', company: { id: 'co1', name: 'Test Co' }, status: 'PENDING_APPROVAL', method: 'BANK_TRANSFER', currency: 'TZS', priority: 'NORMAL',
  total: 500000, payOn: '2026-12-18', preparedBy: 'Olivia Officer', account: { id: 'acc1', name: 'CRDB Main' }, funds: { balance: 3000000, committed: 0, available: 3000000, enough: true },
  release: { levels: [{ step: 1, label: 'Treasury Manager', done: false }, { step: 2, label: 'Group CFO', done: false }], approvals: [], done: 0, total: 2, waitingFor: { step: 1, label: 'Treasury Manager', people: [{ id: 'u-tm', name: 'Tom Manager' }] }, canAct: true },
  lines: [{ id: 'l1', sourceType: 'PAYMENT_REQUEST', sourceId: 'pr1', sourceNumber: 'PR-2026-00001', description: 'Road licence', beneficiaryName: 'TRA', bankName: 'CRDB', accountNumber: '0150', amount: 500000, currency: 'TZS', status: 'PENDING', duplicateOf: [{ number: 'TP-2026-00009', sourceNumber: 'BILL-4', amount: 500000, status: 'PAID', at: '2026-12-10' }], link: '/finance/payment-requests?id=pr1' }],
  me: { canEdit: false, canSubmit: false, canDecide: true, canExecute: false, canCancel: false },
};

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url) => {
    if (url === '/treasury/queue') return { data: { data: { rows: [row(1), row(2, { companyId: 'co2', company: 'Other Co' }), row(3, { instruction: { id: 'tp9', number: 'TP-2026-00009' }, status: 'SCHEDULED' })] } } };
    if (url === '/treasury/accounts') return { data: { data: [{ id: 'acc1', companyId: 'co1', name: 'CRDB Main', currency: 'TZS', balance: 3000000, committed: 0, available: 3000000 }] } };
    if (url === '/treasury/payments/tp1') return { data: { data: PAYMENT } };
    if (url === '/treasury/dashboard') return { data: { data: { enabled: false } } };
    return { data: { data: [] } };
  });
});

describe('the queue', () => {
  it('opens an existing payment from its row and keeps the row menu separate', async () => {
    wrap(<TreasuryQueue />);
    const row = await screen.findByRole('row', { name: /PR-2026-00003/ });
    fireEvent.click(within(row).getByRole('button', { name: 'More for PR-2026-00003' }));
    expect(await screen.findByRole('menuitem', { name: 'Open TP-2026-00009' })).toBeInTheDocument();
    expect(state.nav).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open TP-2026-00009' }));
    expect(state.nav).toHaveBeenCalledWith('/treasury/payments/tp9');
    state.nav.mockClear();
    fireEvent.click(within(row).getByText('TRA'));
    expect(state.nav).toHaveBeenCalledTimes(1);
    expect(state.nav).toHaveBeenCalledWith('/treasury/payments/tp9');
  });

  it('prepares a payment with the beneficiary\'s account, never more than is outstanding', async () => {
    state.post.mockResolvedValue({ data: { data: { id: 'tp1', number: 'TP-2026-00001' } } });
    wrap(<TreasuryQueue />);
    expect(await screen.findByText('PR-2026-00001')).toBeInTheDocument();
    // Already in a payment: no checkbox.
    expect(screen.queryByLabelText('Choose PR-2026-00003')).toBeNull();
    // Two companies cannot go in one payment.
    fireEvent.click(screen.getByLabelText('Choose PR-2026-00001'));
    fireEvent.click(screen.getByLabelText('Choose PR-2026-00002'));
    expect(screen.getByText('One company and one currency per payment.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Choose PR-2026-00002'));
    fireEvent.click(screen.getByRole('button', { name: 'Prepare payment' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Prepare' });
    await waitFor(() => expect(within(dialog).getByText(/Available TZS 3,000,000/)).toBeInTheDocument());
    expect(go).toBeDisabled(); // no account number yet
    fireEvent.change(within(dialog).getByLabelText(/Bank account number/), { target: { value: '0150123' } });
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '600000' } });
    expect(within(dialog).getByText('More than was approved')).toBeInTheDocument();
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '500000' } });
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments', expect.objectContaining({
      accountId: 'acc1', method: 'BANK_TRANSFER', lines: [expect.objectContaining({ sourceType: 'PAYMENT_REQUEST', sourceId: 'pr1', amount: 500000, accountNumber: '0150123', beneficiaryName: 'TRA' })],
    }), expect.anything()));
    expect(state.nav).toHaveBeenCalledWith('/treasury/payments/tp1');
  });

  it('shows NSSF bank and control details and collects a mobile number or cash recipient when the method changes', async () => {
    state.get.mockImplementation(async (url) => ({ data: { data: url === '/treasury/queue' ? { rows: [
      row(1, { sourceType: 'PAYROLL_STATUTORY', number: 'NSSF 2026-09', beneficiary: 'NSSF', wholeOnly: true, requiresAccount: true }),
    ] } : [
      { id: 'cash', companyId: 'co1', name: 'Office cash', kind: 'CASH', currency: 'TZS', balance: 900000, available: 900000 },
      { id: 'bank', companyId: 'co1', name: 'Main account', kind: 'BANK', bankName: 'NMB', accountNumber: '0010101', currency: 'TZS', balance: 900000, available: 900000 },
    ] } }));
    state.post.mockResolvedValue({ data: { data: { id: 'tp1', number: 'TP-2026-00001' } } });
    wrap(<TreasuryQueue />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare NSSF 2026-09' }));
    const dialog = within(await screen.findByRole('dialog'));
    const prepare = dialog.getByRole('button', { name: 'Prepare' });
    expect(await dialog.findByText('Bank account · NMB · 0010101')).toBeInTheDocument();
    // Every account shows what it can pay; the one suited to a bank transfer is picked.
    expect(dialog.getByRole('radio', { name: /Main account, available TZS 900,000/ })).toHaveAttribute('aria-checked', 'true');
    const cashCard = dialog.getByRole('radio', { name: /Office cash, available TZS 900,000/ });
    expect(cashCard).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(cashCard);
    expect(cashCard).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(dialog.getByRole('radio', { name: /Main account/ }));
    expect(dialog.getByLabelText(/Bank account number/)).toBeInTheDocument();
    expect(prepare).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Control number'), { target: { value: '0012345' } });
    expect(prepare).toBeEnabled();

    fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Payment method' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mobile money' }));
    expect(dialog.queryByLabelText(/Bank account number/)).not.toBeInTheDocument();
    expect(prepare).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(/Mobile money number/), { target: { value: '0712345678' } });
    expect(prepare).toBeEnabled();

    fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Payment method' }));
    fireEvent.click(screen.getByRole('option', { name: 'Cash' }));
    expect(dialog.queryByLabelText(/Mobile money number/)).not.toBeInTheDocument();
    expect(dialog.getByText('Cash account')).toBeInTheDocument();
    expect(prepare).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(/Cash recipient/), { target: { value: 'Asha Juma' } });
    fireEvent.click(prepare);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments', expect.objectContaining({
      accountId: 'cash', method: 'CASH', lines: [expect.objectContaining({
        beneficiaryName: 'NSSF', cashRecipientName: 'Asha Juma', paymentControlNumber: '0012345', accountNumber: '',
      })],
    }), expect.anything()));
  });
});

describe('a payment', () => {
  it('shows the release chain and a look-alike warning, and releases with a note', async () => {
    state.post.mockResolvedValue({ data: { data: { ...PAYMENT, status: 'PENDING_APPROVAL' } } });
    wrap(<TreasuryPayment />, '/treasury/payments/tp1', '/treasury/payments/:id');
    expect(await screen.findByText(/Waiting for Tom Manager/)).toBeInTheDocument();
    expect(screen.getByText(/PR-2026-00001 looks like BILL-4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), { target: { value: 'Checked the account' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments/tp1/release/approve', { note: 'Checked the account' }, expect.anything()));
  });

  it('confirms paid only with the bank reference', async () => {
    state.get.mockImplementation(async () => ({ data: { data: { ...PAYMENT, status: 'APPROVED', release: { ...PAYMENT.release, canAct: false, waitingFor: null }, me: { canExecute: true, canDecide: false } } } }));
    state.post.mockResolvedValue({ data: { data: { ...PAYMENT, status: 'COMPLETED', results: [{ id: 'l1', ok: true }], me: {} } } });
    wrap(<TreasuryPayment />, '/treasury/payments/tp1', '/treasury/payments/:id');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm paid' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Confirm paid' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Bank reference'), { target: { value: 'FT26350' } });
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments/tp1/confirm', expect.objectContaining({ references: { l1: 'FT26350' } }), expect.anything()));
  });
});

describe('the dashboard', () => {
  it('explains that Treasury is off, and Finance still pays', async () => {
    wrap(<TreasuryDashboard />);
    expect(await screen.findByText(/Treasury is not switched on for your companies/)).toBeInTheDocument();
  });
});

describe('phase 2: every department in the queue', () => {
  it('an advance comes with the employee\'s salary account and is paid in full; salaries need no account number', async () => {
    state.get.mockImplementation(async (url) => {
      if (url === '/treasury/queue') return { data: { data: { rows: [
        row(1, { sourceType: 'SALARY_ADVANCE', sourceId: 'sa1', number: 'ADV-0001', department: 'HR', beneficiary: 'Asha Juma', bankName: 'NMB', accountNumber: '2011', approved: 490000, outstanding: 490000, wholeOnly: true }),
        row(2, { sourceType: 'PAYROLL_NET_PAY', sourceId: 'npb1', number: 'NET-DEC-1', department: 'HR', beneficiary: 'Employees (40)', approved: 9000000, outstanding: 9000000, wholeOnly: true, requiresAccount: false }),
      ] } } };
      if (url === '/treasury/accounts') return { data: { data: [{ id: 'acc1', companyId: 'co1', name: 'CRDB Main', currency: 'TZS', balance: 50000000, committed: 0, available: 50000000 }] } };
      return { data: { data: [] } };
    });
    state.post.mockResolvedValue({ data: { data: { id: 'tp2', number: 'TP-2026-00002' } } });
    wrap(<TreasuryQueue />);
    expect(await screen.findByText('ADV-0001')).toBeInTheDocument();
    expect(screen.getAllByText(/HR & Payroll/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByLabelText('Choose ADV-0001'));
    fireEvent.click(screen.getByLabelText('Choose NET-DEC-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Prepare a batch of 2' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText(/Available TZS 50,000,000/)).toBeInTheDocument());
    expect(within(dialog).getByDisplayValue('2011')).toBeInTheDocument();
    expect(within(dialog).getAllByLabelText('Amount')[0]).toBeDisabled();
    expect(within(dialog).getByText('Paid by the payroll bank file')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prepare' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments', expect.objectContaining({
      lines: [expect.objectContaining({ sourceType: 'SALARY_ADVANCE', amount: 490000, accountNumber: '2011', bankName: 'NMB' }), expect.objectContaining({ sourceType: 'PAYROLL_NET_PAY', amount: 9000000 })],
    }), expect.anything()));
  });

  it('petty cash shows low funds and their top-up waiting in the queue', async () => {
    state.get.mockImplementation(async () => ({ data: { data: { canManage: true, rows: [{ id: 'pc1', name: 'HQ petty cash', account: 'HQ cash', currency: 'TZS', float: 500000, lowLevel: 200000, balance: 150000, topUp: 350000, low: true, custodian: 'Asha Juma', isActive: true }] } } }));
    wrap(<TreasuryPettyCash />);
    expect(await screen.findByText('HQ petty cash')).toBeInTheDocument();
    expect(screen.getByText('Low')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /TZS 350,000 in the queue/ }));
    expect(state.nav).toHaveBeenCalledWith('/treasury/queue');
  });

  it('a recurring payment is set up with how often and when it is raised', async () => {
    state.get.mockImplementation(async (url) => ({ data: { data: url === '/treasury/recurring'
      ? { canManage: true, rows: [], categories: [{ code: 'GENERAL', label: 'Other payment' }] }
      : [{ type: 'SUPPLIER_BILL', id: 'rent-1', number: 'BILL-RENT-1', title: 'Office rent', amount: 3500000, currency: 'TZS', dueDate: '2026-12-01', payee: 'Mlimani Properties' }],
    } }));
    state.post.mockResolvedValue({ data: { data: { id: 'r1' } } });
    wrap(<TreasuryRecurring />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a recurring payment' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Amount')).not.toBeInTheDocument();
    fireEvent.mouseDown(within(dialog).getByLabelText('Approved request or supplier bill'));
    fireEvent.click(await screen.findByRole('option', { name: /BILL-RENT-1/ }));
    expect(within(dialog).getByText('TZS 3,500,000')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Next due'), { target: { value: '2027-01-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/recurring', expect.objectContaining({ name: 'Office rent', amountSourceType: 'SUPPLIER_BILL', amountSourceId: 'rent-1', frequency: 'MONTHLY', nextDueDate: '2027-01-01', leadDays: 7 }), expect.anything()));
    expect(state.post.mock.calls[0][1]).not.toHaveProperty('amount');
    expect(state.post.mock.calls[0][1]).not.toHaveProperty('currency');
  });
});
