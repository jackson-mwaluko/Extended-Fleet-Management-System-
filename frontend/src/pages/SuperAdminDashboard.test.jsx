import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import SuperAdminDashboard, { formatBytes, greeting, timeAgo } from './SuperAdminDashboard.jsx';

const state = vi.hoisted(() => ({ data: null, error: '', sheq: null, compliance: null }));

vi.mock('../api/useApiData.js', () => ({
  useApiData: (url) => ({
    data: url === '/sheq/dashboard' ? state.sheq : url === '/fleet/compliance/dashboard' ? state.compliance : state.data,
    loading: false, refreshing: false, error: url === '/dashboard/super-admin' ? state.error : '', refresh: vi.fn(), merge: vi.fn(),
  }),
}));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN', firstName: 'Jackson' } }) }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil, AreaChart: Pass, Area: Nil, CartesianGrid: Nil, XAxis: Nil, YAxis: Nil };
});

const overview = (over = {}) => ({
  totals: { trucks: 595, activeJourneys: 3, users: 10, usersActive30: 2, usersNew30: 10, companies: 1 },
  system: { uptimeSeconds: 277200, uptimeLabel: '3d 5h', databaseBytes: 48458899 },
  fleetStatus: { total: 595, parts: [
    { key: 'IN_TRANSIT', name: 'On a trip', value: 3, percent: 1 },
    { key: 'AVAILABLE', name: 'Available', value: 590, percent: 99 },
    { key: 'MAINTENANCE', name: 'Maintenance', value: 2, percent: 0 },
  ] },
  month: { label: 'November 2026', trips: 0, onTimeRate: null, change: {} },
  journeys: { open: 3, parts: [{ key: 'ON_SCHEDULE', name: 'On schedule', value: 2, percent: 67 }, { key: 'DELAYED', name: 'Delayed', value: 1, percent: 33 }] },
  moduleUsage: [{ module: 'Fleet Management', actions: 1196, percent: 100 }, { module: 'Administration', actions: 34, percent: 3 }],
  alerts: { openAlerts: 1, emergencies: 0, safetyBlocked: 0, delayedJourneys: 1, pendingActions: 0, openTickets: 0 },
  recent: [{ id: 'a1', action: 'LOGIN', entity: 'Auth', who: 'Super Admin', at: new Date().toISOString() }],
  assets: { trailers: 591, drivers: 565 },
  usersByRole: [{ role: 'TRANSPORT_COORDINATOR', count: 8 }, { role: 'SUPER_ADMIN', count: 1 }],
  tenants: [{ id: 'c1', name: 'SSN', trucks: 595, trailers: 591, drivers: 565, users: 9, openJourneys: 0 }],
  activity: [{ date: '2026-11-10', day: '10 Nov', actions: 2230, signIns: 10 }],
  recentSignIns: [{ id: 'u2', name: 'Scott Kyobe', role: 'TRANSPORT_COORDINATOR', at: new Date().toISOString() }],
  health: { database: 'UP', dbLatencyMs: 120, node: 'v24.18.0', environment: 'production', memoryMb: 98 },
  workshop: { open: 4, waitingParts: 1 },
  ...over,
});

const paint = () => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter><SuperAdminDashboard /></MemoryRouter>
  </ThemeProvider>,
);

describe('the Super Admin dashboard', () => {
  it('shows the platform figures and every panel of the layout', () => {
    state.data = overview(); state.error = '';
    paint();
    for (const label of ['Total Fleet', 'Active Journeys', 'Total Users', 'Companies / Tenants', 'System Uptime', 'Data Storage',
      'Fleet Status', 'Journey Performance', 'Active Journeys Map', 'System Modules Usage', 'Recent Activities',
      'Fleet Utilization Trend', 'Journey Status Breakdown', 'Quick Actions']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText('595').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3d 5h').length).toBeGreaterThan(0);
    expect(screen.getByText('46.2 MB')).toBeInTheDocument();
    expect(screen.getByText('1,196')).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/super-admin-hero.png"]')).toBeTruthy();
    // No positions and no history are recorded, and both panels say so.
    expect(screen.getAllByText('COMING SOON')).toHaveLength(2);
  });

  it('shows who is using the platform and whether it is healthy', () => {
    state.data = overview(); state.error = '';
    paint();
    for (const text of ['Platform Activity', 'Users by Role', 'Transport coordinator', 'System Health', 'Database response', '120 ms',
      'Companies / Tenants', 'SSN', 'Recent Sign-ins', 'Scott Kyobe', 'Workshop', 'Waiting for parts', '2,240 entries']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
  });

  it('carries the headline of SHEQ and Compliance without their detail', () => {
    state.data = overview(); state.error = '';
    state.sheq = { kpis: { open: 7, critical: 2, correctiveOverdue: 0, trucksOnHold: 1 } };
    state.compliance = { summary: {
      assets: 1751, compliantPercent: 80, due7: 3, due14: 2, due30: 4, blocked: 51,
      byOwner: { trucks: { total: 595, compliantPercent: 97 }, trailers: { total: 591, compliantPercent: 44 }, drivers: { total: 565, compliantPercent: 100 } },
    } };
    paint();
    for (const text of ['SHEQ', 'Open cases', 'Trucks on hold', 'Compliance', 'Trailers', '80%', '44%', '51']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText('9').length).toBeGreaterThan(0); // 3 + 2 + 4 expiring within 30 days
  });

  it('says a module has nothing to show rather than printing zeros for it', () => {
    state.data = overview(); state.error = ''; state.sheq = null; state.compliance = null;
    paint();
    expect(screen.getByText('No SHEQ figures for the company in focus.')).toBeInTheDocument();
    expect(screen.getByText('No Compliance figures for the company in focus.')).toBeInTheDocument();
  });

  it('says so when the overview cannot be loaded, instead of showing zeros', () => {
    state.data = undefined; state.error = 'This view is temporarily unavailable.';
    paint();
    expect(screen.getByText('The platform overview could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('Total Fleet')).toBeNull();
  });
});

describe('the small formatters', () => {
  it('greets by the time of day', () => {
    expect(greeting(new Date(2026, 10, 11, 8))).toBe('Good Morning');
    expect(greeting(new Date(2026, 10, 11, 14))).toBe('Good Afternoon');
    expect(greeting(new Date(2026, 10, 11, 21))).toBe('Good Evening');
  });

  it('reads sizes and ages the way a person would say them', () => {
    expect(formatBytes(48458899)).toBe('46.2 MB');
    expect(formatBytes(null)).toBe('—');
    const now = Date.parse('2026-11-11T12:00:00Z');
    expect(timeAgo('2026-11-11T11:58:00Z', now)).toBe('2 min ago');
    expect(timeAgo('2026-11-11T09:00:00Z', now)).toBe('3 hr ago');
    expect(timeAgo('2026-11-08T12:00:00Z', now)).toBe('3 d ago');
  });
});
