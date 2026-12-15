import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const state = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  user: { id: 'u1', role: 'EMPLOYEE' },
  hasPin: false,
}));

const policy = { maxRecoveryPeriods: 6, maxPercentBasic: 50 };
const preview = (revealed) => ({
  context: { policy, basicSalary: revealed ? 1200000 : null, estimatedNet: revealed ? 950000 : null, existingOutstanding: 180000, outstandingLoans: 0, limitPercent: 50, employeeLimit: null },
  assessment: { eligibility: { eligible: true, reasons: [] }, maxEligible: revealed ? 600000 : null, netDisbursed: 300000, adminFee: 0, installment: 100000, numberOfInstallments: 3, firstRecoveryPeriod: '2027-01', lastRecoveryPeriod: '2027-03', affordable: true, remainingNet: revealed ? 850000 : null, exceedsMax: false },
  masked: !revealed,
});
const advances = [
  { id: 'a1', reference: 'SA-1', status: 'DISBURSED', requestedAmount: '300000', approvedAmount: '300000', numberOfInstallments: 3, recovered: '100000', recoveries: [{ id: 'x1', amount: '100000', period: '2026-12' }], reason: 'Medical expenses', createdAt: '2026-11-10T08:00:00Z', approvals: [] },
  { id: 'a2', reference: 'SA-2', status: 'PENDING_HR', requestedAmount: '200000', preferredRecoveryPeriods: 1, recovered: '0', recoveries: [], reason: 'School fees', createdAt: '2026-12-01T08:00:00Z', approvals: [] },
  { id: 'a3', reference: 'SA-3', status: 'REJECTED', requestedAmount: '150000', preferredRecoveryPeriods: 3, recovered: '0', recoveries: [], reason: 'Emergency', createdAt: '2025-10-15T08:00:00Z', approvals: [] },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/advances/mine') return { data: { data: advances } };
      if (url === '/advances/privacy') return { data: { data: { hasPin: state.hasPin } } };
      if (url === '/advances/employee-limits') return { data: { data: [{ employeeId: 'e1', name: 'Test Driver', employeeNo: 'E-1', department: 'Transport', percent: 30, note: 'New starter', setAt: '2026-12-01T00:00:00Z' }] } };
      if (url === '/advances/policies') return { data: { data: [] } };
      if (url === '/loans/mine') return { data: { data: [{ id: 'l1', reference: 'LN-1', status: 'PARTIALLY_REPAID', principal: '1200000', totalPayable: '1200000', outstanding: '900000', installment: '100000', numberOfInstallments: 12, type: 'INTEREST_FREE', schedule: [{ id: 's1', sequence: 1, status: 'PAID' }, { id: 's2', sequence: 2, status: 'PAID' }, { id: 's3', sequence: 3, status: 'PAID' }], createdAt: '2026-09-01T00:00:00Z' }] } };
      if (url === '/loans/types') return { data: { data: [] } };
      if (url === '/hr/employees') return { data: { data: [{ id: 'e2', firstName: 'Other', lastName: 'Person', employeeNo: 'E-2' }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (url, _body, opts) => {
      if (url === '/advances/preview') return { data: { data: preview(!!opts?.headers?.['X-Salary-Reveal']) } };
      if (url === '/advances/privacy/reveal') return { data: { data: { token: 'tok', expiresAt: new Date(Date.now() + 600000).toISOString() } } };
      if (url === '/advances') return { data: { data: { id: 'a9' } } };
      if (url === '/loans/quote') return { data: { data: { installment: 100000, totalInterest: 0, netDisbursed: 1200000, rows: [{ sequence: 1, period: '2027-01', principalDue: 100000, interestDue: 0, totalDue: 100000, closingBalance: 1100000 }] } } };
      if (url === '/loans') return { data: { data: { id: 'l9' } } };
      return { data: { data: {} } };
    }),
    put: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: { data: null } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));

const { default: MyAdvances, recoveryOf, groupOf } = await import('./MyAdvances.jsx');
const { default: MyLoans, repaidOf } = await import('./MyLoans.jsx');
const { EmployeeLimits } = await import('./AdvancePolicy.jsx');
const { api } = await import('../../api/client.js');
const { clearReveal } = await import('../../components/advance/advanceUi.jsx');

const show = (el) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{el}</MemoryRouter></ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); act(() => clearReveal()); state.hasPin = false; });

describe('helpers', () => {
  it('groups statuses and works out recovery', () => {
    expect(groupOf('PENDING_FINANCE')).toBe('PENDING');
    expect(groupOf('PARTIALLY_RECOVERED')).toBe('APPROVED');
    expect(recoveryOf(advances[0])).toEqual({ paid: 1, of: 3, pct: 33 });
    expect(recoveryOf(advances[1])).toBeNull();
    expect(repaidOf({ status: 'PARTIALLY_REPAID', totalPayable: 1200000, outstanding: 900000, numberOfInstallments: 12, schedule: [{ status: 'PAID' }] })).toEqual({ paid: 1, of: 12, pct: 25 });
  });
});

