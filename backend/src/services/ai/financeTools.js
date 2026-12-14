/*
 * Finance report tools for the AI assistant. Each runs the controller its
 * page uses, as the asking user, after the same module and role checks as the
 * page's route. Results keep only the fields a question needs: no bank account
 * names or numbers, no payroll per person, no individual payment-request payees.
 */
import ApiError from '../../utils/ApiError.js';
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { financeRoles } from '../finance/guards.js';
import { COSTING_VIEW_ROLES, FINANCE_VIEW_ROLES } from '../finance/constants.js';
import * as stm from '../../controllers/finance/statementsController.js';
import * as ar from '../../controllers/finance/receivablesController.js';
import * as ap from '../../controllers/finance/payablesController.js';
import * as reports from '../../controllers/finance/reportsController.js';
import * as cashfc from '../../controllers/finance/cashForecastController.js';
import * as payreq from '../../controllers/paymentRequestsController.js';
import * as budgets from '../../controllers/finance/budgetsController.js';
import { NONE_SCHEMA, PERIOD_SCHEMA, callHandler, period, pick, skippedCaveat, top, unconvertedCaveat } from './toolKit.js';

const FINANCE_VIEW = [requireSubscribedModule('finance'), financeRoles(FINANCE_VIEW_ROLES)];
const FINANCE_COSTING = [requireSubscribedModule('finance'), financeRoles(COSTING_VIEW_ROLES)];

