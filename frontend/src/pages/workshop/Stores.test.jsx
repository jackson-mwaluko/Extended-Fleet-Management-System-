import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

// The dashboard's charts measure their box; jsdom has no ResizeObserver.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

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
  '/stores/meta': {
    categories: [{ value: 'SPARE_PART', label: 'Spare parts' }, { value: 'LUBRICANT', label: 'Lubricants & oils' }],
    warehouses: [{ id: 'w1', code: 'MAIN', name: 'Main store', kind: 'MAIN', isActive: true }],
    can: { operate: true, operateAll: true, keeperOf: [], request: true, approve: true, manage: true, postCount: true },
  },
  '/stores/overview': {
    totalValue: 600, byWarehouse: [{ warehouseId: 'w1', name: 'Main store', value: 600 }], byCategory: [{ category: 'SPARE_PART', label: 'Spare parts', value: 600 }],
    lowCount: 1, slowCount: 0, low: [{ itemId: 'pad', name: 'Brake pad', unit: 'pcs', free: 2, reorderLevel: 4 }], slowMoving: [],
    pendingApproval: 2, toIssue: 1, waitingStock: 1, unbilledReceipts: 1, unbilledValue: 1000,
  },
  '/stores/stock': [pad],
  '/stores/requisitions': [req],
  '/stores/procurement/overview': {
    awaitingApproval: 1, returned: 0, toOrder: 1, emergencies: 0, openOrders: 1, committedValue: 4000, receivedNotBilled: 1, receivedNotBilledValue: 9000, priceTolerancePct: 10,
    serviceAccounts: [{ value: 'COST:WORKSHOP', label: 'Workshop' }], suppliers: [{ id: 'v1', name: 'Parts Ltd' }], can: { request: true, buy: true, receive: true },
  },
  '/stores/purchase-requisitions': [prq],
  '/stores/purchase-orders': [po],
});

const { default: Stores, storesTab, storesPath } = await import('./Stores.jsx');
// Each section is its own page (/stores/<section>), opened from the Stores & Procurement menu.
let go;
function Nav() { go = useNavigate(); return null; }
const openSection = (path) => act(() => { go(path); });
const show = (path = '/stores') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[path]}>
      <Nav />
      <Routes><Route path="/stores" element={<Stores />} /><Route path="/stores/:section" element={<Stores />} /></Routes>
    </MemoryRouter>
  </ThemeProvider>,
);
beforeEach(() => { http.post.mockClear(); http.get.mockReset(); });

describe('Stores', () => {
  it('opens the section the address names', () => {
    expect([storesTab(undefined), storesTab('stock'), storesTab('warehouses'), storesTab('nonsense')]).toEqual(['overview', 'stock', 'stores', 'overview']);
    expect([storesPath('overview'), storesPath('purchasing'), storesPath('stores')]).toEqual(['/stores', '/stores/purchasing', '/stores/warehouses']);
  });

  it('shows the dashboard, what to reorder and the work waiting', () => {
    show();
    expect(screen.getByText('Procurement & Stores')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    // The page's actions sit inside the dashboard banner, not in a row above it.
    const banner = screen.getByText('Procurement & Stores').closest('.MuiCard-root');
    expect(within(banner).getByRole('button', { name: 'Receive goods' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'New requisition' })).toBeInTheDocument();
    expect(screen.getByText('Requisitions to approve')).toBeInTheDocument();
    expect(screen.getByText(/1 ready to issue · 1 waiting for stock/)).toBeInTheDocument();
    expect(screen.getByText(/2 pcs free · reorder at 4/)).toBeInTheDocument();
    expect(screen.getByText('TZS 1,000 owed to suppliers')).toBeInTheDocument();
  });

  it('lists stock per store, flags low items, and the store keeper issues a requisition\'s reserved items', async () => {
    show();
    openSection('/stores/stock');
    expect(screen.getByText('MAIN/A1: 6')).toBeInTheDocument();
    expect(screen.getByText('BP-1 · Spare parts')).toBeInTheDocument();

    openSection('/stores/requisitions');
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
    expect(http.post).toHaveBeenCalledWith('/stores/requisitions/r1/issue', { lines: [{ lineId: 'l1', quantity: 4 }] });
  });

  it('shows purchasing at a glance, orders an approved purchase requisition and receives the goods', async () => {
    show();
    expect(screen.getByText('Purchases to approve')).toBeInTheDocument();
    expect(screen.getByText('TZS 9,000')).toBeInTheDocument();
    openSection('/stores/purchasing');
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
    expect(http.post).toHaveBeenCalledWith('/stores/purchase-orders', expect.objectContaining({
      requisitionId: 'q1', supplierName: 'Oil Co', lines: [{ requisitionLineId: 'ql1', quantity: 10, unitCost: 1000, postingKey: null }],
    }), { _silent: true });

    const poDrawer = await screen.findByText(/Order total TZS 4,000/);
    const pane = poDrawer.closest('.MuiDrawer-paper');
    fireEvent.click(within(pane).getByRole('button', { name: 'Receive goods' }));
    fireEvent.change(within(pane).getByLabelText('Delivery note / supplier invoice no.'), { target: { value: 'DN-1' } });
    http.post.mockResolvedValueOnce({ data: { data: {} } });
    fireEvent.click(within(pane).getByRole('button', { name: 'Record goods received' }));
    expect(http.post).toHaveBeenCalledWith('/stores/purchase-orders/o1/receive', { lines: [{ orderLineId: 'ol1', quantity: 4 }], supplierRef: 'DN-1', notes: null, inspectionNotes: null });
  });

  it('opens every page with its banner and filters stock from the cards', () => {
    show('/stores/stock');
    expect(screen.getByRole('heading', { level: 1, name: 'Stock' })).toBeInTheDocument();
    expect(screen.getByText('Every item in every store: on hand, reserved and free, at what cost.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Stock items' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Open Out of stock' }));
    expect(screen.queryByText('BP-1 · Spare parts')).not.toBeInTheDocument(); // the brake pads are in stock
    fireEvent.click(screen.getByRole('button', { name: 'Open To reorder' }));
    expect(screen.getByText('BP-1 · Spare parts')).toBeInTheDocument();
  });
});
