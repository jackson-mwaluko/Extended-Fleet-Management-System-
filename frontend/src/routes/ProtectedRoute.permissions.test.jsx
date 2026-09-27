import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProtectedRoute from './ProtectedRoute.jsx';

const state = vi.hoisted(() => ({ user: { id: 'u', role: 'GCFO', permissions: [], fleetPermissions: [] } }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user, loading: false, hasRole: () => false }) }));
vi.mock('../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (key) => state.user.fleetPermissions.includes(key), loading: false }) }));
vi.mock('../navigation/AccessDenied.jsx', () => ({ default: () => <div>Access blocked</div> }));

beforeEach(() => { state.user = { id: 'u', role: 'GCFO', permissions: [], fleetPermissions: [] }; });
const open = (path) => render(<MemoryRouter initialEntries={[path]}><ProtectedRoute><div>Protected page</div></ProtectedRoute></MemoryRouter>);

describe('direct URLs use navigation permissions', () => {
  it('blocks a bookmarked action page without its action grant', () => {
    state.user.fleetPermissions = ['fleet.cargo.view'];
    open('/fleet/cargo/allocate');
    expect(screen.getByText('Access blocked')).toBeInTheDocument();
    expect(screen.queryByText('Protected page')).not.toBeInTheDocument();
  });
  it('allows read-only fuel viewing', () => {
    state.user.fleetPermissions = ['fleet.fuel.view'];
    open('/fleet/fuel');
    expect(screen.getByText('Protected page')).toBeInTheDocument();
  });
  it.each(['GCFO', 'GENERAL_MANAGER'])('blocks a revoked workshop page for %s', (role) => {
    state.user.role = role;
    open('/workshop');
    expect(screen.getByText('Access blocked')).toBeInTheDocument();
  });
});
