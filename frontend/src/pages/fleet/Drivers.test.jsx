import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const drivers = [
  { id: 'd1', displayName: 'ALI HAJI HAMAD', opStatus: 'AVAILABLE', assignedVehicle: { registrationNumber: 'T891ETR' }, hookedTrailer: { registrationNumber: 'T538ETQ' }, coordinator: { firstName: 'ZAHARA', lastName: 'ZAHARA' } },
  { id: 'd2', displayName: 'JOHN PETER', opStatus: 'SUSPENDED', activeRestriction: { reason: 'Speeding' }, employee: { user: { username: 'T100AAA' } } },
  { id: 'd3', displayName: 'MARY JOSEPH', opStatus: 'AVAILABLE' },
];
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: drivers } })), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/DriverLoginsDialog.jsx', () => ({ default: () => null }));
const { default: Drivers, DRIVER_FILTERS } = await import('./Drivers.jsx');

describe('the drivers page', () => {
  it('sorts drivers into the figures', () => {
    expect(drivers.filter(DRIVER_FILTERS.RESTRICTED).map((d) => d.id)).toEqual(['d2']);
    expect(drivers.filter(DRIVER_FILTERS.NO_LOGIN).map((d) => d.id)).toEqual(['d1', 'd3']);
    expect(drivers.filter(DRIVER_FILTERS.NO_TRUCK).map((d) => d.id)).toEqual(['d3']);
  });

  it('shows the figures and narrows the list from one', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Drivers /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('ALI HAJI HAMAD')).toBeInTheDocument();
    expect(screen.getByText('1 restricted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Without a truck/ }));
    await waitFor(() => expect(screen.queryByText('ALI HAJI HAMAD')).not.toBeInTheDocument());
    expect(screen.getByText('MARY JOSEPH')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 3 drivers')).toBeInTheDocument();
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
});
