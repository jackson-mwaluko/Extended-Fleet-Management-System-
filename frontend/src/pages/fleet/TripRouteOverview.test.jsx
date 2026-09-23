import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TripRouteOverview from './TripRouteOverview.jsx';

const trip = { id: 't1', tripKind: 'DISPATCH', number: 'TRIP-1', truck: 'T123ABC', client: 'Client A', driver: 'Driver A',
  status: 'LOADED', fuelAllocationLitres: 200, fuelFilledLitres: 80, createdAt: '2026-09-20',
  fuelPoints: [{ id: 'tp1', locationName: 'Truck station', expectedLitres: 100 }],
  fuelTransactions: [{ id: 'ft1', stationName: 'Actual station', litres: 80, filledAt: '2026-09-21' }] };
const route = { id: 'r1', routeId: 'r1', name: 'Dar to Kabwe', origin: 'DAR', destination: 'KABWE', configured: true,
  truckCount: 1, tripCount: 1, activeTruckCount: 1, clientCount: 1, fuelAllocatedLitres: 200, fuelFilledLitres: 80,
  missingFuelAllocations: 0, distanceKm: 1200, createdAt: '2026-09-01', createdAtLabel: 'Route created',
  trips: [trip], clients: [{ name: 'Client A', truckCount: 1, tripCount: 1, fuelAllocatedLitres: 200, trucks: ['T123ABC'] }],
  refuelPoints: [{ id: 'rp1', sequence: 1, locationName: 'Route station', expectedLitres: 200, distanceFromOriginKm: 100 }],
  restStops: [{ locationName: 'Approved overnight yard', type: 'OVERNIGHT', dayNumber: 1, notes: 'Check in at gate' }] };
const data = { routes: [route], summary: { ...route, routeCount: 1, totalRouteDistanceKm: 1200, missingDistances: 0 } };
describe('route overview drill-down', () => {
  it('opens the trucks and clients belonging to the route, then the selected trip', () => {
    const open = vi.fn();
    render(<MemoryRouter><TripRouteOverview data={data} onOpenTrip={open} /></MemoryRouter>);
    fireEvent.click(screen.getByText('Dar to Kabwe'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('T123ABC')).toBeInTheDocument();
    fireEvent.click(dialog.getByText('T123ABC'));
    expect(open).toHaveBeenCalledWith('t1', 'DISPATCH');
    fireEvent.click(dialog.getByRole('tab', { name: 'Clients (1)' }));
    expect(dialog.getByText('Client A')).toBeInTheDocument();
  });
  it('shows route stops, truck plans and actual refuelling distinctly', () => {
    render(<MemoryRouter><TripRouteOverview data={data} onOpenTrip={vi.fn()} canManageRoutes /></MemoryRouter>);
    fireEvent.click(screen.getByText('Dar to Kabwe'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('tab', { name: 'Fuel & rest stops' }));
    expect(dialog.getByText('1. Route station')).toBeInTheDocument();
    expect(dialog.getByText('Approved overnight yard')).toBeInTheDocument();
    expect(dialog.getByText('Check in at gate')).toBeInTheDocument();
    expect(dialog.getByText(/Planned: Truck station/)).toBeInTheDocument();
    expect(dialog.getByText(/Refuelled: Actual station/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Configure routes & stops' })).toHaveAttribute('href', '/fleet/routes?edit=r1');
  });
  it('does not invent stops for a recorded route', () => {
    render(<MemoryRouter><TripRouteOverview data={{ ...data, routes: [{ ...route, configured: false, restStops: [], refuelPoints: [] }] }} onOpenTrip={vi.fn()} /></MemoryRouter>);
    fireEvent.click(screen.getByText('Dar to Kabwe'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('tab', { name: 'Fuel & rest stops' }));
    expect(dialog.getByText('No approved rest or parking stops configured for this route.')).toBeInTheDocument();
    expect(dialog.queryByRole('link', { name: 'Configure routes & stops' })).not.toBeInTheDocument();
  });
});
