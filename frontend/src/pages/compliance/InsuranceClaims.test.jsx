import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const figures = { repairCost: 5000, excess: 500, insurerContribution: 4500, companyContribution: 500, settled: 3000, outstanding: 1500, writtenOff: 0, companyBill: 5000 };
const claim = {
  id: 'c1', number: 'CLM-2027-00001', status: 'PARTIALLY_SETTLED', claimType: 'ACCIDENT_DAMAGE', typeLabel: 'Accident damage', insurerClaimRef: 'JUB/77', vehicle: 'T 100 AAA',
  incidentDate: '2027-03-10', description: 'Rolled into a ditch', currency: 'TZS', settlementMode: 'COMPANY', approvedAmount: 4500, excess: 500, figures,
  policy: { id: 'pol1', provider: 'Jubilee', policyNumber: 'MC-77', reference: 'INS-2027-00001' },
  report: { id: 'r1', reportNumber: 'SR-1', status: 'IN_PROGRESS' },
  job: { id: 'j1', jobNumber: 'WJ-1', status: 'RELEASED', labourCost: 2000, partsCost: 3000, currency: 'TZS', vendor: 'Garage One', costResponsibility: 'INSURANCE', bills: [{ id: 'b1', number: 'BILL-9', amount: 5000, status: 'APPROVED' }] },
  settlements: [{ id: 's1', amount: 3000, receivedAt: '2027-05-01', mode: 'COMPANY', account: 'CRDB TZS', status: 'RECORDED', reference: 'EFT 1' }],
  events: [{ id: 'e1', action: 'CREATED', toStatus: 'DRAFT', createdAt: '2027-03-11T08:00:00Z', comment: 'From SHEQ case SR-1' }],
  documents: [],
};
const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url, opts = {}) => ({ data: url && opts.enabled !== false ? data.byUrl[url] : null, loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { id: 'c2', number: 'CLM-2027-00002' } } })), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const who = vi.hoisted(() => ({ role: 'FINANCE_OFFICER', manage: false }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => who.manage }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: who.role } }) }));
vi.mock('../finance/modernUi.jsx', async (orig) => ({ ...(await orig()), PageHeader: ({ title, actions }) => <div><h1>{title}</h1>{actions}</div> }));

Object.assign(data.byUrl, {
  '/insurance/meta': { policyTypes: {} },
  '/insurance/summary': { active: 1, premium: {}, prepaid: {} },
  '/insurance/providers': [],
  '/insurance/policies': [],
  '/insurance/claims/meta': { claimTypes: { ACCIDENT_DAMAGE: 'Accident damage', THEFT: 'Theft' }, docTypes: ['PHOTO'] },
  '/insurance/claims/summary': { open: 0, awaitingMoney: 1, byCurrency: { TZS: { outstanding: 1500 } } },
  '/insurance/claims': [claim],
  '/insurance/claims/c1': claim,
  '/insurance/claims/candidates': { reports: [{ id: 'r9', reportNumber: 'SR-9', description: 'Side swipe at the border', relatedVehicleId: 'v1', createdAt: '2027-06-01' }], jobs: [] },
  '/finance/accounts': [{ id: 'bank1', name: 'CRDB TZS', currency: 'TZS' }, { id: 'usd', name: 'USD account', currency: 'USD' }],
  '/fleet/vehicles': [{ id: 'v1', registrationNumber: 'T 100 AAA' }],
});

const { default: Insurance } = await import('./Insurance.jsx');
const show = (path) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Insurance /></MemoryRouter></ThemeProvider>);
beforeEach(() => { http.post.mockClear(); });

describe('Insurance claims', () => {
  it('a claim link opens the claims tab and the claim: the money kept apart, and Finance records what the insurer paid', async () => {
    who.role = 'FINANCE_OFFICER'; who.manage = false;
    show('/compliance/insurance?claim=c1');
    expect(screen.getByText(/Insurers still owe TZS 1,500/)).toBeInTheDocument();
    const drawer = await screen.findByText('Insurance claim');
    expect(drawer).toBeInTheDocument();
    expect(screen.getByText('Company bears')).toBeInTheDocument();
    expect(screen.getByText(/BILL-9 TZS 5,000/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit to insurer' })).not.toBeInTheDocument(); // Compliance runs the claim
    fireEvent.click(screen.getByRole('button', { name: 'Record money received' }));
    const dialog = await screen.findByRole('dialog', { name: 'Money received from the insurer' });
    fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: /Into account/ }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['CRDB TZS']); // only accounts in the claim's currency
    fireEvent.click(options[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/insurance/claims/c1/settlements', expect.objectContaining({ amount: 1500, accountId: 'bank1' }), { _silent: true }));
  });

  it('Compliance raises a claim for an insured repair that has none', async () => {
    who.role = 'COMPLIANCE_MANAGER'; who.manage = true;
    show('/compliance/insurance?claim=');
    fireEvent.click(screen.getByRole('button', { name: 'Claims' }));
    expect(await screen.findByText('1 insured repair(s) without a claim')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Raise claim' }));
    const dialog = await screen.findByRole('dialog', { name: 'New insurance claim' });
    expect(within(dialog).getByText('From SHEQ case SR-9')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Draft claim' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/insurance/claims', expect.objectContaining({ serviceReportId: 'r9', vehicleId: 'v1', description: 'Side swipe at the border', settlementMode: 'COMPANY' }), { _silent: true }));
  });
});
