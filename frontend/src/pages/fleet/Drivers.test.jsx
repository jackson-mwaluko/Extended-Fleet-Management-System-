import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const drivers = [
  { id: 'd1', displayName: 'ALI HAJI HAMAD', opStatus: 'AVAILABLE', assignedVehicle: { registrationNumber: 'T891ETR' }, hookedTrailer: { registrationNumber: 'T538ETQ' }, coordinator: { firstName: 'ZAHARA', lastName: 'ZAHARA' } },
  { id: 'd2', displayName: 'JOHN PETER', opStatus: 'SUSPENDED', activeRestriction: { reason: 'Speeding' }, employee: { user: { username: 'T100AAA' } } },
  { id: 'd3', displayName: 'MARY JOSEPH', opStatus: 'AVAILABLE' },
  { id: 'd4', displayName: 'RESERVE RAMA', opStatus: 'AVAILABLE', category: 'RESERVE', inReservePool: true },
];
const poolMode = { mode: 'PICK', canApprove: true, action: 'ALLOCATE' };
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => {
  if (url === '/fleet/reserve-pool/mode') return { data: { data: poolMode } };
  if (url === '/fleet/pool-requests') return { data: { data: [] } };
  return { data: { data: drivers } };
}), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const auth = { user: { role: 'SUPER_ADMIN' } };
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/DriverLoginsDialog.jsx', () => ({ default: () => null }));
const { default: Drivers, DRIVER_FILTERS } = await import('./Drivers.jsx');

describe('the drivers page', () => {
  it('sorts drivers into the figures', () => {
    expect(drivers.filter(DRIVER_FILTERS.RESTRICTED).map((d) => d.id)).toEqual(['d2']);
    expect(drivers.filter(DRIVER_FILTERS.NO_LOGIN).map((d) => d.id)).toEqual(['d1', 'd3', 'd4']);
    expect(drivers.filter(DRIVER_FILTERS.NO_TRUCK).map((d) => d.id)).toEqual(['d3']);
    expect(drivers.filter(DRIVER_FILTERS.POOL).map((d) => d.id)).toEqual(['d4']);
  });

  it('shows the figures and narrows the list from one', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Drivers /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('ALI HAJI HAMAD')).toBeInTheDocument();
    expect(screen.getByText('1 restricted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Without a truck/ }));
    await waitFor(() => expect(screen.queryByText('ALI HAJI HAMAD')).not.toBeInTheDocument());
    expect(screen.getByText('MARY JOSEPH')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 4 drivers')).toBeInTheDocument();
  });

  it('lets each person hide and show columns, remembered on the device', async () => {
    localStorage.removeItem('fleetops.drivers.hiddenColumns');
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Drivers /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Columns/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Passport No.' }));
    expect(JSON.parse(localStorage.getItem('fleetops.drivers.hiddenColumns'))).toEqual(['passport']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show all columns' }));
    await waitFor(() => expect(localStorage.getItem('fleetops.drivers.hiddenColumns')).toBeNull());
  });

  it('shows the reserve pool, and puts a driver in it after asking', async () => {
    const { api } = await import('../../api/client.js');
    api.post.mockResolvedValue({ data: { data: {} } });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Drivers /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Reserve pool/ }));
    await waitFor(() => expect(screen.queryByText('MARY JOSEPH')).not.toBeInTheDocument());
    expect(screen.getByText('RESERVE RAMA')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reserve pool/ }));
    const put = await screen.findAllByRole('button', { name: /Put in the reserve pool/ });
    fireEvent.click(put[0]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/fleet\/drivers\/d\d\/reserve$/), { reserve: true }, { _silent: true }));
    confirmSpy.mockRestore();
  });

  it('a TC sees only their own drivers; reserve drivers only under the Reserve pool tile', async () => {
    auth.user = { role: 'TRANSPORT_COORDINATOR' };
    Object.assign(poolMode, { mode: 'REQUEST', canApprove: false, action: 'REQUEST' });
    try {
      render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Drivers /></MemoryRouter></ThemeProvider>);
      expect(await screen.findByText('ALI HAJI HAMAD')).toBeInTheDocument();
      expect(screen.queryByText('RESERVE RAMA')).not.toBeInTheDocument();
      expect(screen.getByText('MARY JOSEPH')).toBeInTheDocument();
      // A TC does not get the "Assign coordinator/truck" button.
      expect(screen.queryAllByRole('button', { name: /Assign coordinator\/truck/ })).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: /Reserve pool/ }));
      expect(await screen.findByText('RESERVE RAMA')).toBeInTheDocument();
      expect(screen.queryByText('ALI HAJI HAMAD')).not.toBeInTheDocument();
      expect(screen.getByText('Showing 1 of 1 reserve drivers')).toBeInTheDocument();
      // A pool driver gets the admin's choice (here: Request), not Create login.
      expect(await screen.findByRole('button', { name: 'Request RESERVE RAMA' })).toBeInTheDocument();
    } finally { auth.user = { role: 'SUPER_ADMIN' }; Object.assign(poolMode, { mode: 'PICK', canApprove: true, action: 'ALLOCATE' }); }
  });

  it('opens the driver profile when a row is clicked', async () => {
    window.history.pushState({}, '', '/');
    let path = '';
    const { Routes, Route, useLocation } = await import('react-router-dom');
    const Where = () => { path = useLocation().pathname; return null; };
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={['/fleet/drivers']}><Routes><Route path="*" element={<><Drivers /><Where /></>} /></Routes></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByText('MARY JOSEPH'));
    await waitFor(() => expect(path).toBe('/fleet/drivers/d3'));
  });
});
