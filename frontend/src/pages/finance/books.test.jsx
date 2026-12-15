import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { matchStatement, parseStatementCsv, splitCsvLine } from './statementCsv.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const customers = {
  rows: [
    { key: 'id:c1', name: 'Acme Mining', clientId: 'c1', currency: 'TZS', opening: 400, invoiced: 700, received: 200, closing: 900, overdue: 400, entries: 3 },
    { key: 'name:walk in', name: 'Walk In', clientId: null, currency: 'USD', opening: 0, invoiced: 80, received: 0, closing: 80, overdue: 0, entries: 1 },
  ],
};
const acme = {
  books: [{
    key: 'id:c1', name: 'Acme Mining', currency: 'TZS', opening: 400, debit: 700, credit: 200, closing: 900,
    lines: [
      { date: '2026-11-10', type: 'INVOICE', number: 'INV-2', memo: 'Invoice INV-2', debit: 500, credit: 0, balance: 900, docId: 'i2' },
      { date: '2026-11-15', type: 'RECEIPT', number: 'RCT-2', memo: 'Receipt for INV-1', debit: 0, credit: 200, balance: 700, docId: 'r2' },
      { date: '2026-11-16', type: 'RECEIPT_REVERSAL', number: 'RCT-2', memo: 'Receipt RCT-2 reversed · bounced', debit: 200, credit: 0, balance: 900, docId: 'r2' },
    ],
    ageing: { current: 0, d1_30: 500, d31_60: 400, d61_90: 0, d90_plus: 0, total: 900 },
    openInvoices: [{ id: 'i1', number: 'INV-1', dueDate: '2026-11-04', open: 400 }],
  }],
};
const sheet = {
  account: { id: 'a1', name: 'CRDB Operations', currency: 'TZS' },
  opening: 1500, book: 3100, later: 1,
  items: [
    { id: 't1', txnDate: '2026-11-03', description: 'Receipt from Acme', reference: 'RCT-1', sourceType: 'RECEIPT', direction: 'IN', amount: 2000, signed: 2000 },
    { id: 't2', txnDate: '2026-11-09', description: 'Tyres Ltd payment', reference: 'PAY-1', sourceType: 'SUPPLIER_PAYMENT', direction: 'OUT', amount: 300, signed: -300 },
    { id: 't3', txnDate: '2026-11-28', description: 'Cheque 0045', sourceType: 'EXPENSE', direction: 'OUT', amount: 100, signed: -100 },
  ],
  history: [],
};
const pl = {
  kind: 'profit-and-loss', currency: 'TZS', unconverted: {}, skippedDocuments: 0,
  revenue: [{ label: 'Transport revenue', amount: 1000 }], direct: [{ label: 'Workshop & maintenance', amount: 300 }], overheads: [{ label: 'Administration & communications', amount: 200 }], otherIncome: [],
  totals: { revenue: 1000, direct: 300, grossProfit: 700, overheads: 200, otherIncome: 0, netProfit: 500 }, margins: { gross: 70, net: 50 },
  previous: { revenue: [], direct: [], overheads: [], otherIncome: [], totals: { revenue: 800, direct: 200, grossProfit: 600, overheads: 100, netProfit: 500 }, margins: {} },
};
const bs = {
  kind: 'balance-sheet', currency: 'TZS', unconverted: { USD: 80 }, skippedDocuments: 1, balanced: true,
  assets: { groups: [{ group: 'Cash and bank', items: [{ key: 'CASH:a1', label: 'CRDB Operations', amount: 5680 }], total: 5680 }], total: 5680 },
  liabilities: { groups: [{ group: 'Tax payable', items: [{ key: 'TAX_OUTPUT', label: 'Output VAT', amount: 180 }], total: 180 }], total: 180 },
  equity: { groups: [{ group: 'Equity', items: [{ key: 'OPENING_BALANCES', label: 'Opening balances', amount: 5000 }], total: 5000 }, { group: 'Retained earnings', items: [{ key: 'RETAINED', label: 'Profit to date', amount: 500 }], total: 500 }], total: 5500 },
  liabilitiesAndEquity: 5680,
};
const overview = {
  currency: 'TZS', unconverted: {}, skippedDocuments: 0,
  totals: { revenue: 24000000, direct: 12000000, grossProfit: 12000000, overheads: 4000000, otherIncome: 0, netProfit: 8000000 }, margins: { gross: 50, net: 33.3 },
  previous: { totals: { revenue: 20000000 } },
  cash: 9000000, receivables: 15000000, payables: 3000000, overdueAR: 8000000, overdueAP: 0, workingCapital: 21000000, currentRatio: 8, equity: 21000000,
  dso: 56, dpo: 17, burn: -500000, runwayMonths: null, cashFlow: { totalIn: 20000000, totalOut: 18000000, net: 2000000 },
  costMix: [{ label: 'Fuel', amount: 8000000 }], trend: [{ month: '2026-11', revenue: 24000000, costs: 16000000, netProfit: 8000000, cashIn: 20000000, cashOut: 18000000, cash: 9000000 }],
  topCustomers: [{ name: 'Acme Mining', amount: 14000000, share: 58.3 }], topSuppliers: [{ name: 'Tyres Ltd', amount: 2000000, share: 100 }],
  totalInvoiced: 28320000,
  quotationPipeline: { openValue: 9000000, unconverted: [], stages: [{ status: 'DRAFT', count: 1, amount: 2000000 }, { status: 'ACCEPTED', count: 2, amount: 7000000 }] },
};
const financeDash = {
  currency: 'TZS', from: '2026-12-01', to: '2026-12-12',
  kpis: { revenue: 0, operatingCost: 0, fuelCost: 0, otherCost: 0, contribution: 0, receivable: 0, payable: 0, cash: 0 },
  previous: {}, series: { granularity: 'DAY', points: [] }, costMix: [], trend: [], topTrucks: [], alerts: [], unbilled: { trips: 0 },
  losses: {
    fuel: { cases: 3, lost: 517000, underReview: 127000, beingRecovered: 300000, waived: 50000, writtenOff: 40000, recovered: 154000, recoveredBy: {}, outstanding: 200000, recoveredPct: 29.79 },
    fines: { company: { count: 1, amount: 30000 }, driver: { count: 2, amount: 105000, beingRecovered: 1, beingRecoveredAmount: 90000 } },
    unconverted: {},
  },
};
const PAYLOADS = {
  '/finance/dashboard': financeDash,
  '/finance/ledgers/customers': customers,
  '/finance/ledgers/customers/id%3Ac1': acme,
  '/finance/accounts': [{ id: 'a1', name: 'CRDB Operations', kind: 'BANK', currency: 'TZS', balance: 3100, unreconciled: 3 }],
  '/finance/bank-rec/a1': sheet,
  '/finance/statements/profit-and-loss': pl,
  '/finance/statements/balance-sheet': bs,
  '/finance/statements/cash-flow': {
    kind: 'cash-flow', currency: 'TZS', unconverted: {}, skippedDocuments: 0, from: '2026-01-01', opening: 5000, totalIn: 1680, totalOut: 1300, net: 380, closing: 5380,
    inflows: [{ label: 'Received from customers', amount: 1180 }, { label: 'Loans and interest', amount: 500 }],
    outflows: [{ label: 'Paid to suppliers', amount: 300 }, { label: 'Fixed assets bought or sold', amount: 1000 }],
    activities: [
      { key: 'OPERATING', inflows: [{ label: 'Received from customers', amount: 1180 }], outflows: [{ label: 'Paid to suppliers', amount: 300 }], totalIn: 1180, totalOut: 300, net: 880 },
      { key: 'INVESTING', inflows: [], outflows: [{ label: 'Fixed assets bought or sold', amount: 1000 }], totalIn: 0, totalOut: 1000, net: -1000 },
      { key: 'FINANCING', inflows: [{ label: 'Loans and interest', amount: 500 }], outflows: [], totalIn: 500, totalOut: 0, net: 500 },
    ],
    previous: { opening: 4000, totalIn: 1000, totalOut: 1000, closing: 5000 },
    trend: [{ month: '2026-11', in: 1680, out: 1300, closing: 5380 }],
  },
  '/finance/statements/trial-balance': {
    kind: 'trial-balance', currency: 'TZS', unconverted: {}, skippedDocuments: 0, debit: 6180, credit: 6180, balanced: true,
    rows: [
      { key: 'CASH:a1', label: 'CRDB Operations', type: 'ASSET', group: 'Cash and bank', debit: 5680, credit: 0 },
      { key: 'COST:FUEL', label: 'Fuel', type: 'EXPENSE', group: 'Direct trip costs', debit: 500, credit: 0 },
      { key: 'REVENUE', label: 'Transport revenue', type: 'INCOME', group: 'Revenue', debit: 0, credit: 6180 },
    ],
  },
  '/finance/overview': overview,
};
const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: { id: 'new1' } } })) }));
vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async (url) => ({ data: { data: PAYLOADS[url] ?? {} } })), post: (...a) => http.post(...a) },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'FINANCE_MANAGER', id: 'u1' } }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { CustomerLedger } = await import('./Ledgers.jsx');
const { default: BankReconciliation } = await import('./BankReconciliation.jsx');
const { default: FinancialStatements } = await import('./FinancialStatements.jsx');
const { default: BusinessOverview } = await import('./BusinessOverview.jsx');
const { NAV } = await import('../../components/layout/navConfig.js');
const { default: FinanceDashboard } = await import('./FinanceDashboard.jsx');

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }
const showRouted = (el, path) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={path.split('?')[0]} element={el} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></ThemeProvider>);
const show = (el, path = '/') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}>{el}</MemoryRouter></ThemeProvider>);
beforeEach(() => { http.post.mockClear(); toast.success.mockClear(); toast.error.mockClear(); });

