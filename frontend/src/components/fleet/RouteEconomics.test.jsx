import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const economics = {
  currency: 'TZS', distanceKm: 1000, costPerKm: 1350, fuelCostPerKm: 1120, revenuePerKm: 2500, contribution: 1150000, marginPct: 46, breakEvenIncome: 1350000,
  fuel: { litres: 350, cost: 1120000, litresSource: 'distance × consumption', litresPer100Km: 35, consumptionSource: 'fleet history, 12 trips', pricePerLitre: 3200, priceSource: 'average paid, last 30 days' },
  driver: [{ label: 'Driver mileage 200/km', value: 200000 }],
  charges: [{ code: 'TOLL_GATE', label: 'Kibaha toll gate', basis: 'PER_TRIP', value: 20000 }, { code: 'WEIGHBRIDGE', label: 'Vigwaza weighbridge', basis: 'PER_TRIP', value: 10000 }],
  costs: { fuel: 1120000, driver: 200000, charges: 30000, total: 1350000 },
  income: { expected: 2500000, low: 2300000, high: 2750000, source: 'median of 3 client rate(s)' },
  history: null, warnings: [],
};
const recommend = {
  recommended: { routeId: 'r2', name: 'DAR → NDOLA via Kasumulu', reasons: ['Highest expected contribution per trip (modelled)', '300,000 more per trip than DAR → NDOLA via Tunduma'] },
  paths: [
    { routeId: 'r2', name: 'DAR → NDOLA via Kasumulu', borders: [{}], score: { basis: 'MODEL', contribution: 1400000, days: 4 }, economics: { ...economics, distanceKm: 1900 } },
    { routeId: 'r1', name: 'DAR → NDOLA via Tunduma', borders: [{}], score: { basis: 'ACTUAL', contribution: 1100000, days: 5 }, economics: { ...economics, history: { trips: 6 } } },
  ],
};
vi.mock('../../api/client.js', () => ({ api: { post: vi.fn(async (url) => ({ data: { data: url.endsWith('/recommend') ? recommend : economics } })) } }));

const { EconomicsPanel, PathRecommendation, economicsInput } = await import('./RouteEconomics.jsx');
const show = (el) => render(<ThemeProvider theme={buildTheme('light')}>{el}</ThemeProvider>);
const form = { origin: 'Dar es Salaam', destination: 'Ndola', distanceKm: '1000', charges: [{ code: 'TOLL_GATE', label: 'Kibaha', amount: '20000', basis: 'PER_TRIP' }, { code: 'TOLL', amount: '' }], borders: [] };

describe('route form economics', () => {
  it('sends only charges with an amount', () => {
    expect(economicsInput(form).charges).toEqual([expect.objectContaining({ code: 'TOLL_GATE', amount: 20000 })]);
  });

  it('shows fuel, each charge, predicted income and contribution', async () => {
    show(<EconomicsPanel form={form} />);
    await waitFor(() => expect(screen.getByText('Kibaha toll gate')).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText('Vigwaza weighbridge')).toBeInTheDocument();
    expect(screen.getByText('Fuel 350 L')).toBeInTheDocument();
    expect(screen.getAllByText('1.35M')).toHaveLength(2); // total expenses = break-even income
    expect(screen.getByText('1.15M')).toBeInTheDocument(); // contribution
  });

  it('recommends the most profitable path between the two places', async () => {
    show(<PathRecommendation form={form} />);
    await waitFor(() => expect(screen.getByText('Recommended: DAR → NDOLA via Kasumulu')).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText(/300,000 more per trip/)).toBeInTheDocument();
    expect(screen.getByText('6 trips')).toBeInTheDocument();
  });
});
