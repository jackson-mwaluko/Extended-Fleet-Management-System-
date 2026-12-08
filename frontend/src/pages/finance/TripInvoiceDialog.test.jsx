import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: null, patch: null }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async () => ({ data: { data: { reportingCurrency: 'TZS', rates: [{ currency: 'USD', tzsPerUnit: 2500 }], inUse: [], missing: [] } } })),
    post: (...a) => http.post(...a),
    patch: (...a) => http.patch(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: TripInvoiceDialog } = await import('./TripInvoiceDialog.jsx');

const READY = [
  { tripId: 't1', number: 'TR-1', shipmentNumber: '22343', clientId: 'c1', customer: 'Acme Mining', vehicle: 'T146EQH', route: 'Dar → Ndola', deliveredAt: '2026-11-28', rate: 40, rateBasis: 'PER_TON', currency: 'USD', tonnes: 30, tonnesSource: 'OFFLOADED', amount: 1200, needsRate: false },
  { tripId: 't2', number: 'TR-2', shipmentNumber: '22344', clientId: 'c1', customer: 'Acme Mining', vehicle: 'T200ABC', route: 'Dar → Ndola', deliveredAt: '2026-11-28', rate: null, rateBasis: null, currency: 'TZS', tonnes: 28, tonnesSource: 'OFFLOADED', amount: 0, needsRate: true },
  { tripId: 't3', number: 'TR-3', shipmentNumber: '22345', clientId: 'c2', customer: 'Other Co', vehicle: 'T300XYZ', route: 'Dar → Lusaka', deliveredAt: '2026-11-27', rate: 100000, rateBasis: 'PER_TON', currency: 'TZS', tonnes: 10, tonnesSource: 'OFFLOADED', amount: 1000000, needsRate: false },
];
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><TripInvoiceDialog open ready={READY} onClose={() => {}} onCreated={() => {}} {...props} /></ThemeProvider>);

describe("invoicing a customer's offloaded trucks", () => {
  it('asks for a missing rate, then bills every truck at rate × offloaded tonnes in the chosen currency', async () => {
    http.patch = vi.fn(async () => ({ data: { data: { ...READY[1], rate: 100000, rateBasis: 'PER_TON', amount: 2800000, needsRate: false } } }));
    http.post = vi.fn(async () => ({ data: { data: { id: 'inv1', number: 'INV-1', total: 5800000 } } }));
    const onCreated = vi.fn();
    const onRatesChanged = vi.fn();
    show({ onCreated, onRatesChanged, defaultCurrency: 'TZS' });
    // The customer with the most trucks waiting comes first, with all its trucks ticked.
    expect(await screen.findByText(/T146EQH/)).toBeInTheDocument();
    expect(screen.queryByText(/T300XYZ/)).not.toBeInTheDocument();
    expect(screen.getByText(/Add the agreed rate on the trucks marked above/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create invoice/ })).toBeDisabled();
    // Add the rate for T200ABC right here.
    fireEvent.change(screen.getByLabelText('Rate for T200ABC'), { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rate' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/finance/receivables/trips/t2/rate', { rate: 100000, rateBasis: 'PER_TON', currency: 'TZS' }, expect.anything()));
    expect(onRatesChanged).toHaveBeenCalled();
    // USD 1,200 at 2,500 = TZS 3,000,000; plus TZS 2,800,000.
    expect(await screen.findByText('TZS 3,000,000.00')).toBeInTheDocument();
    expect(screen.getByLabelText('Invoice total')).toHaveTextContent('TZS 5,800,000.00');
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice · TZS 5,800,000.00' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ tripIds: ['t1', 't2'], clientId: 'c1', currency: 'TZS' });
    expect(onCreated).toHaveBeenCalledWith('inv1', 'INV-1');
  });

  it('bills in another currency and only the trucks selected', async () => {
    http.post = vi.fn(async () => ({ data: { data: { id: 'inv2', number: 'INV-2', total: 1200 } } }));
    show({ initialSelected: ['t1'] });
    expect(await screen.findByLabelText('Invoice total')).toHaveTextContent('USD 1,200.00'); // starts in the trip's currency
    fireEvent.click(screen.getByRole('button', { name: /Create invoice/ }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ tripIds: ['t1'], currency: 'USD' });
  });

  it('switches customer and warns when a currency has no exchange rate', async () => {
    show();
    await screen.findByText(/T146EQH/);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Customer/ }));
    fireEvent.click(screen.getByRole('option', { name: /Other Co/ }));
    expect(screen.getByText(/T300XYZ/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Bill in/ }));
    fireEvent.click(screen.getByRole('option', { name: 'ZMW' }));
    expect(screen.getByText(/No exchange rate between TZS and ZMW/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create invoice/ })).toBeDisabled();
  });

  it('lists many trucks longest waiting first, finds one, and keeps ticked trucks while searching', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      tripId: `m${i}`, number: `TR-M${i}`, shipmentNumber: `3000${i}`, clientId: 'c9', customer: 'Bulk Co', vehicle: `T${100 + i}AAA`, route: 'Dar → Ndola',
      deliveredAt: '2026-11-20', daysWaiting: i * 5, rate: 310, rateBasis: 'PER_TON', currency: 'USD', tonnes: 29.2, loadedTonnes: 30, offloadedTonnes: 29.2, tonnesSource: 'OFFLOADED', amount: 9052, needsRate: false,
    }));
    http.post = vi.fn(async () => ({ data: { data: { id: 'inv9', number: 'INV-9', total: 9052 } } }));
    show({ ready: many });
    await screen.findByText(/T106AAA/);
    const rows = screen.getAllByText(/^T1\d\dAAA/).map((el) => el.textContent.slice(0, 7));
    expect(rows[0]).toBe('T106AAA'); // waited 30 days
    expect(screen.getByText('waiting 30 days')).toBeInTheDocument();
    expect(screen.getAllByText(/29\.2 t offloaded \(loaded 30 t\)/)).toHaveLength(7); // exact tonnes, with the loaded figure
    // Untick all, find one truck, tick it: only that truck is billed.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all trucks' }));
    fireEvent.change(screen.getByPlaceholderText('Find a truck, shipment or route'), { target: { value: '30003' } });
    expect(screen.queryByText(/T106AAA/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bill T103AAA' }));
    fireEvent.change(screen.getByPlaceholderText('Find a truck, shipment or route'), { target: { value: '' } });
    expect(screen.getByText(/1 of 7 trucks selected/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Create invoice/ }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1].tripIds).toEqual(['m3']);
  });

  it('takes a discount off the total, needs a reason, and sends it with the invoice', async () => {
    http.post = vi.fn(async () => ({ data: { data: { id: 'inv3', number: 'INV-3', total: 1140 } } }));
    show({ initialSelected: ['t1'] });
    expect(await screen.findByLabelText('Invoice total')).toHaveTextContent('USD 1,200.00');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Discount' }));
    fireEvent.click(screen.getByRole('option', { name: 'Percentage (%)' }));
    fireEvent.change(screen.getByLabelText('Discount %'), { target: { value: '5' } });
    expect(screen.getByLabelText('Invoice total')).toHaveTextContent('USD 1,140.00');
    expect(screen.getByRole('button', { name: /Create invoice/ })).toBeDisabled(); // a reason is needed
    fireEvent.change(screen.getByLabelText(/Reason for the discount/), { target: { value: 'Shortage claim' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice · USD 1,140.00' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ discountType: 'PERCENT', discountValue: 5, discountReason: 'Shortage claim' });
  });
});
