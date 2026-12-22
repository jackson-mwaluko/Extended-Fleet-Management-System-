/*
 * E-Office search (spec phase 3, §16): documents for signing, letters written
 * in the builder, correspondence, memos and circulars, meetings and their
 * minutes, tasks, policies and SOPs, and service requests — by words in the
 * title, subject or text, or by reference number.
 *
 * Each kind is searched through its own list function (the one its page
 * uses), so a result is only ever something that page would show this person.
 * A kind whose feature is switched off for the company is not searched.
 * Text inside uploaded PDFs is not indexed; titles, references and written
 * text (policies, memos, letters) are.
 */
import ApiError from '../../utils/ApiError.js';
import { settingsFor, requestCompany } from './officeSettings.service.js';
import { listDocuments } from './signing.service.js';
import { listComposed } from './builder.service.js';
import * as correspondence from './correspondence.service.js';
import * as notices from './notices.service.js';
import * as meetings from './meetings.service.js';
import * as tasks from './tasks.service.js';
import * as knowledge from './knowledge.service.js';
import * as serviceDesk from './serviceDesk.service.js';

export const TYPES = {
  documents: 'Documents for signing',
  letters: 'Letters and documents I wrote',
  correspondence: 'Correspondence',
  notices: 'Memos and circulars',
  meetings: 'Meetings and minutes',
  tasks: 'Tasks',
  policies: 'Policies and SOPs',
  requests: 'Service requests',
};
const FEATURE = { correspondence: 'correspondence', notices: 'notices', meetings: 'meetings', tasks: 'tasks', policies: 'knowledge', requests: 'serviceDesk' };
const MAX = 200;

const dedupe = (rows) => [...new Map(rows.map((r) => [r.id, r])).values()];
const swallow = (p) => p.catch(() => ({ rows: [] }));

/** Every match of one kind this person may see (newest first), at most 200. */
const SOURCES = {
  async documents(req, q) {
    const r = await listDocuments(req.user, { box: 'all', q, pageSize: 100 });
    return r.rows.map((d) => ({ id: d.id, ref: d.number, title: d.title, status: d.status, date: d.deadline || null, link: `/doc-centre/documents/${d.id}` }));
  },
  async letters(req, q) {
    const rows = await listComposed(req.user, { q });
    return rows.map((d) => ({ id: d.id, ref: d.reference, title: d.title, status: d.status, date: d.updatedAt, link: `/doc-centre/compose/${d.id}` }));
  },
  async correspondence(req, q) {
    const r = await correspondence.list(req.user, { box: 'all', q, pageSize: 100 });
    return r.rows.map((c) => ({ id: c.id, ref: c.number, title: c.subject, snippet: c.partyName, status: c.stage || c.status, date: c.registeredAt, link: `/doc-centre/correspondence/${c.id}` }));
  },
  async notices(req, q) {
    const r = await notices.feed(req.user, { q, pageSize: 100 });
    return r.rows.map((n) => ({ id: n.id, ref: n.number, title: n.title, snippet: n.body ? String(n.body).replace(/\*\*/g, '').slice(0, 160) : null, status: n.kind, date: n.publishedAt, link: `/doc-centre/notices?open=${n.id}` }));
  },
  async meetings(req, q) {
    const [up, past] = await Promise.all([swallow(meetings.list(req.user, { box: 'upcoming', q, pageSize: 100 })), swallow(meetings.list(req.user, { box: 'past', q, pageSize: 100 }))]);
    return dedupe([...up.rows, ...past.rows]).map((m) => ({ id: m.id, ref: m.number, title: m.title, snippet: m.minutesStatus && m.minutesStatus !== 'NONE' ? `Minutes: ${m.minutesStatus.toLowerCase().replace(/_/g, ' ')}` : null, status: m.status, date: m.start, link: `/doc-centre/meetings?open=${m.id}` }));
  },
  async tasks(req, q) {
    const [mine, given, team] = await Promise.all(['mine', 'assigned', 'team'].map((box) => swallow(tasks.list(req.user, { box, q, pageSize: 100 }))));
    const link = (t, box) => (box === 'mine' ? `/doc-centre/tasks?open=${t.id}` : `/doc-centre/team-tasks?open=${t.id}`);
    return dedupe([...mine.rows.map((t) => ({ ...t, box: 'mine' })), ...given.rows.map((t) => ({ ...t, box: 'team' })), ...team.rows.map((t) => ({ ...t, box: 'team' }))])
      .map((t) => ({ id: t.id, ref: t.number, title: t.title, status: t.status, date: t.dueDate || t.createdAt, link: link(t, t.box) }));
  },
  async policies(req, q) {
    const r = await knowledge.library(req.user, { q });
    return r.rows.map((d) => ({ id: d.id, ref: d.number, title: d.title, snippet: d.summary, status: d.category, date: d.effectiveDate || d.updatedAt, link: `/doc-centre/knowledge?open=${d.id}` }));
  },
  async requests(req, q) {
    const boxes = ['mine', 'assigned', 'approve', 'department'];
    const lists = await Promise.all(boxes.map((box) => swallow(serviceDesk.list(req, { box, q, pageSize: 100 }))));
    const rows = [];
    lists.forEach((l, i) => rows.push(...l.rows.map((r) => ({ ...r, box: boxes[i] }))));
    return dedupe(rows).map((r) => ({ id: r.id, ref: r.number, title: r.subject, status: r.status, date: r.createdAt, link: r.box === 'mine' || r.box === 'approve' ? `/doc-centre/service-requests?open=${r.id}` : `/doc-centre/service-desk?open=${r.id}` }));
  },
};

