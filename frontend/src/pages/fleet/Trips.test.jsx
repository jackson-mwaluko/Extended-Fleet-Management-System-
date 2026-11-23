import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const trips = [
  { id: 't1', number: 'TRP-004892', status: 'IN_TRANSIT', clientName: 'NMB CEMENT LTD', clientId: 'c1', loadingPoint: 'Dar es Salaam', offloadingPoint: 'Tunduma', cargoDescription: 'Cement', cargoWeight: 28000, truckNumber: 'T101EPN', vehicleId: 'v1', createdAt: new Date().toISOString() },
  { id: 't2', number: 'TRP-004893', status: 'COMPLETED', clientName: 'TWIGA CEMENT', clientId: 'c2', loadingPoint: 'Tanga', offloadingPoint: 'Arusha', truckNumber: 'T224DWR', vehicleId: 'v2', createdAt: new Date().toISOString() },
];
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => ({ data: { data: url === '/fleet/trips' ? globalThis.__trips : url === '/fleet/cargo/shipments' ? globalThis.__ships : url === '/fleet/trips/route-overview' ? { summary: { tripCount: 0 }, routes: [] } : [] } })),
  post: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true, canAny: () => true }) }));
globalThis.__trips = trips;
globalThis.__ships = [{ id: 's1', shipmentNumber: 'SHP-000777', status: 'ALLOCATED', clientName: 'TWIGA CEMENT', loadingPoint: 'Tanga', offloadingPoint: 'Kitwe', loadingLocationId: 'l1', destinationLocationId: 'l2', cargoTypeId: 'c1', truckNumber: 'T555CCC', allocationDate: new Date().toISOString(), loadingRecords: [], durations: {} }];
const { default: Trips } = await import('./Trips.jsx');

describe('the trips page', () => {
  it('lists every trip with its figures, and opens on a client asked for in the address', { timeout: 15000 }, async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={['/fleet/trips?client=TWIGA%20CEMENT']}><Trips /></MemoryRouter></ThemeProvider>);
    // The page now also carries the New trip panel and the shipment panel: allow it time to load.
    expect(await screen.findByRole('heading', { name: 'Trips' }, { timeout: 5000 })).toBeInTheDocument();
    // Dispatch trips and cargo shipments on one board.
    await waitFor(() => expect(screen.getByText('All Trips (3)')).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText('Showing 1 – 2 of 2 trips')).toBeInTheDocument();
    expect(screen.getAllByText('TRP-004893').length).toBeGreaterThan(0);
    expect(screen.getAllByText('SHP-000777').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Record loading' })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/trips', expect.objectContaining({ params: { kind: 'DISPATCH' } }));
    expect(screen.getByRole('button', { name: /^New Trip$/ })).toBeInTheDocument();
  });
});
