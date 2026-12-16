/*
 * Treasury tools for the AI assistant: the dashboard, the payment queue,
 * payments under way, cash and liquidity, the 13-week forecast, borrowing and
 * guarantees, transfers and intercompany balances, and the period report.
 * Each passes the Treasury module and the Treasury viewer roles, then reads
 * through the Treasury services as the asking user, so company scope
 * applies (the companies Treasury runs that the user can reach).
 *
 * Nothing writes. Left out: bank account numbers (accounts are named only),
 * and the names of staff paid through Treasury (advances, loans, trip claims,
 * allowances, petty cash custodians, salaries): those lines say only what
 * kind of payment they are. Suppliers, lenders, banks and authorities are named.
 */
import ApiError from '../../utils/ApiError.js';
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { canViewTreasury } from '../treasury/access.js';
import * as treasury from '../treasury/treasury.service.js';
import * as liquidity from '../treasury/liquidity.service.js';
import * as transfers from '../treasury/transfers.service.js';
import * as financing from '../treasury/financing.service.js';
import * as reports from '../treasury/reports.service.js';
import { NONE_SCHEMA, PERIOD_SCHEMA, day, num, period, pick, top } from './toolKit.js';

const viewer = (req, _res, next) => next(canViewTreasury(req.user) ? undefined : ApiError.forbidden('Treasury only'));
const GUARDS = [requireSubscribedModule('treasury'), viewer];
const acting = (req) => ({ actingCompanyId: req.actingCompanyId || null });

// Payments to staff: the payee is a person, so the assistant is told only the kind of payment.
const STAFF_SOURCES = new Set(['SALARY_ADVANCE', 'STAFF_LOAN', 'TRIP_EXPENSE', 'DRIVER_EARNING', 'PETTY_CASH_TOPUP', 'PAYROLL_NET_PAY']);
export const payeeFor = (sourceType, name) => (STAFF_SOURCES.has(sourceType) ? (sourceType === 'PAYROLL_NET_PAY' ? 'Employees (salaries)' : 'A staff member') : name || null);
const KIND = {
  PAYMENT_REQUEST: 'Payment request', SUPPLIER_BILL: 'Supplier bill', PAYROLL_NET_PAY: 'Net salaries', PAYROLL_STATUTORY: 'Statutory payment',
  SALARY_ADVANCE: 'Salary advance', STAFF_LOAN: 'Staff loan', TRIP_EXPENSE: 'Trip expense', DRIVER_EARNING: 'Driver allowance',
  FINANCE_EXPENSE: 'Expense', PETTY_CASH_TOPUP: 'Petty cash top-up', FACILITY_REPAYMENT: 'Loan repayment',
};
const STATUS = { DRAFT: 'prepared', PENDING_APPROVAL: 'awaiting release', APPROVED: 'released', SUBMITTED: 'at the bank', COMPLETED: 'paid', CANCELLED: 'cancelled' };
const byKey = (rows, keyOf) => {
  const out = {};
  for (const r of rows) {
    const k = `${keyOf(r)}|${r.currency}`;
    out[k] = out[k] || { group: keyOf(r), currency: r.currency, count: 0, amount: 0 };
    out[k].count += 1;
    out[k].amount = num(out[k].amount + Number(r.outstanding || 0));
  }
  return Object.values(out).sort((a, b) => b.amount - a.amount);
};
const accountOf = (a) => ({ ...pick(a, ['name', 'company', 'kind', 'currency', 'balance', 'minimum', 'restricted', 'committed', 'available']), bank: a.bankName || null });

