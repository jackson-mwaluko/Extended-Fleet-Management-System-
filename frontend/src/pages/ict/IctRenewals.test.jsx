import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

const { default: IctRenewals, dueText } = await import('./IctRenewals.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><IctRenewals /></MemoryRouter></ThemeProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  data.byUrl = {
    '/ict/finance/renewals': { canAct: true, rows: [
      { id: 's1', name: 'Microsoft 365 Business', vendor: 'Cloud Partners Ltd', seats: 25, billingCycle: 'ANNUAL', renewalDate: '2027-01-10', daysLeft: 27, cost: 7500000, request: null },
      { id: 's2', name: 'Office internet', vendor: 'Fibre Co', billingCycle: 'MONTHLY', renewalDate: '2026-12-20', daysLeft: 6, cost: 900000, request: { number: 'PR-2026-00009', status: 'APPROVED' } },
    ] },
    '/ict/finance/spend': {
      summary: { spent: 5000000, capitalised: 3500000, onOrder: 300000, renewalsToPay: 200000, renewalsDue90: 7500000, inApproval: 0 },
      byAccount: [{ key: 'IT_EQUIPMENT', label: 'IT equipment (capitalised)', amount: 3500000 }],
      budget: { setting: null, rows: [{ month: '2026-12', budget: null, actual: 900000, variance: null }] },
    },
    '/ict/finance/budget': { budget: null, canEdit: true },
  };
});

describe('ICT renewals & spend', () => {
  it('lists renewals with their payment status and the spend figures', () => {
    show();
    expect(screen.getByText('Microsoft 365 Business')).toBeInTheDocument();
    expect(screen.getByText('PR-2026-00009 · Approved, to pay')).toBeInTheDocument();
    expect(screen.getByText('Not requested')).toBeInTheDocument();
    // Only the unrequested renewal can be requested.
    expect(screen.getAllByRole('button', { name: 'Request payment' })).toHaveLength(1);
    expect(screen.getByText('IT equipment (capitalised)')).toBeInTheDocument();
  });

  it('requests a renewal payment from Finance', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { created: true, request: { number: 'PR-2026-00010' } } } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Request payment' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Amount (TZS)'), { target: { value: '7800000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to Finance' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/ict/finance/subscriptions/s1/request-renewal', { amount: 7800000, note: null }, expect.anything()));
    expect(toast.toast.success).toHaveBeenCalledWith('PR-2026-00010 sent to Finance for approval');
  });

  it('declines a renewal with a reason', async () => {
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    show();
    fireEvent.click(screen.getAllByRole('button', { name: "Don't renew" })[0]);
    const dialog = screen.getByRole('dialog');
    const go = within(dialog).getByRole('button', { name: "Don't renew" });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why'), { target: { value: 'Moving to Google Workspace' } });
    fireEvent.click(go);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/ict/finance/subscriptions/s1/decline', { reason: 'Moving to Google Workspace' }, expect.anything()));
  });

  it('describes the due date', () => {
    expect([dueText(-2), dueText(0), dueText(1), dueText(30), dueText(null)]).toEqual(['2 days overdue', 'Today', 'In 1 day', 'In 30 days', '—']);
  });
});
