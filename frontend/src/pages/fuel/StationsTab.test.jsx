import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN', id: 'u1' } }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const STATION = {
  id: 's1', name: 'Credit Station', paymentTerms: ['CREDIT'], defaultPaymentTerm: 'CREDIT', currency: 'TZS', creditLimit: 5000000, creditUsed: 1000000, creditAvailable: 4000000, creditUsedPct: 20,
  fuelTypes: ['DIESEL'], contacts: [], isActive: true, contractRef: 'CT-9', contractStart: '2026-01-01T00:00:00.000Z', contractEnd: '2026-12-31T00:00:00.000Z',
  agreedPrices: { DIESEL: { pricePerLitre: 3150, currency: 'TZS' } }, contractFile: { fileName: 'signed.pdf', sizeBytes: 204800, uploadedAt: '2026-12-01T00:00:00.000Z' },
};

const { default: StationsTab } = await import('./StationsTab.jsx');
const show = (path = '/fuel?tab=stations') => render(
  <LocalizationProvider dateAdapter={AdapterDayjs}>
    <MemoryRouter initialEntries={[path]}><StationsTab access={{ has: () => true }} /></MemoryRouter>
  </LocalizationProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  http.get.mockImplementation(async (url) => ({ data: { data: url === '/fleet/fuel-module/stations' ? [STATION] : STATION } }));
  http.post.mockImplementation(async (url) => ({ data: { data: url.endsWith('/contract') ? {} : { id: 'new1' } } }));
  http.patch.mockResolvedValue({ data: { data: STATION } });
});

describe('petrol station form', () => {
  const next = () => fireEvent.click(screen.getByRole('button', { name: /^Next:/ }));
  const stepTo = (n) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Step ${n}:`) }));

  it('walks through the steps: commas, agreed price, signed contract, review, save', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New station' }));
    expect(screen.getByRole('heading', { name: 'Station Details' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Next: Payment/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Station Name'), { target: { value: 'Test Station' } });
    fireEvent.change(screen.getByLabelText('Town'), { target: { value: 'Morogoro' } });
    next();
    expect(screen.getByRole('heading', { name: 'Payment' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Credit' }));
    expect(screen.getByRole('button', { name: /^Next: Contract/ })).toBeDisabled(); // credit needs a limit
    const limit = screen.getByLabelText('Credit limit');
    fireEvent.change(limit, { target: { value: '12000000' } });
    expect(limit).toHaveValue('12,000,000');
    next();
    const price = screen.getByLabelText('Agreed Diesel price per litre');
    fireEvent.change(price, { target: { value: '3200' } });
    expect(price).toHaveValue('3,200');
    expect(screen.getAllByPlaceholderText('DD/MM/YYYY').length).toBe(2);
    const file = new File(['%PDF'], 'contract.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Contract file'), { target: { files: [file] } });
    expect(screen.getByText('contract.pdf')).toBeInTheDocument();
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Asha' } });
    next();
    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument();
    expect(screen.getByText('TZS 12,000,000')).toBeInTheDocument();
    expect(screen.getByText('Diesel TZS 3,200/L')).toBeInTheDocument();
    expect(screen.getByText('Asha')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save station' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.post.mock.calls[0][0]).toBe('/fleet/fuel-module/stations');
    expect(http.post.mock.calls[0][1]).toMatchObject({ name: 'Test Station', town: 'Morogoro', creditLimit: 12000000, agreedPrices: { DIESEL: 3200 }, contacts: [{ name: 'Asha' }] });
    expect(http.post.mock.calls[1][0]).toBe('/fleet/fuel-module/stations/new1/contract');
    expect(http.post.mock.calls[1][1]).toBeInstanceOf(FormData);
    expect(toastApi.toast.success).toHaveBeenCalledWith('Station saved');
  });

  it('opens the station from a notification link, and edits it on any step', async () => {
    show('/fuel?tab=stations&station=s1');
    expect(await screen.findByText('Diesel 3,150 TZS/L')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Signed contract: signed.pdf/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('Edit Credit Station')).toBeInTheDocument();
    stepTo(2);
    expect(screen.getByLabelText('Credit limit')).toHaveValue('5,000,000');
    stepTo(3);
    expect(screen.getByLabelText('Agreed Diesel price per litre')).toHaveValue('3,150');
    expect(screen.getByText('signed.pdf')).toBeInTheDocument();
    stepTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Save station' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalled());
    expect(http.patch.mock.calls[0][0]).toBe('/fleet/fuel-module/stations/s1');
  });

  it('asks fixed or monthly price only for a contract longer than a month', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New station' }));
    fireEvent.change(screen.getByLabelText('Station Name'), { target: { value: 'Long Station' } });
    next(); next();
    const [start, end] = screen.getAllByPlaceholderText('DD/MM/YYYY');
    fireEvent.change(start, { target: { value: '01/12/2026' } });
    fireEvent.change(end, { target: { value: '31/12/2026' } });
    expect(screen.queryByText(/Does the fuel price change each month/)).not.toBeInTheDocument();
    expect(screen.getByText('Alerts 10, 5, 3 and 1 days before it ends')).toBeInTheDocument();
    fireEvent.change(end, { target: { value: '30/06/2027' } });
    expect(screen.getByText(/Does the fuel price change each month/)).toBeInTheDocument();
    expect(screen.getByText('Alerts 30, 20, 10, 5, 3 and 1 days before it ends')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Next: Contacts/ })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Changes every month'));
    expect(screen.getByText(/first Wednesday of each month/)).toBeInTheDocument();
    next(); next();
    expect(screen.getByText('Changes every month')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save station' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ name: 'Long Station', priceMode: 'MONTHLY', contractStart: '2026-12-01', contractEnd: '2027-06-30' });
  });

  it('warns when a monthly price is overdue and offers to enter it', async () => {
    const overdue = { ...STATION, priceMode: 'MONTHLY', priceStatus: { state: 'BLOCKED', month: 'December 2026', cycleStart: '2026-12-02', lastGraceDay: '2026-12-08' } };
    http.get.mockImplementation(async (url) => ({ data: { data: url === '/fleet/fuel-module/stations' ? [overdue] : overdue } }));
    show('/fuel?tab=stations&station=s1');
    expect((await screen.findAllByText(/The December 2026 price was not entered within 7 days/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Price not updated').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Enter price' }));
    stepTo(3);
    expect(screen.getByLabelText('Agreed Diesel price per litre')).toBeInTheDocument();
  });
});
