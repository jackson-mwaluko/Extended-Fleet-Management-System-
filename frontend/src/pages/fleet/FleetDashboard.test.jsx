/*
 * The fleet dashboard renders a lot of derived shapes — a stage rail on a
 * photograph, a dated Gantt, a donut — from a payload that is often partly
 * empty in real life. These cases check that it survives a half-configured
 * fleet and still says the true thing, rather than checking pixels.
 */
import { act } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import FleetDashboard from './FleetDashboard.jsx';
import { FleetSpotlight, spotlightItems } from '../../components/dashboard/journeyDeck.jsx';

const payloads = vi.hoisted(() => ({ byUrl: {}, fleetStatus: {} }));

vi.mock('../../api/useApiData.js', () => ({
  useApiData: (url) => ({
    data: payloads.byUrl[url], loading: false, refreshing: false, error: '', refresh: vi.fn(), merge: vi.fn(),
  }),
}));
vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(() => new Promise(() => {})) },
  getActingCompany: () => 'c1',
  setActingCompany: vi.fn(),
}));
vi.mock('../../utils/prefetchRoute.js', () => ({ prefetchRoute: vi.fn() }));
vi.mock('../../components/fleet/TripTimeline.jsx', () => ({ default: () => <div>timeline</div> }));
vi.mock('../../components/dashboard/FleetStatusBoard.jsx', () => ({
  TripTypeToggle: () => null,
  TruckListDialog: () => null,
  TrucksAndDriversPanel: () => <div>Trucks and drivers</div>,
  useFleetStatus: () => ({ data: payloads.fleetStatus, loading: payloads.fleetStatus === undefined }),
  useReadinessTripType: () => ['LOCAL', vi.fn()],
  operationView: () => ({
    opData: true,
    totals: { fleet: 24, ready: 9, notReady: 6, onTrip: 9, openTrips: 9, onTripPercent: 38, readyPercent: 37, tripsWaiting: 2 },
    lists: { onTrip: [], ready: [], notReady: [] },
    reasons: [{ label: 'No driver (assign one)', primary: 4 }],
  }),
}));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil };
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (n) => new Date(Date.now() - n * DAY).toISOString();

const stage = (key, label, over = {}) => ({
  stage: key, label, actualDays: null, targetDays: null, overDays: 0,
  status: 'NOT_STARTED', running: false, startedAt: null, endedAt: null, dueAt: null, ...over,
});

const journey = (over = {}) => ({
  id: 'j1', number: 'TR-001', status: 'AT_BORDER', phase: 'BORDER', late: false,
  truck: 'T 123 DXX', driver: 'A. Mwaluko', route: 'DAR → TUNDUMA',
  origin: 'DAR', destination: 'TUNDUMA', crossBorder: true,
  startedAt: ago(6), plannedTatDays: 14, elapsedDays: 6, remainingDays: 8,
  varianceDays: null, etaAt: new Date(Date.now() + 8 * DAY).toISOString(), progressPct: 43,
  currentStage: 'BORDER', currentStatus: 'APPROACHING', breachedStages: [], worstStage: null,
  configured: true,
  stages: [
    stage('TO_BORDER', 'To the border', { actualDays: 3, targetDays: 3, status: 'ON_TIME', startedAt: ago(6), endedAt: ago(3) }),
    stage('BORDER', 'Border crossing', { actualDays: 3, targetDays: 3, status: 'APPROACHING', running: true, startedAt: ago(3) }),
    stage('OFFLOADING', 'Offloading', { targetDays: 3 }),
  ],
  ...over,
});

const board = (over = {}) => ({
  journeys: [journey()],
  counts: {
    trucks: 24, underMaintenance: 2, journeys: 1, loading: 0, inTransit: 0, atBorder: 1,
    offloading: 0, delayed: 0, onTime: 1, onTimePct: 100, delayedPct: 0,
  },
  featuredId: 'j1',
  month: {
    label: 'November 2026', trips: 24, avgTatDays: 13.4, avgVarianceDays: 0.6,
    lateTrips: 5, measuredTrips: 24, onTimeRate: 79, routeCompliance: 96,
    topRoutes: [{ id: 'r1', name: 'DAR → TUNDUMA', trips: 12 }],
    change: { onTimeRate: 5, routeCompliance: 2, avgTatDays: -1.6, avgVarianceDays: -0.2, trips: 4 },
    previous: { onTimeRate: 74, avgTatDays: 15, trips: 20 },
  },
  ...over,
});

