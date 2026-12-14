import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u-ict', role: 'ICT_ADMIN' } }) }));

const { default: IctPurchasing } = await import('./IctPurchasing.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><IctPurchasing /></MemoryRouter></ThemeProvider>);

const po = {
  id: 'po1', number: 'PO-2026-00001', status: 'ISSUED', supplierName: 'Tech Supplies Ltd', currency: 'TZS', total: 4100000, outstandingValue: 4100000, requisition: { number: 'PRQ-2026-00003' },
  lines: [
    { id: 'l-lap', description: 'Laptop 14" i5 16GB', quantity: 2, unitCost: 1750000, receivedQty: 0, due: 2, postingKey: 'IT_EQUIPMENT', itemId: null },
    { id: 'l-lic', description: 'Microsoft 365 (1 year)', quantity: 2, unitCost: 300000, receivedQty: 0, due: 2, postingKey: 'IT_SOFTWARE_EXPENSE', itemId: null },
  ],
  receipts: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  data.byUrl = {
    '/ict/purchasing/meta': {
      can: { request: true, buy: true }, suppliers: [{ id: 'v1', name: 'Tech Supplies Ltd' }], assetCategories: [{ id: 'cat-lap', name: 'Laptop' }],
      accounts: [{ key: 'IT_EQUIPMENT', label: 'IT equipment (capitalised)', capitalised: true }, { key: 'IT_SOFTWARE_EXPENSE', label: 'Software, licences & subscriptions' }],
    },
    '/ict/purchasing/purchase-requisitions': [{ id: 'pr1', number: 'PRQ-2026-00003', status: 'SUBMITTED', urgency: 'NORMAL', currency: 'TZS', estimatedTotal: 4200000, lines: [{ quantity: 2, description: 'Laptop' }], approval: { waitingFor: 'ICT Admin', yourTurn: true }, requestedByName: 'Tom', createdAt: '2026-12-13' }],
    '/ict/purchasing/purchase-orders': [po],
    '/ict/purchasing/goods-receipts': [],
  };
});

describe('ICT purchasing', () => {
  it('shows the ICT purchases with whose approval they wait for', () => {
    show();
    expect(screen.getByText('PRQ-2026-00003')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
  });

  it('raises an ICT request line by line, without store items or a warehouse', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { id: 'pr2', number: 'PRQ-2026-00004' } } });
    http.get.mockResolvedValueOnce({ data: { data: { id: 'pr2', number: 'PRQ-2026-00004', status: 'SUBMITTED', lines: [], category: 'ICT', currency: 'TZS', estimatedTotal: 0 } } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'New purchase request' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText('Type')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Deliver to store')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/What \(e.g. Laptop/), { target: { value: 'Laptop 14" i5 16GB' } });
    fireEvent.change(within(dialog).getByLabelText(/^Quantity/), { target: { value: '2' } });
    fireEvent.change(within(dialog).getByLabelText('Est. unit cost'), { target: { value: '1800000' } });
    fireEvent.change(within(dialog).getByLabelText(/Why it is needed/), { target: { value: 'Laptops for the new accountants' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/ict/purchasing/purchase-requisitions', expect.objectContaining({
      category: 'ICT', warehouseId: null, lines: [expect.objectContaining({ itemId: null, description: 'Laptop 14" i5 16GB', quantity: 2, estUnitCost: 1800000 })],
    }), expect.anything()));
  });

  it('receiving laptops asks for serial numbers and sends them with the asset category', async () => {
    http.get.mockResolvedValueOnce({ data: { data: po } });
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    http.get.mockResolvedValueOnce({ data: { data: po } });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Purchase orders/ }));
    fireEvent.click(await screen.findByText('PO-2026-00001'));
    fireEvent.click(await screen.findByRole('button', { name: 'Receive goods' }));
    // Only the laptop line (charged to IT equipment) asks for serials.
    const serials = screen.getAllByLabelText(/Serial numbers/);
    expect(serials).toHaveLength(1);
    fireEvent.change(serials[0], { target: { value: 'SN-1\nSN-2' } });
    fireEvent.mouseDown(screen.getByLabelText('Asset category'));
    fireEvent.click(await screen.findByRole('option', { name: 'Laptop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record goods received' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/ict/purchasing/purchase-orders/po1/receive', expect.objectContaining({
      lines: [
        { orderLineId: 'l-lap', quantity: 2, serialNumbers: ['SN-1', 'SN-2'], assetCategoryId: 'cat-lap', assetType: null },
        { orderLineId: 'l-lic', quantity: 2 },
      ],
    })));
  });
});
