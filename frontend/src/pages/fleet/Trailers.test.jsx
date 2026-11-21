import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const trailers = [
  { id: 't1', registrationNumber: 'T109ETQ', make: 'CIMC', status: 'AVAILABLE', ownerName: 'SALUM CONTINENTAL', ownershipType: 'OWNED' },
  { id: 't2', registrationNumber: 'T538ETQ', chassisNumber: 'LJRC12345', status: 'IN_USE', ownerName: 'SALUM CONTINENTAL', ownershipType: 'OWNED' },
  { id: 't3', registrationNumber: 'T733ETT', chassisNumber: 'LJRC99999', status: 'UNDER_MAINTENANCE', ownerName: 'OTHER LTD', ownershipType: 'LEASED' },
];
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: trailers } })), put: vi.fn(async () => ({ data: {} })) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../components/fleet/FleetBulkImport.jsx', () => ({ default: () => null }));
vi.mock('../../components/fleet/FleetQrLabelDialog.jsx', () => ({ default: () => null }));
const { default: Trailers, TRAILER_FILTERS } = await import('./Trailers.jsx');

describe('the trailers page', () => {
  it('sorts trailers into the figures', () => {
    expect(trailers.filter(TRAILER_FILTERS.WORKING).map((t) => t.id)).toEqual(['t2']);
    expect(trailers.filter(TRAILER_FILTERS.NO_CHASSIS).map((t) => t.id)).toEqual(['t1']);
  });

  it('shows the figures, narrows the list from one and by status', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Trailers /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('T109ETQ')).toBeInTheDocument();
    expect(screen.getByText('1 in maintenance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /No chassis number/ }));
    await waitFor(() => expect(screen.queryByText('T538ETQ')).not.toBeInTheDocument());
    expect(screen.getByText('Showing 1 of 3 trailers')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    fireEvent.click(screen.getByRole('button', { name: /^in use$/i }));
    await waitFor(() => expect(screen.getByText('Showing 1 of 3 trailers')).toBeInTheDocument());
    expect(screen.getByText('T538ETQ')).toBeInTheDocument();
  });

  it('hides a column from the Columns picker', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Trailers /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('T538ETQ')).toBeInTheDocument();
    expect(screen.getByText('LJRC12345')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
    expect(screen.getByLabelText('Show Trailer')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Show Chassis number'));
    await waitFor(() => expect(screen.queryByText('LJRC12345')).not.toBeInTheDocument());
    expect(screen.getByText('T538ETQ')).toBeInTheDocument();
  });
});
