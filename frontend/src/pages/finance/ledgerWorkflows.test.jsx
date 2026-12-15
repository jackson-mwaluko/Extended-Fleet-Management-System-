import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { buildTheme } from '../../theme/theme.js';

const mock = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), refresh: vi.fn(), role: 'FINANCE_MANAGER' }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: mock.role } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../api/client.js', () => ({ api: { post: mock.post, put: mock.put } }));
const paymentPosting = {
  companyId: 'c1', categories: [{ code: 'GENERAL', label: 'General', sides: ['debit', 'credit'] }], posting: { GENERAL: { debit: 'COST:OTHER', credit: 'AP' } },
  accounts: [{ key: 'COST:OTHER', label: 'Other costs' }, { key: 'COST:ADMINISTRATION', label: 'Administration' }, { key: 'AP', label: 'Trade payables' }],
};
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({
  refresh: mock.refresh,
  data: ({
    '/finance/customer-quotes': { companyId: 'c1', quotes: [] },
    '/finance/customers': [],
    '/finance/gl-registers': [],
    '/finance/gl-registers/preview': { companyId: 'c1', token: 'confirmed', documents: 1, alreadyPosted: 0, closed: 0, waiting: 0, unbalanced: [], totals: [{ currency: 'TZS', debit: 100, credit: 100 }] },
    '/finance/gl-registers/r1': { number: 'GLR-2026-00001', lines: [], totals: [] },
    '/finance/gl-entries': { lines: [{ id: 1, date: '2026-12-01', memo: 'Invoice INV-1', link: '/finance/receivables?invoice=i1', register: { id: 'r1', number: 'GLR-2026-00001' }, accountKey: 'AR', code: '1200', account: 'Trade receivables', currency: 'TZS', debit: 100, credit: 0, balance: 150 }], accounts: [{ accountKey: 'AR', code: '1200', account: 'Trade receivables' }], totals: [{ currency: 'TZS', debit: 100, credit: 0 }], opening: 50, closing: 150 },
    '/finance/gl-mappings': [{ key: 'AR', label: 'Trade receivables', glCode: '1200', glName: 'Trade receivables' }],
    '/finance/payment-posting': paymentPosting,
    '/finance/job-ledger': [{ id: 'Trip:t1:TZS', kind: 'Trip', number: 'TR-1', description: 'Dar → Mwanza', currency: 'TZS', cost: 25, revenue: 100, margin: 75, entries: [{ id: '1', date: '2026-12-03', label: 'INV-1', link: '/finance/receivables?q=INV-1', side: 'revenue', amount: 100, currency: 'TZS' }] }],
  })[url],
}) }));

const { default: CustomerQuotations } = await import('./CustomerQuotations.jsx');
const { GlEntries, GlRegisters } = await import('./GeneralLedger.jsx');
const { default: JobLedger } = await import('./JobLedger.jsx');
const { default: PostingSetup } = await import('./PostingSetup.jsx');

function Location() { return <div data-testid="location">{useLocation().search}</div>; }

const show = (page) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{page}<Location /></MemoryRouter></ThemeProvider>);
beforeEach(() => { vi.clearAllMocks(); mock.role = 'FINANCE_MANAGER'; });

it('saves a customer quotation using the draft form', async () => {
  show(<CustomerQuotations />);
  fireEvent.click(screen.getByRole('button', { name: 'New quotation' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByRole('textbox', { name: /Customer name/ }), { target: { value: 'Example' } });
  fireEvent.change(dialog.getByRole('textbox', { name: /Description 1/ }), { target: { value: 'Transport' } });
  fireEvent.change(dialog.getByRole('spinbutton', { name: /Unit price 1/ }), { target: { value: '100' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(mock.post).toHaveBeenCalledWith('/finance/customer-quotes', expect.objectContaining({
    companyId: 'c1', customerName: 'Example', lines: [{ description: 'Transport', quantity: 1, unitPrice: '100' }],
  }), { _silent: true }));
});

it('posts the reviewed register then opens the saved register', async () => {
  mock.post.mockResolvedValue({ data: { data: { id: 'r1', number: 'GLR-2026-00001' } } });
  show(<GlRegisters />);
  fireEvent.click(screen.getByRole('button', { name: 'Preview posting' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/1 ready to post/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Post register' }));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?register=r1'));
  expect(mock.post).toHaveBeenCalledWith('/finance/gl-registers', expect.objectContaining({ companyId: 'c1', token: 'confirmed' }), { _silent: true });
  expect(screen.getByRole('dialog', { name: 'GLR-2026-00001' })).toBeInTheDocument();
});

it('opens a trip ledger and links its invoice movement', () => {
  show(<JobLedger />);
  fireEvent.click(screen.getByRole('button', { name: 'TR-1' }));
  expect(within(screen.getByRole('dialog')).getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/finance/receivables?q=INV-1');
});

it('opens invoice and register links from a posted G/L entry', () => {
  show(<GlEntries />);
  expect(screen.getByRole('link', { name: 'Invoice INV-1' })).toHaveAttribute('href', '/finance/receivables?invoice=i1');
  expect(screen.getByRole('link', { name: 'GLR-2026-00001' })).toHaveAttribute('href', '/finance/gl-registers?register=r1');
  expect(screen.getByRole('link', { name: 'Posted Trial Balance' }).getAttribute('href')).toMatch(/source=gl&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Account' }));
  fireEvent.click(screen.getByRole('option', { name: '1200 · Trade receivables' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Currency' }));
  fireEvent.click(screen.getByRole('option', { name: 'TZS' }));
  expect(screen.getByRole('columnheader', { name: 'Running balance' })).toBeInTheDocument();
  expect(screen.getByText(/Closing TZS 150\.00/)).toBeInTheDocument();
});

it('saves a changed G/L mapping and payment posting account from Posting Setup', async () => {
  show(<PostingSetup />);
  fireEvent.change(screen.getByRole('textbox', { name: 'GL code for Trade receivables' }), { target: { value: '1350' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save GL codes' })[0]);
  await waitFor(() => expect(mock.put).toHaveBeenCalledWith('/finance/gl-mappings', { mappings: [expect.objectContaining({ key: 'AR', glCode: '1350' })] }, { _silent: true }));

  fireEvent.click(screen.getByRole('button', { name: 'Payment posting accounts' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Cost (debit)' }));
  fireEvent.click(screen.getByRole('option', { name: 'Administration' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mock.put).toHaveBeenCalledWith('/finance/payment-posting', { companyId: 'c1', posting: { GENERAL: { debit: 'COST:ADMINISTRATION', credit: 'AP' } } }, { _silent: true }));
});

it('shows Posting Setup read-only to an officer', () => {
  mock.role = 'FINANCE_OFFICER';
  show(<PostingSetup />);
  expect(screen.getByRole('textbox', { name: 'GL code for Trade receivables' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Payment posting accounts' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('combobox', { name: 'Cost (debit)' })).toHaveAttribute('aria-disabled', 'true');
  expect(dialog.queryByRole('button', { name: 'Save' })).toBeNull();
});
