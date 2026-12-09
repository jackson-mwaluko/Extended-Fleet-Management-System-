import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ role: 'FUEL_OFFICER', perms: {} }));

const lossCase = {
  id: 'c1', number: 'FLR-2026-0001', status: 'CONFIRMED', detectedBy: 'AUTO_TRIP_CLOSE', readingMissing: false,
  driverName: 'Juma Ali', horseReg: 'T100ABC', trailerReg: 'T200ABC', tripNumber: 'TR-9', routeName: 'DAR → LUN', operation: 'TRANSIT',
  actualKm: 2000, kmSource: 'ODOMETER', issuedLitres: 900, allocatedLitres: 800, tankStartLitres: 100, tankEndLitres: 50, usedLitres: 950,
  expectedLitres: 800, expectedLPer100: 40, actualLPer100: 47.5, toleranceLitres: 40, excessLitres: 110, overRatio: 1.19,
  pricePerLitre: 3000, excessAmount: 330000, currency: 'TZS', cause: 'OVER_CONSUMPTION', calculation: { tolerancePercent: 5 },
  createdAt: '2026-12-01', transactions: [], recoveries: [], events: [], balance: null,
};

const route = {
  id: 'r1', name: 'DAR-LUN', origin: 'Dar es Salaam', destination: 'Lubumbashi', distanceKm: 2000, fuelStandardKmPerL: 2.5, currency: 'TZS',
  plannedFuelLitres: 900, allocationLitres: 900, pointsLitres: 900, unassignedLitres: 0, expectedFromDistanceLitres: 800, upcomingTrips: 2,
  refuelPoints: [{ id: 'p1', sequence: 1, locationName: 'Mbeya', stationId: 's1', stationName: 'Station One', expectedLitres: 500, distanceFromOriginKm: 850, pricePerLitre: 3000, currency: 'TZS' },
    { id: 'p2', sequence: 2, locationName: 'Tunduma', stationId: null, stationName: null, expectedLitres: 400, distanceFromOriginKm: 950 }],
};

const dashboard = {
  currency: 'USD',
  month: { litres: 45320, cost: 89540, fills: 120, unconverted: {} },
  previous: { litres: 42674, cost: 85500, fills: 110, unconverted: {} },
  trucks: { fuelled: 128, active: 134, pct: 95.52 },
  requests: { open: 7, requested: 4, approved: 3, raised: 7, raisedBefore: 11 },
  trend: { days: 30, points: [{ date: '2026-12-09', litres: 1200 }, { date: '2026-12-10', litres: 1500 }] },
  byRoute: [{ key: 'r1', name: 'Dar es Salaam – Dodoma', litres: 14500, pct: 32 }, { key: 'other', name: 'Other routes', litres: 5438, pct: 12 }],
  recent: [{ id: 'q1', trip: 'TR-1482', truck: 'T945DMT', driver: 'A. Mrema', route: 'DSM – Dodoma', litres: 500, status: 'APPROVED', isEmergency: false, createdAt: '2026-12-09T09:14:00Z' }],
};

const PAYLOADS = {
  '/fleet/fuel-module/dashboard': dashboard,
  '/fleet/fuel-module/overview': { prep: { toPrepare: 3 }, loadedNoFuel: { noFuel: 0 }, loss: { openCount: 2, readyForHrCount: 0 }, creditAlerts: [], lowDepots: [] },
  '/fleet/fuel-module/routes': [route],
  '/fleet/fuel-module/stations': [{ id: 's1', name: 'Station One', region: 'Mbeya', isActive: true }],
  '/fleet/fuel-module/loss': { rows: [lossCase], counts: [{ status: 'CONFIRMED', count: 1 }] },
  '/fleet/fuel-module/loss/c1': lossCase,
  '/fleet/fuel-module/settings': { tolerancePercent: 5, minExcessLitres: 20, idleAllowanceLitresPerDay: 0, approvalThresholdAmount: null, requireEndTankReading: false, autoDetectOnClose: true, loadedNoFuelAmberHours: 4, loadedNoFuelRedHours: 12, noUpdateHours: 24, creditAlertPercent: 80, priceChangeAlertPercent: 5, defaultCurrency: 'TZS' },
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/fleet/fuel-module/access' ? { permissions: state.perms, finance: false, role: state.role } : (PAYLOADS[url] ?? {}) } })),
    post: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: state.role, id: 'u1' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: FuelModule } = await import('./FuelModule.jsx');
const { api } = await import('../../api/client.js');