export const TREASURY_TOOLS = {
  treasury_overview: {
    description: 'The Treasury dashboard now, by currency: cash at bank and on hand, available (after what is committed and held back) and committed; money in and out this month against the same days of last month, net cash flow and the daily running totals; what Treasury paid this month by department; counts and amounts awaiting Treasury, overdue, urgent, awaiting release, scheduled, processing and paid today; customer invoices expected in 30 days; transfers waiting for release and bank lines not reconciled.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Treasury dashboard', link: '/treasury',
    async run(req) {
      const d = await treasury.dashboard(req.user, acting(req));
      if (!d.enabled) return { period: 'now', data: { enabled: false }, caveats: ['Treasury is not switched on for the user\'s companies: Finance pays directly.'] };
      const flows = Object.fromEntries(Object.entries(d.overview?.byCurrency || {}).map(([c, o]) => [c, {
        ...pick(o, ['cashAtBank', 'cashAtBankChange', 'cashOnHand', 'cashOnHandChange', 'inflows', 'inflowsChange', 'outflows', 'outflowsChange', 'net', 'paidByDepartment']),
        // The running totals, thinned to about one point in three days.
        trend: (o.trend || []).filter((_, i, a) => i % 3 === 0 || i === a.length - 1),
      }]));
      return {
        period: 'now; flows are month to date',
        data: {
          companies: d.companies.map((c) => c.name), cash: d.cash, available: d.available, committed: d.committed, flows,
          ...pick(d, ['awaitingTreasury', 'overdue', 'urgent', 'awaitingRelease', 'scheduled', 'processing', 'paidToday', 'expectedCollections']),
          pending: d.overview?.pending || null,
        },
        caveats: ['Changes (%) compare with the same days of last month; cash changes compare with the start of this month. Moves between a company\'s own accounts are left out of money in and out.'],
      };
    },
  },

  treasury_queue: {
    description: 'What is waiting in the Treasury payment queue (approved on its own chain and verified by Finance, still owed): totals by kind of payment and by department, overdue and urgent, how many are already in a prepared payment, and the largest and the most overdue items (number, kind, department, payee, due date, outstanding, status). Staff payees are not named.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Treasury payment queue', link: '/treasury/queue',
    async run(req) {
      const { rows } = await treasury.queue(req.user, acting(req));
      const item = (r) => ({
        number: r.number, kind: KIND[r.sourceType] || r.sourceType, department: r.department || null, payee: payeeFor(r.sourceType, r.beneficiary), company: r.company,
        dueDate: day(r.dueDate) || null, overdue: !!r.overdue, outstanding: num(r.outstanding), currency: r.currency, priority: r.priority, status: r.status, inPayment: r.instruction?.number || null,
      });
      const waiting = rows.filter((r) => !r.instruction);
      return {
        period: 'now',
        data: {
          count: rows.length, waitingCount: waiting.length, inPaymentCount: rows.length - waiting.length,
          overdueCount: rows.filter((r) => r.overdue).length, urgentCount: rows.filter((r) => r.priority !== 'NORMAL').length,
          byKind: byKey(rows, (r) => KIND[r.sourceType] || r.sourceType), byDepartment: byKey(rows, (r) => r.department || 'GENERAL'),
          largest: top(rows, 10, 'outstanding').map(item),
          mostOverdue: rows.filter((r) => r.overdue && r.dueDate).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)).slice(0, 10).map(item),
        },
        caveats: rows.length > 500 ? ['A very long queue: only totals and the top items are shown.'] : [],
      };
    },
  },

  treasury_payments: {
    description: 'Treasury payments being prepared or under way: prepared (draft), awaiting release (with how many release steps are done), released, and at the bank; each with number, status, total, currency, pay-on date, priority and number of lines; with totals by status.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Treasury payments', link: '/treasury/payments',
    async run(req) {
      const rows = await treasury.list(req.user, { ...acting(req), status: 'DRAFT,PENDING_APPROVAL,APPROVED,SUBMITTED' });
      const totals = {};
      for (const b of rows) {
        const k = `${STATUS[b.status]}|${b.currency}`;
        totals[k] = totals[k] || { status: STATUS[b.status], currency: b.currency, count: 0, amount: 0 };
        totals[k].count += 1; totals[k].amount = num(totals[k].amount + b.total);
      }
      return {
        period: 'now',
        data: {
          totals: Object.values(totals),
          payments: rows.slice(0, 40).map((b) => ({ number: b.number, company: b.company, status: STATUS[b.status] || b.status, total: num(b.total), currency: b.currency, payOn: day(b.payOn) || null, priority: b.priority, lines: b.count, releaseSteps: `${b.release.done} of ${b.release.total}` })),
        },
        caveats: rows.length > 40 ? [`${rows.length} payments are under way; the 40 most recently changed are listed.`] : [],
      };
    },
  },

  treasury_liquidity: {
    description: 'Cash and liquidity now: each bank, cash and mobile money account (name, bank, company, currency) with its balance, the minimum kept in it, restricted cash (liens, escrow, guarantee margins), what is committed and what is available; totals by currency with borrowing headroom and total liquidity; and the current liquidity alerts (accounts below minimum, overdrawn or over-committed, repayments due or overdue, facilities near limit or maturity, guarantees expiring).',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Cash & liquidity', link: '/treasury/liquidity',
    async run(req) {
      const [p, alerts] = await Promise.all([liquidity.position(req.user, acting(req)), liquidity.alerts(req.user, acting(req))]);
      return {
        period: 'now',
        data: {
          totals: p.totals, accounts: (p.accounts || []).map(accountOf),
          restrictions: (p.restrictions || []).map((r) => ({ ...pick(r, ['kind', 'reason', 'amount', 'currency', 'account', 'active']), until: day(r.endDate) || 'until released' })),
          alerts: alerts.map((a) => pick(a, ['severity', 'title', 'message', 'company'])),
        },
        caveats: [],
      };
    },
  },

  treasury_forecast: {
    description: 'The 13-week cash forecast Treasury uses: Finance\'s forecast (customer invoices, supplier bills, payment requests, purchase orders, payroll) plus what only Treasury knows (other departments\' payments in its queue, loan instalments, recurring payments not yet raised). Weekly money in, money out and closing cash in the expected and the customers-pay-late scenarios; the cash that must stay in the accounts (minimums and restricted); the first week below it; borrowing headroom; and the Treasury-only lines.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Cash & liquidity · Forecast', link: '/treasury/liquidity?tab=forecast',
    async run(req) {
      const f = await liquidity.forecast(req.user, acting(req));
      if (!f) return { period: 'next 13 weeks', data: { enabled: false }, caveats: ['Treasury is not switched on for the user\'s companies.'] };
      const ours = (f.lines || []).filter((l) => ['TREASURY_QUEUE', 'FACILITY', 'RECURRING'].includes(l.source));
      return {
        period: 'next 13 weeks',
        data: {
          currency: f.currency, opening: f.opening?.total, floor: f.floor, headroom: f.headroom, belowFloor: f.belowFloor, firstShortfall: f.firstShortfall, closing: f.closing, totals: f.totals,
          weeks: (f.weeks || []).map((w) => pick(w, ['week', 'from', 'inExpected', 'outTotal', 'closingExpected', 'closingDownside'])),
          treasuryLines: ours.slice(0, 25).map((l) => ({ kind: KIND[l.category] || (l.source === 'FACILITY' ? 'Loan repayment' : l.source === 'RECURRING' ? 'Recurring payment' : l.category), ref: l.ref, date: l.date, amount: num(l.amount), currency: l.currency, payee: STAFF_SOURCES.has(l.category) ? payeeFor(l.category) : l.label })),
        },
        caveats: [...(f.exceptions || []).map((x) => x.message), ...(f.floor == null ? ['An exchange rate is missing, so the cash that must stay could not be counted.'] : [])],
      };
    },
  },

  treasury_financing: {
    description: 'Borrowing and bank guarantees: each facility (term loan, revolving, asset finance, overdraft) with lender, limit, drawn, headroom, % used, interest rate, interest paid, next instalment, overdue instalments and maturity; and each active guarantee or bond (reference, kind, issuing bank, beneficiary, amount, expiry, days to expiry, cash margin, facility it uses).',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Treasury financing', link: '/treasury/financing',
    async run(req) {
      const ids = (await treasury.treasuryCompanies(req.user, req.actingCompanyId || null)).map((c) => c.id);
      const [facilities, guarantees] = await Promise.all([financing.listFacilities(req.user, ids), financing.listGuarantees(req.user, ids)]);
      return {
        period: 'now',
        data: {
          facilities: facilities.map((f) => ({
            ...pick(f, ['name', 'lender', 'kind', 'company', 'currency', 'status', 'limit', 'drawn', 'headroom', 'utilisation', 'interestRate', 'interestPaid', 'feesPaid', 'guarantees']),
            maturity: day(f.maturityDate) || null, next: f.next ? { dueDate: day(f.next.dueDate), amount: f.next.amount } : null, overdue: f.overdue,
          })),
          guarantees: guarantees.filter((g) => g.status === 'ACTIVE').map((g) => ({ ...pick(g, ['reference', 'kind', 'issuingBank', 'beneficiary', 'purpose', 'amount', 'currency', 'marginAmount', 'facility', 'company', 'daysToExpiry', 'pastExpiry']), expiry: day(g.expiryDate) })),
        },
        caveats: [],
      };
    },
  },

  treasury_transfers: {
    description: 'Transfers between the group\'s own accounts: those awaiting release, released or completed recently (number, internal or intercompany, from and to account and company, amount, date, status, purpose), and what each group company owes or is owed by the others from completed intercompany transfers.',
    guards: GUARDS, schema: NONE_SCHEMA, page: 'Treasury transfers', link: '/treasury/transfers',
    async run(req) {
      const [rows, balances] = await Promise.all([transfers.list(req.user, acting(req)), transfers.intercompanyBalances(req.user, acting(req))]);
      return {
        period: 'now; the 30 most recent transfers',
        data: {
          transfers: rows.slice(0, 30).map((t) => ({
            number: t.number, kind: t.kind, status: STATUS[t.status] || t.status, purpose: t.purpose, date: day(t.valueDate),
            from: `${t.from.account} · ${t.from.company}`, to: `${t.to.account} · ${t.to.company}`, amount: num(t.amount), currency: t.currency,
            ...(t.toCurrency !== t.currency ? { received: num(t.toAmount), receivedCurrency: t.toCurrency } : {}),
          })),
          intercompany: balances.map((b) => ({ company: b.company, with: b.counterparty, currency: b.currency, sent: b.sent, received: b.received, owedToCompany: b.net })),
        },
        caveats: [],
      };
    },
  },

  treasury_report: {
    description: 'Treasury report for a period: what was paid by currency, by kind of payment, by department and by paying account; payments the bank refused (with reasons); how long payments took to be released and then paid, and releases made by an emergency approver; transfers; loan drawdowns, principal repaid, interest and fees; and each account\'s opening, money in, money out and closing.',
    guards: GUARDS, schema: PERIOD_SCHEMA, page: 'Treasury reports', link: '/treasury/reports',
    async run(req, input) {
      const { from, to } = period(input);
      const r = await reports.report(req.user, { ...acting(req), from, to });
      const p = r.payments || {};
      return {
        period: `${from} to ${to}`,
        data: {
          count: p.count || 0, totals: p.totals || [],
          byKind: (p.bySource || []).map((x) => ({ kind: KIND[x.key] || x.key, currency: x.currency, count: x.count, amount: x.amount })),
          byDepartment: (p.byDepartment || []).map((x) => pick(x, ['key', 'currency', 'count', 'amount'])),
          byAccount: (p.byAccount || []).map((x) => pick(x, ['account', 'currency', 'count', 'amount'])),
          refused: (p.failed || []).slice(0, 15).map((f) => ({ payment: f.number, source: f.sourceNumber, amount: f.amount, currency: f.currency, reason: f.reason, date: day(f.at) })),
          turnaround: r.turnaround, transfers: r.transfers, borrowing: r.borrowing,
          cash: (r.cash || []).map((a) => pick(a, ['name', 'company', 'currency', 'opening', 'in', 'out', 'closing'])),
        },
        caveats: ['Turnaround is in hours, for payments completed in the period.'],
      };
    },
  },
};
