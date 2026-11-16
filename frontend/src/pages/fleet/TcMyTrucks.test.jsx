import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const rows = [
  { vehicle: { id: 'v1', registrationNumber: 'T101EPN', status: 'AVAILABLE' }, trailer: { registrationNumber: 'T795EPU' }, driver: { id: 'd1', displayName: 'Sija Hashim', phone: '+255768887487' }, readiness: { eligible: true, status: 'READY' }, currentLocation: { label: 'Dar es Salaam (Yard)', at: new Date(Date.now() - 120000).toISOString() } },
  { vehicle: { id: 'v2', registrationNumber: 'T158EQH', status: 'AVAILABLE' }, trailer: { registrationNumber: 'T614EQH' }, driver: null, readiness: { eligible: true } },
  { vehicle: { id: 'v3', registrationNumber: 'T168EQH', status: 'UNDER_MAINTENANCE' }, trailer: { registrationNumber: 'T610EQH' }, driver: { id: 'd3', displayName: 'Selemani' }, readiness: { eligible: true } },
];
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url === '/fleet/my-fleet' ? { rows, summary: {} } : url.startsWith('/fleet/my-fleet/insights') ? { charts: { tripActivity: [] } } : [] } })),
  post: vi.fn(),
} }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../components/fleet/DriverLoginsDialog.jsx', () => ({ default: () => null }));
const { default: TcMyTrucks, truckState, attentionReason } = await import('./TcMyTrucks.jsx');

describe('my trucks (TC)', () => {
  it('puts each truck in one state and says why one needs attention', () => {
    expect(rows.map(truckState)).toEqual(['READY', 'ATTENTION', 'WORKSHOP']);
    expect(attentionReason(rows[1])).toBe('No driver assigned');
    expect(attentionReason(rows[0])).toBeNull();
  });

  it('shows the trucks as cards with their state, and filters by tab', async () => {
    render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><TcMyTrucks /></ThemeProvider></MemoryRouter>);
    expect(await screen.findByText('T101EPN')).toBeInTheDocument();
    expect(screen.getByText('No active safari: truck is available for the next assignment.')).toBeInTheDocument();
    expect(screen.getByText('Dar es Salaam (Yard)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Work Order' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /In Workshop \(1\)/ }));
    expect(screen.queryByText('T101EPN')).not.toBeInTheDocument();
    expect(screen.getByText('T168EQH')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^List$/ }));
    expect(within(screen.getByText('T168EQH').closest('div').parentElement).getByRole('button', { name: 'Truck 360' })).toBeInTheDocument();
  });
});
