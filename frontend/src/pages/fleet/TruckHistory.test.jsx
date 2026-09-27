import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import TruckHistory, { HistoryEntry } from './TruckHistory.jsx';

const mocks = vi.hoisted(() => ({ loading: false, useApiData: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (...args) => mocks.useApiData(...args) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'TRANSPORT_COORDINATOR' } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true, loading: false }) }));
const vehicle = { id: 'v1', registrationNumber: 'T123ABC', make: 'Scania', currentOdometer: 90000, status: 'AVAILABLE' };
const record = { id: 'l1', category: 'loading', title: 'Loading recorded', at: '2026-09-24T10:00:00Z', details: [{ label: 'Loaded', value: '30 t' }] };
beforeEach(() => {
  mocks.loading = false;
  mocks.useApiData.mockImplementation((url) => url.endsWith('/vehicles') ? { data: [vehicle] } : {
    loading: mocks.loading, data: mocks.loading ? undefined : { vehicle, counts: { loading: 1, trips: 2 }, finances: { revenue: [{ currency: 'USD', amount: 1200 }, { currency: 'TZS', amount: 300000 }] }, records: [record], total: 1, limit: 25 }, refresh: vi.fn(),
  });
});
it('shows financial currencies separately and expands loading details', () => {
  render(<MemoryRouter initialEntries={['/fleet/truck-history?truck=v1']}><TruckHistory /></MemoryRouter>);
  expect(screen.getByText('USD 1,200')).toBeInTheDocument();
  expect(screen.getByText('TZS 300,000')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Loading recorded/ }));
  expect(screen.getByText('30 t')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Maintenance (0)' }));
  expect(mocks.useApiData).toHaveBeenLastCalledWith('/fleet/vehicles/v1/history', expect.objectContaining({ params: expect.objectContaining({ category: 'maintenance', page: 1 }) }));
});
it('shows shimmer placeholders while history is loading', () => {
  mocks.loading = true;
  render(<MemoryRouter initialEntries={['/fleet/truck-history?truck=v1']}><TruckHistory /></MemoryRouter>);
  expect(screen.getByRole('status', { name: 'Loading truck history' })).toHaveAttribute('aria-busy', 'true');
});
it('provides a truck picker before loading a history', () => {
  render(<MemoryRouter><TruckHistory /></MemoryRouter>);
  expect(screen.getByText('Choose a truck to explore its history')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Find a truck' })).toBeInTheDocument();
});
it('renders multiline workshop status history without treating it as a single date', () => {
  render(<HistoryEntry record={{ ...record, category: 'maintenance', title: 'Workshop job', details: [{ label: 'Status history', value: '2026-09-24T10:00:00.000Z · REPORTED\n2026-09-24T11:00:00.000Z · RELEASED' }] }} />);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText(/RELEASED/)).toBeVisible();
});
it('lists trucks as cards and opens a truck history from its card', () => {
  render(<MemoryRouter><TruckHistory /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'All trucks · 1' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open history for T123ABC' }));
  expect(mocks.useApiData).toHaveBeenLastCalledWith('/fleet/vehicles/v1/history', expect.objectContaining({ enabled: true }));
});
