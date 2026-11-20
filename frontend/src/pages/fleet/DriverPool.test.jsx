import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const summary = {
  totals: { drivers: 40, inPool: 1, noTruck: 3, noLogin: 1, licenceExpiring: 2, onTrip: 12, former: 5 },
  added: { added7: 1, added30: 4, addedMonth: 2 },
  pool: [{ id: 'd1', name: 'Rama Reserve', phone: '0712', inPool: true, hasLogin: true, truck: null, lastTruck: { registrationNumber: 'T 100 AAA', until: '2026-11-10' } }],
  recent: [{ id: 'd2', name: 'Neema New', hasLogin: false, truck: { registrationNumber: 'T 200 BBB' }, createdAt: '2026-11-18', addedBy: 'Asha' }],
  noLogin: [{ id: 'd2', name: 'Neema New', hasLogin: false, truck: { registrationNumber: 'T 200 BBB' } }],
};
const perms = vi.hoisted(() => ({ allow: true }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => ({ data: { data: url.includes('exchanges') ? [{ id: 'x1', type: 'EXCHANGE', at: '2026-11-15', truck: 'T 300 CCC', incoming: { name: 'Ali' }, outgoing: { name: 'Baraka', wentTo: { kind: 'POOL', label: 'Reserve pool' } } }] : summary } })), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));
vi.mock('../../context/ConfirmContext.jsx', () => ({ useConfirm: () => async () => true }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => perms.allow, loading: false }) }));
vi.mock('../../components/fleet/DriverExchangeHistory.jsx', () => ({ default: () => null, WENT_COLOUR: { POOL: '#0d9488' } }));

const { default: DriverPool } = await import('./DriverPool.jsx');
const view = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><DriverPool /></MemoryRouter></ThemeProvider>);

describe('Driver Pool dashboard', () => {
  it('shows the figures, the reserve pool with last truck, new drivers, missing logins and the latest changes', async () => {
    perms.allow = true;
    view();
    expect(await screen.findByText('Rama Reserve')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
    expect(screen.getByText('Last: T 100 AAA')).toBeInTheDocument();
    expect(screen.getAllByText('Neema New').length).toBe(2);
    expect(screen.getByRole('button', { name: /Create login/ })).toBeInTheDocument();
    expect(await screen.findByText('T 300 CCC · 15 Nov 2026')).toBeInTheDocument();
  });

  it('has a Bulk upload for drivers into the reserve pool, in tiles and in list view', async () => {
    perms.allow = true;
    localStorage.setItem('fleetops.view.driverPool', 'list');
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><DriverPool /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('Bulk upload')).toBeInTheDocument();
    localStorage.removeItem('fleetops.view.driverPool');
  });

  it('switches the pool and new drivers to a list, remembered on the device', async () => {
    perms.allow = true;
    localStorage.removeItem('fleetops.view.driverPool');
    view();
    await screen.findByText('Rama Reserve');
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(localStorage.getItem('fleetops.view.driverPool')).toBe('list');
    expect(screen.getByText('Rama Reserve')).toBeInTheDocument();
    expect(screen.getAllByText('No login').length).toBe(2); // the figure tile and the row badge
    expect(screen.getByRole('button', { name: 'Take out' })).toBeInTheDocument();
    localStorage.removeItem('fleetops.view.driverPool');
  });

  it('is locked for anyone without the Driver Pool duty', () => {
    perms.allow = false;
    view();
    expect(screen.getByText('The Driver Pool is for Driver Pool Officers')).toBeInTheDocument();
  });

});
