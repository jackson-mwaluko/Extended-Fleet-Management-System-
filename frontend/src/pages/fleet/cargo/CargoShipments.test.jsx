import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CargoShipments from './CargoShipments.jsx';
import { api } from '../../../api/client.js';
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn() } }));
vi.mock('../../../api/client.js', () => ({ api: { get: vi.fn().mockResolvedValue({ data: { data: [
  { id: 'one', shipmentNumber: 'SHP-123', truckNumber: 'T970EMR', status: 'LOADED' },
] } }) } }));
vi.mock('../../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('./useCargoMasters.js', () => ({ useCargoMasters: () => ({ locations: [], clients: [] }) }));
vi.mock('./CargoShipmentDetail.jsx', () => ({ default: () => null }));
it('shows truck registration instead of shipment reference and searches by truck number', async () => {
  render(<CargoShipments />);
  expect(await screen.findByText('T970EMR')).toBeInTheDocument();
  expect(screen.queryByText('SHP-123')).not.toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Truck number' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Truck number'), { target: { value: 'T970' } });
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/fleet/cargo/shipments', { params: { limit: 100, truckNumber: 'T970' } }));
});
