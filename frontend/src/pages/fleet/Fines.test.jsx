import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const fines = [
  { id: 'f1', category: 'OVERSPEEDING', amount: 30000, currency: 'TZS', controlNumber: '991234567890', authority: 'Traffic Police', approvalStatus: 'SUBMITTED', vehicleId: 'v1', driverId: 'd1', responsibleParty: 'DRIVER', createdById: 'someone-else' },
  { id: 'f2', category: 'WEIGHBRIDGE', amount: 150000, currency: 'TZS', controlNumber: '991200000000', approvalStatus: 'PAID', vehicleId: 'v1', responsibleParty: 'COMPANY' },
];
const deskRows = [{ vehicle: { id: 'v1', registrationNumber: 'T101EPN' }, driver: { id: 'd1', displayName: 'Sija Hashim' } }];
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url === '/fleet/fines' ? fines : url === '/fleet/my-fleet' ? { rows: deskRows } : [] } })),
  post: (...a) => http.post(...a),
} }));
const who = vi.hoisted(() => ({ role: 'TRANSPORT_COORDINATOR' }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'me', role: who.role } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (p) => p === 'fleet.fine.create' || (who.role === 'OPERATIONS_MANAGER' && p === 'fleet.fine.review') }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: Fines, fineGroup, approvalMeta } = await import('./Fines.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><Fines /></ThemeProvider>);

describe('fines', () => {
  it('groups fines and places them on the approval road', () => {
    expect(['SUBMITTED', 'MANAGER_APPROVED', 'SENT_TO_TREASURY', 'PAID', 'REJECTED'].map(fineGroup)).toEqual(['APPROVAL', 'APPROVAL', 'PAYMENT', 'PAID', 'REJECTED']);
    expect(approvalMeta('MANAGER_APPROVED').step).toBe(2);
    expect(approvalMeta('REJECTED').step).toBe(-1);
  });

  it('shows the fines as cards with truck, driver and what is outstanding', async () => {
    show();
    expect(await screen.findByText('My Truck Fines')).toBeInTheDocument();
    expect(screen.getByText(/1 fine still moving · TZS 30,000 outstanding/)).toBeInTheDocument();
    expect(screen.getByText('991234567890')).toBeInTheDocument();
    expect(screen.getAllByText('T101EPN').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Paid/ }));
    expect(screen.queryByText('991234567890')).not.toBeInTheDocument();
  });

  it('records a fine through the sectioned form', async () => {
    show();
    await screen.findByText('991234567890');
    fireEvent.click(screen.getAllByRole('button', { name: /Record fine/ })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Weighbridge/ }));
    const go = within(dialog).getByRole('button', { name: /Record & send for approval/ });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '50000' } });
    fireEvent.change(within(dialog).getByLabelText('Control number'), { target: { value: '99112233' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'TANROADS Weighbridge' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Company' }));
    fireEvent.click(go);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/fines', expect.objectContaining({ category: 'WEIGHBRIDGE', amount: 50000, controlNumber: '99112233', authority: 'TANROADS Weighbridge', responsibleParty: 'COMPANY' }), { _silent: true }));
  });

  it('lets the Operations Manager approve a fine waiting on them', async () => {
    who.role = 'OPERATIONS_MANAGER';
    show();
    expect(await screen.findByText('1 fine waiting for your approval')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/fines/f1/transition', { action: 'APPROVE', reason: undefined }, { _silent: true }));
    who.role = 'TRANSPORT_COORDINATOR';
  });
});
