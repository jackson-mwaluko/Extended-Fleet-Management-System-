/*
 * E-Office tools for the AI assistant (spec phase 3, §15): what waits for the
 * person, their tasks and overdue work (and their team's, for managers),
 * search, policies, and reading one record to summarise it.
 *
 * Each runs as the asking user through the E-Office services the pages use,
 * so company, department, record and confidentiality rules apply exactly as
 * on the page. Nothing writes: records are read without marking them read.
 */
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import ApiError from '../../utils/ApiError.js';
import { NONE_SCHEMA, day } from './toolKit.js';
import { actionCentre } from '../docCentre/actionCentre.service.js';
import { workspace } from '../docCentre/workspace.service.js';
import { search } from '../docCentre/search.service.js';
import * as tasks from '../docCentre/tasks.service.js';
import * as knowledge from '../docCentre/knowledge.service.js';
import * as notices from '../docCentre/notices.service.js';
import * as correspondence from '../docCentre/correspondence.service.js';
import * as meetings from '../docCentre/meetings.service.js';
import * as serviceDesk from '../docCentre/serviceDesk.service.js';
import { getComposed } from '../docCentre/builder.service.js';
import { analytics } from '../docCentre/analytics.service.js';
import { featureOn, requestCompany } from '../docCentre/officeSettings.service.js';

const officeModule = requireSubscribedModule('documents');
/** The company's E-Office AI switch, as a guard. */
const aiFeature = async (req, _res, next) => {
  try { return (await featureOn(requestCompany(req), 'ai')) ? next() : next(ApiError.forbidden('AI is switched off in E-Office Settings')); } catch (e) { return next(e); }
};
const guards = [officeModule, aiFeature];

const item = (x) => ({ category: x.category, title: x.title, reference: x.reference || null, what: x.what, priority: x.priority, due: day(x.dueAt) || null, overdue: !!x.overdue, for: x.forUser || null });

/** Plain text of a builder document's blocks (pure). */
export function blocksText(blocks = []) {
  return (Array.isArray(blocks) ? blocks : []).map((b) => {
    if (b.type === 'heading' || b.type === 'paragraph') return b.text || '';
    if (b.type === 'list') return (b.items || []).map((i) => `- ${i}`).join('\n');
    if (b.type === 'recipient') return (b.lines || []).join('\n');
    if (b.type === 'table') return (b.rows || []).map((r) => r.join(' | ')).join('\n');
    return '';
  }).filter(Boolean).join('\n\n');
}

/**
 * One record, by its reference number, for someone who may open it. Found
 * through search (their own lists), then read through the record's own
 * access check. Throws when nothing they may open has that reference.
 */
export async function readRecord(req, reference) {
  const ref = String(reference || '').trim();
  const found = await search(req, { q: ref });
  const hit = found.groups.flatMap((g) => g.rows).find((r) => String(r.ref || '').toLowerCase() === ref.toLowerCase());
  if (!hit) throw ApiError.notFound(`Nothing you can open has the reference ${ref}.`);
  const base = { type: hit.type, reference: hit.ref, link: hit.link };
  const user = req.user;
  if (hit.type === 'policies') {
    const d = await knowledge.detail(user, hit.id);
    return { ...base, data: { title: d.title, category: d.category, summary: d.summary, version: d.publishedVersion, effective: day(d.effectiveDate), text: d.current?.body || '' } };
  }
  if (hit.type === 'notices') {
    const n = await notices.readOnly(user, hit.id);
    return { ...base, data: { title: n.title, kind: n.kind, published: day(n.publishedAt), text: n.body } };
  }
  if (hit.type === 'letters') {
    const d = await getComposed(user, hit.id);
    return { ...base, data: { title: d.title, status: d.status, text: blocksText(d.blocks) } };
  }
  if (hit.type === 'correspondence') {
    const c = await correspondence.readOnly(user, hit.id);
    return { ...base, data: { subject: c.subject, direction: c.direction, party: c.partyName, received: day(c.registeredAt), due: day(c.dueDate), stage: c.stage, priority: c.priority, summary: c.summary, instructions: c.instructions } };
  }
  if (hit.type === 'meetings') {
    const m = await meetings.detail(user, hit.id);
    return { ...base, data: { title: m.title, start: m.start, agenda: (m.agenda || []).map((a) => a.title), minutes: m.minutes ? (m.minutes.items || []).map((it) => ({ title: it.title, discussion: it.discussion, decisions: it.decisions, actions: (it.actions || []).map((a) => ({ title: a.title, who: a.assignee?.name || null, due: day(a.dueDate) })) })) : null, minutesStatus: m.minutesStatus } };
  }
  if (hit.type === 'tasks') {
    const t = await tasks.detail(user, hit.id);
    return { ...base, data: { title: t.title, description: t.description, status: t.status, progress: t.progress, due: day(t.dueDate), assignee: t.assignee?.name || null, comments: (t.comments || []).slice(-10).map((c) => c.body) } };
  }
  if (hit.type === 'requests') {
    const r = await serviceDesk.detail(user, hit.id);
    return { ...base, data: { subject: r.subject, description: r.description, status: r.status, department: r.departmentLabel || r.department, resolutionDue: day(r.resolutionDueAt), resolution: r.resolution } };
  }
  return { ...base, data: { title: hit.title, status: hit.status } };
}

