import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../../theme/theme.js';

const http = vi.hoisted(() => ({
  get: vi.fn(async () => ({ data: { data: { trucks: [], trailers: [], drivers: [] } } })),
  post: vi.fn(async () => ({ data: { data: { id: 'x', shipmentNumber: 'SHP-1' } } })),
}));
vi.mock('../../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }) }));
vi.mock('../../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('./useCargoMasters.js', () => ({ useCargoMasters: () => ({ clients: [], cargoTypes: [], locations: [], rates: [], loading: false, reload: vi.fn() }) }));
vi.mock('./_shared.js', async (orig) => ({ ...(await orig()), requireCompanyId: () => 'c1' }));
const { default: CargoAllocate, CONTAINER_LABELS, laneRates, sizeFor, truckNotReady } = await import('./CargoAllocate.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><CargoAllocate embedded /></MemoryRouter></ThemeProvider>);

describe('the new shipment form', () => {
  it('says why a truck is not ready', () => {
    const ok = { id: 'v1', assignedTrailerId: 't1', assignedDriverId: 'd1' };
    expect(truckNotReady(ok, { state: 'READY' })).toBeNull();
    expect(truckNotReady({ id: 'v2' }, null)).toEqual(['No trailer', 'No driver']);
    expect(truckNotReady(ok, { state: 'NOT_READY', reasons: ['truckCompliance', 'driverDocuments'] })).toEqual(['Truck docs', 'Driver docs']);
    expect(truckNotReady({ ...ok, blockingShipment: { shipmentNumber: 'SHP-9' } }, { state: 'ON_TRIP' })).toEqual(['On SHP-9']);
  });

  it('lists ready trucks first and greys out the ones that are not ready', async () => {
    const trucks = [
      { id: 'v1', registrationNumber: 'T100AAA' },
      { id: 'v2', registrationNumber: 'T200BBB', assignedTrailerId: 't2', assignedDriverId: 'd2', assignedTrailerRegistration: 'T9', assignedDriverName: 'ALI' },
      { id: 'v3', registrationNumber: 'T300CCC', assignedTrailerId: 't3', assignedDriverId: 'd3' },
    ];
    const status = { lists: { ready: [{ id: 'v2' }], notReady: [{ id: 'v3', reasons: ['truckCompliance'] }], onTrip: [] } };
    http.get.mockImplementation(async (url) => {
      if (url === '/fleet/status') return { data: { data: status } };
      if (url.includes('assignment-options')) return { data: { data: { trucks, trailers: [{ id: 't2', registrationNumber: 'T9' }, { id: 't3', registrationNumber: 'T8' }], drivers: [{ id: 'd2', displayName: 'ALI', available: true }, { id: 'd3', displayName: 'OMARI', available: true }] } } };
      return { data: { data: [] } };
    });
    try {
      show();
      const input = await screen.findByRole('combobox', { name: /Truck \/ Horse/ });
      await waitFor(() => expect(input).not.toBeDisabled());
      fireEvent.mouseDown(input);
      const options = within(await screen.findByRole('listbox')).getAllByRole('option');
      expect(options.map((o) => o.textContent)).toEqual([
        expect.stringContaining('T200BBB'),
        expect.stringMatching(/T100AAA.*Not ready.*No trailer · No driver/),
        expect.stringMatching(/T300CCC.*Not ready.*Truck docs/),
      ]);
      expect(options[0]).not.toHaveAttribute('aria-disabled', 'true');
      expect(options[1]).toHaveAttribute('aria-disabled', 'true');
      expect(options[2]).toHaveAttribute('aria-disabled', 'true');
    } finally {
      http.get.mockImplementation(async () => ({ data: { data: { trucks: [], trailers: [], drivers: [] } } }));
    }
  });

  it('starts the allocation date at now', () => {
    show();
    const value = screen.getByLabelText('Allocation date').value;
    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    expect(value.startsWith(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}T`)).toBe(true);
  });

  it('asks for a container number only when the cargo is in a container', async () => {
    show();
    expect(CONTAINER_LABELS.LOOSE).toBe('Loose (no container)');
    // Loose by default: no container number.
    expect(screen.queryByLabelText(/Container number/)).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Cargo is'));
    fireEvent.click(within(await screen.findByRole('listbox')).getByText('40 ft container'));
    await waitFor(() => expect(screen.getByLabelText(/Container number/)).toBeInTheDocument());
  });

  it('adds another truck once the first is chosen', () => {
    show();
    expect(screen.getByRole('button', { name: 'Add another truck' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Allocate shipment' })).toBeInTheDocument();
  });

  it('finds the sizes priced for a client, cargo and route, and fills the size from them', () => {
    const lane = { clientId: 'c', cargoTypeId: 't', loadingLocationId: 'a', destinationLocationId: 'b', allocationDate: '2026-11-13T10:00' };
    const rates = [
      { clientId: 'c', cargoTypeId: 't', loadingLocationId: 'a', destinationLocationId: 'b', containerSize: 'C40', effectiveFrom: '2026-01-01' },
      { clientId: 'c', cargoTypeId: 't', loadingLocationId: 'a', destinationLocationId: 'b', containerSize: 'C20', effectiveFrom: '2027-01-01' }, // not yet in force
      { clientId: 'x', cargoTypeId: 't', loadingLocationId: 'a', destinationLocationId: 'b', containerSize: 'LOOSE', effectiveFrom: '2026-01-01' },
    ];
    expect(laneRates(rates, lane).map((r) => r.containerSize)).toEqual(['C40']);
    expect(laneRates(rates, { ...lane, cargoTypeId: '' })).toEqual([]);
    // Only one size is priced: that is the size.
    expect(sizeFor('CONTAINER', ['C40'], 'LOOSE')).toBe('C40');
    // The cargo type says loose.
    expect(sizeFor('LOOSE', ['C20', 'C40'], 'C20')).toBe('LOOSE');
    // A container cargo type with one container size priced (and loose too).
    expect(sizeFor('CONTAINER', ['LOOSE', 'C20'], 'LOOSE')).toBe('C20');
    // Nothing to go on: leave the choice alone.
    expect(sizeFor('COPPER', ['C20', 'C40'], 'C20')).toBe('C20');
    expect(sizeFor('COPPER', [], 'LOOSE')).toBe('LOOSE');
  });
});
