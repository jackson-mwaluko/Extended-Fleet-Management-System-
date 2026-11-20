import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Driver360 from './Driver360.jsx';

const payload = {
  driver: { id: 'd1', companyId: 'c1', displayName: 'BARAKA GEOPHREY MLIGILICHE', externalPhone: '0674594587', opStatus: 'AVAILABLE', licenceNumber: null },
  employee: null,
  vehicle: { id: 'v1', registrationNumber: 'T102EQE' },
  trailer: { registrationNumber: 'T465EQE' },
  activeTrip: { id: 't1', number: 'TRIP-2026-000282', status: 'LOADED', origin: 'DAR', destination: 'LUSAKA' },
  readiness: { status: 'WARNING', score: 95, blockers: [], warnings: [{ code: 'INSURANCE_EXPIRING', title: 'Insurance expiring', reason: 'Truck insurance expires in 10 days', source: 'VEHICLE' }] },
  history: { trips: [{ id: 't1', number: 'TRIP-2026-000282', status: 'LOADED', origin: 'DAR', destination: 'LUSAKA', createdAt: '2026-10-14' }], sheq: [], training: [], documents: [], restrictions: [] },
};
const pool = { mode: 'REQUEST', canApprove: false, action: 'REQUEST' };
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn((url) => {
  if (url === '/fleet/reserve-pool/mode') return Promise.resolve({ data: { data: pool } });
  if (url === '/fleet/pool-requests') return Promise.resolve({ data: { data: [] } });
  return Promise.resolve({ data: { data: payload } });
}), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn() } }) }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));

describe('Driver 360', () => {
  it('shows the phone from any phone field and lists what needs action', async () => {
    render(<MemoryRouter initialEntries={['/fleet/drivers/d1/360']}><Routes><Route path="/fleet/drivers/:id/360" element={<Driver360 />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('BARAKA GEOPHREY MLIGILICHE')).toBeInTheDocument();
    expect(screen.getByText(/0674594587/)).toBeInTheDocument();
    expect(screen.getByText('Action required (2)')).toBeInTheDocument();
    expect(screen.getByText('Insurance expiring')).toBeInTheDocument();
    expect(screen.getByText('Licence number missing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open truck' })).toBeInTheDocument();
  });

  it('offers Request driver on a reserve-pool driver when the admin chose Request', async () => {
    const saved = { ...payload.driver };
    Object.assign(payload.driver, { category: 'RESERVE', assignedVehicleId: null });
    try {
      render(<MemoryRouter initialEntries={['/fleet/drivers/d1/360']}><Routes><Route path="/fleet/drivers/:id/360" element={<Driver360 />} /></Routes></MemoryRouter>);
      expect(await screen.findByRole('button', { name: /Request driver/ })).toBeInTheDocument();
      // No truck: no chat and no create login.
      expect(screen.queryByRole('button', { name: /Chat/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Create login/ })).toBeNull();
    } finally { payload.driver = saved; }
  });

  it('a driver on a truck without a login gets Create login instead of Chat', async () => {
    const saved = { ...payload.driver };
    Object.assign(payload.driver, { assignedVehicleId: 'v1' });
    try {
      render(<MemoryRouter initialEntries={['/fleet/drivers/d1/360']}><Routes><Route path="/fleet/drivers/:id/360" element={<Driver360 />} /></Routes></MemoryRouter>);
      expect(await screen.findByRole('button', { name: /Create login/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Chat$/ })).toBeNull();
    } finally { payload.driver = saved; }
  });
});