describe('bank statement CSV', () => {
  it('splits quoted fields', () => {
    expect(splitCsvLine('12/11/2026,"Fee, monthly",-1500')).toEqual(['12/11/2026', 'Fee, monthly', '-1500']);
  });

  it('reads amount or debit / credit columns and dates in several forms', () => {
    const a = parseStatementCsv('Bank X statement\nDate,Description,Amount\n03/11/2026,Acme deposit,"2,000.00"\n2026-11-09,Tyres,(300.00)\n');
    expect(a.map((l) => l.amount)).toEqual([2000, -300]);
    expect(a[0].date.toISOString().slice(0, 10)).toBe('2026-11-03');
    const b = parseStatementCsv('Value Date;Narration;Debit;Credit\n10.11.2026;Charges;25,50;\n11.11.2026;Interest;;4,00\n');
    expect(b.map((l) => l.amount)).toEqual([-25.5, 4]);
    expect(() => parseStatementCsv('a,b\n1,2')).toThrow(/Date/);
  });

  it('matches by amount and nearest date, each movement once', () => {
    const lines = [{ date: new Date('2026-11-04'), amount: 2000 }, { date: new Date('2026-11-10'), amount: -300 }, { date: new Date('2026-11-12'), amount: -25 }];
    const { matched, unmatched } = matchStatement(lines, sheet.items);
    expect(matched.map((m) => m.item.id)).toEqual(['t1', 't2']);
    expect(unmatched).toEqual([lines[2]]);
  });
});

