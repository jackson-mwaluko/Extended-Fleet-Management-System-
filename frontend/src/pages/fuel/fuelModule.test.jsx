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

const insights = {
  currency: 'TZS', granularity: 'daily',
  period: { from: '2026-12-01', to: '2026-12-10', days: 10, previousFrom: '2026-11-21', previousTo: '2026-11-30' },
  totals: { litres: 42650, cost: 143677500, avgPrice: 3369, kmPerL: 4.18, fills: 120, unconverted: {} },
  previous: { litres: 39345, cost: 133173000, avgPrice: 3299, kmPerL: 3.96, fills: 110, unconverted: {} },
  trend: [{ key: '2026-12-09', litres: 1200, cost: 4000000 }, { key: '2026-12-10', litres: 1980, cost: 6600000 }],
  budget: { allocated: 200000000, spent: 143677500, remaining: 56322500, usedPct: 71.84, monthly: 200000000, currency: 'TZS' },
  requests: { pending: 6, approved: 28, rejected: 3, fulfilled: 41 },
  efficiency: { kmPerL: 4.18, costPerKm: 334.7, range: { min: 3.95, max: 4.73 }, trips: 40 },
  stations: [{ key: 's1', stationId: 's1', name: 'Total Energies', litres: 16420, spend: 55293000, outstanding: 5400000 }],
  alerts: [{ type: 'EXCESSIVE', severity: 'error', vehicleId: 'v9', truck: 'T1024', count: 2, detail: "6.8 km/L, below the fleet's 4.18" }],
  alertCount: 1,
  vehicles: { highest: { id: 'v1', truck: 'T1187', litres: 3620 }, lowest: { id: 'v2', truck: 'T1043', litres: 1080 }, count: 2 },
  drivers: [{ id: 'd1', name: 'J. Mrema', litres: 4860, kmPerL: 4.73 }],
  recent: [{ id: 'f1', filledAt: '2026-12-10T11:20:00Z', truck: 'T945DMT', driver: 'A. Kessy', station: 'Mount Meru', litres: 250, amount: 842500, currency: 'TZS', status: 'COMPLETED' }],
};

const PAYLOADS = {
  '/fleet/fuel-module/insights': insights,
  '/fleet/fuel-module/overview': { prep: { toPrepare: 3 }, loadedNoFuel: { noFuel: 0 }, loss: { openCount: 2, readyForHrCount: 0 }, creditAlerts: [], lowDepots: [] },
  '/fleet/fuel-module/routes': [route],
  '/fleet/fuel-module/prep': {
    rows: [{ id: 'x1', tripId: 't2', kind: 'TRIP', number: 'TRIP-2026-000002', status: 'ALLOCATED', horseReg: 'T796ERT', driverName: 'Waziri Kombo', fuelStatus: 'TO_PREPARE', issuedLitres: 0, flags: ['NO_ROUTE'] }],
    counts: { toPrepare: 1, prepared: 0, issued: 0, total: 1, litresToIssue: 0 },
  },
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
  it('shows a driver their page with no tab bars', async () => {
    state.role = 'DRIVER';
    state.perms = { 'fleet.fuel.request': true, 'fleet.fuel.loss.explain': true };
    show('/fuel?tab=loss');
    expect(await screen.findByRole('heading', { name: 'Loss & recovery' })).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });

  it('opens the page in the address under a slim heading, the sidebar does the navigating', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.settings': true };
    show('/fuel?tab=prices');
    expect(await screen.findByRole('heading', { name: 'Prices' })).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    for (const name of ['Stations', 'Route fuel', 'Fuel prep']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('shows Fuel Prep with the scene heading, plate chip, warning count and Prepare', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true };
    show('/fuel?tab=prep');
    expect(await screen.findByRole('heading', { name: 'Fuel Prep' })).toBeInTheDocument();
    expect(await screen.findByText('TRIP-2026-000002', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('T796ERT')).toBeInTheDocument();
    expect(screen.getByLabelText('1 warning: No route set')).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Prepare' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
  });

  it('lets the fuel manager send a confirmed loss case to HR', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.loss.open': true, 'fleet.fuel.loss.decide': true, 'fleet.fuel.settings': true };
    show('/fuel?tab=loss');
    expect(await screen.findByRole('heading', { name: 'Loss & recovery' })).toBeInTheDocument();
    fireEvent.click(await screen.findByText('FLR-2026-0001', {}, { timeout: 5000 }));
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
  it('shows the period figures, budget, requests, stations, alerts, trucks, drivers and latest fills', async () => {
    state.role = 'FUEL_MANAGER';
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.prep': true, 'fleet.fuel.loss.open': true };
    show('/fuel');
    expect(await screen.findByRole('heading', { name: 'Fuel Dashboard' }, { timeout: 8000 })).toBeInTheDocument();
    expect(await screen.findByText('42,650 L', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText('TZS 143,677,500')).toHaveLength(2); // the card and the budget
    expect(screen.getByText('TZS 3,369')).toBeInTheDocument();
    expect(screen.getByText('4.18 Km/L')).toBeInTheDocument();
    expect(screen.getByText('+8.4%')).toBeInTheDocument();
    expect(screen.getByText('72%')).toBeInTheDocument();
    expect(screen.getByText('TZS 56,322,500')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fulfilled requests: 41' })).toBeInTheDocument();
    expect(screen.getByText('3.95 – 4.73 km/L')).toBeInTheDocument();
    expect(screen.getByText('Total Energies')).toBeInTheDocument();
    expect(screen.getByText('5,400,000')).toBeInTheDocument();
    expect(screen.getByText('Excessive consumption – T1024')).toBeInTheDocument();
    expect(screen.getByText('T1187')).toBeInTheDocument();
    expect(screen.getByText('J. Mrema')).toBeInTheDocument();
    expect(screen.getByText('Mount Meru')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/fleet/fuel-module/insights', expect.objectContaining({ params: expect.objectContaining({ granularity: 'weekly' }) })));
  }, 20000);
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
      refuelPoints: [{ id: 'p1', locationName: 'Mbeya', stationId: 's1', stationName: 'Station One', distanceFromOriginKm: 850, expectedLitres: 500, pricePerLitre: 3000, currency: 'TZS', notes: null }],
    }, { _silent: true }));
  });

  it('takes a station typed by hand with its price, the same as Fleet', async () => {
    state.perms = { 'fleet.fuel.view': true, 'fleet.fuel.route.manage': true };
    api.put.mockResolvedValueOnce({ data: { data: route, updatedTrips: 0 } });
    show('/fuel?tab=routes');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fuel plan: DAR-LUN' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add refuel point' }));
    const boxes = within(dialog).getAllByRole('combobox', { name: 'Station' });
    fireEvent.change(boxes[2], { target: { value: 'New Roadside Station' } });
    expect(within(dialog).getByText(/New station, not in the list/)).toBeInTheDocument();
    const prices = within(dialog).getAllByLabelText('Price per litre');
    fireEvent.change(prices[2], { target: { value: '3150' } });
    expect(prices[2]).toHaveValue('3,150');
    fireEvent.change(within(dialog).getAllByLabelText('Litres')[2], { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save fuel plan' }));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const body = api.put.mock.calls.at(-1)[1];
    expect(body.refuelPoints[2]).toMatchObject({ stationId: null, stationName: 'New Roadside Station', locationName: 'New Roadside Station', pricePerLitre: 3150 });
  }, 15000);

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
