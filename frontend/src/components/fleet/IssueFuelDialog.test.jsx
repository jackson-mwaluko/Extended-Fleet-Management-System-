import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: null }));
const POINTS = [
  { id: 'p1', sequence: 1, locationName: 'Chalinze', stationName: 'Lake Oil Chalinze', expectedLitres: 200, pricePerLitre: 3100, currency: 'TZS' },
  { id: 'p2', sequence: 2, locationName: 'Mbeya', stationName: 'Puma Mbeya', expectedLitres: 100, pricePerLitre: 3250, currency: 'TZS' },
];
vi.mock('../../api/client.js', () => ({ api: { post: (...a) => http.post(...a), get: vi.fn(async () => ({ data: { data: POINTS } })) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: IssueFuelDialog } = await import('./IssueFuelDialog.jsx');
const show = (props) => render(<ThemeProvider theme={buildTheme('light')}><IssueFuelDialog open onClose={() => {}} {...props} /></ThemeProvider>);

describe('issuing fuel', () => {
  it('records the fill against an approved request, which carries the trip and truck', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    const onSaved = vi.fn();
    show({ request: { id: 'fr1', approvedLitres: 300, stationName: 'Puma Chalinze' }, truckLabel: 'T146EQH', onSaved });
    expect(screen.getByLabelText('Litres filled')).toHaveValue(300);
    fireEvent.change(screen.getByLabelText('Price per litre'), { target: { value: '3100' } });
    expect(screen.getByText('TZS 930,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    const [url, body] = http.post.mock.calls[0];
    expect(url).toBe('/fleet/fuel/transactions');
    expect(body).toMatchObject({ fuelRequestId: 'fr1', litres: 300, pricePerLitre: 3100, currency: 'TZS', paymentMethod: 'FUEL_CARD', stationName: 'Puma Chalinze' });
    expect(onSaved).toHaveBeenCalled();
  });

  it('fills straight from a shipment, and needs the voucher number when paid by voucher', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1', driverId: 'd1', shipmentNumber: '22343' }, truckLabel: 'T146EQH' });
    fireEvent.change(screen.getByLabelText('Litres filled'), { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText('Price per litre'), { target: { value: '3150' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Paid by/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Voucher' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    expect(toastApi.toast.error).toHaveBeenCalledWith('Enter the voucher number');
    fireEvent.change(screen.getByLabelText(/Voucher number/), { target: { value: 'VCH-77' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ tripId: 't1', vehicleId: 'v1', driverId: 'd1', litres: 200, paymentMethod: 'VOUCHER', voucherNumber: 'VCH-77' });
  });

  it("offers the route's refuelling points and takes the station's price", async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1', routeId: 'r1' }, truckLabel: 'T146EQH' });
    fireEvent.click(await screen.findByText('Puma Mbeya'));
    expect(screen.getByLabelText('Price per litre')).toHaveValue(3250);
    expect(screen.getByLabelText('Litres filled')).toHaveValue(100); // planned at that stop
    expect(screen.getByText('The route price for this station')).toBeInTheDocument();
    // Switching stop: litres still at the planned amount follow it.
    fireEvent.click(screen.getByText('Lake Oil Chalinze'));
    expect(screen.getByLabelText('Litres filled')).toHaveValue(200);
    expect(screen.getByLabelText('Price per litre')).toHaveValue(3100);
    // A different price paid is allowed, and flagged against the route's.
    fireEvent.change(screen.getByLabelText('Price per litre'), { target: { value: '3150' } });
    expect(screen.getByText('Route price 3,100: enter what was actually paid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ tripId: 't1', litres: 200, pricePerLitre: 3150, stationName: 'Lake Oil Chalinze' });
  });
});
