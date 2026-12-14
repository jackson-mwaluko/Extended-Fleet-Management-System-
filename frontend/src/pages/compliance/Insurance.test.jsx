import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const policy = {
  id: 'pol1', reference: 'INS-2027-00001', policyNumber: 'MC-77', status: 'ACTIVE', policyType: 'MOTOR_COMPREHENSIVE', typeLabel: 'Motor comprehensive', scope: 'FLEET',
  provider: { id: 'jub', name: 'Jubilee' }, providerId: 'jub', premium: 1200, paid: 300, currency: 'TZS', startDate: '2027-01-01', endDate: '2028-01-01', daysToExpiry: 40,
  assets: [{ id: 'a1', assetType: 'VEHICLE', label: 'T 100 AAA' }], nextInstalment: { id: 'i2', sequence: 2, dueDate: '2027-04-01', amount: 300, requested: false },
};
const detail = {
  ...policy, sumInsured: 90000000, deductible: 500000, quotations: [], endorsements: [], renewedFrom: null, renewal: null, activatedAt: '2027-01-01',
  assets: [{ id: 'a1', assetType: 'VEHICLE', label: 'T 100 AAA', complianceDocument: { verificationStatus: 'VERIFIED' } }],
  instalments: [
    { id: 'i1', sequence: 1, dueDate: '2027-01-01', amount: 300, request: { id: 'pr1', number: 'PR-2027-00009', status: 'PAID', display: { code: 'PAID', label: 'Payment completed' } } },
    { id: 'i2', sequence: 2, dueDate: '2027-04-01', amount: 300, request: null },
  ],
  prepaid: { total: 1200, recognised: 200, remaining: 1000, months: [{ month: '2027-01', amount: 101.92, recognised: true }] },
};
const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: url ? data.byUrl[url] : null, loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: {} } })), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'cm', role: 'COMPLIANCE_MANAGER' } }) }));
vi.mock('../finance/modernUi.jsx', async (orig) => ({ ...(await orig()), PageHeader: ({ title, actions }) => <div><h1>{title}</h1>{actions}</div> }));

Object.assign(data.byUrl, {
  '/insurance/meta': { policyTypes: { MOTOR_COMPREHENSIVE: 'Motor comprehensive' } },
  '/insurance/summary': { active: 1, expiring60: 1, drafts: 0, premium: { TZS: 1200 }, prepaid: { TZS: 1000 }, instalmentsToRequest: 1 },
  '/insurance/providers': [{ id: 'jub', name: 'Jubilee' }],
  '/insurance/policies': [policy],
  '/insurance/policies/pol1': detail,
});

const { default: Insurance } = await import('./Insurance.jsx');
const show = (path = '/compliance/insurance') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Insurance /></MemoryRouter></ThemeProvider>);

describe('Insurance', () => {
  it('lists live policies with what they cover, what is paid and the next instalment', () => {
    show();
    expect(screen.getByText('Jubilee · MC-77')).toBeInTheDocument();
    expect(screen.getByText('T 100 AAA')).toBeInTheDocument();
    expect(screen.getByText('40 days left')).toBeInTheDocument();
    expect(screen.getByText('not requested')).toBeInTheDocument();
    expect(screen.getByText('TZS 1,000')).toBeInTheDocument(); // still prepaid
  });

  it('opens a policy: register status, prepaid, and requests an instalment payment', async () => {
    show('/compliance/insurance?policy=pol1');
    expect(await screen.findByText('Register: verified')).toBeInTheDocument();
    expect(screen.getByText('Payment completed')).toBeInTheDocument();
    expect(screen.getByText(/TZS 1,000 still prepaid of TZS 1,200/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Request payment' }));
    const dialog = await screen.findByRole('dialog', { name: /Request instalment 2/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/insurance/instalments/i2/payment-request', expect.objectContaining({ payee: 'Jubilee', isEmergency: false }), { _silent: true }));
  });
});
