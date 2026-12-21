import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ legs: [], post: null, canPay: true, treasury: false }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => (url === '/finance/accounts'
      ? { data: { data: [{ id: 'acc1', name: 'Main cash', currency: 'TZS', isActive: true }] } }
      : { data: { data: { tripId: 't1', number: 'TR-1', driver: 'Ismail', hasDriver: true, legs: state.legs, canPay: state.canPay, treasury: state.treasury } } })),
    post: (...a) => state.post(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: MileagePaidDialog, TripMileageCard } = await import('./MileagePaidDialog.jsx');
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);
const LEGS = [
  { kind: 'ONGOING_MILEAGE', label: 'Outbound mileage', amount: 450000, net: 350000, advanceDeducted: 100000, state: 'OWED', status: 'MANAGER_APPROVED', awaitingFinance: true },
  { kind: 'RETURN_MILEAGE', label: 'Return mileage', amount: 300000, net: 300000, state: 'NOT_RECORDED' },
];

describe('driver mileage: Finance\'s one approval', () => {
  it('Finance pays net of the advance, only with a reference and proof', async () => {
    Object.assign(state, { legs: LEGS, canPay: true, treasury: false });
    state.post = vi.fn(async (url) => (url.includes('payment-proof') || url.includes('payments/proof') ? { data: { data: { key: 'proof/1.jpg' } } } : { data: { data: { paid: [{ kind: 'ONGOING_MILEAGE' }] } } }));
    const onClose = vi.fn();
    wrap(<MileagePaidDialog open tripId="t1" onClose={onClose} />);
    expect(await screen.findByText('TZS 450,000 less TZS 100,000 advanced')).toBeInTheDocument();
    const pay = screen.getByRole('button', { name: 'Paid TZS 350,000' });
    expect(pay).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Payment reference/), { target: { value: 'MP-777' } });
    expect(pay).toBeDisabled(); // still needs the proof
    fireEvent.change(screen.getByTestId('proof-file'), { target: { files: [new File(['x'], 'slip.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/fleet/trips/t1/mileage/pay', expect.anything(), expect.anything()));
    const body = state.post.mock.calls.find((c) => c[0] === '/fleet/trips/t1/mileage/pay')[1];
    expect(body).toMatchObject({ kinds: ['ONGOING_MILEAGE'], reference: 'MP-777', evidenceKey: 'proof/1.jpg' });
    expect(onClose).toHaveBeenCalled();
  });

  it('with Treasury on, Finance approves it for Treasury without a reference', async () => {
    Object.assign(state, { legs: LEGS, canPay: true, treasury: true });
    state.post = vi.fn(async () => ({ data: { data: { paid: [], sentToTreasury: [{ kind: 'ONGOING_MILEAGE' }] } } }));
    wrap(<MileagePaidDialog open tripId="t1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve TZS 350,000 for Treasury' }));
    await waitFor(() => expect(state.post).toHaveBeenCalled());
    expect(state.post.mock.calls[0][1]).toEqual({ kinds: ['ONGOING_MILEAGE'] });
    expect(toastApi.toast.success).toHaveBeenCalledWith(expect.stringMatching(/Treasury queue/));
  });

  it('is not asked of the coordinator when the trip starts', async () => {
    Object.assign(state, { legs: LEGS, canPay: false, treasury: false });
    const onClose = vi.fn();
    wrap(<MileagePaidDialog open prompt tripId="t1" onClose={onClose} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText(/Release the driver/)).not.toBeInTheDocument();
  });

  it('shows the coordinator where each leg stands, with no pay button', async () => {
    Object.assign(state, { legs: [LEGS[0], { ...LEGS[1], state: 'PAID', paidAt: '2026-11-29T08:00:00Z', paymentReference: 'MP-1' }], canPay: false });
    wrap(<TripMileageCard tripId="t1" />);
    expect(await screen.findByText('Driver mileage')).toBeInTheDocument();
    expect(screen.getByText('Waiting for Finance')).toBeInTheDocument();
    expect(screen.getByText('TZS 350,000')).toBeInTheDocument();
    expect(screen.getByText('Paid 29 Nov')).toBeInTheDocument();
    expect(screen.getByText('Ref MP-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
  });

  it('shows a leg Treasury still has to pay', async () => {
    Object.assign(state, { legs: [{ ...LEGS[0], status: 'APPROVED', awaitingFinance: false }], canPay: true });
    wrap(<TripMileageCard tripId="t1" />);
    expect(await screen.findByText('With Treasury to pay')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
  });
});
