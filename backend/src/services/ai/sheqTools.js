/*
 * SHEQ tools for the AI assistant: the safety dashboard, open cases and
 * corrective actions. Each passes the SHEQ module, the executive check (run
 * as the page's GET route) and the SHEQ operations roles, then runs the
 * page's controller as the asking user.
 * Nothing writes: /control-summary is left out on purpose because reading it
 * also expires permits. People are not named (no reporters, drivers, phone
 * numbers, witnesses or medical details); descriptions are shortened.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { executiveModuleAccess } from '../../middleware/executiveAccess.js';
import { authorize } from '../../middleware/rbac.js';
import * as dash from '../../controllers/sheq/dashboardController.js';
import * as deep from '../../controllers/sheq/deepOperationsController.js';
import * as desk from '../../controllers/sheq/deskController.js';
import * as ops from '../../controllers/sheq/operationsController.js';
import { NONE_SCHEMA, asGet, callHandler, day, pick } from './toolKit.js';

/** The roles on the SHEQ operational routes (sheqOpsAccess in routes/index.js). */
export const SHEQ_OPS_ROLES = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GCEO', 'GCFO'];
const guards = (path) => [requireSubscribedModule('sheq'), asGet(executiveModuleAccess('sheq'), { path, baseUrl: '/api/sheq' }), asGet(authorize(...SHEQ_OPS_ROLES), { path, baseUrl: '/api/sheq' })];
const short = (text, n = 160) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const OPEN_ACTION = new Set(['PROPOSED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'OVERDUE']);

/** A SHEQ case without the people in it (pure). */
export function caseRow(c, now = new Date()) {
  return {
    ...pick(c, ['reportNumber', 'serviceArea', 'categoryLabel', 'severity', 'urgency', 'status', 'location']),
    description: short(c.description),
    truck: c.fleetContext?.vehicle?.registrationNumber || null,
    raised: day(c.createdAt),
    resolveBy: day(c.slaResolveBy),
    overdue: !!(c.slaResolveBy && new Date(c.slaResolveBy) < now),
    assigned: !!c.assignedToId,
  };
}

export const SHEQ_TOOLS = {
  sheq_overview: {
    description: 'SHEQ at a glance: cases (open, critical, near misses, injuries, environmental, quality, unassigned, past SLA), corrective actions open and overdue, investigations, inspections done, failed and due, training expired or expiring, PPE low stock, emergency equipment, post-trip reviews and trucks on hold; this month\'s incidents and lost-time; cases by area and severity, the 6-month trend of incidents and near misses, and days since the last injury.',
    guards: guards('/dashboard'), schema: NONE_SCHEMA, page: 'SHEQ dashboard', link: '/sheq',
    async run(req) {
      const [d, m] = await Promise.all([
        callHandler(dash.dashboard, req, { query: {} }),
        callHandler(deep.managementSummary, req, { query: {} }).catch(() => null),
      ]);
      const x = d.data || {};
      return {
        period: 'current, with the last 6 months',
        data: {
          kpis: x.kpis || {}, safety: x.safety || {}, byArea: x.byArea || [], bySeverity: x.bySeverity || [],
          trend: x.trend || [], topCategories: x.topCategories || [],
          thisMonth: m?.data ? pick(m.data, ['month', 'incidentsMonth', 'lostTimeMonth', 'envMonth', 'qualityMonth', 'capaOpen', 'capaOverdue', 'emergencyDue']) : null,
        },
        caveats: x.rates?.available === false && x.rates?.note ? [x.rates.note] : [],
      };
    },
  },

  sheq_open_cases: {
    description: 'Open SHEQ cases that need attention: critical, past their SLA, not acknowledged in time, and not assigned to anyone; with case number, area, category, severity, status, truck, date raised and resolve-by date, plus counts of overdue corrective actions and inspections.',
    guards: guards('/desk'), schema: NONE_SCHEMA, page: 'SHEQ desk', link: '/sheq/desk',
    async run(req) {
      const d = (await callHandler(desk.desk, req, { query: {} })).data || {};
      const now = new Date();
      const list = (rows, n = 20) => (rows || []).slice(0, n).map((c) => caseRow(c, now));
      return {
        period: 'open now',
        data: {
          counts: d.counts || {},
          critical: list(d.critical), overdue: list(d.overdue), notAcknowledged: list(d.ackOverdue, 15), unassigned: list(d.unassigned, 15),
        },
        caveats: ['People are not named; open a case to see who reported and handles it'],
      };
    },
  },

  sheq_actions: {
    description: 'Corrective and preventive actions (CAPA): open actions with type, priority, status, due date, percent complete and the responsible department, flagging those overdue. Optionally only the asking user\'s own actions.',
    guards: guards('/actions'),
    schema: { type: 'object', additionalProperties: false, required: ['mine'], properties: { mine: { type: 'boolean', description: 'Only actions the asking user is responsible for' } } },
    page: 'SHEQ · Corrective actions', link: '/sheq/actions',
    async run(req, input) {
      const rows = (await callHandler(ops.listActions, req, { query: input?.mine ? { scope: 'mine' } : {} })).data || [];
      const now = new Date();
      const open = rows.filter((a) => OPEN_ACTION.has(a.status));
      const actions = open.slice(0, 60).map((a) => ({
        ...pick(a, ['actionNumber', 'type', 'priority', 'status', 'completionPct', 'responsibleDept']),
        description: short(a.description, 140), due: day(a.dueDate),
        overdue: a.status === 'OVERDUE' || !!(a.dueDate && new Date(a.dueDate) < now),
      }));
      return {
        period: 'open now',
        data: { actions, open: open.length, overdue: open.filter((a) => a.status === 'OVERDUE' || (a.dueDate && new Date(a.dueDate) < now)).length, closedOrOtherShown: rows.length - open.length },
        caveats: open.length > 60 ? [`Showing the 60 due soonest of ${open.length} open actions`] : [],
      };
    },
  },
};