const paint = (boardData, dashboard = { trips: { completed: 18, delayed: 1 }, alerts: {} }) => {
  payloads.byUrl = { '/fleet/dashboard': dashboard, '/fleet/dashboard/journeys': boardData };
  return render(
    <ThemeProvider theme={buildTheme('light')}>
      <MemoryRouter><FleetDashboard /></MemoryRouter>
    </ThemeProvider>,
  );
};

describe('the fleet dashboard', () => {
  it('opens on the journey in focus, with its legs and its arithmetic', () => {
    paint(board());
    // The truck appears twice on purpose: in focus at the top, and as a row
    // on the timeline below it.
    expect(document.querySelector('img[src="/images/fleet-truck-howo-side.webp"]')).toBeTruthy();
    expect(screen.getAllByText('T 123 DXX').length).toBeGreaterThan(0);
    expect(screen.getAllByText('DAR → TUNDUMA').length).toBeGreaterThan(0);
    // The journey overview states the days rather than only a percentage.
    const overview = screen.getByText('Journey overview').closest('div').parentElement;
    expect(within(overview).getByText('14d')).toBeInTheDocument();
    expect(within(overview).getByText('6d')).toBeInTheDocument();
    expect(within(overview).getByText('8d')).toBeInTheDocument();
  });

  it('counts the fleet off the same journeys it draws', () => {
    paint(board());
    for (const label of ['Total Trucks', 'In Transit', 'On Time', 'Delayed', 'At Border', 'Offloading', 'Under Maintenance']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    // The percentage rides as a chip beside the figure now.
    expect(screen.getAllByText('100%').length).toBeGreaterThan(0);
    expect(screen.getByText('of open journeys')).toBeInTheDocument();
  });

  it('the Delayed card opens which journeys are late and why, instead of the TAT report', () => {
    const over = journey({
      late: true, status: 'OFFLOADING', phase: 'OFFLOADING', configured: false, stages: [],
      overstay: { status: 'OVERSTAY', limitDays: 2, daysOver: 5, deadline: ago(5) },
    });
    paint(board({ journeys: [over], counts: { ...board().counts, delayed: 1, onTime: 0, onTimePct: 0, delayedPct: 100 } }));
    fireEvent.click(screen.getByText('tap to see which and why'));
    expect(screen.getByText('1 delayed journey')).toBeInTheDocument();
    expect(screen.getByText('5 days late')).toBeInTheDocument();
    expect(screen.getByText(/^Over the route's time limit: allowed 2 days for the whole trip, now 5 days over/)).toBeInTheDocument();
  });

  it('reports the month against last month', () => {
    paint(board());
    expect(screen.getByText('79%')).toBeInTheDocument();
    expect(screen.getByText('13.4d')).toBeInTheDocument();
    expect(screen.getByText('96%')).toBeInTheDocument();
    expect(screen.getAllByText(/vs last month/).length).toBeGreaterThan(0);
  });

  it('says a route has no allowances instead of drawing a plan it does not have', () => {
    paint(board({
      journeys: [journey({
        configured: false, plannedTatDays: null, remainingDays: null, progressPct: null, etaAt: null,
        stages: [stage('TO_BORDER', 'To the border', { actualDays: 6, status: 'NO_TARGET', running: true, startedAt: ago(6) })],
      })],
    }));
    expect(screen.getByText('Not set')).toBeInTheDocument();
    expect(screen.getByText('No allowance to measure against')).toBeInTheDocument();
  });

  it('survives an empty board without pretending anything is on the road', () => {
    paint(board({ journeys: [], featuredId: null, counts: { trucks: 24, underMaintenance: 0, journeys: 0, onTimePct: null, delayedPct: null } }));
    // The truck, the overview rows and the phase bars keep their places; only
    // the figures go to nothing.
    expect(screen.getByText('No trucks to show right now')).toBeInTheDocument();
    // The truck stays on the card whether or not anything is moving.
    expect(document.querySelector('img[src="/images/fleet-truck-howo-side.webp"]')).toBeTruthy();
    expect(screen.getByText('No journey to measure yet')).toBeInTheDocument();
    expect(screen.getByText('Planned TAT')).toBeInTheDocument();
    // Tracking has no GPS feed behind it yet, and says so.
    expect(screen.getByText('Live Fleet Tracking')).toBeInTheDocument();
    expect(screen.getByText('COMING SOON')).toBeInTheDocument();
    expect(screen.getByText('No journeys to measure')).toBeInTheDocument();
  });
});

describe('the truck spotlight', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  const journeys = [
    journey({ id: 'a', truck: 'T 111 AAA', trailer: 'T 900 TRL', status: 'AT_BORDER', phase: 'BORDER', late: false }),
    journey({ id: 'b', truck: 'T 222 BBB', status: 'AT_BORDER', phase: 'BORDER', late: true }),
    journey({ id: 'c', truck: 'T 333 CCC', status: 'LOADED', phase: 'LOADING', late: false }),
    journey({ id: 'd', truck: 'T 444 DDD', status: 'IN_TRANSIT', phase: 'TRANSIT', late: false }),
    journey({ id: 'e', truck: 'T 555 EEE', status: 'LOADING', phase: 'LOADING', late: false }),
  ];
  const ready = [{ id: 'v9', registrationNumber: 'T 999 ZZZ', trailer: { registrationNumber: 'T 800 TRL' }, driver: { name: 'Asha M.' } }];

  it('files each truck once, under what matters most about it', () => {
    const items = spotlightItems(journeys, ready);
    expect(items.map((i) => [i.truck, i.category])).toEqual([
      ['T 111 AAA', 'BORDER'],
      ['T 222 BBB', 'DELAYED'], // at a border, but late is the bigger fact
      ['T 333 CCC', 'LOADED'],
      ['T 444 DDD', 'JOURNEY'],
      ['T 999 ZZZ', 'AVAILABLE'], // the truck still loading is not on the list
    ]);
    expect(items[0]).toMatchObject({ trailer: 'T 900 TRL', driver: 'A. Mwaluko' });
    expect(items[4]).toMatchObject({ trailer: 'T 800 TRL', driver: 'Asha M.', vehicleId: 'v9' });
  });

  it('moves to another truck every 5 seconds by default and tells the page which one', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const seen = [];
    render(
      <ThemeProvider theme={buildTheme('light')}>
        <FleetSpotlight journeys={journeys.slice(0, 2)} readyRows={[]} onChange={(item) => seen.push(item?.truck)} />
      </ThemeProvider>,
    );
    expect(screen.getAllByText('T 111 AAA').length).toBeGreaterThan(0);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getAllByText('T 222 BBB').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Delayed').length).toBeGreaterThan(0);
    expect(seen).toEqual(['T 111 AAA', 'T 222 BBB']);
  });

  it('shows the trailer and driver, and says so when there is none', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    render(
      <ThemeProvider theme={buildTheme('light')}>
        <FleetSpotlight journeys={[journey({ id: 'x', truck: 'T 777 XXX', trailer: null, driver: null })]} readyRows={[]} />
      </ThemeProvider>,
    );
    expect(screen.getByText('None hooked')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });
});

describe('while the readiness scan is still running', () => {
  afterEach(() => { payloads.fleetStatus = {}; });

  it('shows the journeys and the tiles straight away instead of a blank page', () => {
    payloads.fleetStatus = undefined;
    paint(board());
    // The journey half is on screen…
    expect(screen.getAllByText('T 123 DXX').length).toBeGreaterThan(0);
    expect(screen.getByText('In Transit')).toBeInTheDocument();
    // …and the readiness half says it is still working, without claiming zeros.
    expect(screen.getByText('Checking readiness')).toBeInTheDocument();
    expect(screen.getByText('Checking readiness…')).toBeInTheDocument();
    expect(screen.queryByText(/0 ready/)).toBeNull();
    expect(screen.queryByText('Running smoothly')).toBeNull();
    expect(screen.queryByText('Trucks and drivers')).toBeInTheDocument();
  });
});
