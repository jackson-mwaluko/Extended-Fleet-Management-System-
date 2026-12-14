import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const perms = vi.hoisted(() => ({ can: () => true }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => perms }));
const { default: TripStatusActions, nextStatuses, readTonnes } = await import('./TripStatusActions.jsx');

const show = (trip, onDone = vi.fn()) => { render(<ThemeProvider theme={buildTheme('light')}><TripStatusActions trip={trip} onDone={onDone} /></ThemeProvider>); return onDone; };
const gate = (canOverride) => Object.assign(new Error('blocked'), { response: { data: { message: "Journey blocked: Finance has not released the driver's mileage (TZS 450,000) yet.", details: { code: 'MILEAGE_NOT_RELEASED', amount: 450000, canOverride } } } });

describe('moving a trip on from a dashboard', () => {
  it('knows what can come next', () => {
    expect(nextStatuses('LOADED')).toEqual(['DEPARTED']);
    expect(nextStatuses('IN_TRANSIT')).toEqual(['DELAYED', 'AT_BORDER', 'ARRIVED']);
    expect(nextStatuses('COMPLETED')).toEqual([]);
    expect(readTonnes('30000').error).toMatch(/not kilograms/);
    expect(readTonnes('1,5')).toEqual({ tonnes: 15 });
  });

  it('moves the trip and tells the page', async () => {
    http.post.mockClear();
    const done = show({ id: 't1', number: 'TRP-1', status: 'IN_TRANSIT' });
    fireEvent.click(screen.getByRole('button', { name: /At border/ }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t1/transition', { toStatus: 'AT_BORDER' }, { _silent: true }));
    expect(done).toHaveBeenCalledWith('AT_BORDER');
  });

  it('asks for the loaded tonnes when marking the trip loaded', async () => {
    http.post.mockClear();
    show({ id: 't2', number: 'TRP-2', status: 'LOADING' });
    fireEvent.click(screen.getByRole('button', { name: /Loaded/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark loaded' }));
    expect(toast.toast.error).toHaveBeenCalledWith('Enter the tonnes loaded on the truck');
    fireEvent.change(screen.getByLabelText('Loaded tonnes'), { target: { value: '32.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark loaded' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t2/transition', { toStatus: 'LOADED', loadedTonnes: 32.5 }, { _silent: true }));
  });

  it('explains when the journey waits for Finance to release the mileage', async () => {
    http.post.mockReset();
    http.post.mockRejectedValueOnce(gate(false));
    show({ id: 't3', number: 'TRP-3', status: 'LOADED' });
    fireEvent.click(screen.getByRole('button', { name: /Departed/ }));
    expect(await screen.findByText(/Finance has not released/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Let it leave' })).toBeNull();
  });

  it('lets a Super Admin release the truck in an emergency, with a reason', async () => {
    http.post.mockReset();
    http.post.mockRejectedValueOnce(gate(true)).mockResolvedValueOnce({ data: {} });
    const done = show({ id: 't4', number: 'TRP-4', status: 'LOADED' });
    fireEvent.click(screen.getByRole('button', { name: /Departed/ }));
    fireEvent.change(await screen.findByLabelText(/Emergency: reason/), { target: { value: 'Client deadline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Let it leave' }));
    await waitFor(() => expect(http.post).toHaveBeenLastCalledWith('/fleet/trips/t4/transition', { toStatus: 'DEPARTED', mileageOverride: 'Client deadline' }, { _silent: true }));
    expect(done).toHaveBeenCalledWith('DEPARTED');
  });

  it('shows nothing to someone who cannot update trips', () => {
    perms.can = () => false;
    const { container } = render(<ThemeProvider theme={buildTheme('light')}><TripStatusActions trip={{ id: 't3', status: 'LOADING' }} /></ThemeProvider>);
    expect(container).toBeEmptyDOMElement();
    perms.can = () => true;
  });
});
