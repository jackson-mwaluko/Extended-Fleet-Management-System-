import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const daysAhead = (n) => new Date(Date.now() + n * 864e5).toISOString();
const weekTrend = [3, 4, 5, 4, 6, 6, 7, 9].map((c, i) => ({ week: `W${37 + i}`, created: c, completed: c - 1 }));
const analytics = {
  kpis: {}, byStatus: [], operationalImpact: [], monthTrend: [],
  maintenance: { totalPlans: 20, overdue: 3, due: 4, dueSoon: 10 },
  alerts: { safetyCriticalOpen: 0, waitingParts: 2, awaitingRelease: 0, grounded: 0 },
  weekTrend,
  period: { workOrders: 26, completed: 18, turnaroundDays: 2.8, firstFixRate: 92, inWorkshopAtStart: 0, inWorkshopAtEnd: 2 },
  previous: { workOrders: 24, completed: 16, turnaroundDays: 3.4, firstFixRate: 88 },
  fleetStatus: { total: 82, operational: 72, inWorkshop: 8, outOfService: 2 },
  inventory: { totalItems: 1248, lowStock: 12, outOfStock: 3 },
  bays: { capacity: 10, inUse: 8, available: 2, utilization: 80 },
};
const queue = { pending: [], jobs: [
  { id: 'j1', vehicleId: 'v1', vehicle: { registrationNumber: 'T 456 ABZ', make: 'HOWO', model: '430', currentOdometer: '482560' }, description: 'Engine service (major)', jobNumber: 'WJ-1', status: 'UNDER_REPAIR', createdAt: daysAgo(2), expectedReadyAt: daysAhead(2) },
  { id: 'j2', vehicleId: 'v2', vehicle: { registrationNumber: 'T 789 CDE' }, description: 'Clutch replacement', jobNumber: 'WJ-2', status: 'WAITING_FOR_PARTS', createdAt: daysAgo(5) },
] };
const due = [{ id: 'p1', taskName: 'Periodic service (10,000 km)', vehicle: { registrationNumber: 'T 987 HJK' }, due: { status: 'DUE_SOON', nextDueDate: '2026-11-18T00:00:00Z', reasons: ['Due in 3 day(s)'] } }];
const http = vi.hoisted(() => ({ put: vi.fn(async () => ({})), patch: vi.fn(async () => ({})), gets: [] }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url, opts) => { http.gets.push([url, opts?.params]); return { data: { data: url.endsWith('/analytics') ? analytics : url.endsWith('/queue') ? queue : due } }; }),
  put: (...a) => http.put(...a),
  patch: (...a) => http.patch(...a),
} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'WORKSHOP_MANAGER' } }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: WorkshopDashboard, pctChange, daysIn, etaText, rangePresets } = await import('./WorkshopDashboard.jsx');

function Where() { const l = useLocation(); return <p>at {l.pathname}{l.search}</p>; }
const show = () => render(
  <MemoryRouter initialEntries={['/workshop']}>
    <ThemeProvider theme={buildTheme('light')}>
      <Routes><Route path="/workshop" element={<WorkshopDashboard />} /><Route path="/workshop/issues" element={<Where />} /></Routes>
    </ThemeProvider>
  </MemoryRouter>,
);

describe('workshop dashboard', () => {
  it('words changes, time in, the ETA and the date ranges', () => {
    expect(pctChange(26, 24)).toBe(8);
    expect(pctChange(5, 0)).toBe(100);
    expect(pctChange(null, 3)).toBeNull();
    const now = new Date('2026-11-15T12:00:00Z');
    expect(daysIn('2026-11-15T08:00:00Z', now)).toBe('Today');
    expect(etaText('2026-11-14T17:00:00Z', '2026-11-12T08:00:00Z')).toMatch(/14 Nov 2026 \(2 days\)/);
    expect(etaText(null)).toBe('Not set');
    const presets = rangePresets(new Date(2026, 10, 17));
    expect(presets[0]).toMatchObject({ label: 'This month', from: '2026-11-01', to: '2026-11-17' });
    expect(presets.find((p) => p.key === 'lastMonth')).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('shows the figures with their changes, the truck in service and the queue', async () => {
    show();
    expect(await screen.findByText('Vehicle in Service')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'T 456 ABZ repair progress' })).toHaveAttribute('aria-valuenow', '65');
    expect(screen.getByText('482,560 km')).toBeInTheDocument();
    expect(screen.getByText('+8%')).toBeInTheDocument();
    expect(screen.getByText('-0.6')).toBeInTheDocument();
    expect(screen.getByText('+4 pp')).toBeInTheDocument();
    expect(screen.getByText('+20 pp')).toBeInTheDocument();
    expect(screen.getByText('1,248')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('ETA')).toBeInTheDocument();
    fireEvent.click(within(table).getByText('Clutch replacement'));
    expect(await screen.findByText('at /workshop/issues?job=j2')).toBeInTheDocument();
  });

  it('asks again for another date range', async () => {
    show();
    await screen.findByText('Vehicle in Service');
    fireEvent.click(screen.getByRole('button', { name: 'Date range' }));
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    const last = rangePresets().find((p) => p.key === 'lastMonth');
    await waitFor(() => expect(http.gets.some(([u, p]) => u === '/workshop/analytics' && p?.from === last.from && p?.to === last.to)).toBe(true));
  });

  it('lets the workshop manager set an ETA and the bay capacity', async () => {
    show();
    await screen.findByText('Vehicle in Service');
    fireEvent.click(screen.getByRole('button', { name: 'Set ETA for T 456 ABZ' }));
    fireEvent.change(screen.getByLabelText('Ready by'), { target: { value: '2026-11-20' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/workshop/jobs/j1/advance', { expectedReadyAt: '2026-11-20T17:00:00' }, { _silent: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Set bay capacity' }));
    fireEvent.change(screen.getByLabelText('Bay capacity'), { target: { value: '12' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/workshop/settings/bays', { capacity: 12 }, { _silent: true }));
  });
});
