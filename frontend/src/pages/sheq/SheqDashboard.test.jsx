/*
 * The SHEQ command centre turns a page of counts into a handful of verdicts —
 * a tick or a warning on the truck, a share of cases on track. These cases
 * check the verdicts follow the counts, and that an empty SHEQ does not
 * congratulate itself with a 100% it has not earned.
 */
import { act } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import SheqDashboard from './SheqDashboard.jsx';
import { SafetySpotlight, partLink, spotlightLink } from '../../components/dashboard/sheqCommandDeck.jsx';

vi.mock('@google/model-viewer', () => ({}));
const payload = vi.hoisted(() => ({ dashboard: null, controls: {}, spotlight: null }));

vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn((url) => Promise.resolve({ data: { data: url === '/sheq/dashboard' ? payload.dashboard : url === '/sheq/truck-spotlight' ? payload.spotlight : payload.controls } })) },
  getActingCompany: () => 'c1',
}));
vi.mock('../../utils/prefetchRoute.js', () => ({ prefetchRoute: vi.fn() }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil, AreaChart: Pass, Area: Nil, CartesianGrid: Nil, XAxis: Nil, YAxis: Nil };
});

const grid = () => Array.from({ length: 5 }, () => Array(5).fill(0));
const dashboard = (kpis = {}, over = {}) => ({
  kpis: {
    total: 12, open: 4, critical: 1, nearMiss: 2, unassigned: 1, slaOverdue: 0, slaAckOverdue: 0,
    highRiskTrips: 2, criticalRoadPatrol: 0, trucksOnHold: 0, postTripWithDefects: 3, trainingExpired: 0, ppeLowStock: 0,
    correctiveOpen: 12, correctiveOverdue: 2, closureRate: 60,
    inspectionsCompleted: 18, inspectionsFailed: 1, inspectionsDue: 2, toolboxPlanned: 3,
    environmentalOpen: 0, qualityNcrOpen: 2, ...kpis,
  },
  byArea: [{ area: 'SAFETY', count: 3 }, { area: 'QUALITY', count: 1 }],
  bySeverity: [], trend: [],
  recent: [{ id: 'r1', reportNumber: 'SHEQ-1056', serviceArea: 'SAFETY', severity: 'SERIOUS', status: 'SUBMITTED', categoryLabel: 'Minor collision', createdAt: new Date().toISOString() }],
  riskMatrix: { total: 1, cells: (() => { const c = grid(); c[4][3] = 1; return c; })() },
  safety: { lastInjuryAt: new Date(Date.now() - 42 * 864e5 - 3600e3).toISOString(), recordsSince: '2026-01-05T00:00:00Z' },
  topCategories: [{ label: 'Minor collision', count: 5 }, { label: 'Slip or trip', count: 2 }],
  ...over,
});

const paint = async (data) => {
  payload.dashboard = data;
  render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><SheqDashboard /></MemoryRouter></ThemeProvider>);
  await waitFor(() => expect(screen.getByText('SHEQ Command Centre')).toBeInTheDocument());
};

