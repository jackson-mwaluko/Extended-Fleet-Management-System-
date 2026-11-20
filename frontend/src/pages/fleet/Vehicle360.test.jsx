import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const data = {
  vehicle: { id: 'v1', companyId: 'c1', registrationNumber: '456776', status: 'AVAILABLE', currentOdometer: 1200 },
  readiness: { status: 'BLOCKED', score: 0, eligible: false, blockers: [{ code: 'NO_DRIVER', title: 'No driver assigned', reason: 'Assign a driver', owner: 'Fleet', blocksTrip: true }, { code: 'DOC_INSURANCE', title: 'Insurance missing', reason: 'No insurance on file', owner: 'Compliance', blocksTrip: true, link: '/compliance', metadata: { typeCode: 'INSURANCE' } }], warnings: [] },
  driver: null, activeTrip: null, coordinator: {}, trailer: null, history: { fuel: { litres: 0, cost: 0 }, maintenance: [], timeline: [] }, compliance: {}, technology: [],
};
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({ data, loading: false, error: null, refresh: vi.fn() }) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => false }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/ConfirmContext.jsx', () => ({ useConfirm: () => async () => true }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en', tStatus: (s) => s }) }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));
const { default: Vehicle360, issueAction } = await import('./Vehicle360.jsx');

describe('Truck 360', () => {
  it('shows the header, the cards with empty states, and the readiness issues', () => {
    render(<MemoryRouter initialEntries={['/fleet/vehicles/v1/360']}><Routes><Route path="/fleet/vehicles/:id/360" element={<Vehicle360 />} /></Routes></MemoryRouter>);
    expect(screen.getAllByText('456776').length).toBeGreaterThan(0);
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hook' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create trip' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Assign driver/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Insurance/ })).toBeInTheDocument();
    expect(screen.getByText('Not hooked')).toBeInTheDocument();
    expect(screen.getAllByText('Insurance missing').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Timeline/ }));
    expect(screen.getByText('Nothing recorded yet.')).toBeInTheDocument();
  });

  it('knows which button fixes each issue', () => {
    expect(issueAction({ code: 'NO_TRAILER' }, 'v1')).toMatchObject({ label: 'Hook trailer', to: '/fleet/vehicles/v1?tab=assignments' });
    expect(issueAction({ code: 'DOC_LATRA', link: '/compliance', metadata: { typeCode: 'LATRA' } }, 'v1')).toMatchObject({ label: 'Add LATRA', to: '/compliance' });
    expect(issueAction({ code: 'OTHER' }, 'v1')).toBeNull();
  });
});
