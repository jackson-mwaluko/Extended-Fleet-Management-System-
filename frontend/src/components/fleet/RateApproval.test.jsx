import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const PENDING = [
  { id: 'r1', status: 'PENDING_APPROVAL', rate: 45, currency: 'USD', rateBasis: 'PER_TON', minimumCharge: 1500, effectiveFrom: '2026-12-01', canDecide: true, changeReason: 'Fuel price went up', client: { name: 'Acme' } },
  { id: 'r2', status: 'PENDING_APPROVAL', rate: 2, currency: 'USD', rateBasis: 'PER_KM', effectiveFrom: '2026-12-01', canDecide: false },
];
const get = vi.fn();
const post = vi.fn(async () => ({ data: { data: { priced: 2 } } }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => get(...a), post: (...a) => post(...a) } }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { RatesToApprove, rateText } = await import('./RateApproval.jsx');
const show = (p) => render(<ThemeProvider theme={buildTheme('light')}><RatesToApprove {...p} /></ThemeProvider>);

beforeEach(() => { get.mockReset(); post.mockClear(); toast.success.mockClear(); });

describe('customer rates waiting for approval', () => {
  it('describes each basis and the minimum charge', () => {
    expect(rateText({ currency: 'USD', rate: 45, rateBasis: 'PER_TON', minimumCharge: 1500 })).toBe('USD 45 per tonne · minimum USD 1,500');
    expect(rateText({ currency: 'TZS', rate: 900000, rateBasis: 'PER_TRIP' })).toBe('TZS 900,000 per trip');
    expect(rateText({ currency: 'USD', rate: 2, rateBasis: 'PER_KM' })).toBe('USD 2 per km');
  });

  it('is hidden when nothing waits', async () => {
    get.mockResolvedValue({ data: { data: [] } });
    const { container } = show();
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('approves a rate, and only the approver allowed to decide sees the buttons', async () => {
    get.mockResolvedValue({ data: { data: PENDING } });
    show();
    expect(await screen.findByText('USD 45 per tonne · minimum USD 1,500')).toBeInTheDocument();
    expect(screen.getByText(/Fuel price went up/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    expect(screen.getByText('Another approver decides')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/cargo/rates/r1/decide', { approve: true, note: undefined }, { _silent: true }));
    expect(toast.success).toHaveBeenCalledWith('Rate approved: 2 waiting trips priced');
  });

  it('needs a reason to reject', async () => {
    get.mockResolvedValue({ data: { data: PENDING } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const buttons = screen.getAllByRole('button', { name: 'Reject' });
    const dialogReject = buttons[buttons.length - 1];
    expect(dialogReject).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why it is rejected'), { target: { value: 'Below our cost' } });
    expect(dialogReject).not.toBeDisabled();
    fireEvent.click(dialogReject);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/cargo/rates/r1/decide', { approve: false, note: 'Below our cost' }, { _silent: true }));
  });
});
