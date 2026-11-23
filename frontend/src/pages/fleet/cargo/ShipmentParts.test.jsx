import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../api/client.js', () => ({ api: http }));
const { ShipmentHero, ShipmentActivity } = await import('./ShipmentParts.jsx');

const trip = { id: 't1', shipmentNumber: 'SHP-202611-0001', referenceNumber: null, vehicle: { registrationNumber: 'T278EMJ' }, client: { name: 'TEST' }, driver: { displayName: 'ALHAJ RASHID ABDALA' } };

describe('the shipment window', () => {
  it('lets the TC add the client\'s order number', async () => {
    const onSaveOrder = vi.fn(async () => {});
    render(<ShipmentHero trip={trip} onClose={() => {}} canEditOrder onSaveOrder={onSaveOrder} />);
    expect(screen.getByText('SHP-202611-0001')).toBeInTheDocument();
    expect(screen.getByText('not added')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add order number' }));
    fireEvent.change(screen.getByLabelText('Shipment order number'), { target: { value: 'PO-2026-1044' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save order number' }));
    await waitFor(() => expect(onSaveOrder).toHaveBeenCalledWith('PO-2026-1044'));
  });

  it('lists the fines, expenses and fuel of the shipment, with totals', async () => {
    http.get.mockResolvedValue({ data: { data: {
      items: [
        { id: 'fine:1', kind: 'FINE', at: '2026-11-21T10:00:00Z', title: 'Fine · speeding', detail: 'Iringa', amount: 30000, currency: 'TZS', status: 'RECORDED' },
        { id: 'expense:1', kind: 'EXPENSE', at: '2026-11-21T09:00:00Z', title: 'Expense · border fees', detail: '', amount: 50, currency: 'USD', status: 'APPROVED' },
        { id: 'fuel:1', kind: 'FUEL', at: '2026-11-21T08:00:00Z', title: 'Fuel · 300 L', detail: 'Puma Tunduma', amount: 900000, currency: 'TZS' },
      ],
      totals: [{ kind: 'FINE', currency: 'TZS', amount: 30000 }, { kind: 'EXPENSE', currency: 'USD', amount: 50 }, { kind: 'FUEL', currency: 'TZS', amount: 900000 }],
      counts: { fines: 1, expenses: 1, fuel: 1 }, litres: 300,
    } } });
    render(<ShipmentActivity tripId="t1" />);
    expect(await screen.findByText('Fine · speeding')).toBeInTheDocument();
    expect(screen.getByText('Fines: TZS 30,000')).toBeInTheDocument();
    expect(screen.getByText('Fuel: TZS 900,000 · 300 L')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Fuel · 1/ }));
    expect(screen.queryByText('Fine · speeding')).not.toBeInTheDocument();
    expect(screen.getByText('Fuel · 300 L')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/cargo/shipments/t1/activity', expect.anything());
  });
});
