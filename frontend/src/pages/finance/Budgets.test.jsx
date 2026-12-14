import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const accounts = [
  { key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', group: 'Revenue' },
  { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', group: 'Direct trip costs' },
  { key: 'COST:WORKSHOP', label: 'Workshop & maintenance', type: 'EXPENSE', group: 'Direct trip costs' },
];
const months = (amt, actual, elapsed = 3) => Array.from({ length: 12 }, (_, i) => ({ month: i + 1, budget: amt, actual: i < elapsed ? actual : null }));
const draft = { id: 'b2', companyId: 'c1', fiscalYear: 2026, version: 2, name: 'Diesel up', status: 'DRAFT', currency: 'TZS', assumptions: 'Diesel +8%', rejectionReason: 'Fuel too low', updatedAt: '2026-12-14T07:00:00.000Z', lines: [{ accountKey: 'COST:FUEL', month: 1, amount: 100 }, { accountKey: 'COST:FUEL', month: 6, amount: 0, note: 'Rains: no trips' }] };
const submitted = { ...draft, id: 'b3', version: 3, name: 'Final', status: 'SUBMITTED', submittedById: 'someone', rejectionReason: null };
const report = {
  currency: 'TZS', year: 2026, elapsed: 3,
  rows: [
    { key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', group: 'Revenue', months: months(300, 280), budget: 3600, budgetToDate: 900, actualToDate: 680, committed: 0, forecast: 3580, toDateVariance: -220, toDateFavourable: false, variance: -20, favourable: false },
    { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', group: 'Direct trip costs', months: months(100, 90), budget: 1200, budgetToDate: 300, actualToDate: 270, committed: 450, forecast: 1230, toDateVariance: -30, toDateFavourable: true, variance: 30, favourable: false },
  ],
  totals: { income: { budget: 3600, budgetToDate: 900, actualToDate: 680, committed: 0, forecast: 3580 }, expense: { budget: 1200, budgetToDate: 300, actualToDate: 270, committed: 450, forecast: 1230 }, net: { budget: 2400, budgetToDate: 600, actualToDate: 410, forecast: 2350 } },
  unconverted: { books: {}, commitments: {} },
};
const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: url ? data.byUrl[url] : null, loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { id: 'b9' } } })), put: vi.fn(async () => ({ data: { data: {} } })), delete: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const auth = vi.hoisted(() => ({ role: 'FINANCE_OFFICER' }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'me', role: auth.role } }) }));
vi.mock('./modernUi.jsx', async (orig) => ({ ...(await orig()), PageHeader: ({ title, actions }) => <div><h1>{title}</h1>{actions}</div> }));

const { default: Budgets, gridFromLines, linesFromGrid, notesFromLines } = await import('./Budgets.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Budgets /></MemoryRouter></ThemeProvider>);
const year = new Date().getFullYear();

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = 'FINANCE_OFFICER';
  data.byUrl = {
    '/finance/budgets': { accounts, budgets: [{ ...draft, fiscalYear: year, income: 0, expense: 100, net: -100, lineCount: 1 }] },
    '/finance/budgets/b2': { budget: { ...draft, fiscalYear: year }, report, accounts, approved: { id: 'b1', version: 1, annual: { 'COST:FUEL': 1000 } }, canApprove: false },
  };
});

describe('budget grid helpers', () => {
  it('round-trips lines through the grid, dropping blanks and zeros', () => {
    const g = gridFromLines([{ accountKey: 'COST:FUEL', month: 2, amount: '150.00' }]);
    expect(g['COST:FUEL']).toEqual(['', '150', '', '', '', '', '', '', '', '', '', '']);
    g['COST:FUEL'][0] = '0';
    expect(linesFromGrid(g)).toEqual([{ accountKey: 'COST:FUEL', month: 2, amount: 150 }]);
  });

  it('keeps notes, including a note that explains a zero', () => {
    const lines = [{ accountKey: 'COST:FUEL', month: 1, amount: 100, note: 'Diesel at 3,100/L' }, { accountKey: 'COST:FUEL', month: 2, amount: 0, note: 'Truck in workshop' }];
    expect(linesFromGrid(gridFromLines(lines), notesFromLines(lines))).toEqual(lines);
  });
});

