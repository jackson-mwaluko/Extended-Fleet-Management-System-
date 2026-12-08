import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const hoursAgo = (h) => new Date(Date.now() - h * 36e5).toISOString();
const UPDATES = [
  { id: 'u1', status: 'STARTED_JOURNEY', updateDate: hoursAgo(30), currentLocation: 'Chalinze', currentRegion: 'Pwani', odometer: 120400, fuelLevel: 420, loadedTonnes: 30, tyreCondition: 'GOOD', engineCondition: 'GOOD', brakeCondition: 'GOOD', engineOilLevel: 'GOOD', fireExtinguisherPresent: true, warningTrianglePresent: true, firstAidKitPresent: true, checkPassed: true },
  { id: 'u2', status: 'BREAKDOWN', updateDate: hoursAgo(3), currentLocation: 'Iringa', odometer: 120910, breakdownStatus: true, checkPassed: false, tyreCondition: 'CRITICAL', engineCondition: 'GOOD', brakeCondition: 'ATTENTION', engineOilLevel: 'GOOD', fireExtinguisherPresent: false, warningTrianglePresent: true, firstAidKitPresent: true, onBehalfOfDriver: true, enteredByRole: 'TRANSPORT_COORDINATOR', source: 'PHONE_CALL', onBehalfReason: 'No data bundle', checkNotes: 'Front left tyre burst' },
];
const TRIP = { id: 't1', companyId: 'c1', number: 'TR-031', status: 'IN_TRANSIT', origin: 'Dar es Salaam', destination: 'Ndola', loadedTonnes: 30, vehicle: { registrationNumber: 'T001ABC' }, trailer: { registrationNumber: 'T900XYZ' }, driver: { displayName: 'Juma Ally', phone: '+255700000001' }, clientName: 'Customer A' };

const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url.endsWith('/updates') ? UPDATES : TRIP } })),
    post: (...a) => http.post(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const perms = vi.hoisted(() => ({ list: ['fleet.trip.update'] }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (p) => perms.list.includes(p) }) }));
vi.mock('../../components/fleet/IssueFuelDialog.jsx', () => ({ default: ({ open }) => (open ? <div>issue fuel form</div> : null) }));
vi.mock('./cargo/ShipmentExpenseDialog.jsx', () => ({ default: ({ open }) => (open ? <div>trip expenses form</div> : null) }));
vi.mock('./cargo/ShipmentParts.jsx', () => ({ ShipmentActivity: ({ action }) => <div>activity card{action}</div> }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en', t: (_k, d) => d, tDaily: (s) => String(s).replace(/_/g, ' ').toLowerCase() }) }));
vi.mock('../../components/fleet/TripMilestones.jsx', () => ({ default: () => <div>trip dates</div> }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));

const { default: TripUpdates } = await import('./TripUpdates.jsx');
const show = () => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/fleet/trips/t1/updates']}><Routes><Route path="/fleet/trips/:id/updates" element={<TripUpdates />} /></Routes></MemoryRouter>
  </ThemeProvider>,
);

describe('trip daily updates', () => {
  it('shows the trip at a glance, the latest readings and the updates newest first', async () => {
    show();
    expect(await screen.findByText('TR-031')).toBeInTheDocument();
    expect(screen.getByText('T001ABC')).toBeInTheDocument();
    expect(screen.getByText('Juma Ally')).toBeInTheDocument();
    // Latest readings come from the newest update that has each one.
    expect(screen.getByText('3 h')).toBeInTheDocument();
    expect(screen.getAllByText('Iringa').length).toBe(2); // last known location + the update
    expect(screen.getAllByText('120,910 km').length).toBe(2); // odometer card + the update
    expect(screen.getByText('Fuel remaining: 420 L')).toBeInTheDocument();
    expect(screen.getByText('1 breakdowns · 1 failed checks')).toBeInTheDocument();
    // Newest first, with what went wrong on the truck called out.
    const titles = screen.getAllByText(/^(breakdown|started journey)$/);
    expect(titles.map((el) => el.textContent)).toEqual(['breakdown', 'breakdown', 'started journey']); // last-update card, then the timeline
    expect(screen.getByText('Tyres: Critical')).toBeInTheDocument();
    expect(screen.getByText('Brakes: Attention')).toBeInTheDocument();
    expect(screen.getByText('Missing: Fire extinguisher')).toBeInTheDocument();
    expect(screen.getByText('Truck check: all good')).toBeInTheDocument();
  });

  it('filters to the updates with issues', async () => {
    show();
    await screen.findByText('TR-031');
    fireEvent.click(screen.getByText('Issues 1'));
    expect(screen.queryByText('started journey')).not.toBeInTheDocument();
    expect(screen.getByText('Front left tyre burst')).toBeInTheDocument();
  });

  it('records a check with a failing condition from the toggle buttons', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show();
    await screen.findByText('TR-031');
    fireEvent.click(screen.getByRole('button', { name: 'Add update' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Brakes: Critical' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit update' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    const [url, body] = http.post.mock.calls[0];
    expect(url).toBe('/fleet/trips/t1/updates');
    expect(body).toMatchObject({ brakeCondition: 'CRITICAL', checkPassed: false });
  }, 20000); // the whole form renders: allow for a busy test run

  it('lets a TC issue fuel and add trip expenses from here', async () => {
    perms.list = ['fleet.trip.update', 'fleet.fuel.issue', 'fleet.expense.submit'];
    TRIP.tripKind = 'CARGO_MOVEMENT';
    show();
    await screen.findByText('TR-031');
    expect(screen.getByText('activity card')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Issue fuel' })[0]);
    expect(screen.getByText('issue fuel form')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add expense' })[0]);
    expect(screen.getByText('trip expenses form')).toBeInTheDocument();
    perms.list = ['fleet.trip.update'];
  });

  it('hides them from someone who may not record fuel or expenses', async () => {
    show();
    await screen.findByText('TR-031');
    expect(screen.queryByRole('button', { name: 'Issue fuel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add expense' })).not.toBeInTheDocument();
  });
});
