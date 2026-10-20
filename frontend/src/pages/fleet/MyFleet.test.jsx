import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MyFleet from './MyFleet.jsx';
import { api } from '../../api/client.js';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
const row = {
  vehicle: { id: 'v1', registrationNumber: 'T102EQE', currentOdometer: 1200 },
  trailer: { registrationNumber: 'T465EQE' },
  driver: { id: 'd1', displayName: 'BARAKA GEOPHREY', phone: '0674594587', licenceNumber: 'L1' },
  trip: { id: 't1', number: 'TRIP-1', status: 'LOADED', origin: 'DAR', destination: 'LUSAKA', loadedTonnes: 32, fuel: { usedLitres: 0, allocatedLitres: 0 } },
  readiness: { status: 'READY' },
  currentLocation: null,
  completedTrips: 3,
};
vi.mock('../../api/client.js', () => ({
  getActingCompany: () => 'ALL',
  api: {
    get: vi.fn((url) => (url === '/fleet/my-fleet'
      ? Promise.resolve({ data: { data: { rows: [row], summary: { trucks: 1 } } } })
      : Promise.resolve({ data: { data: [] } }))),
    post: vi.fn().mockResolvedValue({ data: {} }),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/PostTripChecklistQueue.jsx', () => ({ default: () => null }));

const renderPage = () => render(<MemoryRouter><MyFleet /></MemoryRouter>);

describe('Transport Desk truck rows', () => {
  it('shows truck, trailer, driver and phone in the row', async () => {
    renderPage();
    expect(await screen.findByText('T102EQE')).toBeInTheDocument();
    expect(screen.getByText('Trailer T465EQE')).toBeInTheDocument();
    expect(screen.getByText('BARAKA GEOPHREY')).toBeInTheDocument();
    expect(screen.getByText(/0674594587/)).toBeInTheDocument();
  });

  it('opens the more-actions menu', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Truck 360')).toBeInTheDocument();
    expect(within(menu).getByText('Cancel safari')).toBeInTheDocument();
  });

  it('expands details from the arrow button', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Show details' }));
    expect(await screen.findByText('Safari number')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide details' })).toBeInTheDocument();
  });

  it('starts a journey through the in-page dialog, not a browser prompt', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Start journey' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Loaded tonnes')).toHaveValue(32);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start journey' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/trips/t1/transition', expect.objectContaining({ toStatus: 'DEPARTED', loadedTonnes: 32 }), { _silent: true }));
    expect(prompt).not.toHaveBeenCalled();
  });

  it('exports the report as Excel or PDF from one Export button', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Export/ }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('PDF')).toBeInTheDocument();
    fireEvent.click(within(menu).getByText('Excel (.xlsx)'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/fleet/my-fleet/report.xlsx', { responseType: 'blob', _silent: true }));
  });
});
