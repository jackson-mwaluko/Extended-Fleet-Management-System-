import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(async (url) => (url === '/fleet/vehicles' ? { data: { data: [] } } : { data: new Blob(['x']) })) }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => http.get(...a) } }));
vi.mock('../../utils/downloadBlob.js', () => ({ downloadBlob: vi.fn(), blobErrorMessage: vi.fn(async () => 'failed') }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../../components/fleet/SearchableTruckSelect.jsx', () => ({ SearchableTruckSelect: () => null }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: FleetReports, quickRanges } = await import('./FleetReports.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><FleetReports /></ThemeProvider>);

describe('fleet reports', () => {
  it('offers quick periods', () => {
    const r = quickRanges(new Date(2026, 10, 16));
    expect(r[0]).toEqual(['month', 'This month', '2026-11-01', '2026-11-16']);
    expect(r[1].slice(2)).toEqual(['2026-10-01', '2026-10-31']);
  });

  it('hides the capacity report from a TC and filters by section', () => {
    show();
    expect(screen.queryByText('TC Capacity Report')).not.toBeInTheDocument();
    expect(screen.getByText(/Every report covers only your trucks/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^\d+ Operations$/ }));
    expect(screen.getByText('Trip Operations Report')).toBeInTheDocument();
    expect(screen.queryByText('Repair Cost Report')).not.toBeInTheDocument();
  });

  it('downloads a period report with the chosen period', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download Trip Operations Report as Excel' }));
    const [lastFrom, lastTo] = quickRanges()[1].slice(2);
    await waitFor(() => expect(http.get).toHaveBeenCalledWith('/fleet/reports/export', { params: { report: 'trips', format: 'xlsx', dateFrom: lastFrom, dateTo: lastTo }, responseType: 'blob' }));
  });
});
