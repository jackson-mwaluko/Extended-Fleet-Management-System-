import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import GmDashboard, { compactMoney } from './GmDashboard.jsx';

const state = vi.hoisted(() => ({ data: null, error: '' }));

vi.mock('../api/useApiData.js', () => ({
  useApiData: () => ({ data: state.data, loading: false, refreshing: false, error: state.error, refresh: vi.fn(), merge: vi.fn() }),
}));
vi.mock('../components/fleet/TripTimeline.jsx', () => ({ default: () => <div>timeline</div> }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil, AreaChart: Pass, Area: Nil, CartesianGrid: Nil, XAxis: Nil, YAxis: Nil };
});

const overview = (over = {}) => ({
  journeys: [],
  counts: { trucks: 156, underMaintenance: 10, journeys: 78, inTransit: 60, atBorder: 8, delayed: 12, delayedPct: 15, onTime: 66, onTimePct: 85 },
  fleetStatus: { total: 156, parts: [{ key: 'IN_TRANSIT', name: 'On a trip', value: 78, percent: 50 }, { key: 'AVAILABLE', name: 'Available', value: 68, percent: 44 }, { key: 'MAINTENANCE', name: 'Maintenance', value: 10, percent: 6 }] },
  idle: [{ id: 'v1', registrationNumber: 'T 101 EPN', driver: { name: 'Sija H.' }, trailer: { registrationNumber: 'T 795 EPU' }, detail: 'Not on a trip right now' }],
  month: { label: 'November 2026', trips: 24, measuredTrips: 24, onTimeRate: 79, avgTatDays: 13.4, routeCompliance: 96, topRoutes: [{ id: 'r1', name: 'DAR → TUNDUMA', trips: 24 }], change: { onTimeRate: 5, avgTatDays: -1.6, routeCompliance: 2 } },
  costs: {
    currency: 'TZS', total: 1240000000, changePct: -7, previousTotal: 1333000000, otherCurrencies: [{ currency: 'USD', total: 4200 }],
    parts: [{ key: 'FUEL', label: 'Fuel', amount: 620000000, percent: 50 }, { key: 'MAINTENANCE', label: 'Maintenance', amount: 248000000, percent: 20 }],
  },
  trend: [{ month: 'Oct', journeys: 20, completed: 18 }, { month: 'Nov', journeys: 24, completed: 9 }],
  alerts: { delayedJourneys: 12, awaitingApproval: 3, safetyBlocked: 0, emergencies: 0, expiringLicences: 4, finesToApprove: 1 },
  ...over,
});

const paint = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><GmDashboard /></MemoryRouter></ThemeProvider>);

describe('the GM dashboard', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('lays out operations and money on one page', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    state.data = overview(); state.error = '';
    paint();
    for (const label of ['GM Dashboard', 'Total Fleet', 'Active Journeys', 'On-Time Delivery', 'Delayed', 'Under Maintenance', 'Operating Cost',
      'Journey overview', 'Live Fleet Tracking', 'Fleet Utilization', 'Journey Performance', 'Cost Overview', 'Alerts & Actions',
      'Journey Trend', 'Top Routes', 'Key Actions', 'Approve Dispatch', 'Team Performance']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText('TZS 1.24B').length).toBeGreaterThan(0);
    expect(screen.getByText('TZS 620M')).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/fleet-truck-howo-side.webp"]')).toBeTruthy();
  });

  it('treats spending less than last month as the good direction', () => {
    state.data = overview(); state.error = '';
    paint();
    expect(screen.getByText('▼ 7% vs prior month')).toBeInTheDocument();
    // Money in another currency is listed beside the total, never added to it.
    expect(screen.getByText('Also spent, not included above: USD 4.2K.')).toBeInTheDocument();
  });

  it('counts what needs a decision, leaving out what is only informational', () => {
    state.data = overview(); state.error = '';
    paint();
    // 12 delayed + 3 approvals + 1 fine; expiring licences are a watch item, not a decision.
    expect(screen.getByText('16 need a decision')).toBeInTheDocument();
  });

  it('says so when it cannot load, and when there is nothing to report', () => {
    state.data = undefined; state.error = 'This view is temporarily unavailable.';
    const { unmount } = paint();
    expect(screen.getByText('The GM dashboard could not be loaded.')).toBeInTheDocument();
    unmount();
    state.data = overview({ costs: { currency: 'TZS', total: 0, parts: [], otherCurrencies: [], changePct: null }, trend: [], journeys: [], idle: [] }); state.error = '';
    paint();
    expect(screen.getByText('No costs have been recorded this month.')).toBeInTheDocument();
    expect(screen.getByText(/No journeys in the last six months/)).toBeInTheDocument();
  });
});

describe('money, the way it is said in a meeting', () => {
  it('shortens to thousands, millions and billions', () => {
    expect(compactMoney(1240000000)).toBe('TZS 1.24B');
    expect(compactMoney(620000000)).toBe('TZS 620M');
    expect(compactMoney(48200, 'USD')).toBe('USD 48.2K');
    expect(compactMoney(0)).toBe('TZS 0');
    expect(compactMoney(950)).toBe('TZS 950');
  });
});
