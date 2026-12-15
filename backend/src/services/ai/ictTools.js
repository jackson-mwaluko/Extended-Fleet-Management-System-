/*
 * ICT Operations tools for the AI assistant: the ICT dashboard (issues, SLA,
 * assets, licences), the asset register, subscription renewals and ICT spend
 * against budget. Each passes the ICT module and the executive check (run as
 * the page's GET route), then runs the page's controller as the asking user,
 * so its company scoping and role checks apply.
 * Nothing writes. Staff are not named: who raised an issue and who holds an
 * asset are left out; assets, issue numbers and subscriptions are named.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { executiveModuleAccess } from '../../middleware/executiveAccess.js';
import * as dashboard from '../../controllers/dashboardController.js';
import * as assets from '../../controllers/assetController.js';
import * as ictFinance from '../../controllers/ictFinanceController.js';
import { asGet, callHandler, day, num, pick } from './toolKit.js';

const guards = (baseUrl, path = '/') => [requireSubscribedModule('ict'), asGet(executiveModuleAccess('ict'), { path, baseUrl })];
const dateRe = /^\d{4}-\d{2}-\d{2}$/;

export const ICT_TOOLS = {
  ict_overview: {
    description: 'The ICT dashboard for the last 7, 30 or 90 days: open and in-progress issues, issues raised and resolved (with change against the previous period), SLA breaches, total and assigned assets, active users, licences, seats and licences expiring soon; the daily trend; issues by category; assets by status; and the latest issues (number, subject, priority, status).',
    guards: guards('/api/dashboard', '/ict'),
    schema: { type: 'object', additionalProperties: false, required: ['days'], properties: { days: { type: 'integer', enum: [7, 30, 90], description: 'Window in days; 30 when not asked' } } },
    page: 'ICT dashboard', link: '/ict',
    async run(req, input) {
      const days = [7, 30, 90].includes(Number(input?.days)) ? Number(input.days) : 30;
      const d = (await callHandler(dashboard.ictDashboard, req, { query: { days: String(days) } })).data || {};
      return {
        period: `last ${days} days`,
        data: {
          cards: d.cards || {}, trend: d.trend || [], byCategory: d.byCategory || [], assetStatus: d.assetStatus || [],
          recentIssues: (d.recent || []).slice(0, 10).map((x) => ({ ...pick(x, ['number', 'subject', 'priority', 'status']), raised: day(x.createdAt) })),
        },
        caveats: [],
      };
    },
  },

  ict_assets: {
    description: 'The ICT asset register: counts by status, and up to 100 assets (newest first) with name, asset code, type, status, category, company, make and model, warranty end and whether it is assigned to someone. Filter by type (e.g. LAPTOP, PHONE, ROUTER), status (e.g. IN_STOCK, ASSIGNED, IN_REPAIR, RETIRED) or a search on name, code, serial, model or make.',
    guards: guards('/api/assets'),
    schema: {
      type: 'object', additionalProperties: false, required: ['type', 'status', 'search'],
      properties: {
        type: { type: 'string', description: 'Asset type, or several separated by commas, or "" for all' },
        status: { type: 'string', description: 'Asset status, or "" for all' },
        search: { type: 'string', description: 'Text to look for, or ""' },
      },
    },
    page: 'Assets', link: '/assets',
    async run(req, input) {
      const query = { page: '1', limit: '100' };
      for (const k of ['type', 'status', 'search']) if (input?.[k]) query[k] = String(input[k]).slice(0, 80);
      const out = await callHandler(assets.listAssets, req, { query });
      const rows = (out.data || []).map((a) => ({
        ...pick(a, ['name', 'assetCode', 'type', 'status', 'manufacturer', 'model', 'site']),
        category: a.category?.name || null, company: a.company?.shortName || a.company?.name || null,
        warrantyEnd: day(a.warrantyExpiry || a.warrantyEnd), purchased: day(a.purchaseDate), cost: num(a.purchaseCost ?? a.cost),
        assigned: Array.isArray(a.assignments) ? a.assignments.length > 0 : a.status === 'ASSIGNED',
      }));
      const total = out.meta?.total ?? rows.length;
      return {
        period: 'current',
        data: { total, byStatus: out.meta?.byStatus || null, assets: rows },
        caveats: [
          ...(total > rows.length ? [`Showing ${rows.length} of ${total} assets, newest first`] : []),
          ...(out.meta?.byStatus ? [] : ['Only free (in stock) assets are visible to this user']),
        ],
      };
    },
  },

  ict_renewals: {
    description: 'Software, licence, domain and service subscriptions renewing in the next 30, 60, 90, 180 or 365 days: name, type, provider, vendor, seats, cost, billing cycle, renewal date, days left, auto-renew, status, and the renewal payment request if one is raised (number, status, amount, paid).',
    guards: guards('/api/ict/finance', '/renewals'),
    schema: { type: 'object', additionalProperties: false, required: ['days'], properties: { days: { type: 'integer', enum: [30, 60, 90, 180, 365], description: 'Days ahead; 90 when not asked' } } },
    page: 'ICT renewals', link: '/ict/renewals',
    async run(req, input) {
      const days = Math.min(365, Math.max(7, Number(input?.days) || 90));
      const rows = (await callHandler(ictFinance.renewals, req, { query: { days: String(days) } })).data?.rows || [];
      const list = rows.slice(0, 80).map((s) => ({
        ...pick(s, ['name', 'type', 'category', 'provider', 'vendor', 'seats', 'cost', 'billingCycle', 'autoRenew', 'status', 'daysLeft']),
        renewalDate: day(s.renewalDate),
        request: s.request ? { number: s.request.number, status: s.request.status, amount: num(s.request.totalAmount), paid: num(s.request.paidAmount), due: day(s.request.dueDate) } : null,
      }));
      const overdue = rows.filter((s) => s.daysLeft != null && s.daysLeft < 0).length;
      return {
        period: `next ${days} days`,
        data: { subscriptions: list, count: rows.length, overdue, withoutRequest: rows.filter((s) => !s.request).length },
        caveats: rows.length > 80 ? [`Showing 80 of ${rows.length} subscriptions`] : [],
      };
    },
  },

  ict_spend: {
    description: 'ICT spend for the company in focus over a period (default: this year to date): total spent, capitalised (IT equipment) and expensed, on order, renewals to pay, in approval, renewals due in 90 days; spend by account; upcoming renewals; and the ICT budget against actual by month. Amounts are in TZS.',
    guards: guards('/api/ict/finance', '/spend'),
    schema: {
      type: 'object', additionalProperties: false, required: ['from', 'to'],
      properties: { from: { type: 'string', description: 'First day, YYYY-MM-DD, or "" for 1 January this year' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD, or "" for today' } },
    },
    page: 'ICT renewals and spend', link: '/ict/renewals',
    async run(req, input) {
      const query = {};
      if (dateRe.test(String(input?.from || ''))) query.from = input.from;
      if (dateRe.test(String(input?.to || ''))) query.to = input.to;
      const d = (await callHandler(ictFinance.spend, req, { query })).data || {};
      const { setting, ...budget } = d.budget || {};
      return {
        period: `${day(d.period?.from)} to ${day(d.period?.to)}`,
        data: {
          currency: d.currency, summary: d.summary || {}, byAccount: d.byAccount || [],
          upcomingRenewals: (d.upcomingRenewals || []).slice(0, 20).map((u) => ({ ...pick(u, ['name', 'type', 'vendor', 'cost', 'daysLeft']), renewalDate: day(u.renewalDate), requestStatus: u.request?.status || null })),
          budget: setting ? budget : null,
        },
        caveats: ['Spend is for one company: the one in focus, or the user\'s own', ...(setting ? [] : ['No ICT budget is set for this company'])],
      };
    },
  },
};
