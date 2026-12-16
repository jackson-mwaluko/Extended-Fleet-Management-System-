import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, delete: state.del }, downloadFile: vi.fn(async () => {}) }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: PaymentRequestsHub } = await import('./PaymentRequestsHub.jsx');
const wrap = (path = '/x') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path="/x" element={<PaymentRequestsHub />} /></Routes></MemoryRouter></ThemeProvider>);

const ROW = {
  id: 'pr1', number: 'PR-2026-00042', requestType: 'BULK_PAYMENT', typeLabel: 'Bulk payment', department: 'OPERATIONS', payee: '2 beneficiaries', description: 'December trip allowances',
  amount: 400000, paidAmount: 0, outstandingAmount: 400000, currency: 'TZS', dueDate: '2026-12-20', status: 'SUBMITTED', isEmergency: false, lines: 2,
  waitingFor: { step: 1, label: 'Finance Manager', people: [{ name: 'Fatma Ali' }] }, total: 2, canAct: true, createdBy: { id: 'u-clerk', name: 'Neema Paul' },
};
const DETAIL = {
  ...ROW, company: { id: 'co1', name: 'Haulage Co' }, createdAt: '2026-12-15T08:00:00Z', paymentMethod: 'BANK_TRANSFER',
  levels: [{ label: 'Finance Manager', done: false }, { label: 'Group CFO', done: false }], approvals: [],
  lines: [
    { id: 'l1', sequence: 1, beneficiaryName: 'Asha Juma', paymentMethod: 'BANK_TRANSFER', bankName: 'NMB', accountNumber: '2011', amount: 250000, status: 'PENDING', purpose: 'Allowance', documents: [{ id: 'd2', fileName: 'asha.pdf', docType: 'RECEIPT', fileUrl: 'https://x/asha.pdf' }], duplicateOf: [{ number: 'PR-2026-00030' }] },
    { id: 'l2', sequence: 2, beneficiaryName: 'Peter Mushi', paymentMethod: 'MOBILE_MONEY', mobileNetwork: 'M-Pesa', mobileNumber: '0754123456', amount: 150000, status: 'PENDING', documents: [] },
  ],
  requestDocuments: [{ id: 'd1', fileName: 'schedule.xlsx', docType: 'PAYMENT_SCHEDULE', fileUrl: 'https://x/schedule.xlsx' }],
  timeline: [{ at: '2026-12-15T08:00:00Z', type: 'STEP', action: 'SUBMIT', by: 'Neema Paul' }], steps: [{ at: '2026-12-15T08:00:00Z', action: 'SUBMIT', label: 'Submitted', waitedHours: null }],
  missingDocs: [], me: { isRequester: false },
};
const OPTIONS = {
  companyId: 'co1', companies: [{ id: 'co1', name: 'Haulage Co' }],
  types: [
    { key: 'PAYMENT', label: 'Payment', bulk: false, funding: false, docs: [] },
    { key: 'BULK_PAYMENT', label: 'Bulk payment', bulk: true, funding: false, docs: [{ key: 'PAYMENT_SCHEDULE', label: 'Payment schedule' }] },
    { key: 'ACCOUNT_FUNDING', label: 'Account funding', bulk: false, funding: true, docs: [] },
  ],
  methods: [
    { key: 'BANK_TRANSFER', label: 'Bank transfer', required: ['bankName', 'accountName', 'accountNumber'], optional: ['branchName', 'swiftCode'] },
    { key: 'MOBILE_MONEY', label: 'Mobile money', required: ['mobileNetwork', 'mobileNumber'], optional: ['accountName'], limit: 5000000 },
    { key: 'CASH', label: 'Cash', required: [], optional: [] },
  ],
  fieldLabels: { bankName: 'Bank', branchName: 'Branch', accountName: 'Account name', accountNumber: 'Account number', swiftCode: 'SWIFT/BIC', mobileNetwork: 'Network', mobileNumber: 'Mobile number' },
  docTypes: { PAYMENT_SCHEDULE: 'Payment schedule', INVOICE: 'Invoice', SUPPORTING: 'Other supporting document' },
  departments: { GENERAL: 'General', OPERATIONS: 'Operations' }, priorities: { NORMAL: 'Normal', URGENT: 'Urgent' },
  orgDepartments: [], costCentres: [], beneficiaries: [{ id: 'b1', name: 'Puma Energy', type: 'SUPPLIER', accounts: [{ id: 'ba1', bankName: 'NBC', accountName: 'Puma Energy', accountNumber: '0011', isPrimary: true }] }],
  accounts: [{ id: 'site', name: 'Mbeya site account', currency: 'TZS' }], me: null,
  fleetAssets: [{ id: 'truck1', type: 'TRUCK', registrationNumber: 'T100AAA' }, { id: 'trailer1', type: 'TRAILER', registrationNumber: 'T200AAA' }],
  charges: [
    { code: 'TRIP', label: 'Trip fee', amount: 200000, basis: 'PER_TRUCK', currency: 'TZS' },
    { code: 'TOLL', label: 'Toll', amount: 50000, basis: 'PER_TRAILER', currency: 'TZS' },
    { code: 'LOCAL', label: 'Local allowance', amount: 150000, basis: 'ONCE', currency: 'TZS' },
  ],
};

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url) => {
    if (url === '/payment-requests/hub') return { data: { data: { tab: 'mine', tabs: { mine: 'My requests', approve: 'Awaiting my approval', verify: 'Pending Finance verification', treasury: 'Approved – awaiting Treasury', partial: 'Partially paid', paid: 'Paid', returned: 'Returned & rejected', drafts: 'Drafts' }, counts: { mine: 3, approve: 1, verify: 2, treasury: 1, partial: 0, paid: 5, returned: 1, drafts: 1 }, isFinance: true, canVerify: true, rows: [ROW] } } };
    if (url === '/payment-requests/hub/pr1') return { data: { data: DETAIL } };
    if (url === '/payment-requests/hub/options') return { data: { data: OPTIONS } };
    return { data: { data: [] } };
  });
});

