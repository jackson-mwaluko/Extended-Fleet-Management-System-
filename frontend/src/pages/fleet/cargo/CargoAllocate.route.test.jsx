import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../../theme/theme.js';

const routes = [{ id: 'r1', name: 'DAR - LUSAKA', origin: 'DAR ES SALAAM', destination: 'LUSAKA', originLocationId: 'l1', destinationLocationId: 'l2', distanceKm: 1900, overstayDays: 10, isCrossBorder: true, refuelPoints: [{}, {}], restStops: [{}] }];
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => ({ data: { data: url === '/fleet/routes' ? undefined : { trucks: [], trailers: [], drivers: [] } } })),
  post: vi.fn(),
}));
vi.mock('../../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }) }));
vi.mock('../../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('./useCargoMasters.js', () => ({
  useCargoMasters: () => ({ clients: [], cargoTypes: [], rates: [], loading: false, reload: vi.fn(),
    locations: [{ id: 'l1', name: 'DAR ES SALAAM', type: 'BOTH' }, { id: 'l2', name: 'LUSAKA', type: 'BOTH' }] }),
}));
vi.mock('./_shared.js', async (orig) => ({ ...(await orig()), requireCompanyId: () => 'c1' }));
http.get.mockImplementation(async (url) => (url === '/fleet/routes' ? { data: { data: routes } } : { data: { data: { trucks: [], trailers: [], drivers: [] } } }));
const { default: CargoAllocate } = await import('./CargoAllocate.jsx');

describe('picking a route for a shipment', () => {
  it("fills the loading point and destination from the route, and says what the trip takes from it", async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><CargoAllocate embedded /></MemoryRouter></ThemeProvider>);
    await waitFor(() => expect(http.get).toHaveBeenCalledWith('/fleet/routes', expect.anything()));
    const input = screen.getByLabelText('Route');
    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByText('DAR - LUSAKA'));
    await waitFor(() => expect(screen.getByLabelText(/Loading point/)).toHaveValue('DAR ES SALAAM'));
    expect(screen.getByLabelText(/Destination/)).toHaveValue('LUSAKA');
    expect(screen.getByText(/From the route: 1,900 km · 2 refuel stops · 1 rest stop · overstay after 10 days · cross-border/)).toBeInTheDocument();
  });
});
