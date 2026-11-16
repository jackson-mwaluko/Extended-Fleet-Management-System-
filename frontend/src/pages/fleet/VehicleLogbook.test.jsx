import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const rows = [
  { id: 'e1', type: 'FUEL', vehicleId: 'v1', entryDate: '2026-11-10', fuelLitres: 300, fuelCost: 900000, fuelStation: 'PUMA MBEZI', status: 'SUBMITTED' },
  { id: 'e2', type: 'REPAIR', vehicleId: 'v1', entryDate: '2026-11-09', repairCost: 120000, repairDescription: 'Brake pads', status: 'AUTHORIZED' },
];
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => (url === '/fleet/vehicles' ? { data: { data: [{ id: 'v1', registrationNumber: 'T102EQE' }] } } : { data: { data: { rows, summary: { totalKm: 1200, totalFuel: 300, avgKmPerLitre: 4, openJobs: 0 } } } })),
    patch: vi.fn(),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en' }) }));
const { default: VehicleLogbook } = await import('./VehicleLogbook.jsx');

describe('the vehicle logbook', () => {
  it('shows the figures and entries, and narrows to one kind of entry', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><VehicleLogbook /></ThemeProvider>);
    expect(await screen.findByText('PUMA MBEZI')).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(screen.getAllByText('T102EQE').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Verify' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^repair/i }));
    expect(screen.queryByText('PUMA MBEZI')).not.toBeInTheDocument();
    expect(screen.getByText('Brake pads')).toBeInTheDocument();
  });
});
