import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: TreasuryLiquidity } = await import('./TreasuryLiquidity.jsx');
const { default: TreasuryTransfers } = await import('./TreasuryTransfers.jsx');
const { default: TreasuryFinancing } = await import('./TreasuryFinancing.jsx');

const wrap = (ui, path = '/x') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path="/x" element={ui} /></Routes></MemoryRouter></ThemeProvider>);

const ACCOUNTS = [
  { id: 'bank', companyId: 'co1', company: 'Haulage Co', name: 'CRDB Main', currency: 'TZS', balance: 10000000, minimum: 2000000, restricted: 1000000, committed: 3000000, available: 4000000, holds: [{ label: 'Lien', amount: 1000000 }] },
  { id: 'sister', companyId: 'co2', company: 'Logistics Ltd', name: 'Logistics NBC', currency: 'TZS', balance: 500000, minimum: 0, restricted: 0, committed: 0, available: 500000, holds: [] },
];
const POSITION = {
  companies: [{ id: 'co1', name: 'Haulage Co' }, { id: 'co2', name: 'Logistics Ltd' }], accounts: ACCOUNTS, canOperate: true,
  totals: { TZS: { balance: 10500000, minimum: 2000000, restricted: 1000000, committed: 3000000, available: 4500000, headroom: 2000000, drawn: 3000000, guarantees: 0, liquidity: 6500000 } },
  restrictions: [{ id: 'r1', kind: 'LIEN', reason: 'Lien for the truck loan', account: 'CRDB Main', amount: 1000000, currency: 'TZS', endDate: null, active: true }],
};
const TRANSFER = {
  id: 't1', number: 'TT-2026-00001', kind: 'INTERCOMPANY', status: 'PENDING_APPROVAL', purpose: 'FUNDING', reason: 'Fuel float',
  from: { companyId: 'co1', company: 'Haulage Co', accountId: 'bank', account: 'CRDB Main' }, to: { companyId: 'co2', company: 'Logistics Ltd', accountId: 'sister', account: 'Logistics NBC' },
  amount: 2500000, currency: 'TZS', toAmount: 2500000, toCurrency: 'TZS', valueDate: '2026-12-16', preparedBy: 'Olivia Officer', funds: { available: 4000000 }, approvals: [],
  release: { levels: [{ step: 1, label: 'Treasury Manager', done: false }, { step: 2, label: 'Group CFO', done: false }], done: 0, total: 2, waitingFor: { label: 'Treasury Manager', people: [{ id: 'u-tm', name: 'Tom Manager' }] }, canAct: true },
  me: { canEdit: false, canDecide: true, canComplete: false, canCancel: false },
};

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url) => {
    if (url === '/treasury/liquidity/position') return { data: { data: POSITION } };
    if (url === '/treasury/liquidity/forecast') {
      return { data: { data: {
        currency: 'TZS', floor: 3000000, headroom: 2000000, opening: { total: 10500000 }, exceptions: [],
        weeks: [{ week: 1, from: '2026-12-14', inExpected: 0, outTotal: 4000000, closingExpected: 6500000, closingDownside: 6500000 }, { week: 2, from: '2026-12-21', inExpected: 0, outTotal: 4000000, closingExpected: 2500000, closingDownside: 2500000 }],
        belowFloor: { expected: { week: 2, from: '2026-12-21', closing: 2500000, gap: 500000 }, downside: { week: 2 } },
        lines: [{ id: 'loan:i1', source: 'FACILITY', category: 'LOAN_REPAYMENTS', label: 'CRDB Bank · instalment 1', ref: 'Truck loan #1', date: '2026-12-22', amount: 105000, currency: 'TZS', link: '/treasury/financing' }],
      } } };
    }
    if (url === '/treasury/liquidity/alerts') return { data: { data: [{ id: 'overdue:f1', code: 'INSTALMENT_OVERDUE', severity: 'CRITICAL', company: 'Haulage Co', title: 'Repayment overdue: Truck loan', message: '1 instalment past due.', link: '/treasury/financing' }] } };
    if (url === '/treasury/transfers') return { data: { data: [{ ...TRANSFER, release: { done: 0, total: 2 } }] } };
    if (url === '/treasury/transfers/t1') return { data: { data: TRANSFER } };
    if (url === '/treasury/transfers/intercompany') return { data: { data: [{ companyId: 'co2', counterpartyId: 'co1', company: 'Logistics Ltd', counterparty: 'Haulage Co', currency: 'TZS', sent: 0, received: 2500000, net: -2500000 }] } };
    if (url === '/treasury/facilities') return { data: { data: [{ id: 'f1', companyId: 'co1', name: 'Truck loan', lender: 'CRDB Bank', kind: 'TERM_LOAN', currency: 'TZS', status: 'ACTIVE', limit: 5000000, drawn: 3000000, headroom: 2000000, utilisation: 60, next: null, overdue: { count: 1, amount: 109000 } }] } };
    if (url === '/treasury/guarantees') return { data: { data: [{ id: 'g1', companyId: 'co1', reference: 'BG-77', kind: 'PERFORMANCE', issuingBank: 'CRDB', beneficiary: 'TANROADS', amount: 4000000, currency: 'TZS', expiryDate: '2026-12-21', daysToExpiry: 5, pastExpiry: false, marginAmount: 0, status: 'ACTIVE' }] } };
    return { data: { data: [] } };
  });
});

