import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const days = (n) => new Date(Date.now() + n * 864e5).toISOString();
const handovers = [
  { id: 'h1', sourceCoordinatorId: 'other', sourceCoordinator: { name: 'Amina Juma' }, reasonType: 'LEAVE', reason: 'Annual leave', status: 'INVITED', startDate: days(1), endDate: days(8),
    invites: [{ id: 'i1', recipientCoordinatorId: 'me', recipientCoordinator: { name: 'Me' }, status: 'PENDING', vehicles: [{ id: 'iv1', vehicle: { registrationNumber: 'T101EPN' } }] }] },
  { id: 'h2', sourceCoordinatorId: 'me', sourceCoordinator: { name: 'Me' }, reasonType: 'TRAINING', status: 'ACTIVE', startDate: days(-2), endDate: days(3),
    invites: [{ id: 'i2', recipientCoordinatorId: 'x', recipientCoordinator: { name: 'Baraka' }, status: 'ACCEPTED', vehicles: [{ id: 'iv2', vehicle: { registrationNumber: 'T158EQH' } }] }] },
];
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: handovers, meta: { myEmployeeId: 'me' } } })), post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: TcHandovers, coverProgress } = await import('./TcHandovers.jsx');

function Where() { const l = useLocation(); return <p>at {l.pathname}{l.search}</p>; }
const show = () => render(
  <MemoryRouter initialEntries={['/fleet/my-handovers']}>
    <ThemeProvider theme={buildTheme('light', { primary: '#0d9488' })}>
      <Routes><Route path="/fleet/my-handovers" element={<TcHandovers />} /><Route path="/fleet/my-fleet" element={<Where />} /></Routes>
    </ThemeProvider>
  </MemoryRouter>,
);

describe('my handovers', () => {
  it('measures how far through its cover a handover is', () => {
    const now = new Date('2026-11-16T00:00:00Z');
    expect(coverProgress('2026-11-14T00:00:00Z', '2026-11-18T00:00:00Z', now)).toEqual({ pct: 50, daysLeft: 2, started: true });
    expect(coverProgress('2026-11-20T00:00:00Z', '2026-11-25T00:00:00Z', now).started).toBe(false);
  });

  it('asks me to answer a handover, and shows the one in force', async () => {
    show();
    expect(await screen.findByText('1 handover waiting for your answer')).toBeInTheDocument();
    expect(screen.getByText(/asks you to cover 1 truck/)).toBeInTheDocument();
    expect(screen.getByText(/3 days left/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Accept' })[0]);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/handovers/invites/i1/respond', { decision: 'ACCEPT' }, { _silent: true }));
  });

  it('opens the handover form right here, not on another page', async () => {
    show();
    await screen.findByText('1 handover waiting for your answer');
    fireEvent.click(screen.getAllByRole('button', { name: /Hand over trucks/ })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Who covers your trucks?')).toBeInTheDocument();
    expect(screen.queryByText(/at \/fleet\/my-fleet/)).not.toBeInTheDocument();
  });

  it('filters the history by a figure', async () => {
    show();
    await screen.findByText('1 handover waiting for your answer');
    fireEvent.click(screen.getByRole('button', { name: /Sent by me/ }));
    const history = screen.getByText('Handover history').closest('div').parentElement.parentElement;
    expect(within(history).getByText('To Baraka')).toBeInTheDocument();
    expect(within(history).queryByText('From Amina Juma')).not.toBeInTheDocument();
  });
});
