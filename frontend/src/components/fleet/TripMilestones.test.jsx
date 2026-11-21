import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const timeline = (over = {}) => ({
  configured: true, plannedTatDays: 10, actualTatDays: 6, varianceDays: null, canRecord: true, canCorrect: false, canClear: false,
  milestones: [
    { key: 'ALLOCATED', label: 'Allocated', closes: null, at: '2026-11-01T06:00:00Z', recorded: null },
    { key: 'LOADED', label: 'Loaded', closes: 'LOADING', at: '2026-11-02T06:00:00Z', recorded: { by: 'Asha Mussa', as: 'LOADING_OFFICER' } },
    { key: 'DEPARTED', label: 'Journey started', closes: 'DEPARTURE', at: '2026-11-03T06:00:00Z', recorded: null },
    { key: 'BORDER_IN', label: 'Border in', closes: 'TO_BORDER', at: null, recorded: null },
  ],
  stages: [
    { stage: 'LOADING', label: 'Loading', status: 'ON_TIME', actualDays: 1, targetDays: 1, overDays: 0, startedAt: '2026-11-01T06:00:00Z' },
    { stage: 'DEPARTURE', label: 'Waiting to depart', status: 'ON_TIME', actualDays: 1, targetDays: 2, overDays: 0, startedAt: '2026-11-02T06:00:00Z' },
    { stage: 'TO_BORDER', label: 'To the border', status: 'BREACHED', actualDays: 4, targetDays: 3, overDays: 1, startedAt: '2026-11-03T06:00:00Z', running: true },
  ],
  ...over,
});
const http = vi.hoisted(() => ({ get: null, patch: null }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => http.get(...a), patch: (...a) => http.patch(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {}, warning: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: TripMilestones } = await import('./TripMilestones.jsx');
const show = (props = { vertical: true }) => render(<ThemeProvider theme={buildTheme('light')}><TripMilestones tripId="t1" {...props} /></ThemeProvider>);

describe('the trip dates card', () => {
  it('shows each date, who recorded it, and the leg between with its days against the allowance', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline() } }));
    show();
    expect(await screen.findByText('Journey started')).toBeInTheDocument();
    expect(screen.getByText(/by Asha Mussa \(loading officer\)/)).toBeInTheDocument();
    expect(screen.getByText('4 d of 3 d · +1 d')).toBeInTheDocument();
    expect(screen.getByText('Over the allowance')).toBeInTheDocument();
    // A recorded date cannot be changed without the right to correct; the next one can be recorded.
    expect(screen.getAllByRole('button', { name: 'Record this date' })).toHaveLength(1);
  });

  it('records the next date and says when the leg ran over', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline() } }));
    http.patch = vi.fn(async () => ({ data: { data: { alerted: 3 } } }));
    const warning = vi.spyOn(toastApi.toast, 'warning');
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Record this date' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('When'), { target: { value: '2026-11-07T08:30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/trips/t1/milestones', expect.objectContaining({ milestone: 'BORDER_IN' }), expect.anything()));
    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringMatching(/3 people notified/)));
  });

  it('lays the dates out left to right, with each leg on the line between two dates', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline() } }));
    show({});
    expect(await screen.findByText('Journey started')).toBeInTheDocument();
    expect(screen.getByText(/by Asha Mussa \(loading officer\)/)).toBeInTheDocument();
    expect(screen.getByText('4 d / 3 d')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Record this date' })).toHaveLength(1);
  });

  it('shows no record buttons to someone who may not record', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({ canRecord: false }) } }));
    show();
    expect(await screen.findByText('Border in')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record this date' })).not.toBeInTheDocument();
  });
});
