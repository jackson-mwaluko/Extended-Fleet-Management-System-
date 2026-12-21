import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const pending = vi.hoisted(() => ({ data: { rows: [], total: 0 }, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => pending }));
const http = vi.hoisted(() => ({
  post: vi.fn(async (url) => ({ data: { data: url === '/finance/payments/proof' ? { key: 'proof/slip.jpg' } : {} } })),
  get: vi.fn(async () => ({ data: { data: [] } })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const { default: MileageRelease } = await import('./MileageRelease.jsx');
const { default: TripBudgetPanel } = await import('../../components/fleet/TripBudgetPanel.jsx');

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('Finance releases the driver mileage of loaded trucks', () => {
  it('stays hidden when nothing waits, unless opened from the notice', () => {
    const { container } = wrap(<MileageRelease />);
    expect(container).toBeEmptyDOMElement();
    wrap(<MileageRelease focus />);
    expect(screen.getByText('No loaded truck is waiting for mileage.')).toBeInTheDocument();
  });

  it('shows the expected figures and pays the mileage net of the advance, with its proof', async () => {
    pending.data = { total: 350000, treasury: false, rows: [{ id: 't1', number: 'TR-1', shipmentNumber: 'SH-9', registrationNumber: 'T 123 ABC', driverName: 'Juma', origin: 'Dar', destination: 'Lusaka', loadedTonnes: 30, amount: 450000, advanceDeducted: 100000, net: 350000, expected: { totalCost: 6000000, revenue: 9000000, profit: 3000000, marginPct: 33.3 } }] };
    wrap(<MileageRelease />);
    expect(screen.getByText('T 123 ABC · SH-9')).toBeInTheDocument();
    expect(screen.getByText('3,000,000 (33.3%)')).toBeInTheDocument();
    expect(screen.getByText('TZS 350,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    expect(screen.getByText(/450,000 mileage less TZS 100,000 already advanced/)).toBeInTheDocument();
    const release = screen.getAllByRole('button', { name: 'Release' }).at(-1);
    expect(release).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Payment reference/), { target: { value: 'MP-777' } });
    fireEvent.change(screen.getByTestId('proof-file'), { target: { files: [new File(['x'], 'slip.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(release).toBeEnabled());
    fireEvent.click(release);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/mileage/t1/release', expect.objectContaining({ reference: 'MP-777', evidenceKey: 'proof/slip.jpg', paymentMethod: 'MOBILE_MONEY' }), { _silent: true }));
    expect(pending.refresh).toHaveBeenCalled();
  });

  it('with Treasury on, Finance approves it into the Treasury queue', async () => {
    http.post.mockClear();
    pending.data = { total: 450000, treasury: true, rows: [
      { id: 't1', number: 'TR-1', registrationNumber: 'T 123 ABC', amount: 450000, net: 450000 },
      { id: 't2', number: 'TR-2', registrationNumber: 'T 456 DEF', amount: 300000, net: 300000, withTreasury: true },
    ] };
    wrap(<MileageRelease />);
    expect(screen.getByText('With Treasury to pay')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve for Treasury' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/mileage/t1/release', { note: undefined }, { _silent: true }));
  });
});

describe('the expected budget on the trip plan', () => {
  it('shows revenue and profit to Operations, and the mileage state', () => {
    wrap(<TripBudgetPanel tonnes={30} budget={{ currency: 'TZS', revenue: 9000000, totalCost: 6000000, fuelCost: 2700000, fuelLitres: 900, profit: 3000000, marginPct: 33.3, mileage: { needed: true, released: false, amount: 450000 } }} />);
    expect(screen.getByText('Expected profit')).toBeInTheDocument();
    expect(screen.getByText('TZS 3,000,000')).toBeInTheDocument();
    expect(screen.getByText('Mileage TZS 450,000 waiting for Finance')).toBeInTheDocument();
    expect(screen.getByText(/fuel 2,700,000 \(900 L\)/)).toBeInTheDocument();
  });

  it('a driver sees the costs only', () => {
    wrap(<TripBudgetPanel budget={{ currency: 'TZS', totalCost: 6000000, mileage: { needed: true, released: true, amount: 450000 } }} />);
    expect(screen.queryByText('Expected profit')).toBeNull();
    expect(screen.queryByText('Expected revenue')).toBeNull();
    expect(screen.getByText('Mileage TZS 450,000 released')).toBeInTheDocument();
  });
});
