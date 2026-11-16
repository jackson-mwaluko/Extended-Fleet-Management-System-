import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const dashboard = {
  shift: null, assignments: [], summary: { inMyArea: 1, needsAttention: 0, assistanceOpen: 0, inspectionsToday: 0, emergencies: 0 },
  priority: [{ id: 'v2', registrationNumber: 'T145EQH', openAssistance: 0, holds: [{ source: 'COMPLIANCE', severity: 'CRITICAL', reason: 'Insurance expired' }], trip: { number: 'TRP-1', origin: 'DAR', destination: 'NDOLA' } }],
  coverage: [{ id: 'v2', registrationNumber: 'T145EQH', trailer: { registrationNumber: 'T611EQH' }, driver: { name: 'MBONYA SHEKA', phone: '0711' }, trip: { number: 'TRP-1', status: 'IN_TRANSIT', origin: 'DAR', destination: 'NDOLA' }, lastPatrolAt: null, findings: 2, lastLocation: { lat: -6.8, lng: 39.2, at: new Date().toISOString() } }],
  assistance: [], emergencies: [],
  period: {
    scope: 'MINE', now: { trucksUnderPatrol: 1, patrols: 12, incidents: 3, complianceIssues: 2, responseMinutes: 18, coveragePercent: 96.8 },
    change: { patrols: 12, incidents: 40, complianceIssues: -25, responseMinutes: -32, coveragePercent: 1.6 },
    coverageTrend: [{ date: '2026-10-20', percent: 90 }, { date: '2026-11-15', percent: 96.8 }],
    today: { total: 1, notYet: 1, clear: 0, findings: 0, escalated: 0 }, followUps: { open: 3, pendingVerification: 3, overdue: 0 },
  },
  meta: { message: 'No active Road Patrol coverage is assigned. My Patrol is temporarily showing all active trips.' },
};
const trucks = [
  { id: 'v1', registrationNumber: 'T157EQH', operationalState: 'IDLE', driver: { name: 'IDRISA NUHU MWALIMU', phone: '0700' }, coordinator: { name: 'FRANK OLUOCH' }, trailer: { registrationNumber: 'T623EQH' } },
  { id: 'v2', registrationNumber: 'T145EQH', operationalState: 'ON_TRIP', driver: { name: 'MBONYA' }, holds: [{ reason: 'Insurance expired' }], trip: { number: 'TRP-1', origin: 'DAR', destination: 'NDOLA' } },
];
const http = vi.hoisted(() => ({ get: null }));
const emergencies = [{ id: 'e1', reference: 'EMG-7', status: 'NEW', category: 'BREAKDOWN', description: 'Engine stopped near Morogoro', createdAt: new Date().toISOString(), vehicle: { id: 'v1', registrationNumber: 'T157EQH' } }];
const assistance = [{ id: 'a1', reference: 'AST-3', status: 'ACKNOWLEDGED', severity: 'SERIOUS', assistanceType: 'TYRE', registrationNumber: 'T145EQH', vehicleId: 'v2', createdAt: new Date().toISOString() }];
const mapRows = [{ id: 'v2', registrationNumber: 'T145EQH', operationalState: 'ON_TRIP', lastLocation: { lat: -6.9, lng: 39.3, source: 'GPS', at: new Date().toISOString() } }];
const coverage = [{ id: 'c1', title: 'Dar – Morogoro', coverageType: 'CORRIDOR', isActive: true, corridorStart: 'Dar', corridorEnd: 'Morogoro', officer: { firstName: 'Asha', lastName: 'Mussa' } }];
const pick = (url) => (url.includes('/trucks') ? trucks : url.includes('/emergencies') ? emergencies : url.includes('/assistance') ? assistance : url.includes('/map') ? mapRows : url.includes('/assignments') ? coverage : url.includes('/officers') ? { officers: [], routes: [] } : url.includes('/inspections') ? [] : dashboard);
http.get = vi.fn(async (url) => ({ data: { data: pick(url), meta: url.includes('/assignments') ? { canManage: true } : {} } }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => http.get(...a), post: vi.fn(), patch: vi.fn() } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: RoadPatrol } = await import('./RoadPatrol.jsx');

describe('my patrol', () => {
  it('shimmers first, then shows the title row, the tiles and one coverage warning, not two', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><RoadPatrol view="dashboard" /></MemoryRouter></ThemeProvider>);
    expect(screen.getByRole('status', { name: 'Loading road patrol' })).toBeInTheDocument();
    expect(await screen.findByText("Today's Patrol")).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading road patrol' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Road Patrol Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open assistance/ })).toBeInTheDocument();
    expect(screen.getByText('No patrol coverage is assigned to you yet.')).toBeInTheDocument();
    expect(screen.queryByText(/temporarily showing all active trips/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start patrol' })).toBeDisabled();
  });
});

describe('search fleet', () => {
  it('shows each truck as a card with its trouble, and narrows by state', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><RoadPatrol view="fleet" /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('T157EQH')).toBeInTheDocument();
    expect(screen.getByText('Insurance expired')).toBeInTheDocument();
    expect(screen.getByText('2 trucks')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'On trip' }));
    await waitFor(() => expect(http.get).toHaveBeenLastCalledWith('/fleet/roadpatrol/trucks', expect.objectContaining({ params: expect.objectContaining({ operationalState: 'ON_TRIP' }) })));
  });
});

const view = (v) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><RoadPatrol view={v} /></MemoryRouter></ThemeProvider>);

describe('the other patrol tabs', () => {
  it('emergencies: one card each, with the next step', async () => {
    view('emergencies');
    expect(await screen.findByText('Engine stopped near Morogoro')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
    expect(screen.getByText('1 emergency')).toBeInTheDocument();
  });

  it('assistance: shows how far the case has come and offers the next step', async () => {
    view('assistance');
    expect(await screen.findByText('AST-3')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Progress: acknowledged$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'On my way' })).toBeInTheDocument();
  });

  it('map: asks for location when it is off, and places trucks on the radar when it is on', async () => {
    const { unmount } = view('map');
    expect(await screen.findByText('Location is off')).toBeInTheDocument();
    unmount();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok) => ok({ coords: { latitude: -6.8, longitude: 39.28 } }) } });
    view('map');
    expect(await screen.findByRole('img', { name: '1 trucks around you' })).toBeInTheDocument();
    delete navigator.geolocation;
  });

  it('reports: three export formats', async () => {
    view('reports');
    expect(await screen.findByText('Export my patrol day')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /PDF/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Excel/ })).toBeInTheDocument();
  });

  it('coverage: each officer with their corridor, and the assign button for managers', async () => {
    view('assignments');
    expect(await screen.findByText('Dar – Morogoro')).toBeInTheDocument();
    expect(screen.getByText('Dar → Morogoro')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign coverage' })).toBeInTheDocument();
  });

  it('shows the period figures, the priority reason and each truck with its findings', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><RoadPatrol view="dashboard" /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByRole('button', { name: 'Patrols Completed 12' })).toBeInTheDocument();
    expect(screen.getByText('18 min')).toBeInTheDocument();
    expect(screen.getByText('+40%')).toBeInTheDocument();
    expect(screen.getByText(/Compliance hold — Insurance expired/)).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('Trucks in My Coverage (1)')).toBeInTheDocument();
    expect(screen.getByText('MBONYA SHEKA')).toBeInTheDocument();
    expect(screen.getByText('Never')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inspect T145EQH' })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/roadpatrol/dashboard', { params: { from: expect.any(String), to: expect.any(String) } });
  });
});
