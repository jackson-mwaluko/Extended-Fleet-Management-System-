import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const figures = (k = 1) => ({
  revenue: 11.82e9 * k, cost: 8.64e9 * k, profit: 3.18e9 * k, marginPercent: 26.9, trips: 1268, tonnes: 36000,
  costPerTrip: 6.8e6, costPerTonne: 132000, revenuePerTruck: 19.8e6, maintenancePerTruck: 6.4e6, fuelPer100Km: 28600, costToRevenue: 73.1, fuelShare: 38.5,
});
const period = {
  currency: 'TZS', revenueCurrency: 'TZS', converted: true, unconvertedRevenue: [], fleetSize: 595,
  period: { from: '2026-10-18T00:00:00Z', to: '2026-11-16T00:00:00Z' }, previous: { from: '2026-09-18T00:00:00Z', to: '2026-10-18T00:00:00Z' },
  now: figures(), before: figures(0.9),
  change: { revenue: 6.9, cost: 3.1, profit: 18.4, marginPercent: 2.6, costPerTrip: -2.9, costPerTonne: -3.4, revenuePerTruck: 5, maintenancePerTruck: -12, fuelPer100Km: -2.7, costToRevenue: -2.6, fuelShare: 1 },
  trend: [{ key: '2026-10', month: 'Oct', revenue: 11e9, cost: 8e9, profit: 3e9 }, { key: '2026-11', month: 'Nov', revenue: 11.82e9, cost: 8.64e9, profit: 3.18e9 }],
  breakdown: [{ key: 'fuel', name: 'Fleet fuel', value: 3.3e9, change: 4.8, to: '/fleet/analytics' }, { key: 'workshop', name: 'Workshop & maintenance', value: 1.9e9, change: -12, to: '/workshop/analytics' }],
  revenueCheck: { expected: 12e9, actual: 11.82e9, variance: -0.18e9, variancePercent: -1.5, compared: 1200, unpriced: 3 },
  billing: { invoiced: { amount: 7.42e9, trips: 800 }, toInvoice: { amount: 4.4e9, trips: 465 }, unpriced: { trips: 3 } },
  clients: { total: 11.82e9, clients: 9, rows: [{ id: 'c1', name: 'NMB Cement Ltd', revenue: 4.02e9, trips: 400, share: 34 }, { id: '__other__', name: 'Other Clients', revenue: 2.64e9, trips: 300, share: 22.3 }] },
  alerts: [{ key: 'unpriced', severity: 'critical', title: '3 delivered trips with no price — revenue not counted', to: '/fleet/trips' }],
  note: 'Management operating view.',
};

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: { get: (...a) => http.get(...a) }, setActingCompany: vi.fn() }));
vi.mock('../utils/navigationExperience.js', () => ({ useNavigationExperience: () => ({ filteredNav: [{ items: ['/fleet/finance', '/fleet/trips'].map((path) => ({ path })) }] }) }));
const { default: GcfoDashboard } = await import('./GcfoDashboard.jsx');
const show = () => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><GcfoDashboard /></ThemeProvider></MemoryRouter>);

describe('GCFO dashboard', () => {
  it('shows the period money with its change', async () => {
    http.get.mockResolvedValue({ data: { data: period } });
    show();
    expect((await screen.findAllByText('TZS 11.82B')).length).toBe(2);
    expect(screen.getByRole('heading', { name: 'CFO Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('+6.9%')).toBeInTheDocument();
    expect(screen.getAllByText('26.9%').length).toBeGreaterThan(0);
    expect(screen.getByText('NMB Cement Ltd')).toBeInTheDocument();
    expect(screen.getByText('TZS 7.42B')).toBeInTheDocument();
    expect(screen.getByText('3 delivered trips with no price — revenue not counted')).toBeInTheDocument();
    expect(screen.getByText('Fleet fuel')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/dashboard/cfo/period', expect.objectContaining({ params: expect.objectContaining({ from: expect.any(String) }) }));
  });

  it('says so when finance is not shared with the viewer', async () => {
    http.get.mockResolvedValue({ data: { data: { restricted: true } } });
    show();
    expect(await screen.findByText(/Financial figures are not shared with you/)).toBeInTheDocument();
  });
});