const show = (path) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><FuelModule /></MemoryRouter></ThemeProvider>);

beforeEach(() => { api.post.mockClear(); });

describe('Fuel module', () => {
  it('shows a driver only their requests and loss cases', async () => {
    state.role = 'DRIVER';
    state.perms = { 'fleet.fuel.request': true, 'fleet.fuel.loss.explain': true };
    show('/fuel?tab=loss');
    expect(await screen.findByRole('tab', { name: 'Efficiency & loss' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Operations' })).toBeInTheDocument();
    for (const name of ['Overview', 'Stations & routes', 'Costs & payments', 'Settings']) expect(screen.queryByRole('tab', { name })).not.toBeInTheDocument();
    // One page in the group: no sub-tabs.
    expect(screen.queryByRole('button', { name: 'Efficiency' })).not.toBeInTheDocument();
  });

  it('groups the pages under six top tabs with sub-tabs', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.settings': true };
    show('/fuel?tab=prices');
    for (const name of ['Overview', 'Operations', 'Stations & routes', 'Costs & payments', 'Efficiency & loss', 'Settings']) expect(await screen.findByRole('tab', { name })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    expect(screen.getByRole('tab', { name: 'Stations & routes' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Prices' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Stations', 'Route fuel']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Operations' }));
    expect(await screen.findByRole('button', { name: 'Fuel prep' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Loaded, no fuel', 'On route', 'Requests & issues']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('lets the fuel manager send a confirmed loss case to HR', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.loss.open': true, 'fleet.fuel.loss.decide': true, 'fleet.fuel.settings': true };
    show('/fuel?tab=loss');
    expect(await screen.findByRole('button', { name: 'Loss & recovery' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(await screen.findByText('FLR-2026-0001'));
    fireEvent.click(await screen.findByRole('button', { name: 'Send for recovery' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Send for payroll recovery' })).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/fuel-module/loss/c1/action', expect.objectContaining({ action: 'SEND_TO_HR' }), expect.anything()));
  });

  it('opens settings with the saved values', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.settings': true };
    show('/fuel?tab=settings');
    expect(await screen.findByLabelText('Tolerance (% of expected)')).toHaveValue(5);
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeInTheDocument();
  });
});

describe('Fuel dashboard', () => {
  it('shows the month figures, fuel by route, recent requests and quick actions', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.loss.open': true };
    show('/fuel');
    expect(await screen.findAllByText('45,320 L')).toHaveLength(2); // the card and the route donut's centre
    expect(screen.getByText('USD 89,540')).toBeInTheDocument();
    expect(screen.getByText('+6.2%')).toBeInTheDocument();
    expect(screen.getByText('of 134 active trucks')).toBeInTheDocument();
    expect(screen.getByText('96%')).toBeInTheDocument();
    expect(screen.getByText('-36.4%')).toBeInTheDocument();
    expect(screen.getByText('Dar es Salaam – Dodoma')).toBeInTheDocument();
    expect(screen.getByText('T 945 DMT')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(await screen.findByText('trucks to prepare fuel for')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Issue fuel' }));
    expect(await screen.findByRole('button', { name: 'Fuel prep' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Route fuel plans', () => {
  it('lets a fuel officer change a route total and its refuel points', async () => {
    state.role = 'FUEL_OFFICER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.route.manage': true };
    api.put.mockResolvedValueOnce({ data: { data: route, updatedTrips: 2 } });
    show('/fuel?tab=routes');
    expect(await screen.findByText('DAR-LUN')).toBeInTheDocument();
    expect(screen.getByText('Station One (500 L) → Tunduma (400 L)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fuel plan: DAR-LUN' });
    fireEvent.change(within(dialog).getByLabelText('Total fuel for the trip (litres)'), { target: { value: '1000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove point 2' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save fuel plan' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/fleet/fuel-module/routes/r1', {
      plannedFuelLitres: 1000,
      refuelPoints: [{ id: 'p1', locationName: 'Mbeya', stationId: 's1', distanceFromOriginKm: 850, expectedLitres: 500, notes: null }],
    }, { _silent: true }));
  });

  it('blocks saving when the points add up to more than the total', async () => {
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.route.manage': true };
    show('/fuel?tab=routes');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fuel plan: DAR-LUN' });
    fireEvent.change(within(dialog).getByLabelText('Total fuel for the trip (litres)'), { target: { value: '600' } });
    expect(within(dialog).getByText(/more than the total of 600 L/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save fuel plan' })).toBeDisabled();
  });
});