describe('Salary Advance page', () => {
  it('counts requests, lists them with recovery and filters', async () => {
    show(<MyAdvances />);
    expect(await screen.findByText('Medical expenses')).toBeInTheDocument();
    expect(screen.getByText('1 / 3 (33%)')).toBeInTheDocument();
    expect(await screen.findByText('You can request up to 50% of your current salary.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search requests'), { target: { value: 'school' } });
    expect(screen.queryByText('Medical expenses')).not.toBeInTheDocument();
    expect(screen.getByText('School fees')).toBeInTheDocument();
  });

  it('keeps salary hidden until the app password is given', async () => {
    show(<MyAdvances />);
    await screen.findByText('Medical expenses');
    expect(screen.queryByText('TZS 1,200,000')).not.toBeInTheDocument();
    expect(screen.getAllByText(/••••••/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Show salary' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('tab', { name: 'App password' })).toHaveAttribute('aria-selected', 'true'));
    fireEvent.change(within(dialog).getByLabelText('App password'), { target: { value: 'secret' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/advances/privacy/reveal', { password: 'secret' }, { _silent: true }));
    expect(await screen.findByText('TZS 1,200,000')).toBeInTheDocument();
    expect(screen.getByText('TZS 600,000')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide salary' }));
    await waitFor(() => expect(screen.queryByText('TZS 1,200,000')).not.toBeInTheDocument());
  });

  it('sets a PIN with the app password and then shows', async () => {
    show(<MyAdvances />);
    await screen.findByText('Medical expenses');
    fireEvent.click(screen.getByRole('button', { name: 'Show salary' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Set a PIN for next time' }));
    fireEvent.change(within(dialog).getByLabelText('App password'), { target: { value: 'secret' } });
    fireEvent.change(within(dialog).getByLabelText('New PIN (4–6 digits)'), { target: { value: '48a31' } });
    fireEvent.change(within(dialog).getByLabelText('Repeat the PIN'), { target: { value: '4831' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save PIN and show' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/advances/privacy/pin', { password: 'secret', pin: '4831' }, { _silent: true }));
  });

  it('submits a request and lets a waiting one be cancelled', async () => {
    show(<MyAdvances />);
    await screen.findByText('Medical expenses');
    fireEvent.change(screen.getByLabelText('Requested amount'), { target: { value: '300000' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Medical expenses' } });
    expect(screen.getByText('16 / 250')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Submit Request' });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/advances/a9/submit', {}, { _silent: true }));
    expect(api.post).toHaveBeenCalledWith('/advances', { amount: 300000, reason: 'Medical expenses', recoveryType: 'MULTIPLE', preferredPeriods: 3 }, { _silent: true });

    fireEvent.click(screen.getByLabelText('More for SA-2'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel request' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/advances/a2/cancel', {}, { _silent: true }));
    fireEvent.click(screen.getByLabelText('More for SA-1'));
    await screen.findByRole('menuitem', { name: 'View details' });
    expect(screen.queryByRole('menuitem', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findByText('Medical expenses'); await new Promise((r) => setTimeout(r, 100)); };
    expect(textSizeProblems(await textAtScales(<MyAdvances />, ready))).toEqual([]);
    const [normal] = await textAtScales(<MyAdvances />, ready, [1]);
    expect(unsizedText(normal)).toEqual([]);
  });
});

describe('Loans page', () => {
  it('lists loans with repayment progress and previews a new one', async () => {
    show(<MyLoans />);
    expect(await screen.findByText('3 / 12 (25%)')).toBeInTheDocument();
    expect(screen.getAllByText('TZS 900,000').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '1200000' } });
    expect(await screen.findByText('You Receive')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Loan Request' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/loans/l9/submit', {}, { _silent: true }));
  });

  it('follows the Text size setting', async () => {
    const ready = async () => { await screen.findByText('3 / 12 (25%)'); await new Promise((r) => setTimeout(r, 100)); };
    expect(textSizeProblems(await textAtScales(<MyLoans />, ready))).toEqual([]);
  });
});

describe('Limit per employee (HR)', () => {
  it('lists limits, sets one and removes one', async () => {
    show(<EmployeeLimits />);
    expect(await screen.findByText('Test Driver · E-1')).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove limit for Test Driver'));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/advances/employee-limits/e1', { _silent: true }));

    fireEvent.click(screen.getByLabelText('Change limit for Test Driver'));
    const dialog = await screen.findByRole('dialog');
    const pct = within(dialog).getByLabelText('Most they can take');
    fireEvent.change(pct, { target: { value: '120' } });
    expect(within(dialog).getByText('Between 1 and 100.')).toBeInTheDocument();
    fireEvent.change(pct, { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/advances/employee-limits/e1', { percent: 40, note: 'New starter' }, { _silent: true }));
  });
});
