import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import NewDriverTruck, { truckWarnings, fillFromTruck, assignmentNeeds } from './NewDriverTruck.jsx';

const vehicles = [
  { id: 'v1', registrationNumber: 'T100 AAA', status: 'UNDER_MAINTENANCE', assignedCoordinatorId: 'c1', hookedTrailer: { id: 't1', registrationNumber: 'T1 TRL' }, assignedDriver: { id: 'd9', name: 'Old Driver' } },
  { id: 'v2', registrationNumber: 'T200 BBB', status: 'AVAILABLE', assignedCoordinatorId: null, hookedTrailer: null },
];
const trailers = [{ id: 't1', registrationNumber: 'T1 TRL', status: 'AVAILABLE', assignedVehicleId: 'v1' }, { id: 't2', registrationNumber: 'T2 TRL', status: 'OUT_OF_SERVICE', assignedVehicleId: null }];
const coordinators = [{ id: 'c1', firstName: 'Scotty', lastName: 'K' }];

describe('NewDriverTruck', () => {
  it('fills the trailer and TC from the truck picked', () => {
    expect(fillFromTruck(vehicles[0])).toEqual({ vehicleId: 'v1', trailerId: 't1', coordinatorId: 'c1', assignmentReason: '', tcReason: '', tcEditing: false });
    // A truck with no TC stays without one until someone picks a TC.
    expect(fillFromTruck(vehicles[1])).toEqual({ vehicleId: 'v2', trailerId: '', coordinatorId: '', assignmentReason: '', tcReason: '', tcEditing: false });
  });

  it('warns about maintenance, the current driver and a trailer on another truck', () => {
    const w = truckWarnings(vehicles[0], null, vehicles).map((x) => x.text).join(' | ');
    expect(w).toMatch(/under maintenance/);
    const t = truckWarnings(vehicles[1], trailers[0], vehicles).map((x) => x.text).join(' | ');
    expect(t).toMatch(/hooked to T100 AAA/);
    expect(truckWarnings(vehicles[1], trailers[1], vehicles)[0].severity).toBe('error');
  });

  it('shows the truck, trailer, warnings and the reason box once a truck is picked', () => {
    const form = { hasTruck: true, vehicleId: 'v1', trailerId: 't1', coordinatorId: 'c1', assignmentReason: '' };
    render(<NewDriverTruck form={form} setForm={() => {}} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc={false} />);
    expect(screen.getByDisplayValue('T100 AAA')).toBeInTheDocument();
    expect(screen.getByDisplayValue('T1 TRL')).toBeInTheDocument();
    expect(screen.getByText(/under maintenance/)).toBeInTheDocument();
    expect(screen.getByText(/Old Driver drives T100 AAA/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Why is Old Driver coming off T100 AAA/)).toBeInTheDocument();
    // The truck's TC shows as a card with Change.
    expect(screen.getByText('Scotty K')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change TC' })).toBeInTheDocument();
  });

  it('asks for reasons only when replacing a driver or a TC', () => {
    const base = { hasTruck: true, vehicleId: 'v2', coordinatorId: 'c1' };
    expect(assignmentNeeds(base, vehicles)).toMatchObject({ driverReason: false, tcReason: false, missing: false });
    const swap = { hasTruck: true, vehicleId: 'v1', coordinatorId: 'c2', assignmentReason: 'retired', tcReason: '' };
    expect(assignmentNeeds(swap, vehicles)).toMatchObject({ driverReason: true, tcReason: true, missing: true });
    expect(assignmentNeeds({ ...swap, assignmentReason: 'Old driver retired', tcReason: 'Region change' }, vehicles).missing).toBe(false);
  });

  it('shows a TC picker for a new truck with no TC', () => {
    render(<NewDriverTruck form={{ hasTruck: true, vehicleId: 'v2', coordinatorId: '' }} setForm={() => {}} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc={false} />);
    expect(screen.getByText(/T200 BBB has no TC yet/)).toBeInTheDocument();
  });

  it('sends a driver with no truck to the reserve pool, and names the truck TC for a TC', () => {
    const { unmount } = render(<NewDriverTruck form={{ hasTruck: false }} setForm={() => {}} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc />);
    expect(screen.getByText('Reserve pool')).toBeInTheDocument();
    expect(screen.getByText(/Any Transport Coordinator can pick them/)).toBeInTheDocument();
    unmount();
    const { unmount: u2 } = render(<NewDriverTruck form={{ hasTruck: true, vehicleId: 'v1', coordinatorId: 'c1' }} setForm={() => {}} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc me="Scotty K" />);
    expect(screen.getByText('Scotty K')).toBeInTheDocument();
    expect(screen.getByText(/TC of T100 AAA/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change TC' })).toBeNull();
    u2();
    // A TC given the right to assign TCs can change it.
    render(<NewDriverTruck form={{ hasTruck: true, vehicleId: 'v1', coordinatorId: 'c1' }} setForm={() => {}} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc canChangeTc canCreateTruck me="Scotty K" />);
    expect(screen.getByRole('button', { name: 'Change TC' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add a new truck/ })).toBeInTheDocument();
  });
});
