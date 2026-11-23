import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import TripsBoard, { filterTrips } from './TripsBoard.jsx';
import { nextStep, shipmentAsTrip, STAGE_STATUS } from './tripSteps.js';

vi.mock('../../pages/fleet/cargo/CargoAllocate.jsx', () => ({ default: () => <div>cargo form</div> }));
const { default: NewTripDrawer } = await import('./NewTripDrawer.jsx');

const now = new Date().toISOString();
const dispatch = { id: 'd1', number: 'TRP-001', status: 'IN_TRANSIT', clientName: 'NMB', origin: 'Dar', destination: 'Arusha', truckNumber: 'T100AAA', createdAt: now };
const cargo = shipmentAsTrip({
  id: 's1', number: 'TRP-002', shipmentNumber: 'SHP-001', status: 'ALLOCATED', clientName: 'TWIGA', loadingPoint: 'Tanga', offloadingPoint: 'Kitwe', loadingLocationId: 'l1', destinationLocationId: 'l2', cargoTypeId: 'ct1',
  truckNumber: 'T200BBB', allocationDate: now, loadingRecords: [], durations: {},
});
const loaded = shipmentAsTrip({ id: 's2', shipmentNumber: 'SHP-002', status: 'LOADED', clientName: 'TWIGA', loadingPoint: 'Tanga', offloadingPoint: 'Kitwe', allocationDate: now, loadingRecords: [{ actualTonnage: 30 }] });
const theme = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('trips and shipments together', () => {
  it('shapes a shipment like a trip, and gives only shipments a board step', () => {
    expect(cargo).toMatchObject({ tripKind: 'CARGO_MOVEMENT', number: 'SHP-001', createdAt: now });
    expect(loaded.loadedTonnes).toBe(30);
    expect(nextStep(dispatch, { canLoad: true, canOffload: true, canTransit: true })).toBeNull();
    expect(nextStep(cargo, { canLoad: true })).toMatchObject({ label: 'Record loading', form: 'load' });
    expect(nextStep(cargo, { canOffload: true })).toBeNull();
    expect(nextStep(loaded, { canTransit: true })).toMatchObject({ quick: 'start-transit' });
    expect(nextStep(loaded, { canOffload: true })).toMatchObject({ form: 'offload' });
    expect(STAGE_STATUS.TO_LOAD).toBe('ALLOCATED');
    // A cross-border run records the crossing before it can arrive.
    const onRoad = { ...loaded, status: 'IN_TRANSIT', crossBorder: true };
    expect(nextStep(onRoad, { canTransit: true })).toMatchObject({ label: 'Border in', milestone: 'BORDER_IN' });
    expect(nextStep({ ...onRoad, borderArrivalAt: now }, { canTransit: true })).toMatchObject({ label: 'Border out', milestone: 'BORDER_OUT' });
    expect(nextStep({ ...onRoad, borderArrivalAt: now, borderExitAt: now }, { canTransit: true })).toMatchObject({ quick: 'arrive' });
    expect(nextStep({ ...onRoad, crossBorder: false }, { canTransit: true })).toMatchObject({ quick: 'arrive' });
  });

  it('filters by kind and by an exact status', () => {
    const all = [dispatch, cargo, loaded];
    expect(filterTrips(all, { type: 'CARGO' }).map((t) => t.id)).toEqual(['s1', 's2']);
    expect(filterTrips(all, { type: 'DISPATCH' }).map((t) => t.id)).toEqual(['d1']);
    expect(filterTrips(all, { status: 'ALLOCATED' }).map((t) => t.id)).toEqual(['s1']);
  });

  it('lists both kinds on one board, marks shipments, and takes their next step', () => {
    const onStep = vi.fn();
    theme(<TripsBoard trips={[dispatch, cargo]} stepFor={(t) => nextStep(t, { canLoad: true })} onStep={onStep} />);
    expect(screen.getAllByText('TRP-001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('SHP-001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cargo').length).toBeGreaterThan(0);
    const row = screen.getAllByText('SHP-001').find((el) => el.closest('tr')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Record loading' }));
    expect(onStep).toHaveBeenCalledWith(cargo, expect.objectContaining({ form: 'load' }));
  });

  it('opens on the kind and status asked for, and lets the status filter go', () => {
    theme(<TripsBoard trips={[dispatch, cargo, loaded]} initialType="CARGO" initialStatus="LOADED" />);
    expect(screen.getByText('Showing 1 – 1 of 1 trips')).toBeInTheDocument();
    fireEvent.click(within(screen.getByText('Status: Loaded').closest('.MuiChip-root')).getByTestId('CancelIcon'));
    expect(screen.getByText('Showing 1 – 2 of 2 trips')).toBeInTheDocument();
  });

  it('asks what kind of trip it is, fills a shipment in place and sends dispatch to its form', () => {
    const onDispatch = vi.fn(); const onKind = vi.fn();
    const { rerender } = theme(<NewTripDrawer kind="choose" canCargo canDispatch onKind={onKind} onDispatch={onDispatch} onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'New trip' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Dispatch trip/ }));
    expect(onDispatch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Cargo shipment/ }));
    expect(onKind).toHaveBeenCalledWith('cargo');
    rerender(<ThemeProvider theme={buildTheme('light')}><NewTripDrawer kind="cargo" canCargo canDispatch onKind={onKind} onDispatch={onDispatch} onClose={() => {}} /></ThemeProvider>);
    expect(screen.getByText('cargo form')).toBeInTheDocument();
  });

  it('skips the choice when only one kind is allowed', () => {
    const onDispatch = vi.fn();
    theme(<NewTripDrawer kind="choose" canDispatch onDispatch={onDispatch} onClose={() => {}} />);
    expect(onDispatch).toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'New trip' })).not.toBeInTheDocument();
  });
});
