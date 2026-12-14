import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const vehicle = { id: 'v1', registrationNumber: 'T101EPN', make: 'HOWO', model: 'T7H 430', year: 2023, status: 'AVAILABLE', currentOdometer: 128540, ownerName: 'SSN LIMITED' };
const store = vi.hoisted(() => ({ data: {} }));
const http = vi.hoisted(() => ({ get: vi.fn(async (url) => ({ data: { data: url.startsWith('/preferences') ? { hidden: [] } : store.data[url] ?? [] } })), post: vi.fn(), put: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: VehicleDetail } = await import('./VehicleDetail.jsx');

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }
const show = (at = '/fleet/vehicles/v1') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/fleet/vehicles/:id" element={<><VehicleDetail /><Where /></>} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>,
);
const ops = (over = {}) => ({
  driver: { displayName: 'SIJA HASHIM ABDALLAH' }, trailer: { registrationNumber: 'T795EPU' },
  coordinator: { operational: { firstName: 'SCOTT', lastName: 'SCOTT' } }, readiness: { blockers: [] }, activeTrip: null,
  compliance: { vehicle: { items: [] } }, history: { trips: [] }, ...over,
});

describe("a truck's page", () => {
  it('heads the page with the truck, its status, readiness and who runs it', async () => {
    store.data = {
      '/fleet/vehicles/v1/maintenance-history': { vehicle, summary: {}, plans: [], duePlans: [], jobs: [], timeline: [] },
      '/fleet/vehicles/v1/360': ops(),
      '/fleet/vehicles/v1': { sheqHolds: [] },
    };
    show();
    expect(await screen.findByRole('heading', { name: 'T101EPN' })).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(await screen.findByText('Ready for a trip')).toBeInTheDocument();
    for (const text of ['SIJA HASHIM ABDALLAH', 'T795EPU', 'SCOTT SCOTT', '128,540 km']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByAltText('Truck T101EPN')).toHaveAttribute('src', '/images/fleet-truck-tractor.webp');
  });

  it('says what is missing, and how much needs fixing', async () => {
    store.data = {
      '/fleet/vehicles/v1/maintenance-history': { vehicle, summary: {}, plans: [], duePlans: [], jobs: [], timeline: [] },
      '/fleet/vehicles/v1/360': ops({ driver: null, trailer: null, coordinator: null, readiness: { blockers: [{ code: 'NO_DRIVER', title: 'No driver' }, { code: 'NO_TRAILER', title: 'No trailer' }] } }),
      '/fleet/vehicles/v1': { sheqHolds: [] },
    };
    show();
    expect(await screen.findByText('Not ready · 2 to fix')).toBeInTheDocument();
    expect(screen.getByText('Not hooked')).toBeInTheDocument();
    expect(screen.getAllByText('Not assigned')).toHaveLength(2);
  });

  it('switches tabs from the header, keeping the tab in the address', async () => {
    store.data = {
      '/fleet/vehicles/v1/maintenance-history': { vehicle, summary: {}, plans: [], duePlans: [], jobs: [], timeline: [] },
      '/fleet/vehicles/v1/360': ops(),
      '/fleet/vehicles/v1': { sheqHolds: [] },
    };
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Maintenance/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/fleet/vehicles/v1?tab=maintenance');
  });

  it("opens an old ?tab=overview link on Assignments, where the hook-up now lives", async () => {
    store.data = {
      '/fleet/vehicles/v1/maintenance-history': { vehicle, summary: {}, plans: [], duePlans: [], jobs: [], timeline: [] },
      '/fleet/vehicles/v1/360': ops(),
      '/fleet/vehicles/v1': { sheqHolds: [] },
    };
    show('/fleet/vehicles/v1?tab=overview');
    expect(await screen.findByRole('button', { name: /Assignments/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Vehicle identity and ownership')).toBeInTheDocument();
  });

  it('opens the truck QR label in a window, without leaving the page', async () => {
    store.data = {
      '/fleet/vehicles/v1/maintenance-history': { vehicle, summary: {}, plans: [], duePlans: [], jobs: [], timeline: [] },
      '/fleet/vehicles/v1/360': ops(),
      '/fleet/vehicles/v1': { sheqHolds: [] },
      '/fleet/qr/vehicle/v1': { token: 'tok1', url: 'https://fleet.example/q/tok1' },
    };
    show();
    await screen.findByRole('heading', { name: 'T101EPN' });
    fireEvent.click(screen.getByRole('button', { name: 'QR Code' }));
    await waitFor(() => expect(http.get).toHaveBeenCalledWith('/fleet/qr/vehicle/v1'));
    expect(screen.getByTestId('where')).toHaveTextContent('/fleet/vehicles/v1');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
