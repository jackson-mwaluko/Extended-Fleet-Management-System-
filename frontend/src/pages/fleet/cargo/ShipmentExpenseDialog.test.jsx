import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../../theme/theme.js';

const CATEGORIES = [
  { code: 'WEIGHBRIDGE', label: 'Weighbridge charges', requiresReceipt: true },
  { code: 'TOLL_GATE', label: 'Toll gates' },
  { code: 'BORDER_FEE', label: 'Border expenses' },
  { code: 'TOLL', label: 'Road tolls' },
  { code: 'OTHER', label: 'Other operational expenses' },
];
const state = vi.hoisted(() => ({ charges: [], post: null, chargeCalls: [] }));
const baseCharges = () => [
  { id: 'c1', code: 'TOLL_GATE', label: 'Kibaha toll gate', location: 'Kibaha', amount: 20000, currency: 'TZS', fixed: true, recorded: null },
  { id: 'c2', code: 'BORDER_FEE', label: 'Tunduma (TZ)', location: 'Tunduma (TZ)', amount: 50, currency: 'USD', fixed: true, recorded: { id: 'e9', status: 'PAID', amount: 50, currency: 'USD', date: '2026-11-28T08:00:00Z' } },
  { id: 'c3', code: 'WEIGHBRIDGE', label: 'Mikese weighbridge', amount: 300, currency: 'TZS', basis: 'PER_TONNE', fixed: false, recorded: null },
];
vi.mock('../../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url, cfg) => {
      if (url.includes('/charges')) { state.chargeCalls.push(cfg?.params); return { data: { data: state.charges } }; }
      return { data: { data: CATEGORIES } };
    }),
    post: (...a) => state.post(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: ShipmentExpenseDialog } = await import('./ShipmentExpenseDialog.jsx');
const trip = { id: 't1', shipmentNumber: '22343', routeId: 'r1', vehicle: { registrationNumber: 'T146EQH' }, loadingPoint: 'AAA', offloadingPoint: 'ZZZ' };
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><ShipmentExpenseDialog open trip={trip} onClose={() => {}} {...props} /></ThemeProvider>);

describe('adding trip expenses from a shipment', () => {
  it('posts a planned route charge as paid after one confirmation, without approval', async () => {
    state.charges = baseCharges();
    state.chargeCalls = [];
    state.post = vi.fn(async () => {
      state.charges = state.charges.map((c) => (c.id === 'c1' ? { ...c, recorded: { id: 'e1', status: 'PAID', amount: 20000, currency: 'TZS', date: '2026-11-29T08:00:00Z' } } : c));
      return { data: { data: {} } };
    });
    const onSaved = vi.fn();
    show({ onSaved });
    fireEvent.click(await screen.findByText('Kibaha toll gate'));
    expect(screen.getByText('Mark as paid?')).toBeInTheDocument();
    expect(screen.getByText(/no approval needed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, it is paid' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledTimes(1));
    expect(state.post.mock.calls[0]).toEqual(['/fleet/expenses', expect.objectContaining({ tripId: 't1', routeChargeId: 'c1', categoryCode: 'TOLL_GATE', amount: 20000, currency: 'TZS', paymentMethod: 'CASH' }), expect.anything()]);
    expect(await screen.findByText('Paid 29 Nov')).toBeInTheDocument();
    expect(state.chargeCalls[0]).toEqual({ tripId: 't1' });
    expect(onSaved).toHaveBeenCalled();
  });

  it('shows the charges already paid on this shipment and does not offer them again', async () => {
    state.charges = baseCharges();
    show();
    expect(await screen.findByText('Paid 28 Nov')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tunduma \(TZ\).*Paid 28 Nov/ })).toBeDisabled();
  });

  it('sends a charge paid at a different amount, or one that depends on the load, for approval', async () => {
    state.charges = baseCharges();
    state.post = vi.fn(async () => ({ data: { data: {} } }));
    show();
    fireEvent.click(await screen.findByText('Kibaha toll gate'));
    fireEvent.click(screen.getByRole('button', { name: /Paid a different amount/ }));
    await waitFor(() => expect(screen.queryByText('Mark as paid?')).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Amount of expense 1'), { target: { value: '25000' } });
    fireEvent.click(screen.getByText('Mikese weighbridge')); // per tonne: a line, no confirmation
    expect(screen.queryByText('Mark as paid?')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit 2 for approval' })); // once the confirmation has closed
    await waitFor(() => expect(state.post).toHaveBeenCalledTimes(2));
    expect(state.post.mock.calls[0][1]).toMatchObject({ routeChargeId: 'c1', amount: 25000, submit: true });
    expect(state.post.mock.calls[1][1]).toMatchObject({ routeChargeId: 'c3', categoryCode: 'WEIGHBRIDGE', amount: 300 });
  });

  it('keeps the lines that failed so they can be fixed', async () => {
    state.charges = [];
    state.post = vi.fn()
      .mockResolvedValueOnce({ data: { data: {} } })
      .mockRejectedValueOnce({ response: { data: { message: 'This expense looks like a duplicate' } } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Weighbridge' }));
    fireEvent.change(screen.getByLabelText('Amount of expense 1'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Border fee' }));
    fireEvent.change(screen.getByLabelText('Amount of expense 2'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() => expect(toastApi.toast.error).toHaveBeenCalledWith('1 not saved: This expense looks like a duplicate'));
    expect(state.post.mock.calls[0][1].submit).toBe(false);
    expect(screen.getByText('Total: TZS 50')).toBeInTheDocument(); // only the failed line is left
  });
});
