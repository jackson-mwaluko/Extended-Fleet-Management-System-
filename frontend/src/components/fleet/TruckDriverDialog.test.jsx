import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const ask = vi.hoisted(() => ({ answer: true, calls: [] }));
vi.mock('../../context/ConfirmContext.jsx', () => ({ useConfirm: () => async (o) => { ask.calls.push(o); return ask.answer; } }));

import TruckDriverDialog, { pickableDrivers } from './TruckDriverDialog.jsx';
import { periodText } from './DriverPeriod.jsx';

const truck = { id: 'v1', registrationNumber: 'T 100 AAA', assignedDriver: { id: 'd1', name: 'Ali Juma' } };

describe('how long a status lasts', () => {
  it('says until when and how many days are left, or that it is permanent', () => {
    expect(periodText({ status: 'ON_LEAVE', until: '2026-11-25T00:00:00Z', daysLeft: 5 })).toMatch(/^On leave · until 25 Nov · 5 days left$/);
    expect(periodText({ status: 'SUSPENDED', until: null })).toBe('Suspended · no end date');
    expect(periodText({ status: 'TERMINATED', permanent: true })).toBe('Terminated · permanent');
  });
});

describe('a truck’s driver', () => {
  beforeEach(() => { http.get.mockReset(); http.post.mockReset(); http.post.mockResolvedValue({ data: {} }); });

  it('never offers terminated, suspended, on-leave or on-trip drivers; reserve pool first', () => {
    const list = [
      { id: 'd1' }, { id: 'b', opStatus: 'ON_LEAVE' }, { id: 'c', opStatus: 'ON_TRIP' }, { id: 's', opStatus: 'SUSPENDED' }, { id: 't', opStatus: 'TERMINATED' },
      { id: 'e', opStatus: 'AVAILABLE', former: true }, { id: 'f', opStatus: 'AVAILABLE', activeRestriction: {} },
      { id: 'moving', displayName: 'Ann', opStatus: 'ASSIGNED', assignedVehicleId: 'v9' },
      { id: 'free', displayName: 'Bob', opStatus: 'AVAILABLE' },
      { id: 'pool', displayName: 'Zed', opStatus: 'AVAILABLE', inReservePool: true },
    ];
    expect(pickableDrivers(list, 'd1').map((d) => d.id)).toEqual(['pool', 'free', 'moving']);
  });

  it('moving a driver from another truck asks first, then the reason says so', async () => {
    ask.answer = true; ask.calls = [];
    http.get.mockResolvedValue({ data: { data: [{ id: 'd3', displayName: 'Chausiku', opStatus: 'ASSIGNED', assignedVehicleId: 'v9', assignedVehicle: { registrationNumber: 'T 900 ZZZ' } }] } });
    render(<TruckDriverDialog truck={truck} mode="change" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText('Chausiku'));
    await waitFor(() => expect(ask.calls[0].title).toBe('Move Chausiku from T 900 ZZZ to T 100 AAA?'));
    expect(await screen.findByLabelText(/Why are you moving Chausiku from T 900 ZZZ to T 100 AAA/)).toBeInTheDocument();
  });

  it('saying no to the move leaves nobody picked', async () => {
    ask.answer = false; ask.calls = [];
    http.get.mockResolvedValue({ data: { data: [{ id: 'd3', displayName: 'Chausiku', opStatus: 'ASSIGNED', assignedVehicleId: 'v9', assignedVehicle: { registrationNumber: 'T 900 ZZZ' } }] } });
    render(<TruckDriverDialog truck={truck} mode="change" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText('Chausiku'));
    await waitFor(() => expect(ask.calls.length).toBe(1));
    expect(screen.queryByText('New driver')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take off without a new driver' })).toBeInTheDocument();
    ask.answer = true;
  });

  it('changes the driver with a reason', async () => {
    http.get.mockResolvedValue({ data: { data: [{ id: 'd2', displayName: 'Baraka', opStatus: 'AVAILABLE', inReservePool: true }] } });
    const onDone = vi.fn();
    render(<TruckDriverDialog truck={truck} mode="change" onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(await screen.findByText('Baraka'));
    fireEvent.change(screen.getByLabelText(/Why are you changing this driver/), { target: { value: 'Ali going on leave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change driver' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/vehicles/v1/assign-driver', { driverId: 'd2', reason: 'Ali going on leave' }, { _silent: true }));
    expect(onDone).toHaveBeenCalled();
  });

  it('takes the driver off and sends them on leave until a date', async () => {
    render(<TruckDriverDialog truck={truck} mode="remove" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /On leave/ }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('Until (back on)'), { target: { value: '2026-11-30' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Annual leave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.post.mock.calls[0]).toEqual(['/fleet/vehicles/v1/assign-driver', { driverId: null, reason: 'Annual leave' }, { _silent: true }]);
    expect(http.post.mock.calls[1]).toEqual(['/fleet/drivers/d1/status', { status: 'ON_LEAVE', reason: 'Annual leave', effectiveFrom: '2026-11-20', effectiveTo: '2026-11-30' }, { _silent: true }]);
  });

  it('terminates permanently: no end date', async () => {
    render(<TruckDriverDialog truck={truck} mode="status" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Terminated/ }));
    expect(screen.queryByLabelText('Until (back on)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Contract ended' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save status' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/drivers/d1/status', expect.objectContaining({ status: 'TERMINATED', reason: 'Contract ended' }), { _silent: true }));
    expect(http.post.mock.calls[0][1].effectiveTo).toBeUndefined();
  });

  it('changing the driver also says what happens to the one coming off: on leave until a date', async () => {
    ask.answer = true;
    http.get.mockResolvedValue({ data: { data: [{ id: 'd2', displayName: 'Baraka', opStatus: 'AVAILABLE', inReservePool: true }] } });
    render(<TruckDriverDialog truck={truck} mode="change" onClose={vi.fn()} canPool />);
    expect(screen.getByText('What happens to Ali Juma?')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Baraka'));
    fireEvent.click(screen.getByRole('radio', { name: /On leave/ }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-21' } });
    fireEvent.change(screen.getByLabelText('Until (back on)'), { target: { value: '2026-12-05' } });
    fireEvent.change(screen.getByLabelText(/Why are you changing this driver/), { target: { value: 'Ali on annual leave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change driver' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
    expect(http.post.mock.calls[0]).toEqual(['/fleet/vehicles/v1/assign-driver', { driverId: 'd2', reason: 'Ali on annual leave' }, { _silent: true }]);
    expect(http.post.mock.calls[1]).toEqual(['/fleet/drivers/d1/status', { status: 'ON_LEAVE', reason: 'Ali on annual leave', effectiveFrom: '2026-11-21', effectiveTo: '2026-12-05' }, { _silent: true }]);
  });

  it('or puts them in the reserve pool', async () => {
    http.get.mockResolvedValue({ data: { data: [{ id: 'd2', displayName: 'Baraka', opStatus: 'AVAILABLE' }] } });
    render(<TruckDriverDialog truck={truck} mode="change" onClose={vi.fn()} canPool />);
    fireEvent.click(await screen.findByText('Baraka'));
    fireEvent.click(screen.getByRole('radio', { name: /Reserve pool/ }));
    fireEvent.change(screen.getByLabelText(/Why are you changing this driver/), { target: { value: 'Rotation to reserve' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change driver' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/drivers/d1/reserve', { reserve: true, reason: 'Rotation to reserve' }, { _silent: true }));
  });
});
