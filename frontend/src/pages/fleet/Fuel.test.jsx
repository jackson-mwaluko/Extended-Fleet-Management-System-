import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const requests = [
  { id: 'f1', vehicleId: 'v1', status: 'RECONCILED', requestedLitres: '500', approvedLitres: '500', expectedLitres: '10.18', stationName: 'TEST STATION', loadState: 'LOADED', isEmergency: true, createdAt: '2026-12-01T08:00:00Z' },
  { id: 'f2', vehicleId: 'v2', status: 'REQUESTED', requestedLitres: '300', stationName: 'OTHER STATION', loadState: 'EMPTY', isEmergency: true, createdAt: '2026-12-02T08:00:00Z' },
  { id: 'f3', vehicleId: 'v1', status: 'APPROVED', requestedLitres: '200', isEmergency: false, createdAt: '2026-12-03T08:00:00Z' },
];
let release;
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => {
  if (url === '/fleet/fuel/requests') { await new Promise((r) => { release = r; }); return { data: { data: requests } }; }
  if (url === '/fleet/vehicles') return { data: { data: [{ id: 'v1', registrationNumber: 'T100AAA' }, { id: 'v2', registrationNumber: 'T200BBB' }] } };
  return { data: { data: null } };
}), post: vi.fn() } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'SUPER_ADMIN' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: Fuel } = await import('./Fuel.jsx');

describe('Fuel requests tab', () => {
  it('shimmers while loading, then shows counts, filters and actions', async () => {
    render(<MemoryRouter><Fuel embedded /></MemoryRouter>);
    expect(screen.getByLabelText('Loading fuel requests')).toBeInTheDocument();
    release();
    expect(await screen.findByText('TEST STATION')).toBeInTheDocument();
    expect(screen.getByText('500 L approved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Waiting approval/ }));
    const table = screen.getByRole('table');
    expect(within(table).getByText('T200BBB')).toBeInTheDocument();
    expect(within(table).queryByText('TEST STATION')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Rejected/ }));
    expect(screen.getByText('No requests in this view.')).toBeInTheDocument();
  });
});
