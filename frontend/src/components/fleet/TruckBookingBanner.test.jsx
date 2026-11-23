import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(async () => ({ data: { data: { shipmentCancelled: 'SHP-202611-0003' } } })) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: TruckBookingBanner, bookingLine } = await import('./TruckBookingBanner.jsx');

describe('the booking on the truck and driver pages', () => {
  it('says who the truck is booked for, when it loads, and what to sort out first', async () => {
    http.get.mockResolvedValue({ data: { data: { number: 'BKG-0003', status: 'BOOKED', clientName: 'ACME', eta: '2026-11-27T08:00:00Z', currentLocation: 'Ndola', horseReg: 'T101EPN', tcName: 'Scotty Kyobe', compliance: { issues: ['Truck Insurance: expires 21 Dec 2026'] } } } });
    render(<TruckBookingBanner vehicleId="v1" />);
    expect(await screen.findByText('Booked for ACME (BKG-0003) — expected to load on 27 Nov 2026 at Ndola')).toBeInTheDocument();
    expect(screen.getByText(/TC Scotty Kyobe/)).toBeInTheDocument();
    expect(screen.getByText('Before loading: Truck Insurance: expires 21 Dec 2026')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/bookings/for', expect.objectContaining({ params: { vehicleId: 'v1' } }));
  });

  it('shows the trip a booking became, and nothing without a booking', async () => {
    expect(bookingLine({ status: 'ALLOCATED', clientName: 'ACME', number: 'BKG-0003', tripNumber: 'SHP-202611-0009' })).toBe('Booked for ACME (BKG-0003) — now on SHP-202611-0009');
    http.get.mockResolvedValue({ data: { data: null } });
    const { container } = render(<TruckBookingBanner driverId="d1" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it('lets the TC cancel the booking with a reason', async () => {
    http.get.mockResolvedValue({ data: { data: { id: 'b2', number: 'BKG-0002', status: 'ALLOCATED', tripNumber: 'SHP-202611-0003', clientName: 'TEST', horseReg: 'T168EQH', canCancel: true } } });
    render(<TruckBookingBanner vehicleId="v1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel booking' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/shipment SHP-202611-0003 is cancelled too/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Client postponed the load' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel booking' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/bookings/b2/cancel', { reason: 'Client postponed the load' }, expect.anything()));
  });

  it('shows no cancel button to someone who may not cancel', async () => {
    http.get.mockResolvedValue({ data: { data: { id: 'b2', number: 'BKG-0002', status: 'BOOKED', clientName: 'TEST', horseReg: 'T168EQH', canCancel: false } } });
    render(<TruckBookingBanner vehicleId="v1" />);
    await screen.findByText(/Booked for TEST/);
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
  });
});

