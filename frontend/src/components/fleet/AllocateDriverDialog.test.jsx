import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = { post: vi.fn(async () => ({ data: { data: {} } })) };
vi.mock('../../api/client.js', () => ({ api }));
const { default: AllocateDriverDialog, allocateProblem } = await import('./AllocateDriverDialog.jsx');

const vehicles = [
  { id: 'v1', registrationNumber: 'T100AAA', status: 'AVAILABLE', assignedDriver: null },
  { id: 'v2', registrationNumber: 'T200BBB', status: 'AVAILABLE', assignedDriver: { id: 'd9', name: 'Old Driver' } },
];

describe('Allocate a reserve driver', () => {
  it('needs a truck, and a clear reason when the truck has a driver', () => {
    expect(allocateProblem(null, '')).toMatch(/Pick/);
    expect(allocateProblem(vehicles[0], '')).toBeNull();
    expect(allocateProblem(vehicles[1], 'sick')).toMatch(/at least 10/);
    expect(allocateProblem(vehicles[1], 'Old driver went on long leave')).toBeNull();
  });

  it('puts the driver on an empty truck', async () => {
    const onDone = vi.fn();
    render(<AllocateDriverDialog open driver={{ id: 'd1', displayName: 'DEMO 001' }} vehicles={vehicles} isTc onClose={() => {}} onDone={onDone} />);
    expect(screen.getByText('Only your trucks are listed.')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByText('T100AAA'));
    fireEvent.click(screen.getByRole('button', { name: 'Allocate to T100AAA' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/vehicles/v1/assign-driver', { driverId: 'd1', reason: 'Picked from the reserve pool' }, expect.anything()));
    expect(onDone).toHaveBeenCalledWith('DEMO 001 is now on T100AAA');
  });
});
