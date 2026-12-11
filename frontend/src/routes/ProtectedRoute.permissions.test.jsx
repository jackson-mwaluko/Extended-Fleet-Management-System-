import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProtectedRoute from './ProtectedRoute.jsx';

const state = vi.hoisted(() => ({ user: { id: 'u', role: 'GCFO', permissions: [], fleetPermissions: [] }, fleetError: null, reloadFleet: vi.fn(), profileReady: true }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user, loading: false, hasRole: () => false, profileReady: state.profileReady }) }));
vi.mock('../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (key) => state.user.fleetPermissions.includes(key), loading: false, error: state.fleetError, reload: state.reloadFleet }) }));
vi.mock('../navigation/AccessDenied.jsx', () => ({ default: () => <div>Access blocked</div> }));

beforeEach(() => { state.user = { id: 'u', role: 'GCFO', permissions: [], fleetPermissions: [] }; state.fleetError = null; state.profileReady = true; state.reloadFleet.mockClear(); });
const open = (path) => render(<MemoryRouter initialEntries={[path]}><ProtectedRoute><div>Protected page</div></ProtectedRoute></MemoryRouter>);

describe('direct URLs use navigation permissions', () => {
  it('blocks a bookmarked action page without its action grant', () => {
    state.user.fleetPermissions = ['fleet.cargo.view'];
    open('/fleet/setup/rates');
    expect(screen.getByText('Access blocked')).toBeInTheDocument();
    expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  });
  it('allows read-only fuel viewing', () => {
    state.user.fleetPermissions = ['fleet.fuel.view'];
    open('/fuel');
    expect(screen.getByText('Protected page')).toBeInTheDocument();
  });
  it('offers a retry when fleet permissions fail to load', () => {
    state.fleetError = new Error('Network timeout');
    open('/financials');
    expect(screen.getByText('Permissions could not be loaded. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(state.reloadFleet).toHaveBeenCalledOnce();
  });
  it.each(['GCFO', 'GENERAL_MANAGER'])('blocks a revoked workshop page for %s', (role) => {
    state.user.role = role;
    open('/workshop');
    expect(screen.getByText('Access blocked')).toBeInTheDocument();
  });
  it('waits instead of blocking while the full profile is still loading after sign-in', () => {
    state.profileReady = false;
    open('/fleet/setup/rates');
    expect(screen.queryByText('Access blocked')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});
