import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ refresh: vi.fn(), byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({
  useApiData: (url) => ({ data: url ? data.byUrl[url] : null, loading: false, error: '', refresh: data.refresh }),
}));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

const { DocumentPaymentDialog } = await import('./DocumentPayments.jsx');
const doc = { id: 'doc1', typeCode: 'ROAD_LICENCE', number: 'RL-1', expiryDate: '2026-12-31' };
const show = () => render(<ThemeProvider theme={buildTheme('light')}><DocumentPaymentDialog document={doc} onClose={() => {}} /></ThemeProvider>);

describe('Compliance asks Finance to pay a renewal', () => {
  it('sends a first request for approval, due by the expiry date', async () => {
    data.byUrl['/fleet/compliance/documents/doc1/payment-requests'] = { document: { validity: 'EXPIRING', verificationStatus: 'VERIFIED', isCurrent: true }, requests: [] };
    show();
    expect(screen.getByText('No payment requested for this document yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Request renewal payment' }));
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '450000' } });
    fireEvent.change(screen.getByLabelText('Pay to (authority, insurer…)'), { target: { value: 'TRA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/compliance/documents/doc1/payment-requests', expect.objectContaining({ amount: 450000, payee: 'TRA', currency: 'TZS', dueDate: '2026-12-31', additional: false, isEmergency: false }), { _silent: true }));
  });

  it('tracks an open request and asks for more as an additional amount', () => {
    data.byUrl['/fleet/compliance/documents/doc1/payment-requests'] = {
      document: { validity: 'EXPIRING', verificationStatus: 'VERIFIED', isCurrent: true },
      requests: [{ id: 'p1', number: 'PR-2026-00001', status: 'PARTIALLY_PAID', display: { code: 'PARTIALLY_PAID', label: 'Partially paid' }, amount: 450000, paidAmount: 200000, currency: 'TZS', description: 'Renewal of road licence', createdAt: '2026-12-01', pendingOwner: { who: 'Finance', people: [], action: 'pay' } }],
    };
    show();
    expect(screen.getByText('Partially paid')).toBeInTheDocument();
    expect(screen.getByText('Next: Finance to pay')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Renewal started' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Request an additional amount' }));
    expect(screen.getByText(/goes one approval band higher/)).toBeInTheDocument();
  });
});
