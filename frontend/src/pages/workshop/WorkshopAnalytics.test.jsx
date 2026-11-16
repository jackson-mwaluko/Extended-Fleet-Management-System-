import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const vehicleCosts = [
  { vehicleId: 'a', registrationNumber: 'T309ENH', make: 'HOWO', jobs: 4, cost: 900000, downtimeDays: 6, periodJobs: 1, periodCost: 100000, periodDowntimeDays: 1 },
  { vehicleId: 'b', registrationNumber: 'T307ENH', jobs: 2, cost: 1500000, downtimeDays: 2, periodJobs: 2, periodCost: 400000, periodDowntimeDays: 3 },
  { vehicleId: 'c', registrationNumber: 'T265EMK', jobs: 0, cost: 0, downtimeDays: 0, periodJobs: 0, periodCost: 0, periodDowntimeDays: 0 },
];
const analytics = {
  period: { workOrders: 26, completed: 18, turnaroundDays: 2.8, firstFixRate: 92, cost: 500000 },
  previous: { workOrders: 24, completed: 16, turnaroundDays: 3.4, firstFixRate: 88, cost: 250000 },
  monthTrend: [{ month: 'Oct', jobs: 3, cost: 200000 }, { month: 'Nov', jobs: 5, cost: 500000 }],
  byStatus: [{ status: 'REPORTED', count: 1 }, { status: 'RELEASED', count: 6 }],
  operationalImpact: [{ impact: 'GROUNDED', count: 1 }],
  vehicleCosts,
};
const truck = { vehicle: { registrationNumber: 'T307ENH', status: 'AVAILABLE' }, summary: { totalJobs: 2, openJobs: 0, totalSpend: 1500000, avgDowntimeDays: 1 }, recentJobs: [{ id: 'j', jobNumber: 'WJ-9', description: 'Brake pads', status: 'RELEASED', createdAt: '2026-11-02T00:00:00Z' }], maintenance: [] };
const http = vi.hoisted(() => ({ gets: [] }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url, opts) => { http.gets.push([url, opts?.params]); return { data: { data: url.includes('/360') ? truck : analytics } }; }),
} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'WORKSHOP_MANAGER' } }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: WorkshopAnalytics, rankTrucks, insightsFrom } =await import('./WorkshopAnalytics.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><WorkshopAnalytics /></ThemeProvider>);

describe('workshop analytics', () => {
  it('ranks trucks for the period or all time, hiding idle trucks', () => {
    expect(rankTrucks(vehicleCosts).map((v) => v.registrationNumber)).toEqual(['T307ENH', 'T309ENH']);
    expect(rankTrucks(vehicleCosts, { scope: 'all', sort: 'jobs' }).map((v) => v.registrationNumber)).toEqual(['T309ENH', 'T307ENH']);
    expect(rankTrucks(vehicleCosts, { withJobsOnly: false })).toHaveLength(3);
    expect(rankTrucks(vehicleCosts, { query: '309' })).toHaveLength(1);
  });

  it('reads the figures into plain insights', () => {
    const titles = insightsFrom(analytics).map((i) => i.title);
    expect(titles).toEqual(['1 truck grounded', 'T307ENH cost the most', 'Repairs are faster']);
    expect(insightsFrom({})[0].title).toBe('A quiet period');
  });

  it('shows the period figures with their changes and opens a truck', async () => {
    show();
    expect(await screen.findByText('Cost by truck')).toBeInTheDocument();
    expect(screen.getByText('+8%')).toBeInTheDocument();
    expect(screen.getByText('-0.6')).toBeInTheDocument();
    expect(screen.getByText('+4 pp')).toBeInTheDocument();
    expect(screen.getByText('+100%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Show the 1 truck with no jobs/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open T307ENH' }));
    expect(await screen.findByText('Brake pads')).toBeInTheDocument();
    await waitFor(() => expect(http.gets.some(([u]) => u === '/workshop/vehicles/b/360')).toBe(true));
  });
});
