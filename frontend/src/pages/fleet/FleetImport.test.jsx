import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({
  api: http, baseURL: '', getAccessToken: () => 'x', getActingCompany: () => 'c1', requestRefresh: vi.fn(), setAccessToken: vi.fn(),
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true, loading: false }) }));
const { default: FleetImport } = await import('./FleetImport.jsx');

http.get.mockImplementation(async (url) => (url === '/fleet/coordinators/capacity'
  ? { data: { data: [{ id: 'e2', name: 'Grace Kimaro' }] } }
  : { data: { data: [] } }));

it('TC assignments: the sheet layout, TC Name per row, and an optional TC for rows without one', async () => {
  render(<ThemeProvider theme={buildTheme('light')}><FleetImport /></ThemeProvider>);
  fireEvent.click(screen.getByText('TC assignments'));
  expect(await screen.findByText(/Sheet columns: Truck, Trailer, Driver Name, Phone, Licence Number, Passport Number, Comment, TC Name, TC Phone, TC Email/)).toBeInTheDocument();
  // Upload works without a pick: the sheet's TC Name column can carry the TC.
  expect(screen.getByRole('button', { name: 'Choose file & preview' })).toBeEnabled();
  fireEvent.mouseDown(screen.getByLabelText(/Transport Coordinator/));
  fireEvent.click(await screen.findByText('Grace Kimaro'));
  expect(screen.getByLabelText(/Transport Coordinator/)).toHaveValue('Grace Kimaro');
});
