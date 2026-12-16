import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const request = {
  id: 'p1', kind: 'PAYMENT_REQUEST', number: 'PR-2026-00001', status: 'READY_FOR_PAYMENT', display: { code: 'READY_FOR_PAYMENT', label: 'Approved – payment scheduled' },
  department: 'COMPLIANCE', source: { label: 'T 123 ABC · Road licence' }, payee: 'TRA', description: 'Road licence renewal',
  amount: 500000, paidAmount: 0, outstandingAmount: 500000, currency: 'TZS', dueDate: '2026-12-20', createdAt: '2026-12-01', createdBy: { name: 'Neema Compliance' },
  pendingOwner: { who: 'Finance', people: [], action: 'pay' }, levels: [], approvals: [], paymentMethod: 'BANK_TRANSFER',
};
const data = vi.hoisted(() => ({ refresh: vi.fn(), byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({
  useApiData: (url) => ({ data: url ? data.byUrl[url] : null, loading: false, error: '', refresh: data.refresh }),
}));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: {} } })), put: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const auth = vi.hoisted(() => ({ moduleVisibility: {} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'f1', role: 'FINANCE_MANAGER' }, moduleVisibility: auth.moduleVisibility }) }));
vi.mock('./modernUi.jsx', async (orig) => ({ ...(await orig()), PageHeader: ({ title, actions }) => <div><h1>{title}</h1>{actions}</div> }));

Object.assign(data.byUrl, {
  '/finance/payment-requests/summary': { topay: { count: 1, outstanding: { TZS: 500000 } }, approval: { count: 2, outstanding: { TZS: 90000 } }, paid: { count: 4 }, scheduled: { count: 1 }, returned: { count: 0 }, overdue: 0 },
  '/finance/payment-requests': [request],
  '/finance/payment-requests/p1': { ...request, timeline: [{ at: '2026-12-01', type: 'STEP', action: 'APPROVED', by: 'Grace CFO' }, { at: '2026-12-02', type: 'COMMENT', by: 'Neema Compliance', text: 'Urgent: truck leaves Monday' }], payments: [], documents: [{ id: 'd1', fileName: 'quote.pdf', fileUrl: '/f/quote.pdf', docType: 'QUOTATION' }] },
  '/finance/accounts': [{ id: 'bank1', name: 'CRDB Main', currency: 'TZS' }, { id: 'usd', name: 'USD account', currency: 'USD' }],
});

const { default: PaymentRequests } = await import('./PaymentRequests.jsx');
const show = (path = '/finance/payment-requests') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><PaymentRequests /></MemoryRouter></ThemeProvider>);

describe('Finance payment requests', () => {
  it('shows unpaid payroll and NSSF in the forecast, including a month with no renewals', () => {
    data.byUrl['/finance/payment-requests/forecast'] = {
      days: 120, rows: [], months: [],
      committed: [{ month: '2027-02', outstanding: { TZS: 120000 }, requests: 1 }],
      payroll: [{ month: '2026-12', netPay: { TZS: 400000 }, statutory: { TZS: 200000 }, byType: { NSSF: 200000 }, total: { TZS: 600000 } }],
    };
    show('/finance/payment-requests?view=forecast');
    expect(screen.getByText('Payroll to pay')).toBeInTheDocument();
    expect(screen.getByText(/NSSF/)).toBeInTheDocument();
    expect(screen.getByText(/^Payroll: /)).toBeInTheDocument();
    expect(screen.getByText(/^Approved, unpaid: /)).toBeInTheDocument();
    expect(screen.getAllByText('No renewals')).toHaveLength(2);
  });

  it('lists the queue with where each request stands', () => {
    show();
    expect(screen.getByText('PR-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('T 123 ABC · Road licence')).toBeInTheDocument();
    expect(screen.getByText('Approved – payment scheduled')).toBeInTheDocument();
    expect(screen.getByText('Next: Finance to pay')).toBeInTheDocument();
  });

  it('opens a request with its timeline and records a part payment from an account in its currency', async () => {
    show('/finance/payment-requests?id=p1');
    expect(await screen.findByText('“Urgent: truck leaves Monday”')).toBeInTheDocument();
    expect(screen.getByText('Fully approved: with Finance for payment')).toBeInTheDocument();
    expect(screen.getByText('quote.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog', { name: /Record payment · PR-2026-00001/ });
    fireEvent.change(within(dialog).getByLabelText('Amount (TZS)'), { target: { value: '200000' } });
    expect(within(dialog).getByText('Part payment')).toBeInTheDocument();
    fireEvent.mouseDown(within(dialog).getByLabelText('Paid from'));
    expect(screen.queryByRole('option', { name: /USD account/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'CRDB Main (TZS)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/payment-requests/p1/pay', expect.objectContaining({ amount: 200000, accountId: 'bank1', method: 'BANK_TRANSFER' }), { _silent: true }));
    expect(toast.toast.success).toHaveBeenCalledWith('Part payment recorded: the requester has been told');
  });

  it('with Treasury on, shows where Treasury is instead of a Record payment button', async () => {
    auth.moduleVisibility = { treasury: true };
    const original = data.byUrl['/finance/payment-requests/p1'];
    data.byUrl['/finance/payment-requests/p1'] = { ...original, treasury: { status: 'SCHEDULED', instruction: { id: 'tp1', number: 'TP-2026-00004' } } };
    try {
      show('/finance/payment-requests?id=p1');
      expect(await screen.findByText('Scheduled by Treasury · TP-2026-00004')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
    } finally {
      auth.moduleVisibility = {};
      data.byUrl['/finance/payment-requests/p1'] = original;
    }
  });
});
