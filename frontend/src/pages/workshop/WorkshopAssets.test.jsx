import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const stock = [
  { id: 's1', sku: 'OF-430', name: 'Oil filter HOWO 430', category: 'SPARE_PART', unit: 'pcs', quantity: 20, reorderLevel: 5, unitCost: 25000, location: 'Shelf B3' },
  { id: 's2', sku: 'BP-01', name: 'Brake pads', category: 'SPARE_PART', unit: 'set', quantity: 2, reorderLevel: 4, unitCost: 90000 },
  { id: 's3', sku: 'GL-01', name: 'Gloves', category: 'SAFETY_ITEM', unit: 'pair', quantity: 0, reorderLevel: 10 },
];
const requests = [{ id: 'r1', status: 'PENDING', quantityRequested: 2, reason: 'Torn gloves', item: { name: 'Gloves', unit: 'pair', quantity: 0 }, driver: { externalName: 'Juma Ali' } }];
const batteries = [{ id: 'b1', serialNumber: 'BAT-77', brand: 'Exide', voltage: 12, capacityAh: 200, status: 'SPARE', warrantyUntil: '2027-06-30', underWarranty: true }];
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })), patch: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url.endsWith('/catalog') ? stock : url.endsWith('/stock-requests') ? requests : url.endsWith('/batteries') ? batteries : [] } })),
  post: (...a) => http.post(...a),
  patch: (...a) => http.patch(...a),
} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'WORKSHOP_MANAGER' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: WorkshopAssets, stockState, stockSummary } = await import('./WorkshopAssets.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><WorkshopAssets /></ThemeProvider>);

describe('workshop assets', () => {
  it('tells low stock from out of stock, and adds up the store', () => {
    expect(stock.map(stockState)).toEqual(['OK', 'LOW', 'OUT']);
    expect(stockSummary(stock)).toEqual({ lines: 3, units: 22, low: 1, out: 1, value: 680000 });
  });

  it('puts empty and low lines first and filters by tile', async () => {
    show();
    const bars = await screen.findAllByRole('progressbar');
    expect(bars[0]).toHaveAccessibleName('Gloves stock level');
    fireEvent.click(screen.getByRole('button', { name: /Low stock/ }));
    expect(screen.getByText('Brake pads')).toBeInTheDocument();
    expect(screen.queryByText('Oil filter HOWO 430')).not.toBeInTheDocument();
  });

  it('needs a reason when the quantity changes', async () => {
    show();
    await screen.findByText('Brake pads');
    fireEvent.click(screen.getAllByRole('button', { name: 'Adjust' })[1]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('New quantity'), { target: { value: '10' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update stock' }));
    expect(http.patch).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Why the change'), { target: { value: 'Delivery' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update stock' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/workshop/catalog/s2', expect.objectContaining({ quantity: 10, reason: 'Delivery' }), { _silent: true }));
  });

  it('rejects a driver request with a reason in a dialog, not a browser prompt', async () => {
    show();
    fireEvent.click(await screen.findByRole('tab', { name: /Driver Requests/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Reject' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'None in stock' } });
    fireEvent.click(go);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/workshop/stock-requests/r1/decide', { action: 'REJECT', note: 'None in stock' }, { _silent: true }));
  });
  it('lists batteries and registers a new one', async () => {
    show();
    fireEvent.click(await screen.findByRole('tab', { name: /Batteries/ }));
    expect(await screen.findByText('BAT-77')).toBeInTheDocument();
    expect(screen.getByText(/Exide · 12 V · 200 Ah/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'History of BAT-77' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add battery' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Serial number'), { target: { value: 'BAT-78' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/batteries', expect.objectContaining({ serialNumber: 'BAT-78', status: 'NEW' }), { _silent: true }));
  });
});
