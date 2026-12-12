import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: null }));
const POINTS = [
  { id: 'p1', sequence: 1, locationName: 'Chalinze', stationName: 'Lake Oil Chalinze', expectedLitres: 200, pricePerLitre: 3100, currency: 'TZS' },
  { id: 'p2', sequence: 2, locationName: 'Mbeya', stationName: 'Puma Mbeya', expectedLitres: 100, pricePerLitre: 3250, currency: 'TZS' },
];
const STATIONS = [
  { id: 's1', name: 'Credit Station', brand: 'Brand A', town: 'Morogoro', paymentTerms: ['CREDIT', 'CASH'], defaultPaymentTerm: 'CREDIT', currency: 'TZS', creditLimit: 1000000, creditAvailable: 200000, creditUsed: 800000, prices: { DIESEL: { pricePerLitre: 3200, currency: 'TZS', agreed: 3200, source: 'CONTRACT' } } },
  { id: 's3', name: 'Dollar Station', paymentTerms: ['CREDIT'], defaultPaymentTerm: 'CREDIT', currency: 'USD', creditLimit: 1000, creditAvailable: 300, creditUsed: 700, prices: { DIESEL: { pricePerLitre: 1.2, currency: 'USD', agreed: 1.2, source: 'CONTRACT' } } },
  { id: 's2', name: 'Monthly Station', paymentTerms: ['CASH'], defaultPaymentTerm: 'CASH', currency: 'TZS', creditLimit: null, prices: { DIESEL: { pricePerLitre: 3000, currency: 'TZS' } }, priceStatus: { state: 'BLOCKED', month: 'December 2026', cycleStart: '2026-12-02', lastGraceDay: '2026-12-08' } },
];
vi.mock('../../api/client.js', () => ({ api: { post: (...a) => http.post(...a), get: vi.fn(async (url) => ({ data: { data: url.includes('fx-rates') ? { rates: [{ currency: 'USD', tzsPerUnit: 2500 }] } : url.includes('stations/options') ? STATIONS : POINTS } })) } }));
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
    expect(screen.getByLabelText('Price per litre')).toHaveValue('3,250');
    expect(screen.getByLabelText('Litres filled')).toHaveValue(100); // planned at that stop
    expect(screen.getByText('The route price for this station')).toBeInTheDocument();
    // Switching stop: litres still at the planned amount follow it.
    fireEvent.click(screen.getByText('Lake Oil Chalinze'));
    expect(screen.getByLabelText('Litres filled')).toHaveValue(200);
    expect(screen.getByLabelText('Price per litre')).toHaveValue('3,100');
    // A different price paid is allowed, and flagged against the route's.
    fireEvent.change(screen.getByLabelText('Price per litre'), { target: { value: '3150' } });
    expect(screen.getByText('Route price 3,100: enter what was actually paid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ tripId: 't1', litres: 200, pricePerLitre: 3150, stationName: 'Lake Oil Chalinze' });
  });

  it('fills price and payment from a picked station, and takes the fill off its credit', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1' }, truckLabel: 'T146EQH' });
    fireEvent.change(screen.getByLabelText('Litres filled'), { target: { value: '50' } });
    const box = screen.getByRole('combobox', { name: 'Station' });
    fireEvent.change(box, { target: { value: 'credit' } });
    fireEvent.click(await screen.findByText('Credit Station'));
    expect(screen.getByLabelText('Price per litre')).toHaveValue('3,200');
    expect(screen.getByText('The price agreed with this station')).toBeInTheDocument();
    expect(screen.getByText('TZS 200,000 credit left of 1,000,000')).toBeInTheDocument();
    expect(screen.getByText(/160,000 will come off Credit Station credit, leaving TZS 40,000/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ stationId: 's1', stationName: 'Credit Station', paymentMethod: 'ACCOUNT', pricePerLitre: 3200, litres: 50 });
  });

  it('will not record more than the credit left on the station account', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1' }, truckLabel: 'T146EQH' });
    fireEvent.change(screen.getByLabelText('Litres filled'), { target: { value: '100' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Station' }), { target: { value: 'credit' } });
    fireEvent.click(await screen.findByText('Credit Station'));
    expect(screen.getByText(/Not enough credit at Credit Station: TZS 200,000 left, this fill is TZS 320,000/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record fuel' })).toBeDisabled();
  });

  it('converts a USD station price when paying in TZS, and takes the fill off the USD credit', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1' }, truckLabel: 'T146EQH' });
    fireEvent.change(screen.getByLabelText('Litres filled'), { target: { value: '50' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Station' }), { target: { value: 'dollar' } });
    fireEvent.click(await screen.findByText('Dollar Station'));
    expect(screen.getByLabelText('Price per litre')).toHaveValue('1.2');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Currency/ }));
    fireEvent.click(screen.getByRole('option', { name: 'TZS' }));
    expect(screen.getByLabelText('Price per litre')).toHaveValue('3,000');
    expect(screen.getByText('Agreed price USD 1.2/L at 1 USD = 2,500 TZS')).toBeInTheDocument();
    // 50 L x 3,000 TZS = 150,000 TZS = 60 USD off the 300 USD left.
    expect(screen.getByText(/USD 60 \(TZS 150,000 at 1 USD = 2,500 TZS\) will come off Dollar Station credit, leaving USD 240/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record fuel' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ stationId: 's3', currency: 'TZS', pricePerLitre: 3000, paymentMethod: 'ACCOUNT' });
  });

  it('refuses a credit fill in a currency with no exchange rate', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ trip: { id: 't1', vehicleId: 'v1' }, truckLabel: 'T146EQH' });
    fireEvent.change(screen.getByLabelText('Litres filled'), { target: { value: '50' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Station' }), { target: { value: 'dollar' } });
    fireEvent.click(await screen.findByText('Dollar Station'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Currency/ }));
    fireEvent.click(screen.getByRole('option', { name: 'ZMW' }));
    expect(screen.getByText(/No exchange rate to ZMW: enter the ZMW price paid/)).toBeInTheDocument();
    expect(screen.getByText(/credit is kept in USD and there is no exchange rate from ZMW/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record fuel' })).toBeDisabled();
  });

  it('will not issue at a station whose monthly price is overdue', async () => {
    http.post = vi.fn(async () => ({ data: { data: {} } }));
    show({ request: { id: 'fr9', approvedLitres: 100, stationName: 'Monthly Station' }, truckLabel: 'T146EQH' });
    expect(await screen.findByText(/The December 2026 price was not entered within 7 days/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record fuel' })).toBeDisabled();
    // It is also greyed out in the picker.
    fireEvent.change(screen.getByRole('combobox', { name: 'Station' }), { target: { value: 'monthly' } });
    expect((await screen.findByText('Price not updated')).closest('li')).toHaveAttribute('aria-disabled', 'true');
  });
});
