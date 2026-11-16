import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const now = Date.now();
const rows = [
  { id: 'a', title: 'Fleet compliance attention', message: '14 documents due', severity: 'CRITICAL', isRead: false, createdAt: new Date(now - 3600e3).toISOString(), link: '/fleet/compliance' },
  { id: 'b', title: 'Trip approved', message: 'Done and dusted', isRead: true, createdAt: new Date(now - 9 * 86400e3).toISOString() },
];
const http = vi.hoisted(() => ({ patch: vi.fn(async () => ({})), post: vi.fn(async () => ({ data: { data: [] } })) }));
vi.mock('../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: rows } })), patch: (...a) => http.patch(...a), post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en' }) }));
const { default: Notifications, dayGroup } = await import('./Notifications.jsx');

const show = () => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><Notifications /></ThemeProvider></MemoryRouter>);

describe('notifications', () => {
  it('puts each alert under its day', () => {
    const at = new Date(2026, 10, 15, 12);
    expect(dayGroup(new Date(2026, 10, 15, 8), at)).toBe('Today');
    expect(dayGroup(new Date(2026, 10, 14, 23), at)).toBe('Yesterday');
    expect(dayGroup(new Date(2026, 10, 11), at)).toBe('This week');
    expect(dayGroup(new Date(2026, 9, 1), at)).toBe('Older');
  });

  it('groups by day, filters by kind and marks one read', async () => {
    show();
    expect(await screen.findByText('Fleet compliance attention')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Older')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unread 1' }));
    expect(screen.queryByText('Trip approved')).not.toBeInTheDocument();
    const card = screen.getByRole('article', { name: 'Fleet compliance attention' });
    fireEvent.click(within(card).getByRole('button', { name: /Mark read/ }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/notifications/a', { isRead: true }));
  });

  it('asks before clearing everything', async () => {
    show();
    await screen.findByText('Fleet compliance attention');
    fireEvent.click(screen.getByRole('button', { name: /Clear all/ }));
    expect(http.post).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/notifications/clear', { mode: 'all' }));
  });
});
