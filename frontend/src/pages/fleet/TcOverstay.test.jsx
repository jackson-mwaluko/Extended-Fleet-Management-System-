import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = {
  trucks: [{ id: 'v1', registrationNumber: 'T101EPN', trailer: 'T795EPU', driverName: 'Sija' }],
  detected: [{
    tripId: 't1', tripNumber: 'TRP-1', vehicleId: 'v1', truck: 'T101EPN', route: 'Dar → Ndola', driverName: 'Sija',
    overstay: { status: 'OVERSTAY', overstayDays: 7, daysElapsed: 9, daysOverstay: 2, daysRemaining: 0, overstayDeadline: '2026-11-13T00:00:00Z', reason: 'BORDER_DELAY', explanation: 'Queue at Tunduma', reviewStatus: 'PENDING_REVIEW' },
    records: [],
  }],
  records: [{ id: 'r1', status: 'OPEN', truck: 'T101EPN', trailer: 'T795EPU', category: 'LOADING', location: 'Mbagala', reason: 'Waiting to load', startedAt: new Date(Date.now() - 2 * 864e5).toISOString(), trip: { number: 'TRP-1' } }],
  summary: { detected: 1, approaching: 0, awaitingReview: 1, open: 1, resolved: 0 },
};
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data } })), post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: TcOverstay, typeForReason, durationSince } = await import('./TcOverstay.jsx');

const show = () => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}><TcOverstay /></ThemeProvider></MemoryRouter>);

describe('my truck overstay', () => {
  it('turns a driver reason into a register type, and words how long', () => {
    expect(typeForReason('CUSTOMS_DELAY')).toBe('BORDER');
    expect(typeForReason('WEATHER')).toBe('OTHER');
    const now = new Date('2026-11-15T12:00:00Z');
    expect(durationSince('2026-11-13T08:00:00Z', now)).toBe('2 days 4 h');
    expect(durationSince('2026-11-15T11:30:00Z', now)).toBe('under an hour');
  });

  it('shows the route overstay with the driver explanation, and accepts it', async () => {
    show();
    expect(await screen.findByText('2 days over')).toBeInTheDocument();
    expect(screen.getByText('Queue at Tunduma')).toBeInTheDocument();
    expect(screen.getByText('Day 9 of 7 allowed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t1/overstay-review', { action: 'ACCEPT', note: undefined }, { _silent: true }));
  });

  it('records the reason on the register from the trip, already filled in', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Record the reason on my register' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /Border/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByText(/Linked to safari TRP-1/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add record' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/my-fleet/overstay-records', expect.objectContaining({ vehicleId: 'v1', tripId: 't1', category: 'BORDER', reason: 'Queue at Tunduma' }), { _silent: true }));
  });

  it('lists open register records with how long the truck has been held', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Open register \(1\)/ }));
    expect(screen.getByText('Waiting to load')).toBeInTheDocument();
    expect(screen.getByText(/Held 2 days/)).toBeInTheDocument();
  });
});
