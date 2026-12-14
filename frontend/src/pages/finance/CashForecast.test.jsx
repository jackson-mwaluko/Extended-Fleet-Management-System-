import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const week = (n, from, to, o) => ({ week: n, from, to, inExpected: 0, inDownside: 0, outConfirmed: 0, outExpected: 0, outScenario: 0, outTotal: 0, openingExpected: 0, closingExpected: 0, openingDownside: 0, closingDownside: 0, ...o });
const forecast = {
  currency: 'TZS',
  opening: { total: 1550000, accounts: [{ id: 'a1' }, { id: 'a2' }], unreconciled: 2 },
  weeks: [
    week(1, '2026-12-14', '2026-12-20', { inExpected: 60000, outConfirmed: 20000, outTotal: 20000, openingExpected: 1550000, closingExpected: 1590000, closingDownside: 1530000 }),
    week(2, '2026-12-21', '2026-12-27', { outConfirmed: 2000000, outTotal: 2000000, openingExpected: 1590000, closingExpected: -410000, closingDownside: -470000 }),
  ],
  totals: { inExpected: 60000, inDownside: 0, outConfirmed: 2020000, outExpected: 0, outScenario: 0 },
  closing: { expected: -410000, downside: -470000 },
  firstShortfall: { expected: { week: 2, from: '2026-12-21', closing: -410000 }, downside: { week: 2, from: '2026-12-21', closing: -470000 } },
  lines: [
    { id: 'inv:i3', source: 'INVOICE', direction: 'IN', ref: 'INV-3', label: 'Late Co', date: '2026-12-01', amount: 60000, currency: 'TZS', certainty: 'EXPECTED', overdueDays: 15, week: 1, link: '/finance/receivables?invoice=i3' },
    { id: 'pay:NSSF', source: 'PAYROLL', direction: 'OUT', ref: 'NSSF', label: 'NSSF remittance', date: '2026-12-22', amount: 2000000, currency: 'TZS', certainty: 'CONFIRMED', week: 2 },
    { id: 'man:e1', entryId: 'e1', source: 'MANUAL', direction: 'OUT', label: 'Loan repayment', date: '2026-12-18', amount: 20000, currency: 'TZS', certainty: 'CONFIRMED', week: 1 },
  ],
  exceptions: [{ code: 'UNRECONCILED', message: '2 bank or cash lines not yet reconciled: the opening balance is the book balance.', link: '/finance/reconciliation' }],
  assumptions: ['Customers pay on the due date; invoices up to 90 days overdue are expected in week 1.'],
};
const data = vi.hoisted(() => ({ refresh: vi.fn(), value: null }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({ data: data.value, loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { created: 4 } } })), delete: vi.fn(async () => ({ data: {} })) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const auth = vi.hoisted(() => ({ role: 'FINANCE_MANAGER' }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'f1', role: auth.role } }) }));
vi.mock('./modernUi.jsx', async (orig) => ({ ...(await orig()), PageHeader: ({ title, actions }) => <div><h1>{title}</h1>{actions}</div> }));
vi.mock('recharts', async (orig) => ({ ...(await orig()), ResponsiveContainer: ({ children }) => <div style={{ width: 600, height: 280 }}>{children}</div> }));

const { default: CashForecast, lowestWeek } = await import('./CashForecast.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><CashForecast /></MemoryRouter></ThemeProvider>);

describe('Cash forecast', () => {
  it('warns of the first shortfall and lists exceptions and weeks', () => {
    data.value = forecast;
    show();
    expect(screen.getByText(/Cash runs short in week 2/)).toBeInTheDocument();
    expect(screen.getByText(/not yet reconciled/)).toBeInTheDocument();
    expect(screen.getByText('Week 1')).toBeInTheDocument();
    expect(screen.getByText('-410,000')).toBeInTheDocument();
    expect(screen.getByText(/Lowest -410K in week 2/)).toBeInTheDocument();
  });

  it('opens a week to show what makes it up, and removes a Finance entry', async () => {
    data.value = forecast;
    show();
    fireEvent.click(screen.getByText('Week 1'));
    expect(screen.getByText('Late Co')).toBeInTheDocument();
    expect(screen.getByText('15 days overdue')).toBeInTheDocument();
    expect(screen.queryByText('NSSF remittance')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Loan repayment' }));
    await waitFor(() => expect(http.delete).toHaveBeenCalledWith('/finance/cash-forecast/entries/e1'));
  });

  it('adds a weekly entry', async () => {
    data.value = forecast;
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add entry/ }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Loan repayment' } });
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '500000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/cash-forecast/entries', expect.objectContaining({ description: 'Loan repayment', amount: 500000, direction: 'OUT', repeatWeeks: 1 })));
  });

  it('hides editing from view-only Finance roles', () => {
    auth.role = 'GCEO';
    data.value = forecast;
    show();
    expect(screen.queryByRole('button', { name: /Add entry/ })).not.toBeInTheDocument();
    auth.role = 'FINANCE_MANAGER';
  });

  it('finds the lowest week', () => {
    expect(lowestWeek(forecast.weeks).week).toBe(2);
    expect(lowestWeek([])).toBeNull();
  });
});