describe('cash & liquidity', () => {
  it('shows what each account can really pay and holds cash back', async () => {
    state.post.mockResolvedValue({ data: { data: {} } });
    wrap(<TreasuryLiquidity />);
    expect((await screen.findAllByText('CRDB Main')).length).toBeGreaterThan(0);
    expect(screen.getByText('TZS 6,500,000')).toBeInTheDocument(); // total liquidity: available + what can still be borrowed
    expect(screen.getByText('Lien for the truck loan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hold back cash' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.mouseDown(within(dialog).getByLabelText('Account'));
    fireEvent.click(await screen.findByRole('option', { name: /CRDB Main · Haulage Co/ }));
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '750000' } });
    fireEvent.change(within(dialog).getByLabelText('Why'), { target: { value: 'Escrow for the depot purchase' } });
    fireEvent.click(save);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/restrictions', expect.objectContaining({ accountId: 'bank', amount: 750000, kind: 'LIEN' }), { _silent: true }));
  });

  it('warns when the forecast falls below what must stay, and lists what Treasury added', async () => {
    wrap(<TreasuryLiquidity />, '/x?tab=forecast');
    expect(await screen.findByText(/forecast at TZS 2,500,000 in week 2/)).toBeInTheDocument();
    expect(screen.getByText('CRDB Bank · instalment 1')).toBeInTheDocument();
  });

  it('lists the alerts', async () => {
    wrap(<TreasuryLiquidity />, '/x?tab=alerts');
    expect(await screen.findByText(/Repayment overdue: Truck loan/)).toBeInTheDocument();
  });
});

describe('transfers', () => {
  it('opens a transfer and releases it', async () => {
    state.post.mockResolvedValue({ data: { data: { ...TRANSFER, status: 'APPROVED', me: { ...TRANSFER.me, canDecide: false } } } });
    wrap(<TreasuryTransfers />, '/x?id=t1');
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('TZS 2,500,000')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/transfers/t1/release/approve', {}, { _silent: true }));
  });

  it('settles an intercompany balance from the company that owes it', async () => {
    wrap(<TreasuryTransfers />, '/x?tab=intercompany');
    expect(await screen.findByText('owes TZS 2,500,000')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Settle' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Settle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Amount/)).toHaveValue(2500000);
    fireEvent.mouseDown(within(dialog).getByLabelText('From'));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Logistics NBC · Logistics Ltd (TZS)']); // only the company that owes
  });
});

describe('financing', () => {
  it('lists facilities with what is overdue, and guarantees about to expire', async () => {
    wrap(<TreasuryFinancing />);
    expect(await screen.findByText('Truck loan')).toBeInTheDocument();
    expect(screen.getByText('TZS 109,000 overdue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Guarantees' }));
    expect(await screen.findByText('BG-77')).toBeInTheDocument();
    expect(screen.getByText('5 days')).toBeInTheDocument();
  });
});

