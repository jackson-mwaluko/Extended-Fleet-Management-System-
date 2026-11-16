import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const db = vi.hoisted(() => ({ rows: [], summary: {} }));
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => (url.endsWith('/active')
    ? { data: { data: db.rows, meta: { summary: db.summary } } }
    : { data: { data: { overall: { trips: 4, onTime: 3, overstay: 1, onTimePct: 75 }, mostDelayedRoutes: [{ id: 'r1', name: 'DAR → NDOLA', trips: 4, overstay: 1, onTimePct: 75 }], bestRoutes: [], riskDrivers: [] } } })),
  post: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: TripOverstay, daysUsed } = await import('./TripOverstay.jsx');

const trip = (n, status, over = {}) => ({
  id: `t${n}`, number: `TRP-00${n}`, status: 'IN_TRANSIT', routeName: 'DAR → NDOLA', vehicle: { registrationNumber: `T10${n}AAA` }, driver: { displayName: `Driver ${n}` },
  overstay: { configured: true, status, overstayDays: 10, daysElapsed: status === 'OVERSTAY' ? 12 : 9, daysOverstay: 2, daysRemaining: 1, ...over },
});
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><TripOverstay /></MemoryRouter></ThemeProvider>);

describe('trip overstay', () => {
  it('measures the days used against the limit', () => {
    expect(daysUsed({ overstayDays: 10, daysElapsed: 5 })).toBe(50);
    expect(daysUsed({ overstayDays: 10, daysElapsed: 14 })).toBe(100);
    expect(daysUsed({})).toBe(0);
  });

  it('lists the trips with the days they have used, narrows by a figure, and reviews an explanation', async () => {
    db.rows = [trip(1, 'OVERSTAY', { explanation: 'Border queue', reason: 'BORDER_DELAY', reviewStatus: 'PENDING_REVIEW' }), trip(2, 'WARNING'), trip(3, 'ON_TRACK', { daysElapsed: 2 })];
    db.summary = { OVERSTAY: 1, WARNING: 1, ON_TRACK: 1 };
    show();
    expect(await screen.findByText('T101AAA')).toBeInTheDocument();
    expect(screen.getByText('12 of 10 days')).toBeInTheDocument();
    expect(screen.getByText('2 need a look')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Awaiting review/ }));
    expect(screen.queryByText('T102AAA')).not.toBeInTheDocument();
    const row = screen.getByText('T101AAA').closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t1/overstay-review', { action: 'ACCEPT', note: undefined }, expect.anything()));
  });

  it('says all clear and points to the routes when nothing is tracked, and shows performance', async () => {
    db.rows = []; db.summary = {};
    show();
    expect(await screen.findByText('No active trips with an overstay rule')).toBeInTheDocument();
    expect(screen.getByText('All clear')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set days on a route' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
    expect(screen.getByText('Most delayed routes')).toBeInTheDocument();
    expect(screen.getByText('Trips measured')).toBeInTheDocument();
  });
});
