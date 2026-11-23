import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const booking = { id: 'b1', number: 'BKG-0001', status: 'BOOKED', clientName: 'ACME', transporter: 'SSN T GROUP', horseReg: 'T525EUC', trailerReg: 'T949EUA', driverName: 'PAUL STEPHANO MRUMA', driverPhone: '255 782 725 864', licenceNumber: '4004563055', passportNumber: 'AB0959999', trailerType: 'FLATBED', weightKg: 32000, eta: '2026-11-23T08:00:00Z', currentLocation: 'Dar es Salaam', tcName: 'Asha Mussa', compliance: { ready: false, blockers: [{ ownerType: 'DRIVER', kind: 'PASSPORT', message: 'Passport expired' }] } };
const facts = {
  vehicle: { id: 'v9', registrationNumber: 'T620ERA', status: 'AVAILABLE' }, transporter: 'SSN T GROUP', coordinator: { id: 'e1', name: 'Scotty Kyobe', phone: '+255 700 000 111' },
  trailer: { id: 't9', registrationNumber: 'T648ERA', trailerType: 'FLATBED', status: 'AVAILABLE' },
  driver: { id: 'd9', name: 'HUSEIN KINERO', phone: '255 715 370 772', licenceNumber: '4000295901', passportNumber: 'TAE703553' },
  onTrip: { number: 'SHP-1', status: 'IN_TRANSIT', expectedArrival: '2026-11-23T08:00:00Z', destination: 'Ndola' },
  suggested: { eta: '2026-11-23T08:00:00Z', currentLocation: 'Ndola', trailerType: 'FLATBED', weightKg: 32000 },
  compliance: { checked: true, ready: true, blockers: [], items: [{ ownerType: 'VEHICLE', kind: 'INSURANCE', status: 'OK' }] },
  documents: { truckCard: { fileUrl: '/api/files/x/card.pdf', number: 'C1' }, trailerCard: null, driver: [{ type: 'DRIVING_LICENCE', number: '4000295901', fileUrl: '/api/files/x/l.pdf' }, { type: 'PASSPORT', number: 'TAE703553' }] },
};
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: Bookings, etaText } = await import('./Bookings.jsx');

http.get.mockImplementation(async (url) => {
  if (url === '/fleet/bookings') return { data: { data: { rows: [booking], summary: { active: 1, freeNow: 0, freeThisWeek: 1, confirmed: 0, notReady: 1, clients: 1 } } } };
  if (url === '/fleet/bookings/trucks') return { data: { data: [{ id: 'v9', registrationNumber: 'T620ERA', assignedTrailerRegistration: 'T648ERA', coordinatorName: 'Scotty Kyobe' }, { id: 'v8', registrationNumber: 'T134EQH' }, { id: 'v1', registrationNumber: 'T525EUC', booking: { number: 'BKG-0001', clientName: 'ACME' } }] } };
  if (url === '/fleet/bookings/truck/v9') return { data: { data: facts } };
  if (url === '/fleet/bookings/truck/v8') return { data: { data: { ...facts, vehicle: { id: 'v8', registrationNumber: 'T134EQH' }, coordinator: { id: 'e2', name: 'Frank Olouch' }, driver: null, onTrip: null, suggested: { eta: '2026-11-22T08:00:00Z', currentLocation: '', weightKg: 32000 } } } };
  if (url === '/fleet/cargo/clients') return { data: { data: [{ id: 'c1', name: 'ACME' }] } };
  return { data: { data: [] } };
});
let n = 1;
http.post.mockImplementation(async () => { n += 1; return { data: { data: { id: `b${n}`, number: `BKG-000${n}`, notified: 2 } } }; });

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Bookings /></MemoryRouter></ThemeProvider>);

describe('truck bookings', () => {
  it('shows each booking as a card with its driver, TC, ETA and compliance', async () => {
    show();
    expect(await screen.findByText('BKG-0001')).toBeInTheDocument();
    expect(screen.getByText('PAUL STEPHANO MRUMA')).toBeInTheDocument();
    expect(screen.getByText(/FLATBED · 32,000kg/)).toBeInTheDocument();
    expect(screen.getAllByText('Dar es Salaam').length).toBeGreaterThan(0);
    expect(screen.getAllByText('23-Nov-26').length).toBeGreaterThan(0);
    // The truck's TC is on the card.
    expect(screen.getByText('Asha Mussa')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Compliance issues/ })).toBeInTheDocument();
    expect(etaText('2026-11-23T08:00:00Z')).toBe('23-Nov-26');
  });

  it('switches to the sheet format list', async () => {
    show();
    await screen.findByText('BKG-0001');
    fireEvent.click(screen.getByRole('button', { name: /list/i }));
    expect(await screen.findByText('32,000kg')).toBeInTheDocument();
    expect(screen.getByText('Driving Licence')).toBeInTheDocument();
  });

  it('books several trucks for one client, each with its own ETA and its TC shown', { timeout: 30000 }, async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New booking' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Client/), { target: { value: 'ACME' } });
    fireEvent.click(await screen.findByRole('option', { name: 'ACME' }));

    const addTruck = async (reg) => {
      fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: /truck/i }));
      const options = within(await screen.findByRole('listbox')).getAllByRole('option');
      // A truck already on a booking cannot be picked.
      expect(options.find((o) => o.textContent.includes('T525EUC'))).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(options.find((o) => o.textContent.includes(reg)));
    };
    await addTruck('T620ERA');
    expect(await within(dialog).findByText('TC Scotty Kyobe')).toBeInTheDocument();
    // On a trip: its ETA comes from the trip.
    expect(within(dialog).getByLabelText('ETA for T620ERA').value).not.toBe('');

    await addTruck('T134EQH');
    expect(await within(dialog).findByText('TC Frank Olouch')).toBeInTheDocument();
    // Idle truck: the ETA must be entered.
    const idleEta = within(dialog).getByLabelText('ETA for T134EQH');
    expect(idleEta.value).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book 2 Trucks' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Enter the ETA for T134EQH/)));
    expect(http.post).not.toHaveBeenCalled();

    fireEvent.change(idleEta, { target: { value: '2026-11-25' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book 2 Trucks' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.post).toHaveBeenCalledWith('/fleet/bookings', expect.objectContaining({ vehicleId: 'v9', clientId: 'c1', operation: 'TRANSIT', currentLocation: 'Ndola' }), expect.anything());
    expect(http.post).toHaveBeenCalledWith('/fleet/bookings', expect.objectContaining({ vehicleId: 'v8', clientId: 'c1', eta: new Date('2026-11-25T08:00:00').toISOString() }), expect.anything());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/2 trucks booked/)));
  });
});
