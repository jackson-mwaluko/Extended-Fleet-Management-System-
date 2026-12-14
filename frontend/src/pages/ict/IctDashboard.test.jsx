import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
const data = vi.hoisted(() => ({ value: null, calls: [] }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url, opts) => { data.calls.push([url, opts?.params]); return { data: data.value, loading: false, error: '', refresh: vi.fn() }; } }));
const perms = vi.hoisted(() => ({ list: [] }));
vi.mock('../../utils/permissions.js', () => ({ usePermissions: () => ({ can: (p) => perms.list.includes(p) }) }));
const nav = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => nav.fn }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: IctDashboard, tickEvery } = await import('./IctDashboard.jsx');
const wrap = (ui) => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider></MemoryRouter>);

const dashboard = {
  range: 30,
  cards: { openIssues: 24, inProgress: 9, raised: 30, raisedChangePct: 20, resolvedThisMonth: 87, resolvedChangePct: 15, totalAssets: 346, assignedAssets: 300, activeUsers: 128, activeLicences: 96, licenceSeats: 410, expiringLicences: 2, slaBreached: 1 },
  trend: Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, opened: i % 5, resolved: i % 3 })),
  byCategory: [{ key: 'HARDWARE', label: 'Hardware', value: 31, sharePct: 28 }, { key: 'SOFTWARE', label: 'Software', value: 24, sharePct: 22 }, { key: 'OTHER', label: 'Other', value: 20, sharePct: 18 }],
  assetStatus: [{ key: 'LAPTOP', label: 'Laptops', types: ['LAPTOP'], value: 142 }, { key: 'NETWORK', label: 'Network devices', types: ['ROUTER', 'SWITCH'], value: 18 }],
  recent: [
    { id: 'r1', number: 'ICT-4187', subject: 'Laptop screen not working', requestedBy: 'Operations', priority: 'HIGH', status: 'IN_PROGRESS', createdAt: '2026-12-10T11:20:00Z', link: '/ict/issues/r1' },
    { id: 'r2', number: 'SR-2026-000010', subject: 'New user account setup', requestedBy: 'HR', priority: 'MEDIUM', status: 'OPEN', createdAt: '2026-12-10T10:05:00Z', link: '/ict/issues/r2' },
  ],
};

beforeEach(() => { vi.clearAllMocks(); data.value = dashboard; data.calls = []; perms.list = []; });

describe('ICT dashboard', () => {
  it('shows the key figures with their change, and alerts SLA breaches and expiring licences', () => {
    wrap(<IctDashboard />);
    expect(screen.getByText('ICT Operations')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
    expect(screen.getByText('+20%')).toBeInTheDocument();
    expect(screen.getByText('87')).toBeInTheDocument();
    expect(screen.getByText('+15%')).toBeInTheDocument();
    expect(screen.getByText('346')).toBeInTheDocument();
    expect(screen.getByText('410 seats')).toBeInTheDocument();
    expect(screen.getByText('1 issue past the SLA · 2 licences expiring')).toBeInTheDocument();
  });

  it('shows tickets by category, asset status and the latest tickets', () => {
    wrap(<IctDashboard />);
    expect(screen.getByText('Hardware')).toBeInTheDocument();
    expect(screen.getByText('28%')).toBeInTheDocument();
    expect(screen.getByText('75')).toBeInTheDocument(); // total in the donut
    expect(screen.getByRole('button', { name: 'Network devices: 18' })).toBeInTheDocument();
    const row = screen.getByText('ICT-4187').closest('tr');
    expect(within(row).getByText('High')).toBeInTheDocument();
    expect(within(row).getByText('In progress')).toBeInTheDocument();
    expect(within(row).getByText('Operations')).toBeInTheDocument();
    fireEvent.click(row);
    expect(nav.fn).toHaveBeenCalledWith('/ict/issues/r1');
  });

  it('changes the period of the tickets chart', () => {
    wrap(<IctDashboard />);
    fireEvent.mouseDown(screen.getByLabelText('Period'));
    fireEvent.click(screen.getByRole('option', { name: 'Last 7 days' }));
    expect(data.calls.at(-1)).toEqual(['/dashboard/ict', { days: 7 }]);
    expect(tickEvery(90)).toBe(15);
  });

  it('offers quick actions by permission', () => {
    wrap(<IctDashboard />);
    expect(screen.getByRole('button', { name: 'Raise IT request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create user account' })).not.toBeInTheDocument();
    perms.list = ['access.user.manage', 'access.user.view', 'ict.asset.manage', 'ict.dashboard.view'];
    wrap(<IctDashboard />);
    for (const name of ['Create user account', 'Register new asset', 'Manage licences', 'Security & access', 'View ICT reports']) expect(screen.getAllByRole('button', { name }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Raise IT request' })[0]);
    expect(nav.fn).toHaveBeenCalledWith('/report?serviceArea=ICT');
  });

  it('follows the Text size setting', async () => {
    perms.list = ['access.user.manage', 'access.user.view', 'ict.asset.manage', 'ict.dashboard.view'];
    const ready = async () => { await screen.findAllByText('ICT-4187'); await new Promise((r) => setTimeout(r, 50)); };
    const lists = await textAtScales(<IctDashboard />, ready);
    const [normal] = await textAtScales(<IctDashboard />, ready, [1]);
    expect([...textSizeProblems(lists), ...unsizedText(normal)]).toEqual([]);
  }, 30000);
});
