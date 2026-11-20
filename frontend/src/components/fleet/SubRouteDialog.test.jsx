import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const post = vi.fn();
vi.mock('../../api/client.js', () => ({ api: { post: (...a) => post(...a) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

import SubRouteDialog, { previewSubRoute } from './SubRouteDialog.jsx';

describe('previewSubRoute', () => {
  it('works out the new distance, charge, revenue and fuel like the server', () => {
    const p = previewSubRoute({ distanceKm: 900, revenue: 5000000, kmPerLitre: 2.5 }, { kmDone: '200', kmToNewPoint: '1300', chargeMode: 'EXTRA_KM', ratePerKm: '3000', extraFuelLitres: '' });
    expect(p).toMatchObject({ newKm: 1500, extraKm: 600, charge: 1800000, newRev: 6800000, fuel: 240 });
    expect(previewSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: '600', chargeMode: 'EXTRA_KM', ratePerKm: '5' })).toMatchObject({ extraKm: -300, charge: 0, newRev: 100 });
    expect(previewSubRoute({ distanceKm: 900, revenue: 100 }, { newDistanceKm: '1000', chargeMode: 'RERATE', newRevenue: '180' })).toMatchObject({ newRev: 180, charge: 80 });
  });
});

describe('SubRouteDialog', () => {
  beforeEach(() => post.mockReset());
  it('needs the new point, distance and rate, then records the sub route', async () => {
    const onSaved = vi.fn(); const onClose = vi.fn();
    post.mockResolvedValue({ data: { data: { plan: { ok: true } } } });
    render(<SubRouteDialog open onClose={onClose} onSaved={onSaved} distanceKm={900} trip={{ id: 't1', destination: 'Tunduma', currency: 'TZS', expectedRevenue: 5000000, kmPerLitre: 2.5 }} />);
    const save = screen.getByRole('button', { name: 'Record sub route' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New offloading point *'), { target: { value: 'Lusaka' } });
    fireEvent.change(screen.getByLabelText('Km already driven'), { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText('Km from there to the new point'), { target: { value: '1300' } });
    expect(screen.getByText('Enter the rate per km')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Rate per extra km (TZS)'), { target: { value: '3000' } });
    expect(screen.getByText('1500 km (+600 km)')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0]).toBe('/fleet/trips/t1/sub-routes');
    expect(post.mock.calls[0][1]).toMatchObject({ toPoint: 'Lusaka', kmDone: '200', kmToNewPoint: '1300', ratePerKm: '3000', chargeMode: 'EXTRA_KM' });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ok: true }));
  });
});
