import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const lilian = { id: 'u2', firstName: 'Lilian', lastName: 'Moshi', email: 'lilian.moshi@example.com', role: 'GENERAL_MANAGER', isActive: true, phone: 'admin@example.com', lastLoginAt: '2026-11-01' };
const http = vi.hoisted(() => ({ patch: vi.fn(async () => ({ data: {} })) }));
vi.mock('../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: url === '/users' ? { data: [lilian], meta: { total: 1, counts: { staff: 1, drivers: 0, reserve: 0 } } } : { data: [] } })),
  patch: (...a) => http.patch(...a),
  post: vi.fn(async () => ({ data: {} })),
} }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ hasRole: () => true, user: { id: 'me' } }) }));
vi.mock('../components/fleet/SearchableTruckSelect.jsx', () => ({ SearchableTruckSelect: () => null }));
vi.mock('../components/common/ImportExportBar.jsx', () => ({ default: () => null }));
const { default: Users } = await import('./Users.jsx');

const openLilian = async () => {
  localStorage.setItem('fleetops.userView', 'cards');
  render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><Users /></ThemeProvider></MemoryRouter>);
  fireEvent.click((await screen.findAllByText('Lilian Moshi'))[0]);
  return screen.findByRole('dialog');
};

describe('edit user dialog', () => {
  it('keeps the password box shut, and the browser out of it, until asked', async () => {
    const dialog = await openLilian();
    expect(within(dialog).getByText('Password unchanged')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/New password for this user/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    const box = within(dialog).getByLabelText(/New password for this user/);
    expect(box).toHaveAttribute('autocomplete', 'new-password');
    expect(box).toHaveAttribute('readonly');
    fireEvent.focus(box);
    expect(box).not.toHaveAttribute('readonly');
  });

  it('flags an email sitting in the phone field', async () => {
    const dialog = await openLilian();
    expect(within(dialog).getByText('This does not look like a phone number')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Phone')).toHaveAttribute('autocomplete', 'off');
  });

  it('saves without a password when none was set', async () => {
    const dialog = await openLilian();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalled());
    expect(http.patch.mock.calls[0][1]).not.toHaveProperty('password');
  });
});