describe('the SHEQ command centre', () => {
  it('lays out every panel of the design', async () => {
    await paint(dashboard());
    for (const label of ['Incidents', 'High-Risk Items', 'Inspections', 'Cases On Track', 'Environmental', 'Quality (NCR)', 'Actions Open',
      'Operational Safety Status', 'SHEQ Performance', 'Incident Trend', 'Incidents by Category', 'Risk Matrix',
      'Recent Incidents', 'Inspections & Audits', 'Actions & Follow-ups']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(document.querySelector('img[src="/images/fleet-truck-howo-side.webp"]')).toBeTruthy();
    expect(screen.getByText('SHEQ-1056 · Minor collision')).toBeInTheDocument();
  });

  it('counts the days since somebody was last hurt', async () => {
    await paint(dashboard());
    expect(screen.getByText('Days Without an Injury')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText(/^Last injury reported/)).toBeInTheDocument();
    for (const label of ['Post-trip Truck Reviews', 'Training & Readiness', 'Most Common Incident Types', 'Cases by Severity', 'Slip or trip']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it('says there is no injury on record instead of counting from nowhere', async () => {
    await paint(dashboard({}, { safety: { lastInjuryAt: null, recordsSince: '2026-01-05T00:00:00Z' } }));
    expect(screen.getByText('No injury on record since 5 Jan 2026')).toBeInTheDocument();
  });

  it('ticks what is clear on the truck and names what is not', async () => {
    await paint(dashboard());
    expect(screen.getByText('Trucks clear')).toBeInTheDocument();
    expect(screen.getByText('3 with defects')).toBeInTheDocument(); // post-trip checks
    expect(screen.queryByText('0 on hold')).toBeNull(); // a clear check shows no count
    expect(screen.getByText('1 to look at')).toBeInTheDocument();
  });

  it('counts a case as on track only when it has an owner and is inside its times', async () => {
    // Four open, one without an owner: three of four on track.
    await paint(dashboard());
    expect(screen.getAllByText('75%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('60%').length).toBeGreaterThan(0); // corrective actions closed
  });

  it('claims no percentage when there are no open cases to judge', async () => {
    await paint(dashboard({ open: 0, unassigned: 0, critical: 0, closureRate: null }));
    expect(screen.getByText('No open cases')).toBeInTheDocument();
    expect(screen.queryByText('100%')).toBeNull();
  });
});

describe('the rotating SHEQ truck', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); payload.spotlight = null; });

  const check = (ok, text) => ({ ok, text });
  const truck = (vehicleId, name, category, over = {}) => ({
    vehicleId, truck: name, driver: 'Asha M.', category, reason: `${name} reason.`,
    checks: { postTrip: check(true, 'Nothing waiting'), hold: check(true, 'No hold'), training: check(true, 'In date'), cases: check(true, 'None open') },
    ...over,
  });
  const spotlight = {
    items: [
      truck('v1', 'T 111 AAA', 'DEFECTS', { checks: { postTrip: check(false, '2 defects'), hold: check(true, 'No hold'), training: check(true, 'In date'), cases: check(false, '1 open case') } }),
      truck('v2', 'T 222 BBB', 'CLEAR', { driver: null }),
    ],
    counts: { DEFECTS: 1, CLEAR: 40 },
    totalTrucks: 41,
  };
  const paintHero = (props) => render(<ThemeProvider theme={buildTheme('light')}><SafetySpotlight spotlight={spotlight} {...props} /></ThemeProvider>);

  it('shows one real truck with its driver and what is wrong with it', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    paintHero();
    expect(screen.getByText('T 111 AAA · Asha M.')).toBeInTheDocument();
    expect(screen.getByText('2 defects')).toBeInTheDocument();
    expect(screen.getByText('1 open case')).toBeInTheDocument();
    expect(screen.getByText(/T 111 AAA reason\./)).toBeInTheDocument();
    expect(screen.getByText('Clear 40')).toBeInTheDocument(); // the chip counts the whole fleet, not the sample
  });

  it('keeps to the trucks with something wrong while there are any, and shows the clear ones on their chip', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    paintHero();
    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.getByText('T 111 AAA · Asha M.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Clear 40'));
    expect(screen.getByText('T 222 BBB · No driver assigned')).toBeInTheDocument();
  });

  it('moves between the trucks with something wrong every 5 seconds by default', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const two = { ...spotlight, items: [spotlight.items[0], truck('v3', 'T 333 CCC', 'HOLD'), spotlight.items[1]] };
    render(<ThemeProvider theme={buildTheme('light')}><SafetySpotlight spotlight={two} /></ThemeProvider>);
    const first = screen.getByText(/· Asha M\./).textContent;
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText(/· Asha M\./).textContent).not.toBe(first);
    expect(screen.queryByText(/T 222 BBB/)).toBeNull();
  });

  it('shows a truck with reported parts in 3D, names the parts, and opens its SHEQ case directly', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const go = vi.fn();
    const reported = { ...spotlight, items: [truck('v9', 'T 141 EQH', 'HOLD', { caseId: 'r2', parts: { CABIN_BODY: { status: 'WARNING', reportId: 'r1' }, TRAILER_CONTAINER: { status: 'CRITICAL', reportId: 'r2' } } })], counts: { HOLD: 1 } };
    render(<ThemeProvider theme={buildTheme('light')}><SafetySpotlight spotlight={reported} onNavigate={go} /></ThemeProvider>);
    expect(screen.getByText('Trailer Container (critical)')).toBeInTheDocument();
    expect(screen.getByText(', Cabin Body (needs attention)')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('model-viewer')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Open SHEQ case →' }));
    expect(go).toHaveBeenCalledWith('/sheq/cases/r2');
    // On hold: straight to its case. A part clicked on the truck: the case it was reported in.
    expect(spotlightLink(reported.items[0])).toBe('/sheq/cases/r2');
    expect(partLink(reported.items[0], { code: 'CABIN_BODY' })).toBe('/sheq/cases/r1');
    // A clear truck: its full truck page. A post-trip checklist (no case): where it is reviewed.
    expect(spotlightLink(spotlight.items[1], { to: null })).toBe('/fleet/vehicles/v2');
    expect(spotlightLink(spotlight.items[0], { to: '/sheq/post-trip-reviews' })).toBe('/sheq/post-trip-reviews');
  });

  it('falls back to the fleet-wide checks when there are no trucks to show', () => {
    render(<ThemeProvider theme={buildTheme('light')}><SafetySpotlight spotlight={{ items: [], counts: {} }} fallbackChecks={[{ label: 'Trucks clear', icon: () => null, ok: true }]} /></ThemeProvider>);
    expect(screen.getByText('Trucks clear')).toBeInTheDocument();
    expect(screen.getByText('All clear')).toBeInTheDocument();
  });

  it('appears on the dashboard once its own read lands', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    payload.spotlight = spotlight;
    await paint(dashboard());
    await waitFor(() => expect(screen.getByText('T 111 AAA · Asha M.')).toBeInTheDocument());
  });
});
