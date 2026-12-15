/*
 * Workshop and Maintenance tools for the AI assistant: workshop performance
 * (jobs, cost, turnaround, downtime, fleet status), open job cards, services
 * due, and costs by truck with the budget. Each passes the Workshop module
 * and the executive check (run as the page's GET route), then runs the
 * page's controller as the asking user, so its company and coordinator
 * scoping apply.
 * Nothing writes. Mechanics and drivers are not named; trucks and job
 * numbers are; job descriptions are shortened.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { executiveModuleAccess } from '../../middleware/executiveAccess.js';
import * as analytics from '../../controllers/workshop/analyticsController.js';
import * as bridge from '../../controllers/workshop/bridgeController.js';
import * as maintenance from '../../controllers/workshop/maintenanceController.js';
import * as integrations from '../../controllers/workshop/integrationsController.js';
import { NONE_SCHEMA, PERIOD_SCHEMA, asGet, callHandler, day, num, period, pick, top } from './toolKit.js';

const guards = (path) => [requireSubscribedModule('workshop'), asGet(executiveModuleAccess('workshop'), { path, baseUrl: '/api/workshop' })];
const short = (text, n = 140) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export const WORKSHOP_TOOLS = {
  workshop_overview: {
    description: 'Workshop performance for a period, against the previous period of the same length: job cards opened and completed, cost, turnaround days, first-fix rate, mean time to repair; fleet status (operational, in the workshop, out of service); bays in use; open, waiting-for-parts, safety-critical and grounded jobs; maintenance plans overdue and due; weekly and monthly trends; and the trucks costing most, with downtime.',
    guards: guards('/analytics'), schema: PERIOD_SCHEMA, page: 'Workshop analytics', link: '/workshop/analytics',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(analytics.analytics, req, { query: { from, to } })).data || {};
      return {
        period: `${from} to ${to}`,
        data: {
          ...pick(d, ['period', 'previous', 'fleetStatus', 'firstFixRate', 'bays', 'kpis', 'byStatus', 'operationalImpact', 'maintenance', 'alerts', 'weekTrend', 'monthTrend']),
          topTrucksByCost: (d.topVehiclesByCost || []).slice(0, 8),
        },
        caveats: [],
      };
    },
  },

  workshop_open_jobs: {
    description: 'Open job cards in the workshop now: job number, truck, status, severity, whether safety-critical, operational impact, cost so far, downtime hours, expected ready date and a short description; plus reported problems not yet turned into a job card.',
    guards: guards('/queue'), schema: NONE_SCHEMA, page: 'Workshop queue', link: '/workshop/issues',
    async run(req) {
      const d = (await callHandler(bridge.queue, req, { query: {} })).data || {};
      const jobs = (d.jobs || []).slice(0, 60).map((j) => ({
        ...pick(j, ['jobNumber', 'status', 'severity', 'safetyCritical', 'operationalImpact', 'currency', 'source', 'reworkCount']),
        truck: j.vehicle?.registrationNumber || null,
        totalCost: num(j.totalCost), downtimeHours: num(j.downtimeHours),
        opened: day(j.createdAt), expectedReady: day(j.expectedReadyAt),
        description: short(j.description),
        assigned: !!j.assignedToId,
      }));
      const pending = (d.pending || []).slice(0, 25).map((p) => ({
        report: p.report?.reportNumber, severity: p.report?.severity, category: p.report?.categoryLabel,
        truck: p.vehicle?.registrationNumber || null, raised: day(p.report?.createdAt), description: short(p.report?.description),
      }));
      return {
        period: 'open now',
        data: { jobs, openJobs: (d.jobs || []).length, notYetJobCards: pending, notYetJobCardCount: (d.pending || []).length },
        caveats: (d.jobs || []).length > 60 ? [`Showing 60 of ${(d.jobs || []).length} open jobs`] : [],
      };
    },
  },

  workshop_services_due: {
    description: 'Maintenance plans due or overdue: truck, task (e.g. oil change, service), whether overdue or due, kilometres, days or engine hours left (negative when past), next due km and date, and why it is due.',
    guards: guards('/maintenance/due'), schema: NONE_SCHEMA, page: 'Maintenance plans', link: '/workshop/maintenance-plans',
    async run(req) {
      const rows = (await callHandler(maintenance.listDue, req, { query: {} })).data || [];
      const order = { OVERDUE: 0, DUE: 1 };
      const services = [...rows].sort((a, b) => (order[a.due?.status] ?? 2) - (order[b.due?.status] ?? 2)).slice(0, 80).map((p) => ({
        truck: p.vehicle?.registrationNumber || null,
        ...pick(p, ['taskName', 'taskType']),
        status: p.due?.status, dueInKm: num(p.due?.dueInKm), dueInDays: num(p.due?.dueInDays), dueInHours: num(p.due?.dueInHours),
        nextDueKm: num(p.due?.nextDueKm), nextDueDate: day(p.due?.nextDueDate), reasons: p.due?.reasons || [],
        odometer: num(p.vehicle?.currentOdometer), lastService: day(p.lastServiceDate),
      }));
      return {
        period: 'current',
        data: { services, overdue: rows.filter((p) => p.due?.status === 'OVERDUE').length, due: rows.filter((p) => p.due?.status === 'DUE').length },
        caveats: rows.length > 80 ? [`Showing 80 of ${rows.length} plans, overdue first`] : [],
      };
    },
  },

  workshop_costs: {
    description: 'Workshop costs for one company and period: total, labour and parts, cost per km; cost, downtime and cost per km by truck; parts used by item and truck; tyre life by brand; fuel used in the workshop; stock value, low and slow-moving stock; services overdue or due soon; and the workshop budget against actual by month.',
    guards: guards('/reports'), schema: PERIOD_SCHEMA, page: 'Workshop reports', link: '/workshop/reports',
    async run(req, input) {
      const { from, to } = period(input);
      const d = (await callHandler(integrations.reports, req, { query: { from, to } })).data || {};
      return {
        period: `${from} to ${to}`,
        data: {
          company: d.company?.name || null, currency: d.currency, otherCurrencies: d.otherCurrencies || {},
          summary: d.summary || {},
          costPerTruck: top(d.costPerVehicle, 25, 'total').map((v) => ({ truck: v.registrationNumber, ...pick(v, ['jobs', 'labour', 'parts', 'total', 'downtimeDays', 'km', 'costPerKm']) })),
          downtime: top(d.downtime, 15, 'days').map((v) => ({ truck: v.registrationNumber, days: v.days, jobs: v.jobs })),
          partsByItem: top(d.partsUsed?.byItem, 20, 'cost').map((p) => pick(p, ['name', 'sku', 'unit', 'category', 'qty', 'cost'])),
          tyreLife: d.tyreLife || [],
          workshopFuel: top(d.workshopFuel, 10, 'cost').map((v) => ({ truck: v.registrationNumber, litres: v.litres, cost: v.cost })),
          stock: { totalValue: d.stock?.totalValue, low: (d.stock?.low || []).slice(0, 15), slowMoving: (d.stock?.slowMoving || []).slice(0, 15) },
          upcomingServices: (d.upcomingServices || []).slice(0, 20).map((s) => ({ truck: s.registrationNumber, ...pick(s, ['taskName', 'status', 'dueInKm', 'dueInDays']), nextDueDate: day(s.nextDueDate) })),
          budget: d.budget ? { rows: d.budget.rows || [], total: d.budget.total || null, set: !!d.budget.setting } : null,
        },
        caveats: Object.keys(d.otherCurrencies || {}).length ? [`Job costs in ${Object.entries(d.otherCurrencies).map(([c, v]) => `${c} ${Math.round(v).toLocaleString('en')}`).join(', ')} are not in the ${d.currency} totals`] : [],
      };
    },
  },
};
