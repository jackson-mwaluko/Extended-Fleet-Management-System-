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
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(() => Promise.resolve({ data: { data: payload } })), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn() } }) }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));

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
});
