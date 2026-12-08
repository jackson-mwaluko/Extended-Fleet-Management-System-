import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Routes from './Routes.jsx';
import { api } from '../../api/client.js';
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn().mockResolvedValue({ data: { data: [] } }), post: vi.fn().mockResolvedValue({ data: {} }) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));

describe('route configuration from trip overview', () => {
  it('prefills the recorded route and saves an overnight stop for its company', { timeout: 20000 }, async () => {
    render(<MemoryRouter initialEntries={['/fleet/routes?configure=1&companyId=c1&name=Dar+to+Kabwe&origin=DAR&destination=KABWE']}><Routes /></MemoryRouter>);
    await screen.findByRole('dialog');
    expect(screen.getByLabelText(/^Origin/)).toHaveValue('DAR');
    expect(screen.getByLabelText(/^Destination/)).toHaveValue('KABWE');
    fireEvent.click(screen.getByRole('button', { name: 'Add Rest / Parking Stop' }));
    fireEvent.change(screen.getByLabelText(/Location \/ stop/), { target: { value: 'Approved yard' } });
    fireEvent.mouseDown(screen.getByLabelText('Journey day'));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Day 1'));
    fireEvent.change(screen.getByLabelText('Access, parking & rest instructions'), { target: { value: 'Check in at gate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Route' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/fleet/routes', expect.objectContaining({
      companyId: 'c1', origin: 'DAR', destination: 'KABWE',
      restStops: [expect.objectContaining({ locationName: 'Approved yard', type: 'OVERNIGHT', dayNumber: 1, notes: 'Check in at gate' })],
    }), { _silent: true }));
  });
});