async function kindsFor(req) {
  const { features } = await settingsFor(requestCompany(req));
  return Object.keys(TYPES).filter((k) => !FEATURE[k] || features[FEATURE[k]] !== false);
}

/**
 * GET /doc-centre/search?q=&type=&page=
 * Without a type: the first few of each kind, with totals. With a type: that kind, a page at a time.
 */
export async function search(req, { q, type, page = 1, pageSize = 20 } = {}) {
  const text = String(q || '').trim();
  if (text.length < 2) throw ApiError.badRequest('Type at least two letters or a reference number.');
  if (text.length > 100) throw ApiError.badRequest('Keep the search under 100 characters.');
  const kinds = await kindsFor(req);
  if (type && !kinds.includes(type)) throw ApiError.badRequest('Unknown kind of record.');
  const want = type ? [type] : kinds;
  const results = await Promise.all(want.map((k) => SOURCES[k](req, text).then((rows) => rows.slice(0, MAX)).catch(() => [])));
  const size = Math.min(50, Math.max(1, Number(pageSize) || 20));
  const groups = want.map((k, i) => {
    const sorted = [...results[i]].sort((a, b) => rank(b, text) - rank(a, text) || new Date(b.date || 0) - new Date(a.date || 0));
    const start = type ? (Math.max(1, Number(page) || 1) - 1) * size : 0;
    return { type: k, label: TYPES[k], total: sorted.length, rows: sorted.slice(start, start + (type ? size : 5)).map((r) => ({ ...r, type: k })) };
  });
  return { q: text, types: Object.fromEntries(kinds.map((k) => [k, TYPES[k]])), groups, total: groups.reduce((n, g) => n + g.total, 0), page: type ? Math.max(1, Number(page) || 1) : 1, pageSize: type ? size : 5 };
}

/** An exact reference first, then a title that starts with the words, then the rest (pure). */
export function rank(row, q) {
  const s = q.toLowerCase();
  const ref = String(row.ref || '').toLowerCase();
  const title = String(row.title || '').toLowerCase();
  if (ref === s) return 3;
  if (ref.includes(s)) return 2;
  if (title.startsWith(s)) return 1;
  return 0;
}
