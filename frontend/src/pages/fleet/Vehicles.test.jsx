import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const truck = (n, over = {}) => ({
  id: `v${n}`, registrationNumber: `T${n}EPN`, make: n % 2 ? 'HOWO' : null, model: n % 2 ? '430' : null, status: 'AVAILABLE',
  hookedTrailer: { registrationNumber: `T${n}TRL` }, assignedDriver: { name: `DRIVER ${n}`, employeeNo: `DRV-${n}` },
  ownerName: 'SSN LIMITED', ownershipType: 'OWNED', assignedCoordinatorId: `tc${n % 3}`, coordinator: { name: ['SCOTT SCOTT', 'EDWIN ROMAN', 'JARED JOSEPH'][n % 3] },
  currentOdometer: 128540, ...over,
});
const fleet = vi.hoisted(() => ({ rows: [], meta: { isTransportCoordinator: false, groups: [] }, status: null }));
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => {
    if (url === '/fleet/vehicles') return { data: { data: fleet.rows, meta: fleet.meta } };
    if (url === '/fleet/status') return { data: { data: fleet.status } };
    if (url.startsWith('/preferences')) return { data: { data: { hidden: [] } } };
    return { data: { data: [] } };
  }),
  post: vi.fn(async () => ({ data: {} })), put: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => 'ALL' }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: Vehicles } = await import('./Vehicles.jsx');

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div>; }
const show = () => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/fleet/vehicles']}>
      <Routes>
        <Route path="/fleet/vehicles" element={<Vehicles />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

describe('the trucks page', () => {
  it('shows the figures, the insights and every truck with its trailer, driver and TC', async () => {
    fleet.rows = [truck(1), truck(2, { status: 'UNDER_MAINTENANCE', hookedTrailer: null }), truck(3, { status: 'IN_TRANSIT', assignedCoordinatorId: null, coordinator: null })];
    fleet.meta = { isTransportCoordinator: false, groups: [] };
    show();
    expect(await screen.findByText('T1EPN')).toBeInTheDocument();
    for (const text of ['Registered trucks', 'Fleet Status', 'Hook-up & Assignment', 'Trucks by TC', 'All Trucks (3)']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getAllByText('HOWO · 430')).toHaveLength(2);
    expect(screen.getByText('—', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('T1TRL')).toBeInTheDocument();
    expect(screen.getAllByText('Not hooked').length).toBeGreaterThan(0);
    expect(screen.getByText('DRIVER 1')).toBeInTheDocument();
    expect(screen.getAllByText('No TC').length).toBeGreaterThan(0);
    expect(screen.getByText('Showing 1 – 3 of 3 trucks')).toBeInTheDocument();
  });

  it('narrows to a quick tab from its figure card, and back', async () => {
    fleet.rows = [truck(1), truck(2, { status: 'UNDER_MAINTENANCE' }), truck(3)];
    show();
    await screen.findByText('T1EPN');
    fireEvent.click(screen.getByRole('button', { name: /^Need attention \d/ }));
    expect(screen.getByText('Showing 1 – 1 of 1 trucks')).toBeInTheDocument();
    expect(screen.queryByText('T1EPN')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^All Trucks/ }));
    expect(screen.getByText('T1EPN')).toBeInTheDocument();
  });

  it('opens a truck, and keeps every action in its menu', async () => {
    fleet.rows = [truck(1)];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'More for T1EPN' }));
    const menu = within(screen.getByRole('menu'));
    for (const label of ['Open truck', 'Edit truck', 'Hook or swap trailer', 'Assign Transport Coordinator', 'Truck history', 'Permanent QR']) expect(menu.getByText(label)).toBeInTheDocument();
    fireEvent.click(menu.getByText('Open truck'));
    expect(screen.getByTestId('where')).toHaveTextContent('/fleet/vehicles/v1');
  });

  it('gathers the three imports under one menu', async () => {
    fleet.rows = [truck(1)];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Import/ }));
    const menu = within(screen.getByRole('menu'));
    for (const label of ['Bulk add trucks', 'OPS import', 'Bulk assign TCs']) expect(menu.getByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bulk add trucks' })).toBeNull();
  });

  it("splits a coordinator's own trucks from those they are covering", async () => {
    fleet.rows = [truck(1), truck(2, { responsibility: { type: 'TEMPORARY_HANDOVER', sourceCoordinatorId: 'tc9', sourceCoordinatorName: 'EDWIN ROMAN' } })];
    fleet.meta = { isTransportCoordinator: true, permanentCount: 1, groups: [] };
    show();
    expect(await screen.findByText('My Trucks')).toBeInTheDocument();
    expect(screen.getByText('Handover trucks — from EDWIN ROMAN')).toBeInTheDocument();
    expect(screen.getByText('My Responsibility')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Trucks by TC')).toBeNull());
  });

  it('lists the trucks that are not ready for a journey, and why', async () => {
    fleet.rows = [truck(1), truck(2), truck(3)];
    fleet.meta = { isTransportCoordinator: false, groups: [] };
    fleet.status = {
      lists: { onTrip: [] },
      operations: {
        LOCAL: { lists: {
          ready: [{ id: 'v1' }],
          notReady: [
            { id: 'v2', reasons: ['noDriver', 'truckCompliance'], blockers: [{ key: 'truckCompliance', title: 'Truck docs', reason: 'Road licence expired' }] },
            { id: 'v3', reasons: ['truckCompliance'], blockers: [] },
          ],
        } },
        TRANSIT: { lists: { ready: [], notReady: [] } },
      },
    };
    try { localStorage.setItem('fleetops.readinessTripType', 'LOCAL'); } catch { /* storage blocked */ }
    show();
    await screen.findByText('T1EPN');
    fireEvent.click(await screen.findByRole('button', { name: 'Not ready (2)' }));
    expect(screen.getByText('Showing 1 – 2 of 2 trucks')).toBeInTheDocument();
    expect(screen.getAllByText('Not ready for a journey')).toHaveLength(2);
    expect(screen.getByText('No driver')).toBeInTheDocument();
    expect(screen.getAllByText('Truck docs')).toHaveLength(2);
    // One reason only.
    fireEvent.mouseDown(screen.getByLabelText('Why not ready'));
    fireEvent.click(await screen.findByRole('option', { name: 'No driver (1)' }));
    expect(screen.getByText('Showing 1 – 1 of 1 trucks')).toBeInTheDocument();
    expect(screen.getByText('T2EPN')).toBeInTheDocument();
    expect(screen.queryByText('T3EPN')).not.toBeInTheDocument();
    // The same list from the Status dropdown.
    fireEvent.click(screen.getByRole('button', { name: /^All Trucks/ }));
    fireEvent.mouseDown(screen.getByLabelText('Status'));
    fireEvent.click(await screen.findByRole('option', { name: 'Not ready for a journey (2)' }));
    expect(screen.getByText('Showing 1 – 2 of 2 trucks')).toBeInTheDocument();
    fleet.status = null;
  });
});
