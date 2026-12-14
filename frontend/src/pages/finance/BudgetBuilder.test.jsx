import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const baseline = {
  year: 2027, currency: 'TZS', window: { from: '2025-12-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
  routes: [
    { routeId: 'r1', label: 'Dar – Lusaka', trips: 12, avgTripsPerMonth: 1.1, confidence: 'HIGH', rateBasis: 'PER_TON', tonnesPerTrip: 30, ratePerTonne: 50000, revenuePerTrip: 1500000, kmPerTrip: 2000, litresPerKm: 0.4, litresSource: 'FILLS', fuelTrips: 12, fuelCostPerTrip: 2400000, driverPerTrip: 150000 },
    { routeId: 'r2', label: 'Dar – Moshi', trips: 2, avgTripsPerMonth: 0.4, confidence: 'LOW', rateBasis: 'PER_TRIP', tonnesPerTrip: 0, ratePerTonne: 0, revenuePerTrip: 800000, kmPerTrip: 600, litresPerKm: 0.333, litresSource: 'ROUTE_STANDARD', fuelTrips: 0, fuelCostPerTrip: 0, driverPerTrip: 0 },
  ],
  accounts: [
    { key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', months: Array(12).fill(2000000), total: 24000000, monthsWithData: 12, unusual: [], routeModelled: true, routeShare: 95 },
    { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', months: [2500000, 2500000, 2500000, 9000000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000, 2500000], total: 34500000, monthsWithData: 12, unusual: [4], routeModelled: true, routeShare: 60 },
  ],
  fuelPrice: { price: 3050, ageDays: 6 }, unroutedTrips: 1,
  gaps: [{ code: 'THIN_ROUTE', routeId: 'r2', message: 'Dar – Moshi: only 2 trips in the baseline.' }],
};
const drivers = {
  routes: [
    { routeId: 'r1', label: 'Dar – Lusaka', include: true, rateBasis: 'PER_TON', tonnesPerTrip: 30, ratePerTonne: 50000, revenuePerTrip: 1500000, loadedKm: 2000, emptyKm: 0, litresPerKmLoaded: 0.4, litresPerKmEmpty: 0.3, driverPerTrip: 150000, borderPerTrip: 0, loadingPerTrip: 0, tripsPerMonth: Array(12).fill(1.1) },
    { routeId: 'r2', label: 'Dar – Moshi', include: false, rateBasis: 'PER_TRIP', tonnesPerTrip: 0, ratePerTonne: 0, revenuePerTrip: 800000, loadedKm: 600, emptyKm: 0, litresPerKmLoaded: 0.333, litresPerKmEmpty: 0.25, driverPerTrip: 0, borderPerTrip: 0, loadingPerTrip: 0, tripsPerMonth: Array(12).fill(0.4) },
  ],
  fuel: { price: 3050, changes: [] },
  accounts: { REVENUE: { method: 'ROUTES', pct: 0 }, 'COST:FUEL': { method: 'ROUTES', pct: 0 } },
  manual: {}, exclusions: [],
  scenarios: { downside: { volumePct: -10, fuelPct: 10, ratePct: 0 }, upside: { volumePct: 10, fuelPct: -5, ratePct: 0 } },
};
const months = (net) => Array.from({ length: 12 }, (_, i) => ({ month: i + 1, income: 0, cost: 0, net }));
const calc = {
  rows: [{ key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', method: 'ROUTES', months: Array(12).fill(1650000), total: 19800000, note: 'Built from 1 route' }, { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', method: 'ROUTES', months: Array(12).fill(2684000), total: 32208000, note: 'Built from 1 route' }],
  diff: [{ key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', current: 0, proposed: 19800000, change: 19800000 }, { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', current: 1000, proposed: 32208000, change: 32207000 }],
  scenarios: { base: { months: months(-1034000), total: { net: -12408000 } }, downside: { months: months(-1500000), total: { net: -18000000 } }, upside: { months: months(-500000), total: { net: -6000000 } } },
  trips: Array(12).fill(1.1), warnings: [{ key: 'COST:FUEL', message: 'Fuel: routes explain only 60% of last year\'s fuel.' }],
};
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

const { default: BudgetBuilder, sameEveryMonth } = await import('./BudgetBuilder.jsx');
const budget = { id: 'b2', fiscalYear: 2027, version: 2, status: 'DRAFT', updatedAt: '2026-12-14T07:00:00.000Z' };
const accounts = [{ key: 'REVENUE', label: 'Transport revenue', type: 'INCOME' }, { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', group: 'Direct trip costs' }, { key: 'COST:WORKSHOP', label: 'Workshop & maintenance', type: 'EXPENSE', group: 'Direct trip costs' }];
const onApplied = vi.fn();
const show = () => render(<ThemeProvider theme={buildTheme('light')}><BudgetBuilder open budget={budget} accounts={accounts} onClose={vi.fn()} onApplied={onApplied} /></ThemeProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  http.get.mockResolvedValue({ data: { data: { baseline, drivers: structuredClone(drivers), savedDrivers: false } } });
  http.post.mockImplementation(async (url) => (url.endsWith('/calculate') ? { data: { data: calc } } : { data: { data: { applied: ['REVENUE'], lines: 12 } } }));
});

describe('Budget Builder', () => {
  it('fills every month with one value', () => {
    expect(sameEveryMonth('4')).toEqual(Array(12).fill(4));
  });

  it('shows the baseline with gaps, route history and one-off months to exclude', async () => {
    show();
    expect(await screen.findByText('Dar – Moshi: only 2 trips in the baseline.')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/finance/budgets/builder/start', { params: { budgetId: 'b2' } });
    expect(screen.getByText('Too few trips')).toBeInTheDocument();
    expect(screen.getByText('⚑ 9,000,000')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
  });

  it('edits drivers, recalculates, and applies only the ticked accounts', async () => {
    show();
    await screen.findByText('Dar – Moshi: only 2 trips in the baseline.');
    fireEvent.click(screen.getByRole('button', { name: 'Exclude Fuel Apr' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(screen.getByLabelText('Dar – Lusaka trips per month'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Price change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/builder/calculate', expect.anything()), { timeout: 2000 });
    const sent = http.post.mock.calls.find((c) => c[0].endsWith('/calculate'))[1];
    expect(sent.budgetId).toBe('b2');
    expect(sent.drivers.routes[0].tripsPerMonth).toEqual(Array(12).fill(10));
    expect(sent.drivers.fuel.changes).toEqual([{ fromMonth: 4, pct: 5 }]);
    expect(sent.drivers.exclusions).toEqual([{ key: 'COST:FUEL', month: 4, reason: 'One-off fuel in Apr' }]);
    expect(await screen.findByText('Fuel: routes explain only 60% of last year\'s fuel.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Apply Fuel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 account to the draft' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/b2/build', expect.objectContaining({ accounts: ['REVENUE'], baseUpdatedAt: '2026-12-14T07:00:00.000Z' })));
    expect(onApplied).toHaveBeenCalled();
  });

  it('switches an account to by-hand months', async () => {
    show();
    await screen.findByText('Dar – Moshi: only 2 trips in the baseline.');
    fireEvent.click(screen.getByRole('tab', { name: '3 · Other accounts' }));
    fireEvent.mouseDown(screen.getByLabelText('Add account'));
    fireEvent.click(screen.getByRole('option', { name: 'Cost · Workshop & maintenance' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.change(screen.getByLabelText('Workshop & maintenance Jan'), { target: { value: '500000' } });
    fireEvent.click(screen.getByRole('tab', { name: '4 · Scenarios & apply' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled(), { timeout: 2000 });
    const sent = http.post.mock.calls[0][1].drivers;
    expect(sent.accounts['COST:WORKSHOP']).toEqual({ method: 'MANUAL', pct: 0 });
    expect(sent.manual['COST:WORKSHOP'][0]).toBe('500000');
  });

  it('says so when the data cannot be read', async () => {
    http.get.mockRejectedValueOnce({ response: { data: { message: 'Choose a year' } } });
    show();
    expect(await screen.findByText('Choose a year')).toBeInTheDocument();
  });
});
