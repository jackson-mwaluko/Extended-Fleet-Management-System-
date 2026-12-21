import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

const control = vi.hoisted(() => ({ data: null, exceptions: [] }));
const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => {
  http.post = vi.fn(async () => ({ data: { data: {} } }));
  return { api: { get: vi.fn(async (url) => ({ data: { data: url.endsWith('/exceptions') ? control.exceptions : control.data } })), post: http.post } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { default: TripControlPanel } = await import('./TripControlPanel.jsx');

// TRIP-2026-000002: arrived, fuel on the truck but not linked, mileage unpaid, no rate.
control.data = {
  summary: { health: 'CRITICAL', readinessPct: 40, criticalCount: 1, outstanding: 300000, operational: 'OFFLOADING', fuel: 'PLANNED', expense: 'PENDING_APPROVAL', billing: 'RATE_MISSING', financial: 'OPEN' },
  requirements: [
    { code: 'FUEL_SOURCE', label: 'Fuel issued', department: 'FUEL', status: 'MISSING_INFORMATION', severity: 'MEDIUM', open: true, detail: '500 L was filled on this truck during the trip but is not linked to it, so the trip shows 0 L issued.', action: { label: 'Link the fill to this trip', to: '/fuel?tab=requests' } },
    { code: 'MILEAGE_OUT', label: 'Driver mileage (outbound)', department: 'TREASURY', status: 'AWAITING_PAYMENT', severity: 'HIGH', open: true, amount: 300000, currency: 'TZS', detail: 'The truck has reached offloading and the driver\'s mileage is still unpaid.', action: { label: 'Pay mileage', kind: 'mileage', to: '/treasury/queue' } },
    { code: 'RATE', label: 'Transport rate', department: 'COMMERCIAL', status: 'MISSING_INFORMATION', severity: 'CRITICAL', open: true, detail: 'No approved customer rate on this trip.', action: { label: 'Set transport rate', to: '/fleet/cargo/rates' } },
    { code: 'FUEL_PLAN', label: 'Fuel plan', department: 'FUEL', status: 'COMPLETED', open: false, detail: '1,650 L planned' },
  ],
};

describe('trip control panel', () => {
  it('shows health, the separate statuses and every open item, worst first', async () => {
    render(<MemoryRouter><TripControlPanel tripId="t2" /></MemoryRouter>);
    expect(await screen.findByText('Trip control')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText(/3 open items · 1 critical/)).toBeInTheDocument();
    expect(screen.getByText('Rate missing')).toBeInTheDocument();
    const titles = screen.getAllByText(/^(Transport rate|Driver mileage \(outbound\)|Fuel issued)$/).map((n) => n.textContent);
    expect(titles).toEqual(['Transport rate', 'Driver mileage (outbound)', 'Fuel issued']);
    expect(screen.getByText(/500 L was filled on this truck/)).toBeInTheDocument();
    expect(screen.getByText('Commercial')).toBeInTheDocument();
    expect(screen.getByText('1 done or not yet due')).toBeInTheDocument();
  });

  it('opens the page\'s own tool for an item when there is one', async () => {
    const onMileage = vi.fn();
    render(<MemoryRouter><TripControlPanel tripId="t2" onMileage={onMileage} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Pay mileage' }));
    await waitFor(() => expect(onMileage).toHaveBeenCalled());
  });

  it('shows what blocks departure and sends an exception request with a reason, fix and date', async () => {
    const before = control.data;
    control.data = {
      summary: { health: 'AT_RISK', readinessPct: 50, operational: 'LOADING' },
      requirements: [
        { code: 'RATE', label: 'Transport rate', department: 'COMMERCIAL', status: 'MISSING_INFORMATION', severity: 'HIGH', open: true, blocks: 'DEPARTURE', detail: 'No approved customer rate.' },
        { code: 'FUEL_SOURCE', label: 'Fuel issued', department: 'FUEL', status: 'MISSING_INFORMATION', severity: 'HIGH', open: true, blocks: 'DEPARTURE', detail: 'Loaded with no fuel issued.' },
      ],
    };
    render(<MemoryRouter><TripControlPanel tripId="t9" /></MemoryRouter>);
    expect(await screen.findByText(/The truck cannot leave yet/)).toBeInTheDocument();
    expect(screen.getAllByText('Blocks departure')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Request exception' })[0]);
    fireEvent.change(screen.getByLabelText(/Why must the trip go ahead/), { target: { value: 'Client confirms the rate by email tomorrow' } });
    fireEvent.change(screen.getByLabelText(/What will be done/), { target: { value: 'Load the rate card' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t9/control/exceptions',
      expect.objectContaining({ gate: 'DEPARTURE', code: 'RATE', reason: 'Client confirms the rate by email tomorrow', correctiveAction: 'Load the rate card' }), { _silent: true }));
    control.data = before;
  });

  it('lets a manager approve a pending exception', async () => {
    const before = control.data;
    control.data = {
      summary: { health: 'AT_RISK', readinessPct: 50 },
      requirements: [{ code: 'RATE', label: 'Transport rate', department: 'COMMERCIAL', status: 'MISSING_INFORMATION', severity: 'HIGH', open: true, blocks: 'DEPARTURE', detail: 'No rate.',
        exception: { id: 'x1', status: 'PENDING', reason: 'Client confirms tomorrow', correctiveAction: 'Load the rate card', correctiveDueAt: '2026-12-23T17:00:00Z' } }],
    };
    control.exceptions = [{ id: 'x1', status: 'PENDING', canDecide: true, requestedByName: 'Asha TC' }];
    render(<MemoryRouter><TripControlPanel tripId="t9" /></MemoryRouter>);
    expect(await screen.findByText(/Exception requested by Asha TC/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trip-control/exceptions/x1/decide', { approve: true, note: undefined }, { _silent: true }));
    control.data = before; control.exceptions = [];
  });
});

describe('recovering a driver\'s excess advance', () => {
  it('Finance takes it from pay over instalments', async () => {
    const { api } = await import('../../api/client.js');
    const { RecoverAdvanceDialog } = await import('./TripControlPanel.jsx');
    api.get.mockImplementation(async (url) => ({ data: { data: url.endsWith('/advances')
      ? { currency: 'TZS', advanced: 600000, settled: 100000, recovered: 0, owedByDriver: 500000, onPayroll: true, canRecord: true }
      : [] } }));
    http.post.mockClear();
    const onDone = vi.fn();
    render(<MemoryRouter><RecoverAdvanceDialog tripId="t9" open onClose={vi.fn()} onDone={onDone} /></MemoryRouter>);
    expect(await screen.findByText('The driver owes TZS 500,000')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Over how many pay runs'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record recovery' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/trips/t9/advances/recover', { method: 'PAYROLL', amount: 500000, instalments: 2 }, expect.anything()));
    expect(onDone).toHaveBeenCalled();
  });

  it('cash handed back needs the receipt reference and proof', async () => {
    const { api } = await import('../../api/client.js');
    const { RecoverAdvanceDialog } = await import('./TripControlPanel.jsx');
    api.get.mockImplementation(async (url) => ({ data: { data: url.endsWith('/advances')
      ? { currency: 'TZS', advanced: 600000, settled: 100000, recovered: 0, owedByDriver: 500000, onPayroll: false, canRecord: true }
      : [] } }));
    render(<MemoryRouter><RecoverAdvanceDialog tripId="t9" open onClose={vi.fn()} /></MemoryRouter>);
    expect(await screen.findByText('The driver owes TZS 500,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record recovery' })).toBeDisabled();
    expect(screen.getByRole('option', { name: /driver not on payroll/ })).toBeDisabled();
  });
});
