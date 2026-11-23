import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../../theme/theme.js';

const day = (d) => new Date(Date.now() - d * 864e5).toISOString();
const ship = (n, status, over = {}) => ({
  id: `s${n}`, status, truckNumber: `T${100 + n}EPN`, clientName: n % 2 ? 'DANGOTE' : 'TWIGA', shipmentNumber: `SHP-${n}`,
  loadingPoint: 'Dar es Salaam', offloadingPoint: 'Tunduma', loadingLocationId: 'l1', destinationLocationId: 'l2', cargoTypeId: 'c1', cargoDescription: n % 3 ? 'Cement' : 'Clinker', allocationDate: day(n % 7), ...over,
});
const db = vi.hoisted(() => ({ rows: [] }));
const matches = (r, params) => {
  if (params.reviewRequired === 'true') return !!r.reviewRequired;
  if (params.status) return params.status.split(',').includes(r.status);
  return true;
};
const http = vi.hoisted(() => ({
  get: vi.fn(async (url, { params = {} } = {}) => {
    if (url.startsWith('/preferences')) return { data: { data: { hidden: [] } } };
    const list = db.rows.filter((r) => matches(r, params));
    const page = params.page || 1; const limit = params.limit || 50;
    return { data: { data: list.slice((page - 1) * limit, page * limit), meta: { total: list.length } } };
  }),
  put: vi.fn(async () => ({ data: {} })),
  post: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('./useCargoMasters.js', () => ({
  useCargoMasters: () => ({ clients: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }], locations: [] }),
  useShipmentPoints: () => ({ offloadingPoints: [], clients: [{ id: 'c1', name: 'DANGOTE' }, { id: 'c2', name: 'TWIGA' }] }),
}));
vi.mock('./CargoShipmentDetail.jsx', () => ({ default: ({ open, shipmentId, defaultAction }) => (open ? <div>Shipment {shipmentId}{defaultAction ? ` · ${defaultAction}` : ''}</div> : null) }));
const { default: CargoDashboard, CurrentOperation, allocationTrend, cargoMix, recentActivity, STAGE_PROGRESS } = await import('./CargoDashboard.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><CargoDashboard /></MemoryRouter></ThemeProvider>);

describe('the cargo figures', () => {
  it('counts allocations per day over the last week', () => {
    const now = new Date(2026, 10, 13, 12);
    const t = allocationTrend([{ allocationDate: new Date(2026, 10, 13, 9).toISOString() }, { allocationDate: new Date(2026, 10, 13, 10).toISOString() }, { allocationDate: new Date(2026, 10, 7, 8).toISOString() }, { allocationDate: new Date(2026, 9, 1).toISOString() }], 7, now);
    expect(t.map((b) => b.count)).toEqual([1, 0, 0, 0, 0, 0, 2]);
  });

  it('shows the biggest cargoes and the rest as others', () => {
    const rows = [...Array(4)].map(() => ({ cargoDescription: 'Cement' })).concat([{ cargoDescription: 'Clinker' }, { cargoDescription: 'Fertilizer' }, { cargoDescription: 'Sugar' }, { cargoDescription: 'Salt' }]);
    expect(cargoMix(rows)).toEqual([
      { name: 'Cement', count: 4, percent: 50 }, { name: 'Clinker', count: 1, percent: 13 }, { name: 'Fertilizer', count: 1, percent: 13 }, { name: 'Others', count: 2, percent: 25 },
    ]);
  });

  it('lists what happened lately, newest first', () => {
    const ev = recentActivity([ship(1, 'OFFLOADED', { allocationDate: day(3), loadedTonnesEnteredAt: day(2), loadedTonnes: 30, offloadedTonnesEnteredAt: day(1), offloadedTonnes: 29.5 })]);
    expect(ev.map((e) => e.title)).toEqual(['Cargo delivered – T101EPN', 'Loading recorded – T101EPN', 'Shipment allocated – T101EPN']);
    expect(ev[0].detail).toContain('29.5 t');
  });

  it('shows journey progress by stage', () => {
    expect([STAGE_PROGRESS.ALLOCATED, STAGE_PROGRESS.LOADED, STAGE_PROGRESS.IN_TRANSIT, STAGE_PROGRESS.ARRIVED, STAGE_PROGRESS.OFFLOADED]).toEqual([0, 25, 50, 75, 100]);
  });
});

describe('the cargo dashboard', () => {
  it('counts every shipment and the clients, and lists all shipments — delivered ones too', async () => {
    db.rows = [ship(1, 'ALLOCATED'), ship(2, 'LOADED'), ship(3, 'IN_TRANSIT'), ship(4, 'OFFLOADED'), ship(5, 'CLOSED', { reviewRequired: true })];
    show();
    expect(await screen.findByText('Total Allocated')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('All Shipments (5)')).toBeInTheDocument());
    expect(screen.getByText('Clients')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clients/, description: '2 with shipments' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Showing 1 – 5 of 5 shipments')).toBeInTheDocument());
    expect(screen.getByText('SHP-4')).toBeInTheDocument();
    expect(screen.getByText('Offloaded (2)')).toBeInTheDocument();
    expect(screen.getByText('Current Loading Operation')).toBeInTheDocument();
    expect(screen.getByText('Waiting to Load')).toBeInTheDocument();
  });

  it('narrows to a stage from its tab, and opens a shipment', async () => {
    db.rows = [ship(1, 'ALLOCATED'), ship(2, 'LOADED'), ship(4, 'OFFLOADED')];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Loaded \(1\)/ }));
    await waitFor(() => expect(screen.getByText('Showing 1 – 1 of 1 shipments')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('SHP-2')[0]);
    expect(screen.getByText('Shipment s2')).toBeInTheDocument();
  });

  it('offers each truck its next step: record loading, start journey, mark arrived, record offloading', async () => {
    db.rows = [ship(1, 'ALLOCATED'), ship(2, 'LOADED'), ship(3, 'IN_TRANSIT'), ship(4, 'ARRIVED'), ship(5, 'OFFLOADED'), ship(6, 'ALLOCATED', { loadingPoint: null, offloadingPoint: null, loadingLocationId: null, destinationLocationId: null, cargoTypeId: null })];
    show();
    await waitFor(() => expect(screen.getByText('Showing 1 – 6 of 6 shipments')).toBeInTheDocument());
    const rowOf = (ref) => screen.getAllByText(ref).find((el) => el.closest('tr')).closest('tr');
    expect(within(rowOf('SHP-1')).getByRole('button', { name: 'Record loading' })).toBeInTheDocument();
    // A booked truck's shipment without its route: the route comes first, not loading.
    expect(within(rowOf('SHP-6')).getByRole('button', { name: 'Add route details' })).toBeInTheDocument();
    expect(within(rowOf('SHP-6')).queryByRole('button', { name: 'Record loading' })).not.toBeInTheDocument();
    expect(within(rowOf('SHP-3')).getByRole('button', { name: 'Mark arrived' })).toBeInTheDocument();
    expect(within(rowOf('SHP-4')).getByRole('button', { name: 'Record offloading' })).toBeInTheDocument();
    expect(within(rowOf('SHP-5')).queryByRole('button', { name: /Record|Start|Mark/ })).not.toBeInTheDocument();
    // A loaded truck starts its journey from the dashboard, and the dashboard reloads.
    http.get.mockClear();
    fireEvent.click(within(rowOf('SHP-2')).getByRole('button', { name: 'Start journey' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/cargo/shipments/s2/start-transit', {}, expect.anything()));
    await waitFor(() => expect(http.get).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith('T102EPN is on the road');
    // Record loading opens the shipment on its loading form.
    fireEvent.click(within(rowOf('SHP-1')).getByRole('button', { name: 'Record loading' }));
    expect(screen.getByText('Shipment s1 · load')).toBeInTheDocument();
  });

  it('invites the first allocation when there are no shipments', async () => {
    db.rows = [];
    show();
    expect(await screen.findByText('No shipments yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Allocate the first shipment/ })).toBeInTheDocument();
    expect(screen.getByText('No truck is loading right now.')).toBeInTheDocument();
  });
});

describe('the current loading operation', () => {
  const at = (rows, rotateMs = 4000) => render(<ThemeProvider theme={buildTheme('light')}><CurrentOperation rows={rows} rotateMs={rotateMs} /></ThemeProvider>);
  const truck = () => screen.getByRole('img', { name: /^Truck / }).getAttribute('alt');

  it('slides through every truck at the bay on the rotation time, and holds while pointed at', () => {
    vi.useFakeTimers();
    try {
      const { container } = at([ship(1, 'ALLOCATED'), ship(2, 'ALLOCATED'), ship(3, 'LOADED')]);
      expect(truck()).toBe('Truck T101EPN');
      expect(screen.getByText('1 of 3')).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(4000); });
      expect(truck()).toBe('Truck T102EPN');
      fireEvent.mouseEnter(container.firstChild);
      act(() => { vi.advanceTimersByTime(12000); });
      expect(truck()).toBe('Truck T102EPN');
      fireEvent.mouseLeave(container.firstChild);
      act(() => { vi.advanceTimersByTime(4000); });
      expect(truck()).toBe('Truck T103EPN');
      act(() => { vi.advanceTimersByTime(4000); });
      expect(truck()).toBe('Truck T101EPN');
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves by hand with the arrows and the dots', () => {
    at([ship(1, 'ALLOCATED'), ship(2, 'ALLOCATED'), ship(3, 'LOADED')], 0);
    fireEvent.click(screen.getByRole('button', { name: 'Previous truck' }));
    expect(truck()).toBe('Truck T103EPN');
    fireEvent.click(screen.getByRole('button', { name: 'Next truck' }));
    expect(truck()).toBe('Truck T101EPN');
    fireEvent.click(screen.getByRole('button', { name: 'Show T102EPN' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
  });

  it('shows one truck without arrows or dots', () => {
    at([ship(1, 'ALLOCATED')]);
    expect(truck()).toBe('Truck T101EPN');
    expect(screen.queryByRole('button', { name: 'Next truck' })).not.toBeInTheDocument();
  });
});
