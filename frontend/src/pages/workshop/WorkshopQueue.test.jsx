import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const queue = {
  pending: [],
  jobs: [
    { id: 'j1', jobNumber: 'WJ-2026-000001', vehicleId: 'v1', vehicle: { id: 'v1', registrationNumber: 'T141EQH' }, source: 'SHEQ', status: 'UNDER_REPAIR', severity: 'CRITICAL', operationalImpact: 'MONITOR', defect: 'Damage in accident', description: 'Front bumper damaged', assignedToId: 'u9', assignedToName: 'Ali Mswahili', createdAt: daysAgo(3) },
    { id: 'j2', jobNumber: 'WJ-2026-000002', vehicleId: 'v2', vehicle: { id: 'v2', registrationNumber: 'T224DWR' }, source: 'WORKSHOP', status: 'REPORTED', severity: 'HIGH', operationalImpact: 'GROUNDED', defect: 'Engine overheating', createdAt: daysAgo(1) },
  ],
};
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { jobNumber: 'WJ-2026-000003' } } })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url === '/workshop/queue' ? queue
    : url === '/workshop/vehicles' ? [{ id: 'v2', registrationNumber: 'T224DWR', make: 'HOWO', status: 'AVAILABLE' }]
      : url === '/workshop/jobs/j1' ? { ...queue.jobs[0], parts: [], history: [], components: [{ code: 'FRONT_BUMPER', name: 'Front bumper' }], totalCost: 0, currency: 'TZS' }
        : [] } })),
  post: (...a) => http.post(...a),
  patch: vi.fn(),
}, getActingCompany: () => null }));
const who = vi.hoisted(() => ({ role: 'WORKSHOP_MANAGER' }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: who.role } }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {}, warning: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));
vi.mock('../../components/fleet/Truck3DViewer.jsx', () => ({ default: ({ truckNumber }) => <div>3D truck {truckNumber}</div> }));
const { default: WorkshopQueue, toIssues, filterIssues, lastSevenDays, tcStep } = await import('./WorkshopQueue.jsx');

const show = (role = 'WORKSHOP_MANAGER') => { who.role = role; return render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><WorkshopQueue /></ThemeProvider></MemoryRouter>); };

describe('workshop queue', () => {
  it('puts every issue in one group and filters the list', () => {
    const issues = toIssues({ ...queue, pending: [{ reportId: 'r1', report: { reportNumber: 'SR-1', severity: 'SERIOUS', createdAt: daysAgo(0) }, vehicle: null }] });
    expect(issues.map((i) => i.group)).toEqual(['REPORT', 'WORKSHOP', 'BLOCKING']);
    expect(issues[0].priority).toBe('HIGH');
    expect(filterIssues(issues, { group: 'BLOCKING' }).map((i) => i.id)).toEqual(['j2']);
    expect(filterIssues(issues, { priority: 'CRITICAL' }).map((i) => i.id)).toEqual(['j1']);
    expect(filterIssues(issues, { assignee: '__none' }).map((i) => i.id)).toEqual(['r1', 'j2']);
    expect(filterIssues(issues, { query: 'overheat' }).map((i) => i.id)).toEqual(['j2']);
    expect(lastSevenDays([daysAgo(0), daysAgo(0), daysAgo(3)]).map((d) => d.count)).toEqual([0, 0, 0, 1, 0, 0, 2]);
  });

  it('shows the table with priority, assignee and the truck picture, and filters by tab', async () => {
    show();
    const row = await screen.findByRole('row', { name: 'Open WJ-2026-000001' });
    expect(row.querySelector('img[src*="fleet-truck"]')).toBeTruthy();
    expect(within(row).getByText('Critical')).toBeInTheDocument();
    expect(within(row).getByText('Ali Mswahili')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 2 of 2 issues')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Off the Road (1)' }));
    expect(screen.queryByRole('row', { name: 'Open WJ-2026-000001' })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Open WJ-2026-000002' })).toBeInTheDocument();
  });

  it('opens a job card with the 3D truck, the problem and the parts on it', async () => {
    show();
    fireEvent.click(await screen.findByRole('row', { name: 'Open WJ-2026-000001' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('3D truck T141EQH')).toBeInTheDocument();
    expect(within(dialog).getByText('Front bumper')).toBeInTheDocument();
  });

  it('gives a TC a simple view: their trucks as cards with when each is back', async () => {
    show('TRANSPORT_COORDINATOR');
    expect(await screen.findByText('My Trucks in the Workshop')).toBeInTheDocument();
    expect(screen.queryByText('Quick Actions')).not.toBeInTheDocument();
    expect(screen.queryByRole('row')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open T141EQH' })).toBeInTheDocument();
    expect(screen.getAllByText('Workshop has not set a date yet')).toHaveLength(2);
    expect(tcStep({ kind: 'report' })).toBe(0);
    expect(tcStep({ kind: 'job', status: 'UNDER_REPAIR' })).toBe(1);
    expect(tcStep({ kind: 'job', status: 'COMPLETED' })).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Open T141EQH' }));
    expect(await within(await screen.findByRole('dialog')).findByText('3D truck T141EQH')).toBeInTheDocument();
  });

  it('lets a TC report a truck problem', async () => {
    show('TRANSPORT_COORDINATOR');
    await screen.findByText('My Trucks in the Workshop');
    fireEvent.click(screen.getByRole('button', { name: 'Report a truck problem' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Truck'), { target: { value: 'T224' } });
    fireEvent.click(await screen.findByRole('option', { name: /T224DWR/ }));
    fireEvent.change(within(dialog).getByLabelText('What is wrong?'), { target: { value: 'Brakes squealing' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Trip blocker/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to Workshop' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/jobs', expect.objectContaining({ vehicleId: 'v2', defect: 'Brakes squealing', operationalImpact: 'TRIP_BLOCKER' }), { _silent: true }));
  });
});
