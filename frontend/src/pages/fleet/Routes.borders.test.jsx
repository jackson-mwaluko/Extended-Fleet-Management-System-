import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Routes from './Routes.jsx';
import { api } from '../../api/client.js';
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn().mockResolvedValue({ data: { data: [] } }), post: vi.fn().mockResolvedValue({ data: {} }) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));

describe('border crossings on a route', () => {
  it('asks for the border posts on a transit route and saves them in order', { timeout: 20000 }, async () => {
    render(<MemoryRouter initialEntries={['/fleet/routes?configure=1&companyId=c1&origin=DAR&destination=NDOLA']}><Routes /></MemoryRouter>);
    const dialog = await screen.findByRole('dialog');
    // Shown on a local route too: adding a border makes the route cross-border.
    expect(within(dialog).getByText('Border Crossings')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Border in \(post\)/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Border Crossing' }));
    expect(within(dialog).getByLabelText('Compliance class')).toHaveTextContent(/cross-border/i);
    fireEvent.change(within(dialog).getByLabelText(/Border in \(post\)/), { target: { value: 'Tunduma' } });
    fireEvent.change(within(dialog).getByLabelText(/Border out \(post\)/), { target: { value: 'Nakonde' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Route' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/routes', expect.objectContaining({
      borders: [{ borderIn: 'Tunduma', borderOut: 'Nakonde' }],
    }), { _silent: true }));
  });
});
