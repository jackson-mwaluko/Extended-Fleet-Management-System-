import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import TripsBoard, { filterTrips, tripFigures, tripGroup, tripProgress, tripStage, tripTrend } from './TripsBoard.jsx';
import { avatarOf, clientStats } from './ClientsBoard.jsx';

const day = (d) => new Date(Date.now() - d * 864e5).toISOString();
const trip = (n, status, over = {}) => ({
  id: `t${n}`, number: `TRP-00${n}`, status, clientId: n % 2 ? 'c1' : 'c2', clientName: n % 2 ? 'NMB CEMENT LTD' : 'TANGA FERTILIZER',
  loadingPoint: 'Dar es Salaam', offloadingPoint: n % 2 ? 'Tunduma' : 'Arusha', cargoDescription: 'Cement', cargoWeight: 28000,
  truckNumber: `T${100 + n}EPN`, vehicleId: `v${n}`, createdAt: day(n % 7), ...over,
});
const trips = [trip(1, 'IN_TRANSIT'), trip(2, 'LOADING'), trip(3, 'DRAFT'), trip(4, 'COMPLETED'), trip(5, 'DELAYED'), trip(6, 'CANCELLED'), trip(7, 'OFFLOADING')];

describe('trips grouped and staged', () => {
  it('puts every status in a group and a stage', () => {
    expect(['DRAFT', 'LOADING', 'IN_TRANSIT', 'DELAYED', 'COMPLETED', 'CANCELLED'].map(tripGroup)).toEqual(['PLANNED', 'ACTIVE', 'ACTIVE', 'DELAYED', 'COMPLETED', 'CANCELLED']);
    expect(['DRAFT', 'LOADING', 'IN_TRANSIT', 'OFFLOADING', 'COMPLETED'].map(tripStage)).toEqual([0, 1, 2, 3, 4]);
    expect(tripProgress('IN_TRANSIT')).toBe(50);
    expect(tripProgress('CANCELLED')).toBe(0);
  });

  it('counts the figures, and this week against last week', () => {
    const now = Date.now();
    const f = tripFigures([...trips, trip(9, 'DRAFT', { createdAt: new Date(now - 10 * 864e5).toISOString() })], now);
    expect(f).toMatchObject({ total: 8, active: 3, completed: 1, delayed: 1, planned: 2, cancelled: 1 });
    expect(f.weekChange).toBe(600);
  });

  it('counts trips started per day', () => {
    const now = new Date(2026, 10, 13, 12);
    expect(tripTrend([{ createdAt: new Date(2026, 10, 13, 8).toISOString() }, { actualDeparture: new Date(2026, 10, 7, 9).toISOString(), createdAt: new Date(2026, 10, 1).toISOString() }], 7, now).map((b) => b.count)).toEqual([1, 0, 0, 0, 0, 0, 1]);
  });

  it('filters by tab, client, route and search', () => {
    expect(filterTrips(trips, { tab: 'ACTIVE' }).map((t) => t.id)).toEqual(['t1', 't2', 't7']);
    expect(filterTrips(trips, { client: 'TANGA FERTILIZER' }).map((t) => t.id)).toEqual(['t2', 't4', 't6']);
    expect(filterTrips(trips, { route: 'Dar es Salaam → Tunduma', tab: 'DELAYED' }).map((t) => t.id)).toEqual(['t5']);
    expect(filterTrips(trips, { search: 't103' }).map((t) => t.id)).toEqual(['t3']);
  });
});

describe('the trips board', () => {
  const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><TripsBoard trips={trips} onOpen={vi.fn()} onNew={vi.fn()} onUpdates={vi.fn()} {...props} /></ThemeProvider>);

  it('shows the figures, the trips and the first trip in the side panel', () => {
    show();
    for (const text of ['Total Trips', 'Trips by Status', 'Manage Fleet Trips', 'All Trips (7)', 'Trip Overview', 'Trip Progress', 'Assigned Truck']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByText('Showing 1 – 7 of 7 trips')).toBeInTheDocument();
  });

  it('shows the trip picked in the side panel, and opens it', () => {
    const onOpen = vi.fn();
    show({ onOpen });
    fireEvent.click(screen.getAllByText('TRP-005')[0]);
    expect(screen.getAllByText('TRP-005').length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: /Open Trip/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 't5' }));
  });

  it('opens on a client asked for in the address', () => {
    show({ initialClient: 'NMB CEMENT LTD' });
    expect(screen.getByText('Showing 1 – 4 of 4 trips')).toBeInTheDocument();
  });

  it('invites the first trip when there are none', () => {
    const onNew = vi.fn();
    show({ trips: [], onNew });
    fireEvent.click(screen.getByRole('button', { name: /Create the first trip/ }));
    expect(onNew).toHaveBeenCalled();
    expect(within(screen.getByText('Pick a trip to see it here.').closest('div')).getByText('Pick a trip to see it here.')).toBeInTheDocument();
  });
});

describe('clients counted', () => {
  it("counts each client's trips and says how recently they used the fleet", () => {
    const rows = clientStats([{ id: 'c1', name: 'NMB CEMENT LTD' }, { id: 'c2', name: 'TANGA FERTILIZER' }, { id: 'c3', name: 'NEW CO' }, { id: 'c4', name: 'OLD CO', isActive: false }],
      [...trips, trip(8, 'COMPLETED', { clientId: 'c2', createdAt: day(1) })]);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.c1).toMatchObject({ total: 4, active: 3, completed: 0, standing: 'ACTIVE' });
    expect(by.c2).toMatchObject({ total: 4, active: 1, completed: 2 });
    expect(by.c3.standing).toBe('NEW');
    expect(by.c4.standing).toBe('INACTIVE');
    const old = clientStats([{ id: 'c1', name: 'X' }], [trip(1, 'COMPLETED', { createdAt: day(60) })]);
    expect(old[0].standing).toBe('DORMANT');
  });

  it('gives each client the same initials and colour every time', () => {
    expect(avatarOf('NMB Cement Ltd').initials).toBe('NC');
    expect(avatarOf('TWIGA').initials).toBe('TW');
    expect(avatarOf('TWIGA').color).toBe(avatarOf('TWIGA').color);
  });
});
