import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

// The chart measures its box; jsdom has no ResizeObserver.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const seen = vi.hoisted(() => ({ params: [] }));
const data = vi.hoisted(() => ({ value: null }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (_url, opts) => { seen.params.push(opts.params); return { data: data.value, loading: false, error: '', refresh: vi.fn() }; } }));
const http = vi.hoisted(() => ({ patch: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const ai = vi.hoisted(() => ({ askAi: vi.fn() }));
vi.mock('../../components/ai/AiAssistant.jsx', () => ai);

const { default: StoresAnalytics, presetRange } = await import('./StoresAnalytics.jsx');
const show = (props = {}, path = '/stores/analytics') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><StoresAnalytics canManage {...props} /></MemoryRouter></ThemeProvider>);

beforeEach(() => {
  vi.clearAllMocks(); seen.params.length = 0;
  data.value = {
    period: { from: '2026-06-17', to: '2026-12-14', days: 180 },
    rules: { slowDays: 90, deadDays: 180, leadDays: 7, safetyDays: 7, coverDays: 30 },
    stockValue: 5000000, outNow: 1, tiedUp: { slow: 200000, dead: 750000 }, truncated: false,
    usage: {
      total: 1585000,
      byMonth: [{ month: '2026-11', value: 900000 }, { month: '2026-12', value: 685000 }],
      byTruck: [{ key: 'v1', label: 'T 100 AAA', value: 900000 }], byDepartment: [{ key: 'Workshop jobs', label: 'Workshop jobs', value: 1585000 }],
      byItem: [{ key: 'pad', label: 'Brake pad', sku: 'BP', unit: 'pcs', qty: 4, issues: 1, value: 1000000, class: 'A' }],
    },
    abc: [{ class: 'A', items: 1, value: 1000000, sharePct: 63.1 }, { class: 'B', items: 1, value: 400000, sharePct: 25.2 }, { class: 'C', items: 2, value: 185000, sharePct: 11.7 }],
    stockOuts: [{ itemId: 'pad', name: 'Brake pad', times: 2, daysOut: 20, outNow: true, class: 'A' }],
    deadStock: [{ itemId: 'old', name: 'Old gasket', quantity: 3, unit: 'pcs', idleDays: null, value: 750000 }],
    slowMoving: [{ itemId: 'belt', name: 'Fan belt', quantity: 2, unit: 'pcs', idleDays: 120, value: 200000 }],
    reorder: [
      { itemId: 'oil', name: 'Engine oil', unit: 'L', free: 5, dailyUse: 1, daysOfCover: 5, reorderLevel: 4, suggestedLevel: 14, suggestedOrderQty: 30, verdict: 'RAISE', levelFromStores: false },
      { itemId: 'tyre', name: 'Tyre', unit: 'pcs', free: 2, dailyUse: 0.2, daysOfCover: 10, reorderLevel: 1, suggestedLevel: 3, suggestedOrderQty: 6, verdict: 'RAISE', levelFromStores: true },
    ],
  };
});

describe('Stores usage and control', () => {
  it('works out the period for each preset', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    expect(presetRange('30', now)).toEqual({ from: '2026-11-14', to: '2026-12-14' });
    expect(presetRange('year', now)).toEqual({ from: '2026-01-01', to: '2026-12-14' });
    expect(presetRange('anything', now).from).toBe('2026-06-17');
  });

  it('shows usage, stock-outs, dead stock and ABC for the period', () => {
    show();
    expect(screen.getByText('TZS 1,585,000')).toBeInTheDocument();
    expect(screen.getAllByText('TZS 750,000')).toHaveLength(2); // the dead stock tile and its table row
    expect(screen.getByText('T 100 AAA')).toBeInTheDocument();
    expect(screen.getByText(/63.1% of what was used/)).toBeInTheDocument();
    expect(screen.getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByText('Old gasket')).toBeInTheDocument();
    expect(screen.getByText('never issued')).toBeInTheDocument();
  });

  it('applies a suggested reorder level, but not one set per store', async () => {
    show();
    expect(screen.getByRole('button', { name: 'Per store' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use 14' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/stores/items/oil', { reorderLevel: 14 }, { _silent: true }));
    expect(toast.toast.success).toHaveBeenCalledWith('Engine oil: reorder level set to 14');
    expect(await screen.findByText('Set')).toBeInTheDocument();
  });

  it('reads the period from the address, switches preset, hides actions without the right, and asks the AI', () => {
    const { unmount } = show({ canManage: false }, '/stores/analytics?from=2026-07-01&to=2026-12-14');
    expect(seen.params[0]).toEqual({ from: '2026-07-01', to: '2026-12-14' });
    expect(screen.queryByRole('button', { name: 'Use 14' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Last 30 days'));
    expect(seen.params.at(-1).from).not.toBe('2026-07-01');
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI about this' }));
    expect(ai.askAi).toHaveBeenCalledWith(expect.stringMatching(/^Review stores usage and control from 2026-06-17 to 2026-12-14/));
    unmount();
  });
});
