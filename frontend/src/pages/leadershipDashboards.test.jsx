import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';
import ExecutiveDashboard from './ExecutiveDashboard.jsx';
import CfoDashboard from './CfoDashboard.jsx';
import OpsManagerDashboard from './OpsManagerDashboard.jsx';

const auth = vi.hoisted(() => ({
  user: { role: 'GCEO', firstName: 'Amina' },
  moduleVisibility: { fleet: true, workshop: true, compliance: true, sheq: true, ict: true },
}));
const apiData = vi.hoisted(() => ({
  data: null, loading: false, refreshing: false, error: '', refresh: vi.fn(), merge: vi.fn(),
}));

vi.mock('../api/useApiData.js', () => ({ useApiData: () => apiData }));
vi.mock('../api/client.js', () => ({ api: { get: vi.fn(() => new Promise(() => {})) }, setActingCompany: vi.fn(), getActingCompany: vi.fn(() => 'ALL') }));
vi.mock('../utils/prefetchRoute.js', () => ({ prefetchRoute: vi.fn(), MORNING_BRIEF_PARAMS: { touch: 0 } }));
vi.mock('../components/dashboard/RolePanels.jsx', () => ({ default: () => <div>Personal desk</div> }));
vi.mock('../utils/navigationExperience.js', () => ({
  useNavigationExperience: () => ({
    filteredNav: [{
      items: [
        '/fleet', '/fleet/operations-control-tower', '/fleet/analytics', '/fleet/cargo/shipments',
        '/fleet/drivers', '/fleet/trips', '/fleet/finance', '/fleet/fuel', '/fleet/fines',
        '/compliance', '/sheq', '/sheq/desk', '/workshop', '/workshop/analytics', '/workshop/issues',
        '/ict', '/ict/issues', '/assets',
      ].map((path) => ({ path })),
    }],
  }),
}));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, BarChart: Pass, Bar: Nil, XAxis: Nil, YAxis: Nil, CartesianGrid: Nil, Tooltip: Nil };
});

const executive = {
  roleView: 'GROUP_EXECUTIVE',
  readinessPending: false,
  generatedAt: '2026-10-10T12:00:00.000Z',
  scope: { label: '4 companies', companyCount: 4 },
  headline: { fleet: 42, ready: 30, workshopHold: 1, complianceHold: 2, sheqHold: 0, driverHold: 0, ictHold: 0 },
  attention: [
    { key: 'criticalExceptions', label: 'Critical Exceptions', value: 2, severity: 'critical', to: '/fleet/operations-control-tower' },
    { key: 'borderDelays', label: 'Border Delays', value: 1, severity: 'warning', to: '/fleet/trips?status=AT_BORDER' },
  ],
  modules: {
    fleet: { total: 42, onTrip: 11, ready: 30, delayed: 1, borderDelays: 1, fuelExceptions: 0, readinessPercent: 86, deliveriesToday: 6, to: '/fleet/operations-control-tower' },
    workshop: { openJobs: 4, safetyCritical: 1, waitingParts: 1, awaitingRelease: 2, to: '/workshop/issues' },
    compliance: { compliantPercent: 91, documents30: 3, unverified: 1, to: '/compliance' },
    sheq: { openCases: 2, criticalOpen: 0, overdueCapa: 1, to: '/sheq/desk' },
    ict: { openIssues: 3, criticalIssues: 0, assetsAttention: 1, expiringLicenses: 0, trackingHealthy: 40, trackingTotal: 42, score: 92, to: '/ict/issues' },
    people: { active: 120, activeDrivers: 38, driversOnTrip: 11, onLeave: 2, driverUtilizationPercent: 29 },
    governance: { openActions: 5 },
  },
  companyComparison: [
    { company: { id: '1', name: 'Six Continental', shortName: 'SIXC' }, healthScore: 88, readinessPercent: 90, compliancePercent: 86, holds: 2, delayedTrips: 1 },
  ],
};

const finance = {
  currency: 'TZS',
  generatedAt: '2026-10-10T12:00:00.000Z',
  period: { label: 'October 2026' },
  scope: { label: '4 companies' },
  fleet: { totalTrucks: 40, available: 18, inTransit: 12, underMaintenance: 6, activeTrips: 14, delayedTrips: 2, atBorder: 1, utilisationPercent: 35 },
  finance: {
    mtd: { revenue: 120000000, cost: 80000000, result: 40000000, marginPercent: 33, breakdown: [{ key: 'fuel', name: 'Fuel', value: 30000000, to: '/fleet/fuel' }] },
    previous: { revenue: 100000000, cost: 90000000, result: 10000000, marginPercent: 10 },
    ytd: { revenue: 500000000, cost: 300000000, result: 200000000, marginPercent: 40 },
    perTruck: { revenue: 3000000, cost: 2000000 },
    trend: [{ key: '2026-10', month: 'Oct', revenue: 120000000, cost: 80000000, result: 40000000 }],
    note: 'Management operating view.',
  },
  companies: [{ company: { id: '1', shortName: 'SIXC' }, trucks: 20, activeTrips: 8, revenue: 70000000, cost: 40000000, result: 30000000, marginPercent: 43 }],
};

