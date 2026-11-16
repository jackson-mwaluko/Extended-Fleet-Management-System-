import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import TcHomeDashboard, { activeAlerts, fleetRows, whenLabel } from './TcHomeDashboard.jsx';

const state = vi.hoisted(() => ({ board: null, desk: null, error: '' }));

vi.mock('../api/useApiData.js', () => ({
  useApiData: (path) => ({
    data: path === '/dashboard/my-desk' ? state.desk : state.board,
    loading: false, refreshing: false, error: path === '/dashboard/my-desk' ? '' : state.error, refresh: vi.fn(), merge: vi.fn(),
  }),
}));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { firstName: 'Jackson', role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../components/dashboard/FleetStatusBoard.jsx', () => ({
  useFleetStatus: () => ({ data: null, loading: true, refresh: vi.fn() }),
  useReadinessTripType: () => ['LOCAL', vi.fn()],
  operationView: () => ({ totals: {}, lists: { ready: [] }, reasons: [] }),
}));
vi.mock('../components/fleet/TripTimeline.jsx', () => ({ default: () => <div>timeline</div> }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil };
});

const leg = (over) => ({ stage: 'BORDER', label: 'Border Crossing', actualDays: 4, targetDays: 3, overDays: 1, status: 'BREACHED', running: true, startedAt: '2026-11-07T00:00:00Z', ...over });
const journey = (over = {}) => ({
  id: 'j1', number: 'TR-1', status: 'AT_BORDER', phase: 'BORDER', late: false, truck: 'T 123 DXX', trailer: 'T 456 ABZ', driver: 'M. Juma',
  vehicleId: 'v1', origin: 'DAR', destination: 'TUNDUMA', progressPct: 70, configured: true, stages: [], worstStage: null, ...over,
});
const board = (over = {}) => ({
  journeys: [journey(), journey({ id: 'j2', number: 'TR-2', truck: 'T 654 LMN', vehicleId: 'v2', late: true, status: 'DELAYED', phase: 'TRANSIT', progressPct: 58, worstStage: 'BORDER', stages: [leg()] })],
  counts: { trucks: 3, underMaintenance: 0, journeys: 2, loading: 0, inTransit: 1, atBorder: 1, offloading: 0, delayed: 1, onTime: 1, onTimePct: 50, delayedPct: 50 },
  month: { label: 'November 2026', trips: 4, measuredTrips: 4, avgTatDays: 13.6, routeCompliance: 95, change: { avgTatDays: -1.8, routeCompliance: 3 } },
  fleet: [
    { id: 'v1', registrationNumber: 'T 123 DXX', status: 'IN_USE', driver: 'M. Juma' },
    { id: 'v2', registrationNumber: 'T 654 LMN', status: 'IN_USE', driver: 'R. Said' },
    { id: 'v3', registrationNumber: 'T 987 HJK', status: 'AVAILABLE', driver: null, trailer: 'T 1 AAA' },
  ],
  allocation: { trucks: 3, permanent: 3, cover: 0, handedOut: 0, max: 50 },
  ...over,
});

const paint = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><TcHomeDashboard /></MemoryRouter></ThemeProvider>);

describe('the Transport Coordinator dashboard', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('lays out my trucks, journeys, tasks and month like the design', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    state.board = board(); state.error = '';
    state.desk = { items: [{ id: 'handover:1', title: 'Handover invitation', detail: 'Cover for leave', at: new Date().toISOString(), link: '/fleet/handovers' }] };
    paint();
    for (const label of ['My Trucks', 'Active Journeys', 'On Time', 'Delayed', 'At Border', 'Offloading', 'Journey Map (My Allocation)',
      'My Fleet', 'My Tasks', 'Active Alerts', 'Journey Performance (My Fleet)', 'Average TAT', 'Route Compliance', 'My Allocation']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/Good (morning|afternoon|evening), Jackson/)).toBeInTheDocument();
    expect(screen.getByText('Handover invitation')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('13.6 Days')).toBeInTheDocument();
    expect(screen.getByText('3 Trucks')).toBeInTheDocument();
    expect(screen.getByText('3 of 50 permanent places used')).toBeInTheDocument();
    expect(screen.getByText('T 654 LMN – Border Crossing delay (4d of 3d)')).toBeInTheDocument();
  });

  it('says so when nothing is moving and nothing is waiting', () => {
    state.board = board({ journeys: [], counts: { trucks: 3, journeys: 0 }, month: { trips: 0 } }); state.error = '';
    state.desk = { items: [] };
    paint();
    expect(screen.getByText('Nothing waiting on you')).toBeInTheDocument();
    expect(screen.getByText('No alerts on your trucks')).toBeInTheDocument();
    expect(screen.getByText('None of your trucks is on a journey right now.')).toBeInTheDocument();
  });

  it('says so when the board cannot load', () => {
    state.board = null; state.error = 'Temporarily unavailable'; state.desk = null;
    paint();
    expect(screen.getByText('Your journeys could not be loaded.')).toBeInTheDocument();
  });
});

describe('the coordinator helpers', () => {
  it('lists journeys first, delayed at the top, then the trucks standing', () => {
    const b = board();
    const rows = fleetRows(b.journeys, b.fleet);
    expect(rows.map((r) => r.truck)).toEqual(['T 654 LMN', 'T 123 DXX', 'T 987 HJK']);
    expect(rows[0].pill.label).toBe('Delayed');
    expect(rows[2].pill.label).toBe('Available');
  });

  it('turns late legs and holds into alerts', () => {
    const alerts = activeAlerts(board().journeys, [{ id: 'hold:1', title: 'SAFETY HOLD', detail: 'Brakes', severity: 'CRITICAL', at: null }]);
    expect(alerts.map((a) => a.title)).toEqual(['T 654 LMN – Border Crossing delay (4d of 3d)', 'SAFETY HOLD – Brakes']);
    expect(alerts[0].when).toBe('+1d');
  });

  it('says when, the way a coordinator would', () => {
    const now = new Date(2026, 10, 11, 12);
    expect(whenLabel(new Date(2026, 10, 11, 8), now)).toBe('Today');
    expect(whenLabel(new Date(2026, 10, 10, 8), now)).toBe('Yesterday');
    expect(whenLabel(new Date(2026, 10, 12, 8), now)).toBe('Tomorrow');
    expect(whenLabel(new Date(2026, 10, 17, 8), now)).toBe('17 Nov');
    expect(whenLabel(null, now)).toBe(null);
  });
});