describe('payment requests page', () => {
  it('shows the tabs with counts and opens a request with its lines, documents and approval, to approve it', async () => {
    state.post.mockResolvedValue({ data: { data: {} } });
    wrap();
    expect(await screen.findByText('PR-2026-00042')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Awaiting my approval 1/ })).toBeInTheDocument();
    expect(screen.getByText('Your turn · step 1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('December trip allowances'));
    const panel = await screen.findByRole('presentation');
    expect(await within(panel).findByText('1. Asha Juma')).toBeInTheDocument();
    expect(within(panel).getByText(/Same account and amount as PR-2026-00030/)).toBeInTheDocument();
    expect(within(panel).getByText('schedule.xlsx')).toBeInTheDocument();
    expect(within(panel).getByText('Waiting for Fatma Ali')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/approvals/payment/pr1/approve', {}, { _silent: true }));
  });

  it('raises a bulk payment with two beneficiaries, asking each line only for its method\'s fields', async () => {
    state.post.mockImplementation(async (url) => (url === '/payment-requests/hub/check' ? { data: { data: { errors: [], warnings: [] } } } : { data: { data: { id: 'pr9', number: 'PR-2026-00043', status: 'SUBMITTED' } } }));
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'New bulk payment' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Beneficiaries');
    fireEvent.change(within(dialog).getByLabelText('What is it for?'), { target: { value: 'December allowances' } });
    const selectOption = async (input, name) => {
      fireEvent.mouseDown(input);
      fireEvent.click(await screen.findByRole('option', { name }));
    };
    const fleet = within(dialog).getByLabelText('Trucks or trailers (optional)');
    await selectOption(fleet, /T100AAA/);
    await selectOption(fleet, /T200AAA/);
    const pay = within(dialog).getAllByLabelText('Pay to')[0];
    fireEvent.change(pay, { target: { value: 'Asha Juma' } });
    fireEvent.change(within(dialog).getByLabelText('Bank'), { target: { value: 'NMB' } });
    fireEvent.change(within(dialog).getByLabelText('Account name'), { target: { value: 'Asha Juma' } });
    fireEvent.change(within(dialog).getByLabelText('Account number'), { target: { value: '2011' } });
    const firstCharges = within(dialog).getByLabelText('Saved charges');
    await selectOption(firstCharges, /Trip fee/);
    await selectOption(firstCharges, /Toll/);
    expect(within(dialog).queryByLabelText(/Amount \(TZS\)/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add a beneficiary' }));
    fireEvent.change(within(dialog).getAllByLabelText('Pay to')[1], { target: { value: 'Peter Mushi' } });
    fireEvent.mouseDown(within(dialog).getAllByLabelText('Payment method')[1]);
    fireEvent.click(await screen.findByRole('option', { name: 'Mobile money' }));
    expect(within(dialog).getByLabelText('Network')).toBeInTheDocument(); // mobile money fields, not bank fields
    fireEvent.change(within(dialog).getByLabelText('Network'), { target: { value: 'M-Pesa' } });
    fireEvent.change(within(dialog).getByLabelText('Mobile number'), { target: { value: '0754123456' } });
    await selectOption(within(dialog).getAllByLabelText('Saved charges')[1], /Local allowance/);
    expect(within(dialog).getByText('TZS 400,000')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/payment-requests/hub', expect.objectContaining({
      requestType: 'BULK_PAYMENT', submit: true, description: 'December allowances',
      fleetAssets: [{ id: 'truck1', type: 'TRUCK' }, { id: 'trailer1', type: 'TRAILER' }],
      lines: [
        expect.objectContaining({ beneficiaryName: 'Asha Juma', paymentMethod: 'BANK_TRANSFER', accountNumber: '2011', chargeCodes: ['TRIP', 'TOLL'] }),
        expect.objectContaining({ beneficiaryName: 'Peter Mushi', paymentMethod: 'MOBILE_MONEY', mobileNumber: '0754123456', chargeCodes: ['LOCAL'] }),
      ],
    }), { _silent: true }));
  }, 20000);

  it('shows the server\'s line errors and does not submit', async () => {
    state.post.mockImplementation(async (url) => (url === '/payment-requests/hub/check' ? { data: { data: { errors: [{ line: 1, field: 'accountNumber', message: 'Account number is needed for bank transfer.' }], warnings: [] } } } : { data: { data: {} } }));
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'New payment request' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText('Beneficiary');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for approval' }));
    expect(await within(dialog).findByText('Account number is needed for bank transfer.')).toBeInTheDocument();
    expect(state.post).not.toHaveBeenCalledWith('/payment-requests/hub', expect.anything(), expect.anything());
  });
});

