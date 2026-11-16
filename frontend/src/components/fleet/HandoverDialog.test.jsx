import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url.endsWith('/recipients') ? [{ id: 'tc2', name: 'Baraka Mussa', handover: { limit: 3, reserved: 2 } }, { id: 'tc3', name: 'Full Person', handover: { limit: 2, reserved: 2 } }] : [{ id: 'v1', registrationNumber: 'T101EPN' }, { id: 'v2', registrationNumber: 'T158EQH' }] } })),
  post: (...a) => http.post(...a),
} }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: HandoverDialog, coverDays, roomLook } = await import('./HandoverDialog.jsx');

describe('handover form', () => {
  it('counts the days covered, both ends included', () => {
    expect(coverDays('2026-11-16', '2026-11-22')).toBe(7);
    expect(coverDays('2026-11-22', '2026-11-16')).toBe(0);
  });

  it('words how much room a coordinator has', () => {
    expect(roomLook({ limit: 8, reserved: 5 })).toMatchObject({ label: '3 of 8 left', left: 3, full: false });
    expect(roomLook({ limit: 2, reserved: 2 })).toMatchObject({ full: true });
    expect(roomLook(null).label).toBe('Limit not set');
  });

  it('will not send more trucks than the coordinator has room for, and cannot pick a full one', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><HandoverDialog open myEmployeeId="me" onClose={() => {}} /></ThemeProvider>);
    const dialog = await screen.findByRole('dialog');
    fireEvent.mouseDown(within(dialog).getByLabelText('Transport Coordinator'));
    expect(await screen.findByRole('option', { name: /Full Person/ })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('option', { name: /Baraka Mussa/ }));
    expect(within(dialog).getByText('Baraka Mussa can take 1 more truck')).toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /T101EPN/ }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /T158EQH/ }));
    expect(within(dialog).getByText(/can only take 1 more truck: untick 1/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Send handover request/ })).toBeDisabled();
  });

  it('sends my picked trucks to the coordinator I chose', async () => {
    const onDone = vi.fn();
    render(<ThemeProvider theme={buildTheme('light')}><HandoverDialog open myEmployeeId="me" onClose={() => {}} onDone={onDone} /></ThemeProvider>);
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: /Send handover request/ });
    expect(send).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Transport Coordinator'), { target: { value: 'Bar' } });
    fireEvent.click(await screen.findByRole('option', { name: /Baraka Mussa/ }));
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /T158EQH/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /Training/ }));
    expect(within(dialog).getByText(/1 truck to Baraka Mussa for 8 days/)).toBeInTheDocument();
    fireEvent.click(send);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/handovers', expect.objectContaining({ sourceCoordinatorId: 'me', reasonType: 'TRAINING', invites: [{ recipientCoordinatorId: 'tc2', vehicleIds: ['v2'] }] }), { _silent: true }));
    expect(onDone).toHaveBeenCalled();
  });
});
