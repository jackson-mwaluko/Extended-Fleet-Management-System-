import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();
const desk = {
  summary: { needsAction: 2, overdue: 1, blockedByMyDepartment: 0, comingNext: 1, changedSinceYesterday: 0, today: 0, thisWeek: 1, comingSoon: 1 },
  needsAction: [
    { id: 'a', title: 'Renew Latra · expired', module: 'COMPLIANCE', severity: 'CRITICAL', status: 'OPEN', detail: 'Verify renewal requirements.', suggestedAction: { label: 'Start renewal', owner: 'Compliance' }, dueAt: inDays(-3), link: '/compliance' },
    { id: 'b', title: 'Brake job', module: 'WORKSHOP', severity: 'HIGH', status: 'OPEN', requestId: 'r1', dueAt: inDays(2) },
  ],
  overdue: [], blockedByMyDepartment: [], comingNext: [], changedSinceYesterday: [],
};
const http = vi.hoisted(() => ({ patch: vi.fn(async () => ({})), post: vi.fn(async () => ({})) }));
vi.mock('../api/client.js', () => ({ api: http }));
vi.mock('../api/useApiData.js', () => ({ useApiData: (url) => ({ data: url === '/operations/desk' ? desk : undefined, error: null, loading: false, refresh: vi.fn() }) }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { firstName: 'Scott' } }) }));
const { default: ConnectedMyDesk, dueWords, severityColor } = await import('./ConnectedMyDesk.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ConnectedMyDesk /></MemoryRouter></ThemeProvider>);

describe('my work', () => {
  it('says how far off a due date is', () => {
    const now = new Date(2026, 10, 16, 9);
    expect(dueWords(new Date(2026, 10, 10), now)).toEqual({ text: 'Overdue 6d', tone: 'late' });
    expect(dueWords(new Date(2026, 10, 16, 23), now)).toEqual({ text: 'Due today', tone: 'soon' });
    expect(dueWords(new Date(2026, 10, 21), now)).toEqual({ text: 'Due in 5d', tone: 'soon' });
    expect(dueWords(null)).toBeNull();
    expect(severityColor('CRITICAL')).not.toBe(severityColor('HIGH'));
  });

  it('greets, counts, and lists the work with its due chip and actions', () => {
    show();
    expect(screen.getByRole('heading', { name: /Scott/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Requires my action 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Renew Latra · expired')).toBeInTheDocument();
    expect(screen.getByText('Overdue 3d')).toBeInTheDocument();
    expect(screen.getByText('Due in 2d')).toBeInTheDocument();
    expect(screen.getByText('Start renewal')).toBeInTheDocument();
  });

  it('narrows to one module and acts on a request', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /^Workshop · 1$/i }));
    expect(screen.queryByText('Renew Latra · expired')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/operations/actions/r1', { action: 'START', note: '' }, { _silent: true }));
  });

  it('shows a happy empty state on a quiet tab', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Overdue 1' }));
    expect(screen.getByText('All clear')).toBeInTheDocument();
  });
});
