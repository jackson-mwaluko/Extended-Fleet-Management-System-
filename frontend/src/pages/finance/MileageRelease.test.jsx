import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const pending = vi.hoisted(() => ({ data: { rows: [], total: 0 }, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => pending }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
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

  it('shows the expected figures and releases the mileage', async () => {
    pending.data = { total: 450000, rows: [{ id: 't1', number: 'TR-1', shipmentNumber: 'SH-9', registrationNumber: 'T 123 ABC', driverName: 'Juma', origin: 'Dar', destination: 'Lusaka', loadedTonnes: 30, amount: 450000, expected: { totalCost: 6000000, revenue: 9000000, profit: 3000000, marginPct: 33.3 } }] };
    wrap(<MileageRelease />);
    expect(screen.getByText('T 123 ABC · SH-9')).toBeInTheDocument();
    expect(screen.getByText('3,000,000 (33.3%)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Release' }).at(-1));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/mileage/t1/release', { paymentMethod: 'MOBILE_MONEY', note: undefined }, { _silent: true }));
    expect(pending.refresh).toHaveBeenCalled();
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
