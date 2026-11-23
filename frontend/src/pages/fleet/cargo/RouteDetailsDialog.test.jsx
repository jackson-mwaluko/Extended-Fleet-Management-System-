import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
const http = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
const { default: RouteDetailsDialog, needsRouteDetails } = await import('./RouteDetailsDialog.jsx');

const places = [{ id: 'l1', name: 'Dar es Salaam', type: 'LOADING_POINT' }, { id: 'l2', name: 'Ndola', type: 'OFFLOADING_POINT', country: 'Zambia' }];
http.get.mockImplementation(async (url) => {
  if (url === '/fleet/routes') return { data: { data: [{ id: 'r1', name: 'DAR → NDOLA', originLocationId: 'l1', destinationLocationId: 'l2' }] } };
  if (url === '/fleet/cargo/cargo-types') return { data: { data: [{ id: 'ct1', name: 'Copper' }] } };
  return { data: { data: places } };
});

describe('completing a booked truck\'s shipment', () => {
  it('knows when a shipment still needs its route', () => {
    expect(needsRouteDetails({ status: 'ALLOCATED' })).toBe(true);
    expect(needsRouteDetails({ status: 'ALLOCATED', loadingLocationId: 'a', destinationLocationId: 'b', cargoTypeId: 'c' })).toBe(false);
    expect(needsRouteDetails({ status: 'LOADED' })).toBe(false);
  });

  it('picks a route, fills the places and saves the details on the same shipment', async () => {
    const onSaved = vi.fn();
    render(<RouteDetailsDialog open trip={{ id: 't1', shipmentNumber: 'SHP-202611-0010', status: 'ALLOCATED', client: { name: 'ACME' }, vehicle: { registrationNumber: 'T101EPN' } }} locations={places} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByText(/already allocated to/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Route (fills the places)'));
    fireEvent.click(await screen.findByRole('option', { name: 'DAR → NDOLA' }));
    await waitFor(() => expect(screen.getByLabelText(/Loading point/)).toHaveValue('Dar es Salaam'));
    expect(screen.getByLabelText(/Destination/)).toHaveValue('Ndola, Zambia');
    fireEvent.mouseDown(screen.getByLabelText(/Cargo type/));
    fireEvent.click(await screen.findByRole('option', { name: 'Copper' }));
    fireEvent.change(screen.getByLabelText(/Shipment No\./), { target: { value: 'tz-7781' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save route details' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/fleet/cargo/shipments/t1/route-details', expect.objectContaining({ routeId: 'r1', loadingLocationId: 'l1', destinationLocationId: 'l2', cargoTypeId: 'ct1', containerSize: 'LOOSE', shipmentNumber: 'TZ-7781' }), expect.anything()));
    expect(onSaved).toHaveBeenCalled();
  });
});