describe('reports', () => {
  it('shows what was paid by kind and the turnaround for the period', async () => {
    const { default: TreasuryReports } = await import('./TreasuryReports.jsx');
    state.get.mockImplementation(async (url) => (url === '/treasury/reports' ? { data: { data: {
      period: {}, companies: [],
      payments: { count: 2, totals: [{ currency: 'TZS', count: 2, amount: 300000 }], bySource: [{ key: 'FINANCE_EXPENSE', currency: 'TZS', count: 2, amount: 300000 }], byDepartment: [], byAccount: [{ key: 'bank', account: 'CRDB Main', currency: 'TZS', count: 2, amount: 300000 }], beneficiaries: [], failed: [] },
      turnaround: { completed: 1, emergencyReleases: 0, releaseHours: 5.5, payHours: 72 }, transfers: [], borrowing: [],
      cash: [{ id: 'bank', name: 'CRDB Main', company: 'Haulage Co', currency: 'TZS', opening: 5000000, in: 0, out: 300000, closing: 4700000 }],
    } } } : { data: { data: [] } }));
    wrap(<TreasuryReports />, '/x?tab=overview');
    expect(await screen.findByText('Expense')).toBeInTheDocument();
    expect(screen.getByText('5.5 h')).toBeInTheDocument();
    expect(screen.getByText('3 days')).toBeInTheDocument();
    expect(screen.getByText('TZS 4,700,000')).toBeInTheDocument();
  });
});

describe('the dashboard', () => {
  it('shows cash, flows with their change, bank accounts, pending actions and recent transactions', async () => {
    const { default: TreasuryDashboard } = await import('./TreasuryDashboard.jsx');
    state.get.mockImplementation(async (url) => {
      if (url === '/treasury/dashboard') {
        return { data: { data: {
          enabled: true, companies: [{ id: 'co1', name: 'Haulage Co' }], cash: { TZS: 2895500000 }, awaitingRelease: { count: 12 }, awaitingTreasury: { count: 4 },
          accounts: [{ id: 'a1', name: 'CRDB Main', bankName: 'CRDB Bank', accountNumber: '0150 4789 6201', currency: 'TZS', balance: 1250000000, available: 1250000000, company: 'Haulage Co' }],
          overview: {
            byCurrency: { TZS: { cashAtBank: 2850000000, cashAtBankChange: 6.8, cashOnHand: 45500000, cashOnHandChange: 2.1, inflows: 4320000000, inflowsChange: 12.4, outflows: 3980000000, outflowsChange: 8.7, net: 340000000, trend: [{ date: '2026-12-01', inflows: 0, outflows: 0 }], paidByDepartment: [{ department: 'PROCUREMENT', amount: 420 }, { department: 'OPERATIONS', amount: 240 }] } },
            pending: { transfersToRelease: 1, unreconciled: 3 },
            recent: [{ id: 'b:1', paymentId: 'tp9', link: '/treasury/payments/1', date: '2026-12-13', reference: 'TP-2026-00415', description: 'Office equipment - ICT', type: 'PAYMENT', amount: 32500000, currency: 'TZS', status: 'AT_BANK' }],
          },
        } } };
      }
      return { data: { data: [] } };
    });
    wrap(<TreasuryDashboard />);
    expect(await screen.findByText('Cash at bank')).toBeInTheDocument();
    expect(screen.getByText('+12.4%')).toBeInTheDocument();
    expect(screen.getByText('+8.7%')).toBeInTheDocument();
    expect(screen.getByText('CRDB Bank')).toBeInTheDocument();
    expect(screen.getByText('Payments to release')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('TP-2026-00415')).toBeInTheDocument();
    expect(screen.getByText('At the bank')).toBeInTheDocument();
    expect(screen.getByText('Procurement')).toBeInTheDocument();
    expect(screen.getByText('64%')).toBeInTheDocument();
    // Tapping a transaction opens it.
    fireEvent.click(screen.getByText('TP-2026-00415'));
    await waitFor(() => expect(state.get).toHaveBeenCalledWith('/treasury/payments/tp9', { _silent: true }));
  });
});

