import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const rows = [
  { id: 'r1', status: 'PENDING', driverId: 'd1', requestedById: 'u1', requestedBy: 'Jared Mukuyu', createdAt: new Date().toISOString(), driver: { id: 'd1', name: 'demo and testing', stillInPool: true }, vehicle: { registrationNumber: 'T729ERP' } },
  { id: 'r2', status: 'APPROVED', driverId: 'd2', requestedById: 'u1', requestedBy: 'Jared Mukuyu', decidedBy: 'Tina Manager', decidedAt: '2026-11-20T10:00:00Z', createdAt: '2026-11-19T10:00:00Z', driver: { id: 'd2', name: 'DEMO 001' }, vehicle: { registrationNumber: 'T100AAA' } },
  { id: 'r3', status: 'REJECTED', driverId: 'd3', requestedById: 'u1', requestedBy: 'Jared Mukuyu', decidedBy: 'Omar Ops', decidedAt: '2026-11-20T11:00:00Z', decisionNote: 'Truck is in the workshop', createdAt: '2026-11-19T10:00:00Z', driver: { id: 'd3', name: 'RAMA' }, vehicle: { registrationNumber: 'T200BBB' } },
];
const pool = [{ id: 'd9', displayName: 'FREE DRIVER', driverCode: 'DRV-0009', inReservePool: true }];
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => {
  if (url === '/fleet/pool-requests') return { data: { data: rows } };
  if (url === '/fleet/drivers') return { data: { data: pool } };
  if (url === '/fleet/reserve-pool/mode') return { data: { data: { mode: 'REQUEST', canApprove: false, action: 'REQUEST' } } };
  return { data: { data: [] } };
}), post: vi.fn() } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const { default: DriverRequests, filterRequests } = await import('./DriverRequests.jsx');

describe('Driver requests page', () => {
  it('filters by tab and search', () => {
    expect(filterRequests(rows, 'REJECTED', '').map((r) => r.id)).toEqual(['r3']);
    expect(filterRequests(rows, 'ALL', 'omar').map((r) => r.id)).toEqual(['r3']);
  });

  it('shows waiting first, then approved and rejected with who decided and why, and the reserve drivers', async () => {
    render(<MemoryRouter><DriverRequests /></MemoryRouter>);
    expect(await screen.findByText('demo and testing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel my request' })).toBeInTheDocument();
    expect(screen.getByText('FREE DRIVER')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Request/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Rejected/ }));
    expect(screen.getByText('Truck is in the workshop')).toBeInTheDocument();
    expect(screen.getByText('Omar Ops')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Approved/ }));
    expect(screen.getByText('Tina Manager')).toBeInTheDocument();
  });
});
