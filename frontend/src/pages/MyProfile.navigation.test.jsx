import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import MyProfile from './MyProfile.jsx';
import ProtectedRoute from '../routes/ProtectedRoute.jsx';

const mocks = vi.hoisted(() => ({ auth: {}, get: vi.fn(), post: vi.fn() }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => mocks.auth }));
vi.mock('../api/client.js', () => ({ getActingCompany: () => 'ALL', api: { get: mocks.get, post: mocks.post } }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn() } }) }));
vi.mock('../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'sw' }) }));
vi.mock('../utils/permissions.js', () => ({ usePermissions: () => ({ can: () => true, canAny: () => true }) }));
// Fleet pages check the driver's fleet permissions (Trip History needs fleet.trip.view).
const DRIVER_FLEET = ['fleet.trip.view', 'fleet.driver.trip.update', 'fleet.workshop.issue.create'];
vi.mock('../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ perms: DRIVER_FLEET, can: (x) => DRIVER_FLEET.includes(x), canAny: (...x) => x.flat().some((y) => DRIVER_FLEET.includes(y)), loading: false, error: null, reload: () => {} }) }));

function Destination() {
  const location = useLocation();
  return <div data-testid="destination">{location.pathname}{location.search}{location.hash}</div>;
}
function Harness({ path, required = true }) {
  const [user, setUser] = useState({ role: 'DRIVER', mustChangePassword: required });
  mocks.auth = { user, loading: false, updateUser: (patch) => setUser((prev) => ({ ...prev, ...patch })) };
  return <MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/profile" element={<ProtectedRoute><MyProfile /></ProtectedRoute>} />
    <Route path="*" element={<ProtectedRoute><Destination /></ProtectedRoute>} />
  </Routes></MemoryRouter>;
}
async function submitPassword() {
  const inputs = await screen.findAllByLabelText(/nenosiri/i, { selector: 'input' });
  fireEvent.change(inputs[0], { target: { value: 'Temporary123!' } });
  fireEvent.change(inputs[1], { target: { value: 'Replacement123!' } });
  fireEvent.change(inputs[2], { target: { value: 'Replacement123!' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /sasisha nenosiri/i })); });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ data: { data: { firstName: 'Driver', lastName: 'Test', employeeNo: 'EMP-0231', role: 'DRIVER', notifyInApp: true, notifyEmail: true } } });
  mocks.post.mockResolvedValue({ data: {} });
});
describe('driver password setup navigation', () => {
  it('shows the user Employment ID as a read-only profile detail', async () => {
    render(<Harness path="/profile" required={false} />);
    expect(await screen.findByText('EMP-0231')).toBeInTheDocument();
    expect(screen.getByText('Namba ya ajira')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Namba ya ajira' })).not.toBeInTheDocument();
  });
  it('explains the redirect in Swahili and returns to the requested page after saving', async () => {
    render(<Harness path="/fleet/driver/trip-history?tab=completed#trips" />);
    expect(await screen.findByText(/Badilisha nenosiri lako la muda/)).toBeInTheDocument();
    await submitPassword();
    expect(await screen.findByTestId('destination')).toHaveTextContent('/fleet/driver/trip-history?tab=completed#trips');
    expect(mocks.post).toHaveBeenCalledWith('/profile/change-password', { currentPassword: 'Temporary123!', newPassword: 'Replacement123!' }, { _silent: true });
  });
  it('keeps setup active when the server rejects the password', async () => {
    mocks.post.mockRejectedValue({ response: { data: { message: 'Incorrect current password' } } });
    render(<Harness path="/notes" />);
    await submitPassword();
    expect(await screen.findByText('Incorrect current password')).toBeInTheDocument();
    expect(screen.queryByTestId('destination')).not.toBeInTheDocument();
  });
  it.each(['/', '/fleet/driver/trip-history', '/report', '/issues/my', '/assets', '/requests', '/notes', '/notifications'])('allows a driver with a changed password to open %s', async (path) => {
    render(<Harness path={path} required={false} />);
    expect(await screen.findByTestId('destination')).toHaveTextContent(path);
  });
});
