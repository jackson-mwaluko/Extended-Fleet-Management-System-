import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const driver = {
  id: 'd1', externalName: 'DEMO 001', externalPhone: '+255123', driverCode: 'DRV-0007', category: 'RESERVE', opStatus: 'AVAILABLE',
  nationality: 'Tanzanian', email: 'demo@example.com', statusHistory: [{ id: 's1', actionType: 'STATUS_CHANGE', newStatus: 'AVAILABLE', reason: 'Back from leave', createdAt: '2026-11-01' }],
};
const ops = { history: { trips: [{ id: 't1', number: 'TRP-1', origin: 'Dar', destination: 'Lusaka', status: 'COMPLETED' }], documents: [], training: [], sheq: [] } };
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/DriverExchangeHistory.jsx', () => ({ default: () => null }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => {
  if (url.endsWith('/360')) return { data: { data: ops } };
  if (url.endsWith('/documents')) return { data: { data: { canEdit: false, documents: [] } } };
  return { data: { data: driver } };
}) } }));
const { default: DriverProfile, workLabel } = await import('./DriverProfile.jsx');

describe('Driver profile', () => {
  it('shows the header with Driver ID and work, the details, and history in tabs', async () => {
    render(<MemoryRouter initialEntries={['/fleet/drivers/d1']}><Routes><Route path="/fleet/drivers/:id" element={<DriverProfile />} /></Routes></MemoryRouter>);
    expect((await screen.findAllByText('DEMO 001')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('DRV-0007').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reserve pool').length).toBeGreaterThan(0);
    expect(screen.getByText('demo@example.com')).toBeInTheDocument();
    // The History tab, then its Status history list.
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(screen.getByText('TRP-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Status history/ }));
    expect(screen.getByText(/Back from leave/)).toBeInTheDocument();
  });
  it('words the kind of work', () => {
    expect(workLabel('CROSS_BORDER')).toBe('Transit');
    expect(workLabel('LOCAL')).toBe('Local');
  });

  it('opens Edit with the details of the driver', async () => {
    render(<MemoryRouter initialEntries={['/fleet/drivers/d1']}><Routes><Route path="/fleet/drivers/:id" element={<DriverProfile />} /></Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Email')).toHaveValue('demo@example.com');
    expect(screen.getByLabelText('Full name')).toHaveValue('DEMO 001');
  });
});
