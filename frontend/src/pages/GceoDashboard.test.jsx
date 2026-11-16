import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const live = {
  roleView: 'GROUP_EXECUTIVE', readinessPending: false, scope: { label: '4 companies' },
  headline: { fleet: 286, onTrip: 142, ready: 265, workshopHold: 6 },
  attention: [{ key: 'borderDelays', label: 'Border Delays', value: 2, severity: 'warning', to: '/fleet/trips' }],
  modules: { fleet: { readinessPercent: 92 }, compliance: { compliantPercent: 100, expired: 0, missing: 0 }, sheq: { openCases: 3, overdueCapa: 1 } },
  companyComparison: [{ company: { id: 'c1', name: 'Six Continental', shortName: 'SIXC' }, healthScore: 91, readinessPercent: 93, compliancePercent: 100, holds: 1, delayedTrips: 0 }],
};
const period = {
  currency: 'TZS', period: { from: '2026-10-17T00:00:00Z', to: '2026-11-16T00:00:00Z', days: 30 }, previous: { from: '2026-09-17T00:00:00Z', to: '2026-10-17T00:00:00Z' },
  fleet: { total: 286, addedInPeriod: 3, activeTrips: 142, delayedTrips: 4 },
  trips: { completed: 1268, previous: 1163, change: 9, onTimePercent: 92.1, previousOnTime: 88.7, onTimeChange: 3.4, series: [{ date: '2026-10-20', completed: 100 }, { date: '2026-11-15', completed: 1268 }] },
  utilisation: { percent: 88.4, previous: 81.6 },
  cost: { total: 8.64e9, previous: 8.38e9, change: 3.1, perTrip: 6.8e6, previousPerTrip: 7e6, trend: [{ key: '2026-10', month: 'Oct', cost: 8.3e9 }, { key: '2026-11', month: 'Nov', cost: 8.64e9 }] },
  fuel: { litresPer100Km: 28.6, previous: 29.4 },
  workshop: { turnaroundDays: 3.4, previous: 3.9, completed: 40 },
  safety: { score: 97.4, previous: 95.8, cases: 2, fines: 5, previousFines: 7 },
  regions: [{ name: 'Mwanza', trucks: 12 }, { name: 'Dodoma', trucks: 7 }],
  alerts: [{ key: 'v-1', kind: 'TRUCK', severity: 'critical', title: 'T236ETR – off the road (accident)', at: new Date().toISOString(), to: '/fleet/operations-control-tower' }],
};

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: { get: (...a) => http.get(...a) }, setActingCompany: vi.fn() }));
vi.mock('../api/useApiData.js', () => ({ useApiData: (url) => (url === '/fleet/status'
  ? { data: { totals: { total: 286, ready: 265, onTrip: 12, notReady: 9, readyPercent: 92.7 } }, loading: false, refresh: vi.fn() }
  : { data: live, loading: false, refreshing: false, refresh: vi.fn(), merge: vi.fn() }) }));
vi.mock('../utils/navigationExperience.js', () => ({ useNavigationExperience: () => ({ filteredNav: [{ items: ['/fleet/reports', '/fleet/operations-control-tower', '/fleet/trips', '/compliance', '/sheq'].map((path) => ({ path })) }] }) }));
vi.mock('../components/dashboard/FleetStatusBoard.jsx', () => ({ useFleetStatus: () => ({ data: { totals: { total: 286, ready: 265, onTrip: 12, notReady: 9, readyPercent: 92.7 } }, loading: false, refresh: vi.fn() }) }));
const { default: GceoDashboard, insightsFrom, money } = await import('./GceoDashboard.jsx');

http.get.mockImplementation(async (url) => ({ data: { data: url === '/dashboard/executive/period' ? period : live } }));
const show = () => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><GceoDashboard /></ThemeProvider></MemoryRouter>);

describe('GCEO dashboard', () => {
  it('writes money short', () => {
    expect(money(8.64e9)).toBe('TZS 8.64B');
    expect(money(6.8e6, 'USD')).toBe('USD 6.8M');
    expect(money(null)).toBe('—');
  });

  it('says only what can be compared', () => {
    const lines = insightsFrom(period).map((i) => `${i.text}${i.strong}${i.after || ''}`);
    expect(lines[0]).toBe('Fleet utilisation rose by 6.8 pp to 88.4%');
    expect(lines[1]).toBe('Safety score improved by 1.6 pp to 97.4%');
    expect(lines[2]).toBe('Workshop turnaround down by 12.8% (3.4 days)');
    expect(insightsFrom({ utilisation: { percent: 50, previous: null } })).toEqual([]);
  });

  it('shows the period figures with their change, and asks for the chosen dates', async () => {
    show();
    expect((await screen.findAllByText('1,268', {}, { timeout: 3000 })).length).toBe(3);
    expect(screen.getByRole('heading', { name: 'GCEO Dashboard' })).toBeInTheDocument();
    expect(screen.getAllByText('TZS 8.64B').length).toBeGreaterThan(0);
    expect(screen.getByText('92.1%')).toBeInTheDocument();
    expect(screen.getByText('28.6 L/100km')).toBeInTheDocument();
    expect(screen.getByText('Mwanza')).toBeInTheDocument();
    expect(screen.getByText('T236ETR – off the road (accident)')).toBeInTheDocument();
    expect(screen.getByText('Six Continental')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/dashboard/executive/period', expect.objectContaining({ params: expect.objectContaining({ from: expect.any(String), to: expect.any(String) }) }));
  });

  it('opens a workspace from a quick action', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /View Reports/ }));
  });
});
