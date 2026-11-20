import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, default: http }));

const { default: NewAssetsCard, NewAssetsStripe, newItems, addedAgo } = await import('./NewAssetsCard.jsx');

const today = new Date().toISOString();
const data = {
  days: 30,
  trucks: [{ id: 'v1', label: 'T123ABC', createdAt: today, path: '/compliance/trucks/v1' }],
  trailers: [{ id: 't1', label: 'T793EPU', createdAt: today, path: '/compliance/trailers/t1' }],
  drivers: [],
};
const view = (props) => render(<ThemeProvider theme={buildTheme()}><NewAssetsCard {...props} /></ThemeProvider>);

beforeEach(() => { http.get.mockReset(); });

describe('new trucks, trailers and drivers for Compliance', () => {
  it('lists every kind on the dashboard, and opens or adds for one', async () => {
    http.get.mockResolvedValue({ data: { data } });
    const onOpen = vi.fn();
    const onAdd = vi.fn();
    view({ onOpen, onAdd });
    expect(await screen.findByText('T123ABC')).toBeInTheDocument();
    expect(screen.getByText('T793EPU')).toBeInTheDocument();
    expect(screen.getByText(/2 new items added in the last 30 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('T123ABC'));
    expect(onOpen).toHaveBeenCalledWith('/compliance/trucks/v1');
    fireEvent.click(screen.getAllByRole('button', { name: /^Add$/ })[0]);
    expect(onAdd).toHaveBeenCalledWith('VEHICLE', 'v1');
  });

  it('shows only its own kind on a register', async () => {
    http.get.mockResolvedValue({ data: { data } });
    view({ only: 'TRAILER', onOpen: vi.fn() });
    expect(await screen.findByText('T793EPU')).toBeInTheDocument();
    expect(screen.queryByText('T123ABC')).not.toBeInTheDocument();
    expect(screen.getByText(/1 new trailer added/)).toBeInTheDocument();
  });

  it('shows nothing when nothing is new', async () => {
    http.get.mockResolvedValue({ data: { data: { days: 30, trucks: [], trailers: [], drivers: [] } } });
    const { container } = view({ onOpen: vi.fn() });
    await waitFor(() => expect(http.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('words the age and keeps the newest first', () => {
    const now = Date.parse('2026-11-17T12:00:00Z');
    expect(addedAgo('2026-11-17T08:00:00Z', now)).toBe('added today');
    expect(addedAgo('2026-11-16T08:00:00Z', now)).toBe('added yesterday');
    expect(addedAgo('2026-11-10T08:00:00Z', now)).toBe('added 7 days ago');
    const list = newItems({ trucks: [{ id: 'a', createdAt: '2026-11-01' }], trailers: [{ id: 'b', createdAt: '2026-11-05' }], drivers: [] });
    expect(list.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('puts one stripe on the dashboard with a count per kind, each opening its register', async () => {
    http.get.mockResolvedValue({ data: { data: { ...data, total: 2 } } });
    const onOpen = vi.fn();
    render(<ThemeProvider theme={buildTheme()}><NewAssetsStripe onOpen={onOpen} /></ThemeProvider>);
    expect(await screen.findByText('1 Truck')).toBeInTheDocument();
    expect(screen.getByText('1 Trailer')).toBeInTheDocument();
    expect(screen.queryByText('0 Drivers')).not.toBeInTheDocument(); // kinds with nothing new are left out
    fireEvent.click(screen.getByRole('button', { name: '1 new trailers' }));
    expect(onOpen).toHaveBeenCalledWith('/compliance/trailers?new=1');
    expect(screen.queryByRole('button', { name: '0 new drivers' })).not.toBeInTheDocument();
  });

  it('is not shown at all when nothing new is waiting', async () => {
    http.get.mockResolvedValue({ data: { data: { days: 30, trucks: [], trailers: [], drivers: [], total: 0 } } });
    const { container } = render(<ThemeProvider theme={buildTheme()}><NewAssetsStripe onOpen={vi.fn()} /></ThemeProvider>);
    await waitFor(() => expect(http.get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('New in the system')).not.toBeInTheDocument();
    expect(container.textContent).toBe('');
  });
});
