import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const timeline = (over = {}) => ({
  configured: true, route: { id: 'r1', name: 'DAR → NDOLA' }, trip: { id: 't1', companyId: 'c1', origin: 'Dar es Salaam', destination: 'Ndola' }, plannedTatDays: 10, actualTatDays: 6, varianceDays: null, canRecord: true, canCorrect: false, canClear: false,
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
const ROUTES = [
  { id: 'r9', name: 'DAR → LUSAKA', origin: 'Dar es Salaam', destination: 'Lusaka', companyId: 'c1' },
  { id: 'r2', name: 'DAR → NDOLA', origin: 'Dar es Salaam', destination: 'Ndola', companyId: 'c1', distanceKm: 1900 },
];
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

  it('warns when the trip has no route and lets the coordinator set one, best match first', async () => {
    http.get = vi.fn(async (url) => ({ data: { data: url === '/fleet/routes' ? ROUTES : timeline({ route: null, configured: false, canAssignRoute: true, canManageRoutes: true }) } }));
    http.patch = vi.fn(async () => ({ data: { data: {} } }));
    show();
    expect(await screen.findByText('This trip has no route')).toBeInTheDocument();
    expect(screen.queryByText(/No leg allowances are set/)).not.toBeInTheDocument();
    // The route running the trip's own origin and destination is picked for you.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Route' })).toHaveValue('DAR → NDOLA'));
    const create = screen.getByRole('link', { name: /Create a new route/ });
    expect(create.getAttribute('href')).toBe('/fleet/routes?configure=1&companyId=c1&origin=Dar+es+Salaam&destination=Ndola');
    fireEvent.click(screen.getByRole('button', { name: 'Set route' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/trips/t1', { routeId: 'r2' }, { _silent: true }));
  });

  it('tells a driver who to ask instead of offering to change the route', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({ route: null, configured: false, canAssignRoute: false, canManageRoutes: false }) } }));
    show();
    expect(await screen.findByText(/Ask the transport coordinator or manager to set one/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set route' })).not.toBeInTheDocument();
  });

  it('links straight to the route to set its leg allowances', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({ configured: false, canManageRoutes: true }) } }));
    show();
    const link = await screen.findByRole('link', { name: /Set leg allowances/ });
    expect(link.getAttribute('href')).toBe('/fleet/routes?edit=r1');
    expect(screen.queryByText('This trip has no route')).not.toBeInTheDocument();
  });

  it('explains why a date cannot be recorded yet instead of offering Record', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({
      milestones: [
        { key: 'ALLOCATED', label: 'Allocated', closes: null, at: '2026-11-01T06:00:00Z', recorded: null },
        { key: 'LOADED', label: 'Loaded', closes: 'LOADING', at: null, recorded: null, blocked: 'Record loading on the shipment first: it records the tonnes and moves it to Loaded.' },
      ],
    }) } }));
    show();
    const notYet = await screen.findByRole('button', { name: 'Not yet' });
    expect(notYet).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Record/ })).not.toBeInTheDocument();
  });

  it('flags a journey start recorded while the shipment is still loaded, and fixes it from that date', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({ canCorrect: true, canClear: true, mismatches: [{ key: 'DEPARTED', label: 'Journey started', at: '2026-11-28T08:19:00Z', status: 'LOADED', fix: 'MOVE' }] }) } }));
    http.patch = vi.fn(async () => ({ data: { data: { movedTo: 'IN_TRANSIT' } } }));
    show();
    expect(await screen.findByText(/but the shipment is still/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start the journey from that date' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/trips/t1/milestones', expect.objectContaining({ milestone: 'DEPARTED', at: '2026-11-28T08:19:00Z' }), { _silent: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear the date' }));
    await waitFor(() => expect(http.patch).toHaveBeenLastCalledWith('/fleet/trips/t1/milestones', expect.objectContaining({ milestone: 'DEPARTED', at: null }), { _silent: true }));
  });

  it('asks for the offloaded tonnes when recording Offloaded, shows the difference from loading, and sends them', async () => {
    const tl = timeline({
      trip: { id: 't1', companyId: 'c1', tripKind: 'CARGO_MOVEMENT', loadedTonnes: 30, offloadedTonnes: null },
      milestones: [
        { key: 'LOADED', label: 'Loaded', closes: 'LOADING', at: '2026-11-02T06:00:00Z', recorded: null },
        { key: 'AT_OFFLOADING', label: 'Arrived at offloading site', closes: 'TO_OFFLOADING', at: '2026-11-05T06:00:00Z', recorded: null },
        { key: 'OFFLOADED', label: 'Offloaded', closes: 'OFFLOADING', at: null, recorded: null, needsTonnes: true },
      ],
    });
    http.get = vi.fn(async () => ({ data: { data: tl } }));
    http.patch = vi.fn(async () => ({ data: { data: { ...tl, movedTo: 'OFFLOADED', offload: { loadedTonnes: 30, offloadedTonnes: 29.5, differenceTonnes: -0.5, differencePct: -1.67, revenue: 1180, currency: 'USD' } } } }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Record this date' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Record offloading' });
    expect(save).toBeDisabled(); // tonnes first
    expect(within(dialog).getByText('30 t')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Tonnes offloaded/), { target: { value: '29.5' } });
    expect(within(dialog).getByText('−0.5 t (−1.7%)')).toBeInTheDocument();
    expect(within(dialog).getByText('0.5 t short of what was loaded.')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(http.patch).toHaveBeenCalled());
    expect(http.patch.mock.calls[0][1]).toMatchObject({ milestone: 'OFFLOADED', offloadedTonnes: 29.5 });
  });

  it('shows the tonnes and the difference once offloaded', async () => {
    http.get = vi.fn(async () => ({ data: { data: timeline({
      trip: { id: 't1', companyId: 'c1', tripKind: 'CARGO_MOVEMENT', loadedTonnes: 30, offloadedTonnes: 29.5 },
      milestones: [
        { key: 'LOADED', label: 'Loaded', closes: 'LOADING', at: '2026-11-02T06:00:00Z', recorded: null },
        { key: 'OFFLOADED', label: 'Offloaded', closes: 'OFFLOADING', at: '2026-11-06T06:00:00Z', recorded: null },
      ],
    }) } }));
    show();
    expect(await screen.findByText('30 t loaded')).toBeInTheDocument();
    expect(screen.getByText(/29\.5 t offloaded/)).toBeInTheDocument();
    expect(screen.getByText(/−0\.5 t \(−1\.7%\)/)).toBeInTheDocument();
  });
});