/** Each tool: guards (route middleware it must pass), schema, and run(req, input) giving data, period, caveats. */
export const FINANCE_TOOLS = {
  business_overview: {
    description: 'Whole-business summary for a period from the journal: revenue, direct costs, gross profit, overheads, net profit and margins against the previous period of the same length; cash, receivables, payables, overdue amounts, working capital, DSO/DPO, burn and runway; monthly trend; cost mix; top customers and suppliers.',
    guards: FINANCE_VIEW, schema: PERIOD_SCHEMA, page: 'Finance overview', link: '/finance/overview',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(stm.businessOverview, req, { query: { from, to } })).data;
      return {
        period: `${from} to ${to}`,
        data: { currency: d.currency, ...pick(d, ['from', 'to', 'totals', 'margins', 'previous', 'costMix', 'cash', 'receivables', 'payables', 'overdueAR', 'overdueAP', 'workingCapital', 'currentRatio', 'equity', 'dso', 'dpo', 'burn', 'runwayMonths', 'cashFlow', 'trend', 'topCustomers', 'topSuppliers']) },
        caveats: [...unconvertedCaveat(d.unconverted, 'Overview'), ...skippedCaveat(d.skippedDocuments)],
      };
    },
  },
  profit_and_loss: {
    description: 'Profit and loss for a period by line (revenue, direct trip costs, overheads, other income) with totals, margins, the previous period of the same length, and the monthly trend.',
    guards: FINANCE_VIEW, schema: PERIOD_SCHEMA, page: 'Financial statements · Profit and loss', link: '/finance/statements',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(stm.statement, req, { query: { from, to }, params: { kind: 'profit-and-loss' } })).data;
      return {
        period: `${from} to ${to}`,
        data: { currency: d.currency, ...pick(d, ['from', 'to', 'revenue', 'direct', 'overheads', 'otherIncome', 'totals', 'margins', 'previous', 'trend']) },
        caveats: [...unconvertedCaveat(d.unconverted, 'Profit and loss'), ...skippedCaveat(d.skippedDocuments)],
      };
    },
  },
  receivables: {
    description: 'Money customers owe now: ageing buckets (current, 1-30, 31-60, 61-90, 90+ days), totals, collections and invoicing this and last month, a 6-month trend, and the customers with the most outstanding and overdue.',
    guards: FINANCE_VIEW, schema: NONE_SCHEMA, page: 'Receivables', link: '/finance/receivables',
    async run(req) {
      const d = (await callHandler(ar.customerSummary, req)).data;
      return {
        period: 'as of today',
        data: { currency: d.currency, ageing: d.ageing, totals: d.totals, trend: d.trend, customers: top(d.rows, 15, 'outstanding').map((r) => pick(r, ['customer', 'invoices', 'invoiced', 'paid', 'outstanding', 'overdue', 'avgDaysToPay'])), customerCount: (d.rows || []).length },
        caveats: unconvertedCaveat(d.ageing?.unconverted, 'Receivables'),
      };
    },
  },
  payables: {
    description: 'Money owed to suppliers now: ageing buckets, totals (open, overdue, due in the next 7 days, bills waiting for approval), payments this and last month, a 6-month trend, and the suppliers with the most outstanding.',
    guards: FINANCE_VIEW, schema: NONE_SCHEMA, page: 'Payables', link: '/finance/payables',
    async run(req) {
      const d = (await callHandler(ap.supplierSummary, req)).data;
      return {
        period: 'as of today',
        data: { currency: d.currency, ageing: d.ageing, totals: d.totals, trend: d.trend, suppliers: top(d.rows, 15, 'outstanding').map((r) => pick(r, ['supplier', 'bills', 'billed', 'paid', 'outstanding', 'overdue', 'pending'])), supplierCount: (d.rows || []).length },
        caveats: unconvertedCaveat(d.ageing?.unconverted, 'Payables'),
      };
    },
  },
  upcoming_obligations: {
    description: 'Obligations coming up in the next 120 days: renewals (licences, insurance, permits) with estimated cost by month, committed payment requests, and unpaid payroll (net pay and statutory amounts in total per month).',
    guards: FINANCE_VIEW, schema: NONE_SCHEMA, page: 'Payment requests · Forecast', link: '/finance/payment-requests',
    async run(req) {
      const d = (await callHandler(payreq.forecast, req, { query: { days: '120' } })).data;
      return {
        period: `next ${d.days} days`,
        data: {
          months: d.months,
          renewals: (d.rows || []).slice(0, 25).map((r) => ({ ...pick(r, ['owner', 'ownerType', 'typeCode', 'expiryDate', 'expired', 'month', 'currency', 'estimate', 'basis']), paymentRequests: (r.requests || []).length })),
          renewalCount: (d.rows || []).length,
          payroll: (d.payroll || []).map((p) => pick(p, ['month', 'netPay', 'statutory', 'total'])),
          committed: (d.committed || []).slice(0, 25).map((c) => pick(c, ['month', 'currency', 'amount', 'total', 'requests', 'count'])),
        },
        caveats: (d.months || []).some((m) => m.unpriced > 0) ? ['Some renewals have no price yet and are not in the monthly estimates'] : [],
      };
    },
  },
  cash_forecast: {
    description: '13-week rolling cash forecast: opening cash, money in and out per week (expected and downside), closing cash, the first week cash goes below zero, the largest items, data exceptions and the assumptions used.',
    guards: FINANCE_VIEW, schema: NONE_SCHEMA, page: 'Cash forecast', link: '/finance/cash-forecast',
    async run(req) {
      const d = (await callHandler(cashfc.getCashForecast, req)).data;
      const privateLabel = (l) => (['PAYMENT_REQUEST', 'PAYROLL', 'MANUAL'].includes(l.source) ? l.category : l.label);
      return {
        period: '13 weeks from this week',
        data: {
          currency: d.currency, opening: { total: d.opening?.total, unreconciled: d.opening?.unreconciled }, weeks: d.weeks, totals: d.totals, closing: d.closing, firstShortfall: d.firstShortfall,
          largestItems: top(d.lines, 15, 'converted').map((l) => ({ source: l.source, direction: l.direction, label: privateLabel(l), date: l.date, amount: l.converted ?? l.amount, certainty: l.certainty, week: l.week })),
          assumptions: d.assumptions,
        },
        caveats: (d.exceptions || []).map((e) => e.message),
      };
    },
  },
  route_profitability: {
    description: 'Route profitability for a period: per route trips, revenue, fuel and other cost, contribution, margin, revenue and cost per km and per trip, litres per 100 km, against plan; totals against the previous period of the same length; monthly trend.',
    guards: FINANCE_COSTING, schema: PERIOD_SCHEMA, page: 'Route profitability', link: '/finance/routes',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(reports.routeProfitability, req, { query: { from, to } })).data;
      return {
        period: `${from} to ${to}`,
        data: { currency: d.currency, totals: d.totals, previous: d.previous, trend: d.trend, routes: top(d.rows, 20, 'revenue').map((r) => pick(r, ['label', 'trips', 'deliveredTrips', 'revenue', 'fuelCost', 'otherCost', 'totalCost', 'contribution', 'marginPct', 'distanceKm', 'avgRevenuePerTrip', 'avgCostPerTrip', 'revenuePerKm', 'costPerKm', 'litresPer100Km', 'plannedCost', 'plannedContribution', 'isAdHoc'])), routeCount: (d.rows || []).length },
        caveats: [],
      };
    },
  },
  truck_profitability: {
    description: 'Truck profitability for a period: per truck revenue, cost by group (fuel, driver, border, loading, workshop, ...), contribution, margin, trips, km, cost per km, litres per 100 km, maintenance; fleet totals against the previous period.',
    guards: FINANCE_COSTING, schema: PERIOD_SCHEMA, page: 'Truck profitability', link: '/finance/trucks',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(reports.truckProfitability, req, { query: { from, to } })).data;
      return {
        period: `${from} to ${to}`,
        data: { currency: d.currency, totals: d.totals, previous: d.previous, unassigned: d.unassigned, trucks: top(d.rows, 20, 'revenue').map((r) => pick(r, ['registrationNumber', 'make', 'model', 'revenue', 'costs', 'totalCost', 'contribution', 'marginPct', 'completedTrips', 'distanceKm', 'costPerKm', 'revenuePerKm', 'litresPer100Km', 'maintenanceCost', 'plannedContribution'])), truckCount: (d.rows || []).length },
        caveats: [],
      };
    },
  },
  budget_vs_actual: {
    description: 'Budget against actual for a year: the approved budget (or the latest version when none is approved) by account with budget, budget to date, actual to date, commitments, year-end forecast and variances, and totals for income, costs and net.',
    guards: FINANCE_VIEW,
    schema: { type: 'object', additionalProperties: false, required: ['year'], properties: { year: { type: 'integer', description: 'Budget year, e.g. 2026' } } },
    page: 'Budgets', link: '/finance/budgets',
    async run(req, input) {
      const year = Number(input?.year);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) throw ApiError.badRequest('year must be a year');
      const list = (await callHandler(budgets.listBudgets, req, { query: { year: String(year) } })).data.budgets || [];
      const chosen = list.find((b) => b.status === 'APPROVED') || [...list].sort((a, b) => b.version - a.version)[0];
      if (!chosen) return { period: String(year), data: { year, budget: null }, caveats: [`There is no budget for ${year}`] };
      const d = (await callHandler(budgets.getBudget, req, { params: { id: chosen.id } })).data;
      const r = d.report;
      return {
        period: String(year), link: `/finance/budgets?year=${year}`,
        data: {
          budget: { name: d.budget.name, version: d.budget.version, status: d.budget.status, assumptions: d.budget.assumptions },
          currency: r.currency, monthsElapsed: r.elapsed, totals: r.totals,
          accounts: r.rows.map((x) => pick(x, ['label', 'type', 'budget', 'budgetToDate', 'actualToDate', 'committed', 'forecast', 'toDateVariance', 'toDateFavourable', 'variance', 'favourable', 'usedPct'])),
        },
        caveats: [
          ...(chosen.status === 'APPROVED' ? [] : [`No approved ${year} budget: this is version ${chosen.version} (${chosen.status.toLowerCase()})`]),
          ...unconvertedCaveat(r.unconverted?.books, 'Actuals'), ...unconvertedCaveat(r.unconverted?.commitments, 'Commitments'),
        ],
      };
    },
  },
};
