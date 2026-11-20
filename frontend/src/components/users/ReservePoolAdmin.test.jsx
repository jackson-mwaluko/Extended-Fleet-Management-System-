import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const rows = [
  { id: 'd1', name: 'Rama Reserve', phone: '0712', licenceNumber: 'L123', inPool: true, truck: null, login: null, company: { shortName: 'SCG' }, createdAt: '2026-11-18' },
  { id: 'd2', name: 'Ali Active', phone: '0713', inPool: false, truck: 'T 200 BBB', login: { email: 'ali@x', lastLoginAt: null }, company: { shortName: 'SCG' }, createdAt: '2026-11-10' },
];
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));
vi.mock('../../context/ConfirmContext.jsx', () => ({ useConfirm: () => async () => true }));

const { default: ReservePoolAdmin, filterReserve } = await import('./ReservePoolAdmin.jsx');
const view = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><ReservePoolAdmin {...props} /></ThemeProvider>);

describe('reserve drivers for admins', () => {
  it('filters by login and by pool', () => {
    expect(filterReserve(rows, 'NO_LOGIN').map((r) => r.id)).toEqual(['d1']);
    expect(filterReserve(rows, 'LOGIN').map((r) => r.id)).toEqual(['d2']);
    expect(filterReserve(rows, 'POOL').map((r) => r.id)).toEqual(['d1']);
    expect(filterReserve(rows, 'TRUCK').map((r) => r.id)).toEqual(['d2']);
  });

  it('lists drivers without a login too, and creates one', async () => {
    api.get.mockResolvedValue({ data: { data: rows } });
    api.post.mockResolvedValue({ data: { data: { loginIdentifier: 'rama.reserve', temporaryPassword: 'Temp-1234' } } });
    const onCount = vi.fn();
    view({ onCount });
    expect(await screen.findByText('Rama Reserve')).toBeInTheDocument();
    expect(screen.getByText('Ali Active')).toBeInTheDocument();
    expect(onCount).toHaveBeenCalledWith(2);
    fireEvent.click(screen.getByRole('button', { name: /Create login/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/reserve-pool/d1/login', {}, { _silent: true }));
    expect(await screen.findByText('rama.reserve')).toBeInTheDocument();
    expect(screen.getByText('Temp-1234')).toBeInTheDocument();
  });

  it('shows the same drivers as a list', async () => {
    api.get.mockResolvedValue({ data: { data: rows } });
    view({ view: 'table' });
    expect(await screen.findByText('Licence / passport')).toBeInTheDocument();
    expect(screen.getByText('Licence L123')).toBeInTheDocument();
  });
});
