import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

// The charts measure their box; jsdom has no ResizeObserver.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const seen = vi.hoisted(() => ({ params: [] }));
const data = vi.hoisted(() => ({ value: null }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (_url, opts) => { seen.params.push(opts.params); return { data: data.value, loading: false, error: '', refresh: vi.fn() }; } }));

const { default: StoresDashboard } = await import('./StoresDashboard.jsx');
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><StoresDashboard can={{ buy: true, request: true, operate: true }} onOpen={vi.fn()} onReceive={vi.fn()} onReorder={vi.fn()} {...props} /></ThemeProvider>);

beforeEach(() => {
  seen.params.length = 0;
  data.value = {
    currency: 'TZS', months: 6,
    purchaseOrders: { thisMonth: 36, lastMonth: 32, changePct: 12.5 },
    inventory: { value: 485760000, valueThen: 448000000, changePct: 8.4, itemsInStock: 1842, items: 1860 },
    status: { inStock: 1824, atReorder: 14, outOfStock: 4 },
    pending: { total: 7, awaitingApproval: 4, toOrder: 3 },
    spend: { total: 196400000, unconvertedOrders: 1, trend: [{ month: '2026-11', value: 150000000 }, { month: '2026-12', value: 196400000 }], byCategory: [{ key: 'PARTS', label: 'Spare parts', value: 82000000, sharePct: 42 }, { key: 'TYRES', label: 'Tyres', value: 21000000, sharePct: 11 }] },
    recentOrders: [
      { id: 'o1', number: 'PO-2026-0145', supplier: 'Core Parts Ltd', description: 'Brake pads +1 more', total: 24500000, currency: 'TZS', status: 'ISSUED', late: false },
      { id: 'o2', number: 'PO-2026-0144', supplier: 'SinoTyre Co.', description: 'Tyres 12.00R20', total: 68000000, currency: 'TZS', status: 'RECEIVED', late: false },
      { id: 'o3', number: 'PO-2026-0143', supplier: 'Lubricants TZ', description: 'Engine oil', total: 4800000, currency: 'USD', status: 'ISSUED', late: true },
    ],
  };
});

describe('Stores dashboard', () => {
  it('shows the headline figures, spend by category, inventory status and recent orders', () => {
    show();
    expect(screen.getByText('36')).toBeInTheDocument();
    expect(screen.getByText('+12.5%')).toBeInTheDocument();
    expect(screen.getByText('TZS 485,760,000')).toBeInTheDocument();
    expect(screen.getByText('1,842')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument(); // low stock: 14 at reorder + 4 out
    expect(screen.getByText('4 awaiting approval · 3 to order')).toBeInTheDocument();
    expect(screen.getByText('Spare parts')).toBeInTheDocument();
    expect(screen.getByText('42%')).toBeInTheDocument();
    expect(screen.getByText('1 order without an exchange rate left out')).toBeInTheDocument();
    expect(screen.getByText('Core Parts Ltd')).toBeInTheDocument();
    expect(screen.getByText('Late')).toBeInTheDocument();
    expect(screen.getByText('USD 4,800,000')).toBeInTheDocument();
  });

  it('opens the right page from each figure, order and quick action', () => {
    const onOpen = vi.fn(); const onReceive = vi.fn(); const onReorder = vi.fn();
    show({ onOpen, onReceive, onReorder });
    fireEvent.click(screen.getByRole('button', { name: 'Open Low stock items' }));
    expect(onOpen).toHaveBeenLastCalledWith('stock', 'low');
    fireEvent.click(screen.getByRole('button', { name: 'Out of stock: 4' }));
    expect(onOpen).toHaveBeenLastCalledWith('stock', 'empty');
    fireEvent.click(screen.getByRole('button', { name: 'Purchases to approve: 4' }));
    expect(onOpen).toHaveBeenLastCalledWith('purchasing', 'approve');
    fireEvent.click(screen.getByText('PO-2026-0144'));
    expect(onOpen).toHaveBeenLastCalledWith('purchasing', null, 'o2');
    fireEvent.click(screen.getByText('Receive goods (GRN)'));
    expect(onReceive).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Reorder items'));
    expect(onReorder).toHaveBeenCalled();
    fireEvent.click(screen.getByText('View stock ledger'));
    expect(onOpen).toHaveBeenLastCalledWith('movements');
  });

  it('switches the spend period, and offers a requisition to someone who cannot order', () => {
    const onNewRequisition = vi.fn();
    show({ can: { request: true }, onNewRequisition });
    expect(seen.params[0]).toEqual({ months: 6 });
    fireEvent.mouseDown(screen.getByLabelText('Spend period'));
    fireEvent.click(screen.getByRole('option', { name: 'Last 12 months' }));
    expect(seen.params.at(-1)).toEqual({ months: 12 });
    fireEvent.click(screen.getByText('Purchase requisition'));
    expect(onNewRequisition).toHaveBeenCalled();
  });

  it('says when there is nothing to chart yet', () => {
    data.value = { ...data.value, spend: { total: 0, trend: [], byCategory: [], unconvertedOrders: 0 }, recentOrders: [] };
    show();
    expect(screen.getAllByText('No purchase spend in the last 6 months').length + screen.getAllByText('No purchase orders in the last 6 months').length).toBe(2);
    expect(screen.getByText(/No purchase orders yet/)).toBeInTheDocument();
  });
});