describe('amendments', () => {
  it('Finance amends a request with a reason, and the history shows what changed', async () => {
    const amended = {
      ...DETAIL, status: 'APPROVED', canAct: false, waitingFor: null, me: { isRequester: false, canAmend: true, amendAs: 'FINANCE', linesLocked: false }, category: 'GENERAL',
      amendments: [{ id: 'a1', byFinance: true, by: 'Fatma Ali', createdAt: '2026-12-15T10:00:00Z', reason: 'Invoice shows 300,000', material: true, reapproval: true, changes: [{ field: 'amount', label: 'Amount', line: 1, from: 250000, to: 300000 }] }],
    };
    state.get.mockImplementation(async (url) => {
      if (url === '/payment-requests/hub') return { data: { data: { tab: 'verify', tabs: { mine: 'My requests', verify: 'Pending Finance verification' }, counts: {}, isFinance: true, canVerify: true, rows: [ROW] } } };
      if (url === '/payment-requests/hub/pr1') return { data: { data: amended } };
      if (url === '/payment-requests/hub/options') return { data: { data: { ...OPTIONS, categories: [{ code: 'GENERAL', label: 'Other payment' }, { code: 'EMPLOYEE_REIMBURSEMENT', label: 'Employee reimbursement' }] } } };
      return { data: { data: [] } };
    });
    state.post.mockImplementation(async (url) => (url === '/payment-requests/hub/check' ? { data: { data: { errors: [], warnings: [] } } } : { data: { data: { ...amended, amendments: [{ ...amended.amendments[0], reapproval: false }] } } }));
    wrap('/x?id=pr1');
    const panel = await screen.findByRole('presentation');
    expect(await within(panel).findByText('Amended by Finance')).toBeInTheDocument();
    expect(within(panel).getByText('Back for approval')).toBeInTheDocument();
    expect(within(panel).getByText('“Invoice shows 300,000”')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Amend' }));
    const dialog = await screen.findByRole('dialog', { name: /Amend PR-2026-00042/ });
    const save = await within(dialog).findByRole('button', { name: 'Save amendment' });
    expect(save).toBeDisabled(); // a reason first
    fireEvent.change(within(dialog).getByLabelText(/Reason for the amendment/), { target: { value: 'Peter is paid by bank' } });
    fireEvent.click(save);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/payment-requests/hub/pr1/amend', expect.objectContaining({
      reason: 'Peter is paid by bank', category: 'GENERAL',
      lines: [expect.objectContaining({ id: 'l1', beneficiaryName: 'Asha Juma', amount: 250000 }), expect.objectContaining({ id: 'l2', beneficiaryName: 'Peter Mushi' })],
      removeDocumentIds: [],
    }), { _silent: true }));
  }, 20000);
});

describe('payment tracking per line', () => {
  it('shows each line paid, failed or with Treasury, and how many lines are paid', async () => {
    const tracked = {
      ...DETAIL, status: 'PARTIALLY_PAID', canAct: false, waitingFor: null, paidAmount: 250000, lineSummary: { paid: 1, failed: 1, total: 2 },
      lines: [
        { ...DETAIL.lines[0], status: 'PAID', state: 'PAID', duplicateOf: [], payments: [{ amount: 250000, paidAt: '2026-12-16T09:00:00Z', reference: 'FT-77', payment: 'TP-2026-00031' }], failures: [], treasury: null },
        { ...DETAIL.lines[1], state: 'FAILED', payments: [], failures: [{ reason: 'Wallet not registered' }], treasury: null },
      ],
    };
    state.get.mockImplementation(async (url) => {
      if (url === '/payment-requests/hub') return { data: { data: { tab: 'partial', tabs: { mine: 'My requests', partial: 'Partially paid' }, counts: {}, isFinance: false, rows: [ROW] } } };
      if (url === '/payment-requests/hub/pr1') return { data: { data: tracked } };
      return { data: { data: [] } };
    });
    wrap('/x?id=pr1');
    const panel = await screen.findByRole('presentation');
    expect(await within(panel).findByText('1 of 2 lines paid')).toBeInTheDocument();
    expect(within(panel).getByText('1 failed')).toBeInTheDocument();
    expect(within(panel).getByText(/Paid TZS 250,000 on .* · ref FT-77 · TP-2026-00031/)).toBeInTheDocument();
    expect(within(panel).getByText('Failed at the bank: Wallet not registered. Treasury will try again.')).toBeInTheDocument();
  });
});