describe('Budgets page', () => {
  it('shows budget against actual with forecast and commitments', () => {
    show();
    expect(screen.getAllByText('v2 · Diesel up').length).toBeGreaterThan(1);
    expect(screen.getByText('Sent back: Fuel too low')).toBeInTheDocument();
    expect(screen.getByText('Total costs')).toBeInTheDocument();
    expect(screen.getByText('Net (income less costs)')).toBeInTheDocument();
    expect(screen.getAllByText('1,230')).toHaveLength(2); // fuel forecast and total costs forecast
    expect(screen.getAllByText('450').length).toBeGreaterThan(0);
    expect(screen.getByText('−220')).toBeInTheDocument();
  });

  it('edits a draft plan, fills across and submits it', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
    expect(screen.getByText('1,000')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Fuel Jan'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fill Fuel across' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/b2/submit'));
    const body = http.put.mock.calls[0][1];
    expect(body.baseUpdatedAt).toBe('2026-12-14T07:00:00.000Z');
    expect(body.lines).toHaveLength(12);
    expect(body.lines.every((l) => l.accountKey === 'COST:FUEL' && l.amount === 120)).toBe(true);
    // The June note survives the save, now on June's filled-in amount.
    expect(body.lines.find((l) => l.month === 6)).toEqual({ accountKey: 'COST:FUEL', month: 6, amount: 120, note: 'Rains: no trips' });
  });

  it('edits the notes of an account', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
    expect(document.querySelector('[data-note="Rains: no trips"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Notes for Fuel' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Jun')).toHaveValue('Rains: no trips');
    fireEvent.change(within(dialog).getByLabelText('Jan'), { target: { value: 'Diesel at 3,100/L' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep notes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    expect(http.put.mock.calls[0][1].lines).toEqual([
      { accountKey: 'COST:FUEL', month: 1, amount: 100, note: 'Diesel at 3,100/L' },
      { accountKey: 'COST:FUEL', month: 6, amount: 0, note: 'Rains: no trips' },
    ]);
  });

  it('lets an approver approve or send back someone else\'s submission', async () => {
    auth.role = 'GCFO';
    data.byUrl['/finance/budgets'].budgets = [{ ...submitted, fiscalYear: year, income: 0, expense: 100, net: -100 }];
    data.byUrl['/finance/budgets/b3'] = { budget: { ...submitted, fiscalYear: year }, report, accounts, approved: null, canApprove: true };
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/b3/approve'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send back' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What needs to change'), { target: { value: 'Revenue too high' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets/b3/reject', { reason: 'Revenue too high' }));
  });

  it('tells the submitter someone else must approve', () => {
    auth.role = 'FINANCE_MANAGER';
    data.byUrl['/finance/budgets'].budgets = [{ ...submitted, fiscalYear: year }];
    data.byUrl['/finance/budgets/b3'] = { budget: { ...submitted, fiscalYear: year }, report, accounts, approved: null, canApprove: false };
    show();
    expect(screen.getByText(/someone else must approve it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('creates a new version from last year\'s actuals', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /New version/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(within(dialog).getByLabelText('Start from'));
    fireEvent.click(screen.getByRole('option', { name: `${year - 1} actuals` }));
    fireEvent.change(within(dialog).getByLabelText(/Change on last year/), { target: { value: '8' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/budgets', expect.objectContaining({ fiscalYear: year, start: 'ACTUALS', upliftPct: 8 })));
  });

  it('is read-only for view-only roles', () => {
    auth.role = 'GCEO';
    show();
    expect(screen.queryByRole('button', { name: /New version/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Monthly plan' }));
    expect(screen.queryByLabelText('Fuel Jan')).not.toBeInTheDocument();
  });
});