describe('payments', () => {
  const LIST = [
    { id: 'tp1', number: 'TP-2026-00021', name: 'PR-9 · LATRA', company: 'Haulage Co', status: 'PENDING_APPROVAL', total: 3600000, currency: 'TZS', count: 1, method: 'BANK_TRANSFER', payOn: '2026-12-01', priority: 'URGENT', release: { done: 1, total: 2 }, departments: ['COMPLIANCE'], kinds: ['PAYMENT_REQUEST'], payee: 'LATRA', description: 'Road licence renewals', failed: 0 },
    { id: 'tp2', number: 'TP-2026-00022', name: 'Net salaries', company: 'Haulage Co', status: 'APPROVED', total: 9000000, currency: 'TZS', count: 1, method: 'BANK_TRANSFER', payOn: '2099-01-01', priority: 'NORMAL', release: { done: 2, total: 2 }, departments: ['HR'], kinds: ['PAYROLL_NET_PAY'], payee: 'Employees (40)', description: 'Net salaries December', failed: 0 },
  ];
  const DETAIL = {
    id: 'tp1', number: 'TP-2026-00021', name: 'PR-9 · LATRA', company: { id: 'co1', name: 'Haulage Co' }, status: 'PENDING_APPROVAL', method: 'BANK_TRANSFER', currency: 'TZS', priority: 'URGENT', total: 3600000, payOn: '2026-12-01', createdAt: '2026-11-28', preparedBy: 'Olivia Officer',
    account: { id: 'a1', name: 'CRDB Main', bankName: 'CRDB' }, funds: { available: 5000000, enough: true },
    release: { levels: [{ step: 1, label: 'Treasury Manager', done: true }, { step: 2, label: 'Group CFO', done: false }], approvals: [{ step: 1, by: { name: 'Tom Manager' }, at: '2026-11-29' }], canAct: true },
    lines: [{ id: 'l1', sourceType: 'PAYMENT_REQUEST', sourceNumber: 'PR-9', beneficiaryName: 'LATRA', bankName: 'NMB', accountNumber: '2001', amount: 3600000, currency: 'TZS', status: 'PENDING', department: 'COMPLIANCE' }],
    me: { canDecide: true, canExecute: false, canSubmit: false },
  };
  beforeEach(() => {
    state.get.mockImplementation(async (url) => {
      if (url === '/treasury/payments') return { data: { data: LIST } };
      if (url === '/treasury/payments/summary') return { data: { data: { counts: { DRAFT: 2, PENDING_APPROVAL: 1, APPROVED: 1, COMPLETED: 156, CANCELLED: 3 }, completed: { thisMonth: 32, lastMonth: 25 }, paid: { thisMonth: { TZS: 4320000000 }, lastMonth: { TZS: 4000000000 } } } } };
      if (url === '/treasury/payments/tp1') return { data: { data: DETAIL } };
      return { data: { data: [] } };
    });
  });

  it('counts each status, filters, and opens a payment in a side panel to release it', async () => {
    const { default: TreasuryPayments } = await import('./TreasuryPayments.jsx');
    state.post.mockResolvedValue({ data: { data: { ...DETAIL, status: 'APPROVED', me: { canDecide: false } } } });
    wrap(<TreasuryPayments />);
    expect(await screen.findByText('TP-2026-00021')).toBeInTheDocument();
    expect(screen.getByText('+28%')).toBeInTheDocument(); // 32 completed this month against 25
    expect(screen.getByText('TZS 4,320,000,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Completed 156/ })).toBeInTheDocument();
    expect(screen.getByText('1 of 2 released')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search number, payee or description'), { target: { value: 'salaries' } });
    expect(screen.queryByText('TP-2026-00021')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search number, payee or description'), { target: { value: '' } });

    fireEvent.click(await screen.findByText('Road licence renewals'));
    const panel = await screen.findByRole('presentation');
    expect(await within(panel).findByText('CRDB Main · CRDB')).toBeInTheDocument();
    expect(within(panel).getByText('NMB 2001')).toBeInTheDocument();
    expect(within(panel).getByText(/Tom Manager/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/treasury/payments/tp1/release/approve', {}, { _silent: true }));
  });
});

describe('report centre', () => {
  const OPTS = {
    companies: [{ id: 'co1', name: 'Haulage Co' }, { id: 'co2', name: 'Logistics Ltd' }],
    periods: [{ key: 'today', label: 'Today' }, { key: 'this_month', label: 'This month' }, { key: 'custom', label: 'Custom dates' }],
    groups: [{ key: 'pending', label: 'Pending' }, { key: 'completed', label: 'Completed' }, { key: 'rejected', label: 'Rejected, failed or cancelled' }],
    payments: { stages: [{ key: 'PAID', label: 'Paid', group: 'completed' }, { key: 'AWAITING_RELEASE', label: 'Awaiting release', group: 'pending' }], kinds: [{ key: 'FINANCE_EXPENSE', label: 'Finance expense' }], dateBy: [{ key: 'activity', label: 'Any activity' }, { key: 'paid', label: 'Date paid' }] },
    requests: { stages: [{ key: 'REJECTED', label: 'Rejected', group: 'rejected' }], kinds: [{ key: 'PAYMENT', label: 'Payment' }], dateBy: [{ key: 'raised', label: 'Date raised' }] },
    groupBy: [{ key: 'day', label: 'Day' }, { key: 'month', label: 'Month' }, { key: 'company', label: 'Company' }],
    departments: [{ key: 'FINANCE', label: 'Finance' }], methods: [{ key: 'BANK_TRANSFER', label: 'Bank transfer' }], currencies: ['TZS', 'USD'], accounts: [{ id: 'bank', name: 'CRDB Main', currency: 'TZS', companyId: 'co1' }],
  };
  const ROW = {
    key: 'i1', stage: 'PAID', stageLabel: 'Paid', company: 'Haulage Co', date: '2026-12-14', payment: 'TP-0001', paymentId: 'b1', kind: 'FINANCE_EXPENSE', kindLabel: 'Finance expense',
    number: 'EXP-0007', reason: 'Office electricity', department: 'FINANCE', beneficiary: 'TANESCO', bank: 'NMB', accountNumber: '2001', amount: 210000, currency: 'TZS', method: 'BANK_TRANSFER',
    paidFrom: 'CRDB Main', requestedBy: 'Rehema Requester', preparedBy: 'Olivia Officer', releasedBy: 'Tom Manager', paidAt: '2026-12-14', reference: 'FT-1',
  };
  const report = (over = {}) => ({
    report: 'payments', period: { key: 'this_month', label: 'This month' }, companies: OPTS.companies, totals: [{ currency: 'TZS', count: 1, amount: 210000, completed: 210000, pending: 0, rejected: 0 }],
    stages: [{ key: 'PAID', label: 'Paid', group: 'completed', count: 1, amounts: [{ currency: 'TZS', amount: 210000 }] }], groupBy: null, groups: [], total: 1, page: 1, pageSize: 25, rows: [ROW], ...over,
  });

  it('shows the payments with who asked for them, filters by status, groups by day and opens a row', async () => {
    const { default: TreasuryReports } = await import('./TreasuryReports.jsx');
    const calls = [];
    state.get.mockImplementation(async (url) => {
      if (url === '/treasury/reports/centre/options') return { data: { data: OPTS } };
      calls.push(url);
      if (url.includes('groupBy=day')) return { data: { data: report({ groupBy: 'day', groups: [{ key: '2026-12-14', label: '14 Dec 2026', count: 1, amounts: [{ currency: 'TZS', amount: 210000 }] }] }) } };
      return { data: { data: report() } };
    });
    wrap(<TreasuryReports />);
    expect(await screen.findByText('TANESCO')).toBeInTheDocument();
    expect(screen.getByText('Rehema Requester')).toBeInTheDocument();
    expect(calls[0]).toMatch(/report=payments/);
    expect(calls[0]).toMatch(/period=this_month/);

    fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
    await waitFor(() => expect(calls.at(-1)).toMatch(/status=completed/));

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Group by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Day' }));
    expect(await screen.findByText('14 Dec 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Office electricity'));
    const panel = await screen.findByRole('presentation');
    expect(within(panel).getByText('Tom Manager')).toBeInTheDocument();
    expect(within(panel).getByText('NMB · 2001')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /Open payment TP-0001/ }));
    expect(state.nav).toHaveBeenCalledWith('/treasury/payments/b1');
  }, 20000);

  it('switches to payment requests', async () => {
    const { default: TreasuryReports } = await import('./TreasuryReports.jsx');
    state.get.mockImplementation(async (url) => {
      if (url === '/treasury/reports/centre/options') return { data: { data: OPTS } };
      if (url.includes('report=requests')) return { data: { data: report({ report: 'requests', stages: [], rows: [{ key: 'r1', id: 'r1', stage: 'REJECTED', stageLabel: 'Rejected', number: 'PR-0001', company: 'Haulage Co', date: '2026-12-14', reason: 'Tyres', beneficiary: 'Tyre World', beneficiaries: 1, requestedBy: 'Rehema Requester', decidedBy: 'Faraji Finance', note: 'Get quotations', amount: 800000, paid: 0, outstanding: 800000, currency: 'TZS', method: 'BANK_TRANSFER', department: 'WORKSHOP', kind: 'PAYMENT' }] }) } };
      return { data: { data: report() } };
    });
    wrap(<TreasuryReports />);
    await screen.findByText('TANESCO');
    fireEvent.click(screen.getByRole('tab', { name: /Payment requests/ }));
    expect(await screen.findByText('Faraji Finance: Get quotations')).toBeInTheDocument();
  }, 20000);
});
