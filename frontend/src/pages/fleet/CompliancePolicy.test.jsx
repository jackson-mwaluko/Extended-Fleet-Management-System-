import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const requirements = [
  { id: 'r1', ownerType: 'VEHICLE', typeCode: 'INSURANCE', label: 'Insurance Expiry', operationScopes: 'ALL', required: true, blocksTrip: true, isActive: true },
  { id: 'r2', ownerType: 'VEHICLE', typeCode: 'COMESA', label: 'COMESA Expiry', operationScopes: 'CROSS_BORDER,TRANSIT', required: true, blocksTrip: false, isActive: true },
  { id: 'r3', ownerType: 'DRIVER', typeCode: 'LICENCE', label: 'Driving licence', operationScopes: 'ALL', required: true, blocksTrip: true, isActive: true },
];
const http = vi.hoisted(() => ({ put: null }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn((url) => Promise.resolve({ data: { data: url === '/fleet/compliance/requirements' ? requirements : url === '/fleet/compliance/settings' ? { alertDays: '90,60,30,7', dispatchMinValidityDays: 30, requireVerifiedDocuments: false } : url === '/fleet/compliance/dashboard' ? null : [] } })),
    put: (...a) => http.put(...a),
  },
  getActingCompany: () => 'c1',
  setActingCompany: vi.fn(),
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'SUPER_ADMIN' } }) }));
const toastApi = vi.hoisted(() => ({ toast: { error: () => {}, success: () => {}, info: () => {}, warning: () => {} }, error: () => {}, success: () => {} }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../utils/fleetPermissions.js', () => ({
  useFleetPermissions: () => ({ can: () => true, loading: false, error: null, reload: vi.fn() }),
  default: () => ({ can: () => true, loading: false, error: null, reload: vi.fn() }),
}));
vi.mock('../../components/fleet/FleetBulkImport.jsx', () => ({ default: () => null }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));
const { default: Compliance, parseAlertDays } = await import('./Compliance.jsx');

describe('the compliance policy', () => {
  it('reads the alert days as numbers, largest first', () => {
    expect(parseAlertDays('7, 90,30;90 x 1')).toEqual([90, 30, 7, 1]);
  });

  it('shows the rules and each requirement by owner, flags unsaved changes, and saves', async () => {
    http.put = vi.fn(async () => ({ data: {} }));
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Compliance view="policy" /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('INSURANCE')).toBeInTheDocument();
    expect(screen.getByText('COMESA')).toBeInTheDocument();
    expect(screen.getByText('60 days')).toBeInTheDocument();
    expect(screen.getByText('2 tracked · 1 block dispatch')).toBeInTheDocument();
    expect(screen.queryByText(/Driving licence|LICENCE/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Drivers/ }));
    expect(screen.getByText('LICENCE')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Blocks dispatch' }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/fleet/compliance/requirements', expect.objectContaining({ requirements: expect.arrayContaining([expect.objectContaining({ id: 'r3', blocksTrip: false })]) }), expect.anything()));
  });
});
