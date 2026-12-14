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

describe('Budget Builder · Ask AI', () => {
  const op = (o) => ({ routeId: '', account: '', fromMonth: 0, toMonth: 0, pct: 0, value: 0, target: 'NONE', reason: '', ...o });
  const fuelOp = op({ type: 'FUEL_PRICE_CHANGE', fromMonth: 4, pct: 8, reason: 'Finance request' });
  const volOp = op({ type: 'ROUTE_VOLUME', fromMonth: 5, toMonth: 5, pct: -10 });
  const nextDrivers = { ...structuredClone(drivers), fuel: { price: 3050, changes: [{ fromMonth: 4, pct: 8 }] } };
  const preview = (accountsChanged) => ({
    drivers: nextDrivers,
    accounts: accountsChanged,
    scenarios: { base: { before: { net: -100 }, after: { net: -200 } }, downside: { before: { net: -300 }, after: { net: -400 } }, upside: { before: { net: 0 }, after: { net: -50 } } },
  });
  const proposal = {
    summary: 'Diesel +8% from April and May trips -10%.',
    questions: ['What rate should Dar – Moshi use?'],
    varianceNotes: [{ account: 'COST:FUEL', label: 'Fuel', note: 'Higher diesel price from April.' }],
    assumptionsNote: 'Diesel up 8% from April (Finance request).',
    results: [
      { index: 0, op: fuelOp, ok: true, description: 'Fuel price +8% from Apr' },
      { index: 1, op: volOp, ok: true, description: 'Trips -10% in May on every included route' },
      { index: 2, op: op({ type: 'ACCOUNT_CHANGE', account: 'REVENUE', pct: 5 }), ok: false, error: 'Transport revenue is built from routes: change the route drivers instead' },
    ],
    ...preview([{ key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', beforeTotal: 1000, afterTotal: 1080, change: 80 }]),
  };

  it('hides Ask AI when the backend has no key', async () => {
    show();
    await screen.findByText('Dar – Moshi: only 2 trips in the baseline.');
    expect(screen.queryByRole('button', { name: 'Ask AI' })).not.toBeInTheDocument();
  });

  it('proposes, lets the user untick a change, and adds the rest to the builder', async () => {
    http.get.mockResolvedValue({ data: { data: { baseline, drivers: structuredClone(drivers), savedDrivers: false, aiEnabled: true } } });
    http.post.mockImplementation(async (url, body) => {
      if (url.endsWith('/ai/propose')) return { data: { data: proposal } };
      if (url.endsWith('/ai/preview')) return { data: { data: preview(body.operations.length ? [{ key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', beforeTotal: 1000, afterTotal: 1080, change: 80 }] : []) } };
      if (url.endsWith('/calculate')) return { data: { data: calc } };
      return { data: { data: { applied: ['REVENUE'], lines: 12 } } };
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    fireEvent.change(await screen.findByLabelText('Request'), { target: { value: 'Diesel up 8% from April, reduce May volumes by 10%' } });
    fireEvent.click(screen.getByRole('button', { name: 'Propose' }));

    expect(await screen.findByText('Fuel price +8% from Apr')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/finance/budgets/builder/ai/propose', expect.objectContaining({ budgetId: 'b2', request: 'Diesel up 8% from April, reduce May volumes by 10%' }));
    expect(screen.getByText('• What rate should Dar – Moshi use?')).toBeInTheDocument();
    expect(screen.getByText(/Not used: Transport revenue is built from routes/)).toBeInTheDocument();
    expect(screen.getByText('Higher diesel price from April.', { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText('Assumptions note')).toHaveValue('Diesel up 8% from April (Finance request).');

    fireEvent.click(screen.getByLabelText('Use: Trips -10% in May on every included route'));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/builder/ai/preview', expect.objectContaining({ operations: [fuelOp] })));
    const useBtn = await screen.findByRole('button', { name: 'Use 1 change' });
    await waitFor(() => expect(useBtn).toBeEnabled());
    fireEvent.click(useBtn);

    expect(toast.toast.success).toHaveBeenCalledWith('Added 1 change to the builder: check them, then apply');
    expect(await screen.findByText(/Note for the draft's assumptions: Diesel up 8% from April/)).toBeInTheDocument();
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/builder/calculate', expect.objectContaining({ drivers: expect.objectContaining({ fuel: { price: 3050, changes: [{ fromMonth: 4, pct: 8 }] }, notes: 'Diesel up 8% from April (Finance request).' }) })));
  });

  it('shows the server message when AI is not available', async () => {
    http.get.mockResolvedValue({ data: { data: { baseline, drivers: structuredClone(drivers), savedDrivers: false, aiEnabled: true } } });
    http.post.mockImplementation(async (url) => {
      if (url.endsWith('/ai/propose')) throw Object.assign(new Error('x'), { response: { data: { message: 'The AI service is busy: try again in a minute' } } });
      return { data: { data: calc } };
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask AI' }));
    fireEvent.click(await screen.findByText('What inputs are missing or weak?'));
    expect(await screen.findByText('The AI service is busy: try again in a minute')).toBeInTheDocument();
  });
});
