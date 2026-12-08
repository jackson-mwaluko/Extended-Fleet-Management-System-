import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const wb = (id, routeId, over = {}) => ({ id, code: 'WEIGHBRIDGE', label: 'Mikese weighbridge', amount: 10000, currency: 'TZS', fixed: true, recorded: null, routeId, ...over });
const BOARD = {
  routes: [{ id: 'r1', name: 'Dar - Tunduma' }, { id: 'r2', name: 'Dar - Kasumbalesa' }],
  trips: [
    { id: 't1', truck: 'T146EQH', shipmentNumber: '22343', driver: 'Ismail', route: { id: 'r1', name: 'Dar - Tunduma' }, charges: [wb('c1', 'r1'), { id: 'c2', code: 'BORDER_FEE', label: 'Tunduma border', amount: 50, currency: 'USD', fixed: true, recorded: null }] },
    { id: 't2', truck: 'T200ABC', shipmentNumber: '22344', driver: 'Juma', route: { id: 'r1', name: 'Dar - Tunduma' }, charges: [wb('c1', 'r1', { recorded: { status: 'PAID', amount: 10000, currency: 'TZS', date: '2026-11-28T08:00:00Z' } }), { id: 'c2', code: 'BORDER_FEE', label: 'Tunduma border', amount: 50, currency: 'USD', fixed: true, recorded: null }] },
    { id: 't3', truck: 'T300XYZ', shipmentNumber: '22345', driver: 'Ali', route: { id: 'r2', name: 'Dar - Kasumbalesa' }, charges: [wb('c9', 'r2'), { id: 'c10', code: 'WEIGHBRIDGE', label: 'Axle load fee', amount: 300, currency: 'TZS', basis: 'PER_TONNE', fixed: false, recorded: null }] },
  ],
};
const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: BOARD } })), post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));

const { default: BulkRouteCharges } = await import('./BulkRouteCharges.jsx');
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><BulkRouteCharges open onClose={() => {}} {...props} /></ThemeProvider>);

describe('posting planned route charges for many trucks', () => {
  it('selects one charge type across every truck, skips those already paid, and posts them with one confirmation', async () => {
    http.post = vi.fn(async () => ({ data: { data: { posted: [{ id: 'e1' }, { id: 'e2' }], skipped: [] } } }));
    const onPosted = vi.fn();
    show({ onPosted });
    expect(await screen.findByText('T146EQH')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Charge' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mikese weighbridge' }));
    // T200ABC already paid its weighbridge; T146EQH and T300XYZ have not.
    fireEvent.click(screen.getByRole('button', { name: 'Select all 2 unpaid' }));
    expect(screen.getByText('2 charges on 2 trucks · TZS 20,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Post 2 as paid' }));
    const confirm = await screen.findByRole('dialog', { name: 'Post 2 charges as paid?' });
    expect(within(confirm).getByText(/no approval needed/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, post them' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    const [url, body] = http.post.mock.calls[0];
    expect(url).toBe('/fleet/expenses/planned-charges');
    expect(body.items).toEqual([{ tripId: 't1', routeChargeId: 'c1' }, { tripId: 't3', routeChargeId: 'c9' }]);
    expect(body).toMatchObject({ paymentMethod: 'CASH' });
    expect(await screen.findByText(/2 posted as paid/)).toBeInTheDocument();
    expect(onPosted).toHaveBeenCalled();
  });

  it('selects a whole truck, filters by route, and does not offer charges priced by the load', async () => {
    http.post = vi.fn();
    show();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select T146EQH' }));
    expect(screen.getByText('2 charges on 1 truck · TZS 10,000 + USD 50')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Route' }));
    fireEvent.click(screen.getByRole('option', { name: 'Dar - Kasumbalesa' }));
    expect(screen.queryByText('T146EQH')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /T300XYZ Axle load fee/ })).toBeDisabled();
  });

  it('reports the charges that could not be posted', async () => {
    http.post = vi.fn(async () => ({ data: { data: { posted: [{ id: 'e1' }], skipped: [{ tripId: 't2', routeChargeId: 'c2', reason: 'Tunduma border is already recorded on this shipment' }] } } }));
    show();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select T200ABC' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select T146EQH' }));
    fireEvent.click(screen.getByRole('button', { name: /as paid$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, post them' }));
    expect(await screen.findByText('T200ABC · Tunduma border: Tunduma border is already recorded on this shipment')).toBeInTheDocument();
  });
});