const show = (ui) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{ui}</MemoryRouter></ThemeProvider>);

describe('leadership command dashboards', () => {
  beforeEach(() => {
    apiData.loading = false;
    apiData.error = '';
    apiData.data = executive;
  });

  it('gives the group CEO a performance deck with company comparison', () => {
    auth.user = { role: 'GCEO', firstName: 'Amina' };
    show(<ExecutiveDashboard />);
    expect(screen.getByRole('heading', { name: /Amina/ })).toBeInTheDocument();
    expect(screen.getByText(/Business performance & risk/)).toBeInTheDocument();
    expect(screen.getByText('Group posture')).toBeInTheDocument();
    expect(screen.getByText('Six Continental')).toBeInTheDocument();
    expect(screen.getByText('Fleet & transport')).toBeInTheDocument();
    expect(screen.queryByText('People on the fleet')).not.toBeInTheDocument();
  });

  it('gives the general manager a company operations deck', () => {
    auth.user = { role: 'GENERAL_MANAGER', firstName: 'Baraka' };
    apiData.data = { ...executive, roleView: 'GENERAL_MANAGER' };
    show(<ExecutiveDashboard />);
    expect(screen.getByText(/Company operations/)).toBeInTheDocument();
    expect(screen.getByText('Today on the road')).toBeInTheDocument();
    expect(screen.getByText('People on the fleet')).toBeInTheDocument();
    expect(screen.queryByText('Six Continental')).not.toBeInTheDocument();
  });

  it('gives the super admin platform posture, people and governance', () => {
    auth.user = { role: 'SUPER_ADMIN', firstName: 'Neema' };
    apiData.data = executive;
    show(<ExecutiveDashboard />);
    expect(screen.getByText(/Platform command/)).toBeInTheDocument();
    expect(screen.getByText('Platform posture')).toBeInTheDocument();
    expect(screen.getByText('People on the fleet')).toBeInTheDocument();
    expect(screen.getByText('Open governance actions')).toBeInTheDocument();
    expect(screen.getByText('Six Continental')).toBeInTheDocument();
  });

  it('gives the group CFO a finance command deck', () => {
    auth.user = { role: 'GCFO', firstName: 'Asha' };
    apiData.data = finance;
    show(<CfoDashboard />);
    expect(screen.getByRole('heading', { name: /Asha/ })).toBeInTheDocument();
    expect(screen.getByText(/Group CFO/)).toBeInTheDocument();
    expect(screen.getByText('Revenue · month')).toBeInTheDocument();
    expect(screen.getByText('Where the money goes')).toBeInTheDocument();
    expect(screen.getByText('SIXC')).toBeInTheDocument();
    expect(screen.getByText('Personal desk')).toBeInTheDocument();
  });

  it('gives transport and operations managers a compact command home', () => {
    apiData.data = {
      headline: { fleet: 12, onTrip: 4, ready: 6, workshopHold: 0, complianceHold: 1, sheqHold: 0, driverHold: 0 },
      pulse: { deliveriesToday: 3, borderDelays: 0, criticalExceptions: 0, fuelExceptions: 0, workshopReleases: 1, documents30: 2, changed24h: 0 },
      summary: { needsAction: 2, blockedByMyDepartment: 0, comingNext: 1, changedSinceYesterday: 0, quiet: false },
    };
    auth.user = { role: 'TRANSPORT_MANAGER', firstName: 'Juma' };
    const { unmount } = show(<OpsManagerDashboard />);
    expect(screen.getByRole('heading', { name: 'Transport' })).toBeInTheDocument();
    expect(screen.getByText(/Good (morning|afternoon|evening), Juma/)).toBeInTheDocument();
    // Today's work in one panel: how many things need the manager, then the department signals.
    expect(screen.getByText('Today · 2 need you')).toBeInTheDocument();
    expect(screen.getByText('Department blockers')).toBeInTheDocument();
    expect(screen.getByText('Coming next')).toBeInTheDocument();
    expect(screen.getByText('Changed since yesterday')).toBeInTheDocument();
    unmount();

    auth.user = { role: 'OPERATIONS_MANAGER', firstName: 'Amina' };
    show(<OpsManagerDashboard />);
    expect(screen.getByRole('heading', { name: 'Operations' })).toBeInTheDocument();
    expect(screen.getByText(/Good (morning|afternoon|evening), Amina/)).toBeInTheDocument();
  });
});
