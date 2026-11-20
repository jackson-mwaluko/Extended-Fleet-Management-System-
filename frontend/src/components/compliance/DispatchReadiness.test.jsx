import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';
import DispatchReadiness, { verdictOf, resultFigures } from './DispatchReadiness.jsx';

const RouteSelect = () => <div>route picker</div>;
const base = {
  routes: [{ id: 'r1', name: 'Dar – Lusaka' }], trucks: [{ id: 'v1', registrationNumber: 'T 100 AAA' }],
  sim: { routeId: 'r1', vehicleId: 'v1', expectedArrival: '' }, setSim: vi.fn(), onSelectTruck: vi.fn(),
  trailer: { registrationNumber: 'T 200 BBB' }, driver: { name: 'Ali Juma' }, busy: false, onRefresh: vi.fn(),
  RouteSelect, pretty: (v) => String(v || '').replace(/_/g, ' '), fmtDate: (v) => String(v).slice(0, 10),
};
const blocked = {
  eligible: false, operationLabel: 'Transit', minimumValidityDays: 30, requireVerifiedDocuments: false,
  blockers: [{ ownerType: 'VEHICLE', typeCode: 'INSURANCE', message: 'Insurance expires in 5 days, needs 30' }],
  checked: [
    { ownerType: 'VEHICLE', typeCode: 'INSURANCE', status: 'NOT_DISPATCHABLE', blocksTrip: true, expiryDate: '2026-11-24', daysLeft: 5 },
    { ownerType: 'TRAILER', typeCode: 'ROAD_LICENCE', status: 'OK', blocksTrip: true, expiryDate: '2027-05-01', daysLeft: 160 },
    { ownerType: 'DRIVER', typeCode: 'PASSPORT', status: 'NOT_DISPATCHABLE', blocksTrip: false, expiryDate: null, daysLeft: null },
  ],
};
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

describe('Dispatch readiness', () => {
  it('sorts each document into valid, blocks trip or warning', () => {
    expect(blocked.checked.map(verdictOf)).toEqual(['BLOCKS', 'OK', 'WARNING']);
    expect(resultFigures(blocked)).toEqual({ checked: 3, ok: 1, blocks: 1, warnings: 1 });
  });

  it('shows what goes with the truck, then the verdict, what stops it and each document by truck, trailer and driver', () => {
    const onRun = vi.fn();
    wrap(<DispatchReadiness {...base} result={blocked} onRun={onRun} />);
    expect(screen.getAllByText('T 200 BBB').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ali Juma').length).toBeGreaterThan(0);
    expect(screen.getByText('Would be blocked · 1 issue')).toBeInTheDocument();
    expect(screen.getByText('What stops it')).toBeInTheDocument();
    expect(screen.getByText('Truck · T 100 AAA')).toBeInTheDocument();
    expect(screen.getByText('Trailer · T 200 BBB')).toBeInTheDocument();
    expect(screen.getByText('Driver · Ali Juma')).toBeInTheDocument();
    expect(screen.getByText('Blocks trip')).toBeInTheDocument();
    expect(screen.getByText('Warning')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run readiness check' }));
    expect(onRun).toHaveBeenCalled();
  });

  it('cannot run until a route and truck are picked', () => {
    wrap(<DispatchReadiness {...base} sim={{ routeId: '', vehicleId: '', expectedArrival: '' }} result={null} onRun={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Run readiness check' })).toBeDisabled();
    expect(screen.getByText('Will this truck pass at dispatch?')).toBeInTheDocument();
  });

  it('shows the driver the server checked, even when the page did not know them', () => {
    wrap(<DispatchReadiness {...base} driver={null} result={{ ...blocked, assets: { driver: { id: 'd9', name: 'Baraka Mwita' } } }} onRun={vi.fn()} />);
    expect(screen.getByText('Driver · Baraka Mwita')).toBeInTheDocument();
    expect(screen.queryByText(/no driver documents were checked/)).not.toBeInTheDocument();
  });
});