describe('customer ledger', () => {
  it('lists customers with balances by currency and opens a ledger with its running balance', async () => {
    show(<CustomerLedger />);
    expect(await screen.findByText('Acme Mining')).toBeInTheDocument();
    expect(screen.getByText('TZS 900 · USD 80')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Acme Mining'));
    const drawer = await screen.findByRole('presentation');
    expect(await within(drawer).findByText('Balance brought forward')).toBeInTheDocument();
    expect(within(drawer).getByText('Receipt reversed')).toBeInTheDocument();
    expect(within(drawer).getByText('Receipt RCT-2 reversed · bounced')).toBeInTheDocument();
    expect(within(drawer).getByText('Balance carried down')).toBeInTheDocument();
    expect(within(drawer).getAllByText('900.00').length).toBeGreaterThan(0);
  });

  it('downloads a customer ledger as a PDF', async () => {
    const { api } = await import('../../api/client.js');
    global.URL.createObjectURL = vi.fn(() => 'blob:x');
    global.URL.revokeObjectURL = vi.fn();
    show(<CustomerLedger />, '/finance/ledgers/customers?party=id%3Ac1');
    const drawer = await screen.findByRole('presentation');
    await within(drawer).findByText('Balance brought forward');
    fireEvent.click(within(drawer).getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/ledgers/customers/id%3Ac1', expect.objectContaining({ params: expect.objectContaining({ format: 'pdf' }), responseType: 'blob' })));
  });
});

describe('bank reconciliation', () => {
  it('finishes only when the ticked balance meets the statement', async () => {
    show(<BankReconciliation />, '/finance/bank-reconciliation?account=a1');
    expect(await screen.findByText('Receipt from Acme')).toBeInTheDocument();
    const finish = screen.getByRole('button', { name: 'Finish reconciliation' });
    expect(finish).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Statement closing balance'), { target: { value: '3200' } });
    expect(screen.getByTestId('rec-difference')).toHaveTextContent('1,700.00');
    fireEvent.click(screen.getByLabelText('Tick Receipt from Acme'));
    fireEvent.click(screen.getByLabelText('Tick Tyres Ltd payment'));
    expect(screen.getByTestId('rec-difference')).toHaveTextContent('0.00');
    expect(finish).toBeEnabled();
    fireEvent.click(finish);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/bank-rec/a1', expect.objectContaining({ statementBalance: 3200, ids: ['t1', 't2'] }), expect.anything()));
  });

  it('ticks movements from an imported statement and lists what the books do not have', async () => {
    show(<BankReconciliation />, '/finance/bank-reconciliation?account=a1');
    await screen.findByText('Receipt from Acme');
    const csv = new File(['Date,Description,Amount\n04/11/2026,Acme,2000\n12/11/2026,Monthly fee,-25\n'], 'stmt.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('Statement file'), { target: { files: [csv] } });
    expect(await screen.findByText('On the statement but not in the books')).toBeInTheDocument();
    expect(screen.getByText('Monthly fee')).toBeInTheDocument();
    expect(screen.getByLabelText('Tick Receipt from Acme')).toBeChecked();
    expect(toast.success).toHaveBeenCalledWith('1 of 2 statement lines matched and ticked; 1 not in the books');
  });
});

describe('financial statements', () => {
  it('switches to the posted G/L basis and uses it for PDF exports', async () => {
    const { api } = await import('../../api/client.js');
    show(<FinancialStatements />, '/finance/statements?kind=trial-balance&from=2026-11-01&to=2026-11-30');
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Data source' }));
    fireEvent.click(screen.getByRole('option', { name: 'Posted G/L entries' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/statements/trial-balance', expect.objectContaining({ params: expect.objectContaining({ source: 'gl', from: '2026-11-01', to: '2026-11-30' }) })));
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/statements/trial-balance', expect.objectContaining({ params: expect.objectContaining({ source: 'gl', format: 'pdf' }), responseType: 'blob' })));
  });
  it('shows profit and loss against the period before', async () => {
    show(<FinancialStatements />);
    expect(await screen.findByText('Gross profit')).toBeInTheDocument();
    expect(screen.getByText('Net profit')).toBeInTheDocument();
    expect(screen.getAllByText('500.00').length).toBeGreaterThan(0);
    expect(screen.getByText('70%')).toBeInTheDocument();
  });

  it('shows a balancing balance sheet and says what was left out', async () => {
    show(<FinancialStatements />, '/finance/statements?kind=balance-sheet');
    expect(await screen.findByText('Assets = liabilities + equity')).toBeInTheDocument();
    expect(screen.getByText('Profit to date')).toBeInTheDocument();
    expect(screen.getByText(/1 document in USD left out/)).toBeInTheDocument();
  });

  it('groups the cash flow by activity, with net cash for each', async () => {
    show(<FinancialStatements />, '/finance/statements?kind=cash-flow');
    expect(await screen.findByText('Operating activities')).toBeInTheDocument();
    expect(screen.getByText('880.00')).toBeInTheDocument();
    expect(screen.getAllByText('(1,000.00)').length).toBe(2); // investing: the line and its net
    expect(screen.getAllByText('TZS 5,380.00').length).toBe(2); // closing balance card and the last line
    fireEvent.click(screen.getByRole('button', { name: /Investing activities/ }));
    expect(screen.getByRole('button', { name: /Investing activities/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('lists the trial balance with Dr/Cr balances and finds an account', async () => {
    show(<FinancialStatements />, '/finance/statements?kind=trial-balance');
    expect(await screen.findByText('Balanced')).toBeInTheDocument();
    expect(screen.getAllByText('Cr').length).toBe(1);
    fireEvent.change(screen.getByLabelText('Search accounts'), { target: { value: 'fuel' } });
    expect(screen.queryByText('Transport revenue')).toBeNull();
    expect(screen.getByText('Fuel')).toBeInTheDocument();
  });

  it('downloads the statement as a PDF', async () => {
    const { api } = await import('../../api/client.js');
    global.URL.createObjectURL = vi.fn(() => 'blob:x');
    global.URL.revokeObjectURL = vi.fn();
    show(<FinancialStatements />);
    await screen.findByText('Gross profit');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(await screen.findByText('PDF report'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/statements/profit-and-loss', expect.objectContaining({ params: expect.objectContaining({ format: 'pdf' }), responseType: 'blob' })));
  });
});

describe('business overview', () => {
  it('gives profit, cash, working capital, collection days and the biggest customers', async () => {
    show(<BusinessOverview />);
    expect(await screen.findByText('Net profit')).toBeInTheDocument();
    expect(screen.getByText('33.3% margin')).toBeInTheDocument();
    expect(screen.getByText('56 days')).toBeInTheDocument();
    expect(screen.getByText('Cash growing')).toBeInTheDocument();
    expect(screen.getByText('Acme Mining')).toBeInTheDocument();
  });

  it('lists the accounting pages in the Finance menu', () => {
    const items = NAV.find((g) => g.group === 'Finance').children.find((s) => s.section === 'Accounting').items.map((i) => i.label);
    expect(items).toEqual(['Business Overview', 'Financial Statements', 'Budgets', 'Chart of Accounts', 'Manual Journals', 'G/L Entries', 'G/L Registers', 'Customer Ledger', 'Vendor Ledger', 'Job Ledger', 'Customer Quotations', 'Bank Reconciliation']);
  });

  it('shows invoiced and pipeline values and drills into accepted quotations', async () => {
    showRouted(<BusinessOverview />, '/finance/overview');
    expect(await screen.findByText('Total invoiced')).toBeInTheDocument();
    expect(screen.getByText('Open pipeline value')).toBeInTheDocument();
    expect(screen.getByText('28,320,000.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accepted' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/finance/customer-quotes?');
    expect(screen.getByTestId('where')).toHaveTextContent('status=ACCEPTED');
  });

  it('requests the selected period as a printable PDF', async () => {
    const { api } = await import('../../api/client.js');
    show(<BusinessOverview />);
    await screen.findByText('Total invoiced');
    fireEvent.click(screen.getByRole('button', { name: 'Print Business Overview' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/finance/overview', expect.objectContaining({
      params: expect.objectContaining({ from: expect.any(String), to: expect.any(String), format: 'pdf' }), responseType: 'blob',
    })));
  });
});

describe('links between the accounting pages', () => {
  it('opens a ledger at a customer named in the link, with each document linked to Receivables', async () => {
    show(<CustomerLedger />, '/finance/ledgers/customers?name=acme%20mining');
    const drawer = await screen.findByRole('presentation');
    expect(await within(drawer).findByText('Balance brought forward')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: 'INV-2' })).toHaveAttribute('href', '/finance/receivables?q=INV-2');
    expect(within(drawer).getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/finance/receivables?q=INV-1');
  });

  it('links balance sheet accounts to their reconciliation and revenue to the customer ledger', async () => {
    show(<FinancialStatements />, '/finance/statements?kind=balance-sheet');
    expect(await screen.findByRole('link', { name: 'CRDB Operations' })).toHaveAttribute('href', '/finance/bank-reconciliation?account=a1');
    expect(screen.queryByRole('link', { name: 'Output VAT' })).toBeNull();
  });

  it('opens the ledger from the overview figures and biggest customers', async () => {
    showRouted(<BusinessOverview />, '/finance/overview');
    fireEvent.click(await screen.findByRole('link', { name: 'Open Customers owe' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/finance/ledgers/customers');
  });

  it('opens a customer ledger from a top customer', async () => {
    showRouted(<BusinessOverview />, '/finance/overview');
    fireEvent.click(await screen.findByRole('link', { name: 'Open Acme Mining' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/finance/ledgers/customers?name=Acme%20Mining');
  });
});

describe('finance dashboard losses', () => {
  it('shows fuel lost against recovered, and company and drivers\' fines', async () => {
    show(<FinanceDashboard />, '/finance');
    expect(await screen.findByText('Fuel loss & recovery', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('TZS 517,000')).toBeInTheDocument();
    expect(screen.getByText('TZS 154,000')).toBeInTheDocument();
    expect(screen.getByText("29.79% of the period's loss recovered")).toBeInTheDocument();
    expect(screen.getByText('Paid by the company (1)')).toBeInTheDocument();
    expect(screen.getByText("Being recovered from drivers' pay (1)")).toBeInTheDocument();
  }, 15000);
});

describe('finance dashboard cards', () => {
  it('shows headline figures while the detailed panels are waiting', async () => {
    const { api } = await import('../../api/client.js');
    const { clearApiCache } = await import('../../api/useApiData.js');
    clearApiCache();
    const { previous: _previous, ...summary } = financeDash;
    const originalGet = api.get.getMockImplementation();
    let finishDetails;
    const pendingDetails = new Promise((resolve) => { finishDetails = resolve; });
    api.get.mockImplementation((url, options) => {
      if (url === '/finance/dashboard' && options.params.view === 'summary') {
        return Promise.resolve({ data: { data: { ...summary, kpis: { ...summary.kpis, revenue: 6500 } } } });
      }
      if (url === '/finance/dashboard' && options.params.view === 'web') return pendingDetails;
      return originalGet(url, options);
    });
    try {
      show(<FinanceDashboard />, '/finance');
      expect(await screen.findByText('6,500')).toBeInTheDocument();
      expect(screen.getByText('Loading dashboard details…')).toBeInTheDocument();
      expect(screen.queryByText('Most Profitable Trucks')).not.toBeInTheDocument();
      finishDetails({ data: { data: financeDash } });
      expect(await screen.findByText('Most Profitable Trucks')).toBeInTheDocument();
    } finally {
      api.get.mockImplementation(originalGet);
      clearApiCache();
    }
  });

  it('opens the page behind a figure, and offers the currency on the page', async () => {
    showRouted(<FinanceDashboard />, '/finance');
    expect(await screen.findByLabelText('Currency', {}, { timeout: 5000 })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('link', { name: /Open Fuel Cost/ }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/fuel?tab=costs');
  }, 15000);
});
