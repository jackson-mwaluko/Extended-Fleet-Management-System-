import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ legs: [], post: null }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async () => ({ data: { data: { tripId: 't1', number: 'TR-1', driver: 'Ismail', hasDriver: true, legs: state.legs } } })),
    post: (...a) => state.post(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: MileagePaidDialog, TripMileageCard } = await import('./MileagePaidDialog.jsx');
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);
const LEGS = [
  { kind: 'ONGOING_MILEAGE', label: 'Outbound mileage', amount: 450000, state: 'NOT_RECORDED' },
  { kind: 'RETURN_MILEAGE', label: 'Return mileage', amount: 300000, state: 'NOT_RECORDED' },
];

describe('driver mileage paid at the start of the journey', () => {
  it('asks the TC when the trip starts and posts the outbound mileage as paid', async () => {
    state.legs = LEGS;
    state.post = vi.fn(async () => ({ data: { data: {} } }));
    const onClose = vi.fn();
    wrap(<MileagePaidDialog open prompt tripId="t1" onClose={onClose} />);
    expect(await screen.findByText('Has the driver been paid mileage?')).toBeInTheDocument();
    // Outbound is ticked by default; the return leg can be added.
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Paid by' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mobile money' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, paid TZS 450,000' }));
    await waitFor(() => expect(state.post).toHaveBeenCalled());
    expect(state.post.mock.calls[0][0]).toBe('/fleet/trips/t1/mileage/pay');
    expect(state.post.mock.calls[0][1]).toMatchObject({ kinds: ['ONGOING_MILEAGE'], paymentMethod: 'MOBILE_MONEY' });
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves the mileage owed when not paid yet', async () => {
    state.legs = LEGS;
    state.post = vi.fn();
    const onClose = vi.fn();
    wrap(<MileagePaidDialog open prompt tripId="t1" onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not yet' }));
    expect(state.post).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(toastApi.toast.info).toHaveBeenCalledWith(expect.stringMatching(/stays owed to the driver/));
  });

  it('does not ask when the mileage is already paid or there is none', async () => {
    state.legs = [{ ...LEGS[0], state: 'PAID' }, { ...LEGS[1], amount: 0 }];
    const onClose = vi.fn();
    wrap(<MileagePaidDialog open prompt tripId="t1" onClose={onClose} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText('Has the driver been paid mileage?')).not.toBeInTheDocument();
  });

  it('shows each leg on the trip page, owed or paid, with a way to post it later', async () => {
    state.legs = [{ ...LEGS[0], state: 'OWED', advanceDeducted: 100000 }, { ...LEGS[1], state: 'PAID', paidAt: '2026-11-29T08:00:00Z' }];
    wrap(<TripMileageCard tripId="t1" />);
    expect(await screen.findByText('Driver mileage')).toBeInTheDocument();
    expect(screen.getByText('Owed to driver')).toBeInTheDocument();
    expect(screen.getByText('TZS 100,000 advanced · TZS 350,000 to pay')).toBeInTheDocument();
    expect(screen.getByText('Paid 29 Nov')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post as paid' })).toBeInTheDocument();
  });
});