export const OFFICE_TOOLS = {
  office_waiting_for_me: {
    description: 'What is waiting for the user in E-Office (the Action Centre): documents to sign or review, tasks, approvals, letters routed to them, notices and policies to acknowledge, appointment requests, visitors at reception; with priority, due date and whether overdue. Items they handle for an absent colleague say "for".',
    guards, schema: NONE_SCHEMA, page: 'Action Centre', link: '/doc-centre/action-centre',
    async run(req) {
      const r = await actionCentre(req.user, { kind: 'ACTION' });
      return { period: 'now', data: { counts: r.counts, items: r.items.slice(0, 40).map(item) } };
    },
  },

  office_daily_briefing: {
    description: "The user's day in E-Office: today's meetings, appointments and bookings, deadlines in the next 7 days, documents waiting for their signature, their open tasks, recent notices and their open service requests.",
    guards, schema: NONE_SCHEMA, page: 'My Workspace', link: '/doc-centre/workspace',
    async run(req) {
      const w = await workspace(req);
      return {
        period: 'today',
        data: {
          date: w.date, counts: w.counts,
          today: w.today.map((e) => ({ kind: e.kind, title: e.title, start: e.start, end: e.end, status: e.status })),
          deadlines: w.deadlines.map(item),
          toSign: w.signing.rows.map((d) => ({ reference: d.number, title: d.title, deadline: day(d.deadline) })),
          tasks: (w.tasks?.rows || []).map((t) => ({ reference: t.number, title: t.title, due: day(t.dueDate), status: t.status, overdue: t.overdue })),
          notices: (w.notices?.rows || []).map((n) => ({ reference: n.number, title: n.title, published: day(n.publishedAt) })),
          requests: (w.requests?.rows || []).map((r) => ({ reference: r.number, subject: r.subject, status: r.status })),
        },
      };
    },
  },

  office_tasks: {
    description: "Tasks: the user's own open tasks, tasks they gave to others, and (for managers) their team's tasks, with status, due date and whether overdue. Use for 'what is outstanding', 'what is overdue in my team'.",
    guards, schema: NONE_SCHEMA, page: 'My To-Do and Team Tasks', link: '/doc-centre/team-tasks',
    async run(req) {
      const lists = await Promise.all(['mine', 'assigned', 'team'].map((box) => tasks.list(req.user, { box, status: 'OPEN', pageSize: 100 }).catch(() => ({ rows: [] }))));
      const t = (x) => ({ reference: x.number, title: x.title, assignee: x.assignee?.name || null, due: day(x.dueDate), status: x.status, overdue: !!x.overdue, priority: x.priority });
      return { period: 'now', data: { mine: lists[0].rows.map(t), given: lists[1].rows.map(t), team: lists[2].rows.map(t) } };
    },
  },

  office_overdue_responsibilities: {
    description: "Who has overdue work in the user's area (management only: Super Admin, Group CEO, Group CFO, General Manager, HR Manager, or a department's manager for their department): overdue tasks, correspondence replies and service requests by person, and the longest waits for signatures and reviews. Last 30 days.",
    guards, schema: NONE_SCHEMA, page: 'Executive Dashboard', link: '/doc-centre/executive',
    async run(req) {
      const a = await analytics(req.user, {});
      return { period: `${a.period.from} to ${a.period.to}`, data: { kpis: a.kpis, overdueByPerson: a.workload.overdue, bottlenecks: a.bottlenecks, departments: a.departments.slice(0, 15) } };
    },
  },

  office_search: {
    description: 'Search E-Office records the user may open, by words or a reference number: documents for signing, letters, correspondence, memos and circulars, meetings and minutes, tasks, policies and SOPs, service requests. Returns references, titles, status and dates.',
    guards,
    schema: { type: 'object', additionalProperties: false, required: ['query', 'kind'], properties: { query: { type: 'string', description: 'Words or a reference number, at least two letters' }, kind: { type: 'string', enum: ['all', 'documents', 'letters', 'correspondence', 'notices', 'meetings', 'tasks', 'policies', 'requests'] } } },
    page: 'E-Office search', link: '/doc-centre/search',
    async run(req, input) {
      const r = await search(req, { q: input.query, type: input.kind === 'all' ? undefined : input.kind, pageSize: 20 });
      return { period: 'now', data: { total: r.total, groups: r.groups.map((g) => ({ kind: g.label, total: g.total, rows: g.rows.map((x) => ({ reference: x.ref, title: x.title, status: x.status, date: day(x.date) })) })) } };
    },
  },

  office_read_record: {
    description: 'Read one E-Office record the user may open, by its exact reference number (a policy or SOP, memo, letter, correspondence, meeting with its minutes, task or service request), to summarise it, answer a question about it or quote a policy. Find the reference with office_search first when unsure.',
    guards,
    schema: { type: 'object', additionalProperties: false, required: ['reference'], properties: { reference: { type: 'string', description: 'The exact reference number' } } },
    page: 'The record', link: '/doc-centre/search',
    async run(req, input) {
      const r = await readRecord(req, input.reference);
      return { period: 'now', data: r.data, link: r.link };
    },
  },
};
