import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const pad = {
  id: 'pad', sku: 'BP-1', name: 'Brake pad', category: 'SPARE_PART', categoryLabel: 'Spare parts', unit: 'pcs',
  onHand: 6, reserved: 4, free: 2, reorderLevel: 4, low: true, averageCost: 100, value: 600,
  balances: [{ id: 'b1', warehouseId: 'w1', quantity: 6, reserved: 4, warehouse: { id: 'w1', code: 'MAIN', name: 'Main store' }, bin: 'A1' }],
};
const req = {
  id: 'r1', number: 'MR-2026-00001', purpose: 'JOB', status: 'APPROVED', priority: 'URGENT', warehouseId: 'w1', requestedById: 'u-mech', requestedByName: 'Asha M',
  job: { id: 'j1', jobNumber: 'WJ-00001' }, vehicle: { registrationNumber: 'T 100 AAA' }, warehouse: { name: 'Main store' }, createdAt: '2026-12-10', shortLines: 1,
  lines: [
    { id: 'l1', itemId: 'pad', item: { name: 'Brake pad', unit: 'pcs' }, quantity: 4, issuedQty: 0, returnedQty: 0, reserved: 4, short: 0, outstanding: 4, returnable: 0 },
    { id: 'l2', itemId: 'oil', item: { name: 'Engine oil', unit: 'L' }, quantity: 10, issuedQty: 0, returnedQty: 0, reserved: 0, short: 10, outstanding: 10, returnable: 0 },
  ],
};
const prq = {
  id: 'q1', number: 'PRQ-2026-00001', status: 'APPROVED', urgency: 'URGENT', category: 'PARTS', categoryLabel: 'Spare parts', currency: 'TZS', estimatedTotal: 10000,
  requestedById: 'u-mech', requestedByName: 'Asha M', createdAt: '2026-12-10', justification: 'Short for MR-2026-00001', orders: [],
  lines: [{ id: 'ql1', itemId: 'oil', description: 'Engine oil', unit: 'L', quantity: 10, estUnitCost: 1000, orderedQty: 0, remaining: 10 }],
};
const po = {
  id: 'o1', number: 'PO-2026-00001', status: 'ISSUED', supplierName: 'Parts Ltd', currency: 'TZS', total: 4000, outstandingValue: 4000, requisition: { number: 'PRQ-2026-00009' },
  lines: [{ id: 'ol1', itemId: 'oil', description: 'Engine oil', unit: 'L', quantity: 4, unitCost: 1000, receivedQty: 0, due: 4 }], receipts: [],
};
const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url, opts = {}) => ({ data: opts.enabled !== false ? data.byUrl[url] : undefined, loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(async () => ({ data: { data: {} } })), patch: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u-keeper', role: 'WORKSHOP_MANAGER' } }) }));

Object.assign(data.byUrl, {
  '/workshop/stores/meta': {
    categories: [{ value: 'SPARE_PART', label: 'Spare parts' }, { value: 'LUBRICANT', label: 'Lubricants & oils' }],
    warehouses: [{ id: 'w1', code: 'MAIN', name: 'Main store', kind: 'MAIN', isActive: true }],
    can: { operate: true, operateAll: true, keeperOf: [], request: true, approve: true, manage: true, postCount: true },
  },
  '/workshop/stores/overview': {
    totalValue: 600, byWarehouse: [{ warehouseId: 'w1', name: 'Main store', value: 600 }], byCategory: [{ category: 'SPARE_PART', label: 'Spare parts', value: 600 }],
    lowCount: 1, slowCount: 0, low: [{ itemId: 'pad', name: 'Brake pad', unit: 'pcs', free: 2, reorderLevel: 4 }], slowMoving: [],
    pendingApproval: 2, toIssue: 1, waitingStock: 1, unbilledReceipts: 1, unbilledValue: 1000,
  },
  '/workshop/stores/stock': [pad],
  '/workshop/stores/requisitions': [req],
  '/workshop/stores/procurement/overview': {
    awaitingApproval: 1, returned: 0, toOrder: 1, emergencies: 0, openOrders: 1, committedValue: 4000, receivedNotBilled: 1, receivedNotBilledValue: 9000, priceTolerancePct: 10,
    serviceAccounts: [{ value: 'COST:WORKSHOP', label: 'Workshop' }], suppliers: [{ id: 'v1', name: 'Parts Ltd' }], can: { request: true, buy: true, receive: true },
  },
  '/workshop/stores/purchase-requisitions': [prq],
  '/workshop/stores/purchase-orders': [po],
});

const { default: Stores } = await import('./Stores.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Stores /></MemoryRouter></ThemeProvider>);
beforeEach(() => { http.post.mockClear(); http.get.mockReset(); });

describe('Stores', () => {
  it('shows the stock value, what to reorder and the work waiting', () => {
    show();
    expect(screen.getByText('Stock value')).toBeInTheDocument();
    expect(screen.getByText('Requisitions to approve')).toBeInTheDocument();
    expect(screen.getByText(/1 ready to issue · 1 waiting for stock/)).toBeInTheDocument();
    expect(screen.getByText(/2 pcs free · reorder at 4/)).toBeInTheDocument();
    expect(screen.getByText('TZS 1,000 owed to suppliers')).toBeInTheDocument();
  });

  it('lists stock per store, flags low items, and the store keeper issues a requisition\'s reserved items', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Stock' }));
    expect(screen.getByText('MAIN/A1: 6')).toBeInTheDocument();
    expect(screen.getByText('BP-1 · Spare parts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Requisitions' }));
    expect(screen.getByText('4 × Brake pad, 10 × Engine oil')).toBeInTheDocument();
    expect(screen.getByText('1 short')).toBeInTheDocument();
    http.get.mockResolvedValueOnce({ data: { data: { ...req, movements: [] } } });
    fireEvent.click(screen.getByText('MR-2026-00001'));
    const drawer = await screen.findByRole('presentation');
    expect(within(drawer).getByText(/1 item is short in the store/)).toBeInTheDocument();
    expect(within(drawer).getByText(/reserved 4 pcs|reserved 4/)).toBeInTheDocument();
    http.post.mockResolvedValueOnce({ data: { data: { ...req, status: 'PARTIALLY_ISSUED' } } });
    http.get.mockResolvedValue({ data: { data: { ...req, status: 'PARTIALLY_ISSUED', movements: [] } } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Issue' }));
    expect(http.post).toHaveBeenCalledWith('/workshop/stores/requisitions/r1/issue', { lines: [{ lineId: 'l1', quantity: 4 }] });
  });

  it('shows purchasing at a glance, orders an approved purchase requisition and receives the goods', async () => {
    show();
    expect(screen.getByText('Purchases to approve')).toBeInTheDocument();
    expect(screen.getByText('TZS 9,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Purchasing' }));
    expect(screen.getByText('10 × Engine oil')).toBeInTheDocument();
    http.get.mockResolvedValueOnce({ data: { data: prq } });
    fireEvent.click(screen.getByText('PRQ-2026-00001'));
    const drawer = await screen.findByRole('presentation');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Raise purchase order' }));
    const dialog = await screen.findByRole('dialog', { name: /Purchase order for PRQ-2026-00001/ });
    fireEvent.change(within(dialog).getByLabelText('Or supplier name'), { target: { value: 'Oil Co' } });
    http.post.mockResolvedValueOnce({ data: { data: { id: 'o2', number: 'PO-2026-00002' } } });
    http.get.mockResolvedValue({ data: { data: po } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Raise order' }));
    expect(http.post).toHaveBeenCalledWith('/workshop/stores/purchase-orders', expect.objectContaining({
      requisitionId: 'q1', supplierName: 'Oil Co', lines: [{ requisitionLineId: 'ql1', quantity: 10, unitCost: 1000, postingKey: null }],
    }), { _silent: true });

    const poDrawer = await screen.findByText(/Order total TZS 4,000/);
    const pane = poDrawer.closest('.MuiDrawer-paper');
    fireEvent.click(within(pane).getByRole('button', { name: 'Receive goods' }));
    fireEvent.change(within(pane).getByLabelText('Delivery note / supplier invoice no.'), { target: { value: 'DN-1' } });
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    fireEvent.click(within(pane).getByRole('button', { name: 'Record goods received' }));
    expect(http.post).toHaveBeenCalledWith('/workshop/stores/purchase-orders/o1/receive', { lines: [{ orderLineId: 'ol1', quantity: 4 }], supplierRef: 'DN-1', notes: null });
  });
});
