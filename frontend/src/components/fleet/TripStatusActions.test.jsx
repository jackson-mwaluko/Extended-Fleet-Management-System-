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
const { default: TripStatusActions, nextStatuses } = await import('./TripStatusActions.jsx');

const show = (trip, onDone = vi.fn()) => { render(<ThemeProvider theme={buildTheme('light')}><TripStatusActions trip={trip} onDone={onDone} /></ThemeProvider>); return onDone; };

describe('moving a trip on from a dashboard', () => {
  it('knows what can come next', () => {
    expect(nextStatuses('LOADED')).toEqual(['DEPARTED']);
    expect(nextStatuses('IN_TRANSIT')).toEqual(['DELAYED', 'AT_BORDER', 'ARRIVED']);
    expect(nextStatuses('COMPLETED')).toEqual([]);
  });

  it('moves the trip and tells the page', async () => {
    const done = show({ id: 't1', number: 'TRP-1', status: 'IN_TRANSIT' });
    fireEvent.click(screen.getByRole('button', { name: /At border/ }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t1/transition', { toStatus: 'AT_BORDER', loadedTonnes: undefined }, { _silent: true }));
    expect(done).toHaveBeenCalledWith('AT_BORDER');
  });

  it('asks for the loaded tonnes before departing', async () => {
    http.post.mockClear();
    show({ id: 't2', number: 'TRP-2', status: 'LOADED' });
    fireEvent.click(screen.getByRole('button', { name: /Departed/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Depart' }));
    expect(toast.toast.error).toHaveBeenCalledWith('Enter the actual loaded tonnes before starting the journey');
    fireEvent.change(screen.getByLabelText('Loaded tonnes'), { target: { value: '32.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Depart' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t2/transition', { toStatus: 'DEPARTED', loadedTonnes: 32.5 }, { _silent: true }));
  });

  it('shows nothing to someone who cannot update trips', () => {
    perms.can = () => false;
    const { container } = render(<ThemeProvider theme={buildTheme('light')}><TripStatusActions trip={{ id: 't3', status: 'LOADING' }} /></ThemeProvider>);
    expect(container).toBeEmptyDOMElement();
    perms.can = () => true;
  });
});
