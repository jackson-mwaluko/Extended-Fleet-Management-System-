import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const JOURNALS = [
  { id: 'j1', number: 'JV-2026-0001', entryDate: '2026-12-01', memo: 'Depreciation Nov', currency: 'TZS', total: 800000, status: 'SUBMITTED', createdById: 'other', createdBy: 'Neema Officer', createdAt: '2026-12-01',
    lines: [{ key: 'DEPRECIATION', label: 'Depreciation', debit: 800000, credit: 0 }, { key: 'ACCUM_DEPRECIATION', label: 'Accumulated depreciation', debit: 0, credit: 800000 }] },
];
const ACCOUNTS = [
  { key: 'CASH:b1', label: 'CRDB (TZS)', type: 'ASSET', group: 'Cash and bank', currency: 'TZS' },
  { key: 'LOANS_PAYABLE', label: 'Loans & borrowings', type: 'LIABILITY', group: 'Borrowings' },
];
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async (url) => ({ data: { data: url === '/finance/journals/accounts' ? ACCOUNTS : url === '/finance/journals' ? JOURNALS : {} } })), post: (...a) => http.post(...a) },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'FINANCE_MANAGER', id: 'mgr' } }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { default: ManualJournals } = await import('./ManualJournals.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ManualJournals /></MemoryRouter></ThemeProvider>);

describe('manual journals page', () => {
  it('lets a Finance Manager open a waiting journal and post it', async () => {
    show();
    fireEvent.click(await screen.findByText('JV-2026-0001'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Accumulated depreciation')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post to ledgers' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/journals/j1/post', {}, { _silent: true }));
  }, 15000);

  it('only saves a journal whose debits equal its credits', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New journal' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Enter the amounts')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText('Loan received'));
    expect(within(dialog).getByRole('button', { name: 'Loan received' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByLabelText('What it is for')).toHaveValue('Loan received into the bank');
    fireEvent.change(within(dialog).getAllByLabelText('Debit')[0], { target: { value: '5,000,000' } });
    const save = within(dialog).getByRole('button', { name: 'Save for posting' });
    expect(save).toBeDisabled();
    expect(within(dialog).getByText('Difference 5,000,000.00')).toBeInTheDocument();
    fireEvent.change(within(dialog).getAllByLabelText('Credit')[1], { target: { value: '5000000' } });
    expect(within(dialog).getByText('Balanced')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/journals', expect.objectContaining({
      memo: 'Loan received into the bank',
      lines: [expect.objectContaining({ key: 'CASH:b1', debit: 5000000, credit: 0 }), expect.objectContaining({ key: 'LOANS_PAYABLE', debit: 0, credit: 5000000 })],
    }), { _silent: true }));
  }, 15000);
});
