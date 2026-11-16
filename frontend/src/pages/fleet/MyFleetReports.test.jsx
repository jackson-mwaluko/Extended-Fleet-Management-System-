import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const insights = {
  currency: 'TZS',
  summary: { drivers: 41, mileageKm: 1200, fuelLitres: 400, fuelCost: 1200000, totalOperatingCost: 1500000, fines: 1, unpaidFines: 1, overstay: 0, overstayWarning: 0 },
  charts: { expenseBreakdown: [{ name: 'Fuel', value: 1200000 }, { name: 'Fines', value: 300000 }] },
  nextActions: [{ type: 'LICENCE', priority: 'HIGH', truck: 'T101EPN', title: 'Licence expires soon', detail: '12 days' }],
  fines: [{ id: 'f1', truck: 'T101EPN', trailer: 'T795EPU', driver: 'Sija', category: 'OVERSPEEDING', amount: 30000, currency: 'TZS', approvalStatus: 'SUBMITTED' }],
};
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url.startsWith('/fleet/my-fleet/insights') ? insights : url === '/fleet/my-fleet' ? { rows: [{ vehicle: { id: 'v1', registrationNumber: 'T101EPN' }, driver: { id: 'd1', displayName: 'Sija' } }] } : { rows: [] } } })),
  post: (...a) => http.post(...a),
} }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: MyFleetReports, scoreColor } = await import('./MyFleetReports.jsx');

const show = () => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><MyFleetReports /></ThemeProvider></MemoryRouter>);

describe('fleet intelligence', () => {
  it('colours a score', () => {
    expect(scoreColor(90)).toBe('#16a34a');
    expect(scoreColor(40)).toBe('#dc2626');
  });

  it('shows the figures and the overview, and opens a tab from a figure', async () => {
    show();
    expect(await screen.findByText('Where the money went')).toBeInTheDocument();
    expect(screen.getByText('Licence expires soon')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Fines 1/ }));
    expect(await screen.findByText('Fines on my trucks')).toBeInTheDocument();
    expect(screen.getByText('Overspeeding')).toBeInTheDocument();
  });

  it('records a fine on this page', async () => {
    show();
    await screen.findByText('Where the money went');
    fireEvent.click(screen.getByRole('button', { name: 'Record Fine' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Truck'), { target: { value: 'T101' } });
    fireEvent.click(await screen.findByRole('option', { name: /T101EPN/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /Parking/ }));
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '20000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record fine' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/fines', expect.objectContaining({ vehicleId: 'v1', driverId: 'd1', category: 'PARKING', amount: 20000 }), { _silent: true }));
  });
});
