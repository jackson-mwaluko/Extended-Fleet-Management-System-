import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const summary = {
  days: 90,
  totals: { trucks: 120, trailers: 95, trucksInactive: 3, trailersInactive: 1, truckStatus: { AVAILABLE: 80, ON_TRIP: 40 }, trailerStatus: { AVAILABLE: 95 } },
  added: { trucks7: 2, trucks30: 6, trucksMonth: 4, trailers7: 1, trailers30: 3, trailersMonth: 2 },
  gaps: { trucksNoTc: 5, trucksNoDriver: 7, trailersUnhooked: 9, withoutCompliance: 1 },
  perWeek: [{ weekStart: '2026-11-10', trucks: 2, trailers: 1 }],
  recent: [
    { id: 'v1', kind: 'TRUCK', registrationNumber: 'T 100 AAA', description: 'HOWO 2024', createdAt: '2026-11-15', addedBy: 'Asha', coordinator: 'Neema', isActive: true, complianceDocuments: 0 },
    { id: 't1', kind: 'TRAILER', registrationNumber: 'T 200 BBB', description: 'Flatbed', createdAt: '2026-11-14', addedBy: 'Import / HR feed', hookedTo: 'T 100 AAA', isActive: true, complianceDocuments: 3 },
  ],
};
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: summary } })) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/FleetBulkImport.jsx', () => ({ default: ({ buttonLabel }) => <button type="button">{buttonLabel}</button> }));
vi.mock('recharts', async () => {
  const Pass = ({ children }) => <div>{children}</div>;
  return { ResponsiveContainer: Pass, BarChart: Pass, Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null, Legend: () => null };
});

const { default: FleetRegister, filterRecent } = await import('./FleetRegister.jsx');

describe('Fleet Register', () => {
  it('filters additions by type, compliance and search', () => {
    expect(filterRecent(summary.recent, { kind: 'TRAILER' }).map((r) => r.id)).toEqual(['t1']);
    expect(filterRecent(summary.recent, { compliance: 'MISSING' }).map((r) => r.id)).toEqual(['v1']);
    expect(filterRecent(summary.recent, { search: 't100' }).map((r) => r.id)).toEqual(['v1', 't1']);
  });

  it('shows totals, bulk upload, and the latest additions with their compliance', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><FleetRegister /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('120')).toBeInTheDocument();
    expect(screen.getAllByText('95').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Bulk upload trucks' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bulk upload trailers' })).toBeInTheDocument();
    expect(screen.getByText('No documents')).toBeInTheDocument();
    expect(screen.getByText('3 docs')).toBeInTheDocument();
    expect(screen.getByText('On T 100 AAA')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /No compliance documents/ }));
    await waitFor(() => expect(screen.queryByText('3 docs')).not.toBeInTheDocument());
  });

  it('shows the additions as a list when asked, and remembers it', async () => {
    localStorage.removeItem('fleetops.view.fleetRegister');
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><FleetRegister /></MemoryRouter></ThemeProvider>);
    await screen.findByText('120');
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(localStorage.getItem('fleetops.view.fleetRegister')).toBe('list');
    expect(screen.getByText('Make / model')).toBeInTheDocument();
    expect(screen.getByText('HOWO 2024')).toBeInTheDocument();
    expect(screen.getByText('On T 100 AAA')).toBeInTheDocument();
    localStorage.removeItem('fleetops.view.fleetRegister');
  });
});
