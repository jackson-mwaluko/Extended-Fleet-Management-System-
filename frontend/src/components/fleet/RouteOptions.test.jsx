import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
const ai = vi.hoisted(() => ({ askAi: vi.fn() }));
vi.mock('../ai/AiAssistant.jsx', () => ai);

const { default: RouteOptions, versusRecommended } = await import('./RouteOptions.jsx');

const path = (routeId, name, total, fuel, litres, contribution, days, extra = {}) => ({
  routeId, name, borders: [], refuelStops: 1,
  score: { contribution, basis: 'MODEL', perDay: Math.round(contribution / days), days },
  economics: { distanceKm: routeId === 'a' ? 240 : 180, costs: { fuel, total }, fuel: { litres, pricePerLitre: fuel / litres }, income: { source: "this client's rate" }, warnings: [], ...extra },
});
const result = {
  paths: [path('a', 'Lower-price station', 170000, 160000, 80, 430000, 0.25), path('b', 'Higher-price station', 250000, 240000, 60, 350000, 1 / 6, { warnings: ['No fuel price for Kibaha: priced at the average instead'] })],
  recommended: { routeId: 'a', name: 'Lower-price station', reasons: ['Highest expected contribution per trip (modelled)'] },
  cheapest: { routeId: 'a', name: 'Lower-price station', cost: 170000 },
  fastest: { routeId: 'b', name: 'Higher-price station', days: 0.17 },
  incomeHidden: false,
};
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><RouteOptions origin="Dar es Salaam" destination="Morogoro" companyId="co" clientId="c1" clientName="Acme" onPick={vi.fn()} {...props} /></ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); http.post.mockResolvedValue({ data: { data: result } }); });

describe('Route options', () => {
  it('works out each option against the recommended one', () => {
    expect(versusRecommended(result.paths, 'a')).toEqual({ b: { cost: 80000, hours: -2, contribution: -80000 } });
  });

  it("compares the routes on this client's rate and marks recommended, lowest cost and earliest arrival", async () => {
    show();
    expect(await screen.findByText('Lower-price station')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/fleet/routes/recommend', { origin: 'Dar es Salaam', destination: 'Morogoro', companyId: 'co', clientId: 'c1' }, { _silent: true });
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText('Lowest cost')).toBeInTheDocument();
    expect(screen.getByText('Earliest arrival')).toBeInTheDocument();
    expect(screen.getByText('vs recommended: +80K cost −2 h −80K contribution')).toBeInTheDocument();
    expect(screen.getByText('430K / trip')).toBeInTheDocument();
    expect(screen.getByText('No fuel price for Kibaha: priced at the average instead')).toBeInTheDocument();
    expect(screen.getByText(/income from this client's rate/)).toBeInTheDocument();
  });

  it('lets dispatch pick a route and asks the AI to explain', async () => {
    const onPick = vi.fn();
    show({ onPick, selectedRouteId: 'a' });
    await screen.findByText('Lower-price station');
    expect(screen.getByRole('button', { name: 'Selected' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use this route' }));
    expect(onPick).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByRole('button', { name: 'Explain with AI' }));
    expect(ai.askAi).toHaveBeenCalledWith(expect.stringMatching(/^Compare the saved routes from Dar es Salaam to Morogoro for a shipment for Acme\./));
  });

  it('hides income for roles that only see costs, and says when there is no saved route', async () => {
    http.post.mockResolvedValueOnce({ data: { data: { ...result, incomeHidden: true } } });
    const { unmount } = show();
    await screen.findByText('Lower-price station');
    expect(screen.queryByText('430K / trip')).not.toBeInTheDocument();
    unmount();
    http.post.mockResolvedValueOnce({ data: { data: { paths: [], recommended: null } } });
    show();
    await waitFor(() => expect(screen.getByText(/No saved route between these places yet/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Explain with AI' })).not.toBeInTheDocument();
  });
});
