import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const now = new Date();
const threads = [
  { id: 'th1', subject: 'T145EQH border delay', scope: 'TRIP', lastMessageAt: now.toISOString(), _count: { messages: 2 } },
  { id: 'th2', subject: 'Insurance renewals', scope: 'COMPLIANCE', lastMessageAt: new Date(now - 3 * 864e5).toISOString(), _count: { messages: 1 } },
];
const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => (url.endsWith('/messages')
      ? { data: { data: { messages: [{ id: 'm1', senderId: 'other', body: 'Stuck at Tunduma', createdAt: now.toISOString() }, { id: 'm2', senderId: 'me', body: 'Noted, calling the agent', createdAt: now.toISOString() }] } } }
      : { data: { data: threads } })),
    post: (...a) => http.post(...a),
  },
}));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'me', role: 'TRANSPORT_MANAGER' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en' }) }));
const { default: FleetMessages, shortAgo } = await import('./FleetMessages.jsx');

describe('fleet messages', () => {
  it('says how long ago in a few words', () => {
    const t = Date.parse('2026-11-14T12:00:00Z');
    expect(shortAgo('2026-11-14T11:59:40Z', t)).toBe('Just now');
    expect(shortAgo('2026-11-14T11:48:00Z', t)).toBe('12 min');
    expect(shortAgo('2026-11-14T09:00:00Z', t)).toBe('3 h');
  });

  it('narrows threads by kind, opens one grouped by day, and sends a reply', async () => {
    http.post = vi.fn(async () => ({ data: {} }));
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><FleetMessages /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('T145EQH border delay')).toBeInTheDocument();
    const kinds = within(screen.getByRole('group', { name: 'Kind of thread' }));
    fireEvent.click(kinds.getByRole('button', { name: /compliance/i }));
    expect(screen.queryByText('T145EQH border delay')).not.toBeInTheDocument();
    fireEvent.click(kinds.getByRole('button', { name: /^all/i }));
    fireEvent.click(screen.getByText('T145EQH border delay'));
    expect(await screen.findByText('Stuck at Tunduma')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'On my way' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/messages/threads/th1/messages', { body: 'On my way' }));
  });
});
