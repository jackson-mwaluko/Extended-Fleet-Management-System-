import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const get = vi.fn();
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => get(...a) } }));
const { default: TripProfitCard } = await import('./TripProfitCard.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><TripProfitCard tripId="t1" /></ThemeProvider>);

describe("a trip's profit", () => {
  it('shows revenue, costs, profit against the plan, and why it is provisional', async () => {
    get.mockResolvedValue({ data: { data: {
      currency: 'USD', revenue: 2100, revenueSource: 'RATE', totalCost: 1300, contribution: 800, marginPct: 38.1, pendingAmount: 50,
      baseline: { revenue: 1800, totalCost: 1200, contribution: 600 }, vsBaseline: { revenue: 300, totalCost: 100, contribution: 200 },
      provisional: true, provisionalReasons: ['Revenue is estimated: the trip is not invoiced yet', 'Finance has not closed the trip'],
    } } });
    show();
    expect(await screen.findByText('USD 800')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/fleet/trips/t1/profit', { _silent: true });
    expect(screen.getByText('USD 2,100')).toBeInTheDocument();
    expect(screen.getByText(/from the rate, not invoiced yet/)).toBeInTheDocument();
    expect(screen.getByText('38.1% margin · +200 vs plan')).toBeInTheDocument();
    expect(screen.getByText(/USD 50 still waiting for approval/)).toBeInTheDocument();
    expect(screen.getByText(/Plan when the truck left: revenue USD 1,800/)).toBeInTheDocument();
    expect(screen.getByText('Provisional')).toBeInTheDocument();
    expect(screen.getByText(/Finance has not closed the trip/)).toBeInTheDocument();
  });

  it('shows nothing when the viewer may not see it', async () => {
    get.mockRejectedValue({ response: { status: 403 } });
    const { container } = show();
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
