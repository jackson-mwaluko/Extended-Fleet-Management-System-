/*
 * E-Office internal service desk: staff ask the ICT, Administration, HR,
 * Finance and Legal teams for something (an account, a letter, a payroll
 * query, a contract review...). Each request has a category with response and
 * resolution times; some need the requester's manager to approve first. The
 * department's handlers assign, work and resolve it; the requester closes or
 * reopens. Overdue requests are escalated to the department's manager.
 *
 * Categories that already have their own process are not duplicated here:
 * faults and facility repairs go to Report an Issue, payments and expense
 * claims to Payment Requests, purchases to Procurement. Those categories carry
 * routeTo, and the page sends the person there instead of creating a request.
 *
 * Categories are built in (below); a company can change one (times, approval,
 * handler roles, switch it off) or add its own in the service desk settings.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canActFor } from './delegation.service.js';
import { getSecret } from './vault.js';
import { ownRole, personName } from './stamps.service.js';
import { USER_SELECT, bad, managersOf, nextNumber, peopleById, person, PRIORITIES, storeFiles } from './office.shared.js';

export const DEPARTMENTS = ['ICT', 'ADMINISTRATION', 'HR', 'FINANCE', 'LEGAL'];
export const DEPARTMENT_LABEL = { ICT: 'ICT', ADMINISTRATION: 'Administration', HR: 'Human Resources', FINANCE: 'Finance', LEGAL: 'Legal' };
export const STATUSES = ['SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'AWAITING_APPROVAL', 'RESOLVED', 'CLOSED', 'REOPENED', 'REJECTED'];
const OPEN = ['SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'REOPENED'];
const ROUTES = { ISSUE: '/report', PAYMENT: '/payment-requests', PROCUREMENT: '/procurement/requests' };
const DEFAULT_HANDLERS = {
  ICT: ['ICT_ADMIN', 'ICT_TECHNICIAN', 'ICT_ASSISTANT'],
  ADMINISTRATION: ['GENERAL_MANAGER', 'HR_MANAGER', 'HR_OFFICER'],
  HR: ['HR_MANAGER', 'HR_OFFICER', 'HR_ASSISTANT'],
  FINANCE: ['FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT'],
  LEGAL: ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'],
};
/** Who an overdue request is escalated to, and who may change the department's categories. */
export const DEPARTMENT_HEADS = { ICT: ['ICT_ADMIN'], ADMINISTRATION: ['GENERAL_MANAGER'], HR: ['HR_MANAGER'], FINANCE: ['FINANCE_MANAGER', 'GCFO'], LEGAL: ['COMPLIANCE_MANAGER'] };
const DESK_ADMINS = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER'];
const PRIORITY_FACTOR = { URGENT: 0.25, HIGH: 0.5, NORMAL: 1, LOW: 1.5 };
const LINK = (id) => `/doc-centre/service-requests?open=${id}`;
const DESK_LINK = (id) => `/doc-centre/service-desk?open=${id}`;
const REOPEN_DAYS = 14;
const AUTO_CLOSE_DAYS = 7;

const c = (department, code, name, description, responseHours, resolutionHours, extra = {}) => ({ department, code, name, description, responseHours, resolutionHours, approvalRequired: false, routeTo: null, ...extra });
export const BUILT_IN = [
  c('ICT', 'ICT_ACCOUNT', 'Account or password', 'A new account, a password reset or access to a system.', 4, 24),
  c('ICT', 'ICT_ACCESS', 'Access to a system or folder', 'Permission to use a system, shared folder or module.', 8, 48, { approvalRequired: true }),
  c('ICT', 'ICT_SOFTWARE', 'Software installation', 'Install or update software on your computer or phone.', 8, 72),
  c('ICT', 'ICT_EQUIPMENT', 'Equipment loan or setup', 'Borrow or set up a laptop, screen, phone or other device the company already has.', 8, 72, { approvalRequired: true }),
  c('ICT', 'ICT_FAULT', 'Fault or breakdown', 'Something broken or not working — reported through Report an Issue.', 4, 48, { routeTo: 'ISSUE' }),
  c('ADMINISTRATION', 'ADM_SUPPLIES', 'Office supplies', 'Stationery, printer paper, toner and other office supplies.', 8, 48),
  c('ADMINISTRATION', 'ADM_ACCESS_CARD', 'Access card or keys', 'A new or replacement access card, key or parking pass.', 8, 72),
  c('ADMINISTRATION', 'ADM_ROOM', 'Office space or furniture', 'A desk, chair, office move or room set-up.', 24, 120, { approvalRequired: true }),
  c('ADMINISTRATION', 'ADM_REPAIR', 'Facility repair', 'Electrical, plumbing, air conditioning or building repairs — reported through Report an Issue.', 4, 72, { routeTo: 'ISSUE' }),
  c('HR', 'HR_LETTER', 'Letter or certificate', 'An introduction letter, employment confirmation or certificate of service.', 8, 48),
  c('HR', 'HR_LEAVE_QUERY', 'Leave question', 'A question about your leave balance or a leave decision.', 8, 48),
  c('HR', 'HR_PAYROLL_QUERY', 'Payroll question', 'A question about your pay slip, deductions or allowances.', 8, 72),
  c('HR', 'HR_RECORDS', 'Update my records', 'Change your personal details, next of kin or bank details.', 8, 72),
  c('HR', 'HR_OTHER', 'Other HR request', 'Anything else for Human Resources.', 24, 120),
  c('FINANCE', 'FIN_QUERY', 'Finance question', 'A question about a payment, an invoice or a statement.', 8, 72),
  c('FINANCE', 'FIN_DOCUMENT', 'Finance document', 'A statement, tax certificate, confirmation or copy of a financial record.', 8, 72),
  c('FINANCE', 'FIN_PAYMENT', 'Payment or expense claim', 'Ask to be paid or refunded — handled through Payment Requests.', 8, 72, { routeTo: 'PAYMENT' }),
  c('FINANCE', 'FIN_PURCHASE', 'Buy something', 'Goods or services to be bought — handled through Procurement.', 8, 120, { routeTo: 'PROCUREMENT' }),
  c('LEGAL', 'LEG_CONTRACT', 'Contract review', 'Review a contract or agreement before it is signed.', 24, 120, { approvalRequired: true }),
  c('LEGAL', 'LEG_ADVICE', 'Legal advice', 'Advice on a legal question, dispute or compliance matter.', 24, 120),
  c('LEGAL', 'LEG_DOCUMENT', 'Legal document', 'Draft a letter, notice, power of attorney or other legal document.', 24, 168),
].map((x, i) => ({ ...x, handlerRoles: DEFAULT_HANDLERS[x.department], active: true, sortOrder: i, builtIn: true }));

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};

/* ── Categories ───────────────────────────────────────────────────────── */

/** The categories of a company: built in, changed by the company, plus its own. */
export async function categoriesOf(companyId, { includeInactive = false } = {}) {
  const rows = await prisma.officeServiceCategory.findMany({ where: { OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] } });
  const byCode = new Map(BUILT_IN.map((b) => [b.code, { ...b, id: b.code }]));
  // Group-wide rows first, then the company's own, which win.
  for (const r of [...rows.filter((x) => !x.companyId), ...rows.filter((x) => x.companyId)]) {
    const base = byCode.get(r.code) || {};
    byCode.set(r.code, { ...base, ...r, id: r.code, rowId: r.id, builtIn: !!base.builtIn, handlerRoles: r.handlerRoles?.length ? r.handlerRoles : DEFAULT_HANDLERS[r.department] || [] });
  }
  return [...byCode.values()].filter((x) => includeInactive || x.active).sort((a, b) => DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

const canManageDepartment = (user, department) => DESK_ADMINS.includes(ownRole(user)) || (DEPARTMENT_HEADS[department] || []).includes(ownRole(user));

export async function categories(req, { all } = {}) {
  const companyId = await resolveWriteCompanyId(req.user, { actingCompanyId: req.actingCompanyId }).catch(() => req.user.companyId || null);
  const list = await categoriesOf(companyId, { includeInactive: all === 'true' || all === true });
  return {
    departments: DEPARTMENTS.map((d) => ({ key: d, label: DEPARTMENT_LABEL[d], canManage: canManageDepartment(req.user, d), handler: (list.find((x) => x.department === d)?.handlerRoles || DEFAULT_HANDLERS[d]).includes(ownRole(req.user)) })),
    categories: list.map((x) => ({ ...x, routeLink: x.routeTo ? ROUTES[x.routeTo] : null })),
    priorities: PRIORITIES, statuses: STATUSES, routes: ROUTES,
  };
}

/** Change a category for the company (or add a new one). */
export async function saveCategory(req, body = {}) {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const department = String(body.department || '').toUpperCase();
  if (!DEPARTMENTS.includes(department)) throw bad('Choose the department.');
  if (!canManageDepartment(req.user, department)) throw ApiError.forbidden(`Only the head of ${DEPARTMENT_LABEL[department]} or a General Manager can change its categories.`);
  const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40) || `${department.slice(0, 3)}_${Date.now().toString(36).toUpperCase()}`;
  const builtIn = BUILT_IN.find((b) => b.code === code);
  if (builtIn && builtIn.department !== department) throw bad('That category belongs to another department.');
  const hours = (v, label, fallback) => {
    if (v === undefined) return fallback;
    const n = Math.trunc(Number(v));
    if (!Number.isFinite(n) || n < 1 || n > 2000) throw bad(`${label} must be between 1 and 2000 hours.`);
    return n;
  };
  const responseHours = hours(body.responseHours, 'The response time', builtIn?.responseHours ?? 8);
  const resolutionHours = hours(body.resolutionHours, 'The resolution time', builtIn?.resolutionHours ?? 72);
  if (resolutionHours < responseHours) throw bad('The resolution time cannot be shorter than the response time.');
  const routeTo = body.routeTo === undefined ? builtIn?.routeTo ?? null : body.routeTo || null;
  if (routeTo && !ROUTES[routeTo]) throw bad('Unknown place to send it.');
  const roles = Array.isArray(body.handlerRoles) ? body.handlerRoles.map(String).filter((r) => /^[A-Z_]{2,40}$/.test(r)).slice(0, 20) : undefined;
  const data = {
    department,
    name: text(body.name ?? builtIn?.name, 120, 'The name', true),
    description: text(body.description ?? builtIn?.description, 500, 'The description') || null,
    responseHours, resolutionHours, routeTo,
    approvalRequired: body.approvalRequired === undefined ? builtIn?.approvalRequired ?? false : body.approvalRequired === true,
    active: body.active === undefined ? true : body.active === true,
    sortOrder: Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : builtIn?.sortOrder ?? 100,
    ...(roles ? { handlerRoles: roles } : {}),
  };
  await prisma.officeServiceCategory.upsert({ where: { companyId_code: { companyId, code } }, create: { companyId, code, ...data }, update: data });
  return (await categoriesOf(companyId, { includeInactive: true })).find((x) => x.code === code);
}

/* ── Access ───────────────────────────────────────────────────────────── */

async function categoryFor(r) {
  return (await categoriesOf(r.companyId, { includeInactive: true })).find((x) => x.code === r.categoryId) || { department: r.department, handlerRoles: DEFAULT_HANDLERS[r.department] || [], name: r.categoryId };
}

const handles = (user, cat, companyId) => (cat.handlerRoles.includes(ownRole(user)) || canManageDepartment(user, cat.department)) && canAccessCompany(user, companyId);

async function load(user, id) {
  const r = await prisma.officeServiceRequest.findUnique({ where: { id: String(id) } });
  if (!r) throw ApiError.notFound('That request was not found.');
  const cat = await categoryFor(r);
  const handler = handles(user, cat, r.companyId);
  const delegate = r.status === 'AWAITING_APPROVAL' && r.approverId && r.approverId !== user.id && !!(await canActFor(user, r.approverId, 'SERVICE_DESK'));
  if (r.requesterId !== user.id && r.approverId !== user.id && r.assigneeId !== user.id && !handler && !delegate) throw ApiError.notFound('That request was not found.');
  return { r, cat, handler };
}

/** Active users of the company who handle this category. */
async function handlersOf(cat, companyId) {
  const roles = [...new Set([...cat.handlerRoles, ...(DEPARTMENT_HEADS[cat.department] || [])])];
  return prisma.user.findMany({ where: { isActive: true, role: { in: roles }, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }, select: USER_SELECT, take: 100 });
}

/* ── Requests ─────────────────────────────────────────────────────────── */

/** Due dates from now, shortened for urgent and high priority (pure). */
export function slaFrom(cat, priority, now = new Date()) {
  const f = PRIORITY_FACTOR[priority] ?? 1;
  return { responseDueAt: new Date(now.getTime() + Math.max(1, cat.responseHours * f) * 3600000), resolutionDueAt: new Date(now.getTime() + Math.max(1, cat.resolutionHours * f) * 3600000) };
}

const tellHandlers = async (r, cat, title) => {
  const people = await handlersOf(cat, r.companyId);
  await Promise.all(people.filter((u) => u.id !== r.requesterId).map((u) => notify({ userId: u.id, type: 'SERVICE_REQUEST', title, message: `${r.number}: ${r.subject}`, link: DESK_LINK(r.id), severity: ['HIGH', 'URGENT'].includes(r.priority) ? 'ACTION_REQUIRED' : 'INFO', email: r.priority === 'URGENT' }).catch(() => null)));
};

export async function create(req, body = {}, files = []) {
  const user = req.user;
  const companyId = await resolveWriteCompanyId(user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const cat = (await categoriesOf(companyId)).find((x) => x.code === String(body.categoryId || body.category || ''));
  if (!cat) throw bad('Choose what you need.');
  if (cat.routeTo) throw bad(`“${cat.name}” is handled elsewhere: use ${ROUTES[cat.routeTo]}.`);
  const priority = PRIORITIES.includes(body.priority) ? body.priority : 'NORMAL';
  const subject = text(body.subject, 200, 'The subject', true);
  const description = text(body.description, 8000, 'The details', true);
  const attachments = files.length ? await storeFiles(files, 5) : [];
  let approverId = null;
  if (cat.approvalRequired) {
    const managers = await managersOf(user.id);
    const chosen = body.approverId && managers.includes(body.approverId) ? body.approverId : managers[0];
    approverId = chosen || null; // no manager on record: it goes straight to the department
  }
  const status = approverId ? 'AWAITING_APPROVAL' : 'SUBMITTED';
  let r;
  for (let attempt = 0; ; attempt += 1) {
    try {
      r = await prisma.$transaction(async (tx) => {
        const row = await tx.officeServiceRequest.create({ data: {
          companyId, number: await nextNumber(tx, 'officeServiceRequest', companyId, 'SR'), requesterId: user.id,
          department: cat.department, categoryId: cat.code, subject, description, priority, status, approverId, attachments, ...slaFrom(cat, priority),
        } });
        await tx.officeServiceComment.create({ data: { requestId: row.id, userId: user.id, kind: 'STATUS', body: approverId ? 'Sent to my manager for approval' : 'Submitted' } });
        return row;
      });
      break;
    } catch (e) {
      if (e?.code !== 'P2002' || attempt >= 4) throw e;
    }
  }
  if (approverId) {
    await notify({ userId: approverId, type: 'SERVICE_REQUEST', title: `${personName(user)} needs your approval`, message: `${r.number}: ${subject} (${cat.name})`, link: LINK(r.id), email: true, severity: 'ACTION_REQUIRED' }).catch(() => null);
  } else {
    await tellHandlers(r, cat, `New ${DEPARTMENT_LABEL[cat.department]} request`);
  }
  return r;
}

const comment = (requestId, userId, body, kind = 'STATUS') => prisma.officeServiceComment.create({ data: { requestId, userId, kind, body } });

export async function decide(req, id, { approve, note } = {}) {
  const { r, cat } = await load(req.user, id);
  const forId = r.status === 'AWAITING_APPROVAL' ? await canActFor(req.user, r.approverId, 'SERVICE_DESK') : null;
  if (!forId) throw bad('It is not waiting for your approval.');
  if (forId !== req.user.id) await logActivity({ userId: req.user.id, action: 'EOFFICE_DELEGATED_DECISION', entity: 'OfficeServiceRequest', entityId: r.id, metadata: { forUserId: forId, approve: !!approve } });
  const why = text(note, 1000, 'The note') || null;
  if (!approve) {
    if (!why) throw bad('Say why it is not approved.');
    await prisma.officeServiceRequest.update({ where: { id: r.id }, data: { status: 'REJECTED', closedAt: new Date() } });
    await comment(r.id, req.user.id, `Not approved: ${why}`);
    await notify({ userId: r.requesterId, type: 'SERVICE_REQUEST', title: 'Your request was not approved', message: `${r.number}: ${why}`, link: LINK(r.id), email: true }).catch(() => null);
    return detail(req.user, r.id);
  }
  // The clock starts when the department receives it.
  await prisma.officeServiceRequest.update({ where: { id: r.id }, data: { status: 'SUBMITTED', approvedAt: new Date(), ...slaFrom(cat, r.priority) } });
  await comment(r.id, req.user.id, why ? `Approved: ${why}` : 'Approved');
  await notify({ userId: r.requesterId, type: 'SERVICE_REQUEST', title: 'Your request was approved', message: `${r.number} is now with ${DEPARTMENT_LABEL[r.department]}.`, link: LINK(r.id) }).catch(() => null);
  await tellHandlers(r, cat, `New ${DEPARTMENT_LABEL[cat.department]} request (approved)`);
  return detail(req.user, r.id);
}

export async function assign(req, id, { assigneeId } = {}) {
  const { r, cat, handler } = await load(req.user, id);
  if (!handler) throw ApiError.forbidden('Only the department handles this request.');
  if (!OPEN.includes(r.status)) throw bad('Only an open request can be assigned.');
  const target = assigneeId || req.user.id;
  const people = await handlersOf(cat, r.companyId);
  const who = people.find((u) => u.id === target);
  if (!who) throw bad('Choose someone who handles this kind of request.');
  const now = new Date();
  await prisma.officeServiceRequest.update({ where: { id: r.id }, data: { assigneeId: who.id, status: ['SUBMITTED', 'REOPENED'].includes(r.status) ? 'ASSIGNED' : r.status, firstResponseAt: r.firstResponseAt || now } });
  await comment(r.id, req.user.id, who.id === req.user.id ? `${personName(who)} took it` : `Assigned to ${personName(who)}`);
  await Promise.all([
    who.id !== req.user.id && notify({ userId: who.id, type: 'SERVICE_REQUEST', title: 'A request was assigned to you', message: `${r.number}: ${r.subject}`, link: DESK_LINK(r.id), severity: 'ACTION_REQUIRED', email: true }),
    notify({ userId: r.requesterId, type: 'SERVICE_REQUEST', title: 'Your request is being handled', message: `${r.number} — ${personName(who)} is looking after it.`, link: LINK(r.id) }),
  ].filter(Boolean).map((p) => p.catch(() => null)));
  return detail(req.user, r.id);
}

/**
 * Handlers: IN_PROGRESS, AWAITING_INFORMATION (say what is needed), RESOLVED (say what was done), REJECTED (say why).
 * Requester: CLOSED (after resolved) or REOPENED (within 14 days, say why).
 */
export async function setStatus(req, id, { status, note } = {}) {
  const { r, handler } = await load(req.user, id);
  const s = String(status || '').toUpperCase();
  const why = text(note, 4000, 'The note') || null;
  const now = new Date();
  const mine = r.requesterId === req.user.id;
  const data = { status: s };
  let tell = null;
  if (['IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'REJECTED'].includes(s)) {
    if (!handler) throw ApiError.forbidden('Only the department handles this request.');
    if (!OPEN.includes(r.status)) throw bad('This request is not open.');
    if (s !== 'IN_PROGRESS' && !why) throw bad(s === 'RESOLVED' ? 'Say what was done.' : s === 'AWAITING_INFORMATION' ? 'Say what you need from the requester.' : 'Say why it is rejected.');
    data.firstResponseAt = r.firstResponseAt || now;
    if (!r.assigneeId) data.assigneeId = req.user.id;
    if (s === 'RESOLVED') Object.assign(data, { resolvedAt: now, resolution: why });
    if (s === 'REJECTED') data.closedAt = now;
    tell = { userId: r.requesterId, link: LINK(r.id), email: s !== 'IN_PROGRESS', severity: s === 'AWAITING_INFORMATION' || s === 'RESOLVED' ? 'ACTION_REQUIRED' : 'INFO',
      title: { IN_PROGRESS: 'Work started on your request', AWAITING_INFORMATION: 'More information is needed', RESOLVED: 'Your request was resolved', REJECTED: 'Your request was rejected' }[s],
      message: `${r.number}${why ? `: ${why}` : ''}` };
  } else if (s === 'CLOSED') {
    if (!mine) throw ApiError.forbidden('The requester closes the request.');
    if (r.status !== 'RESOLVED') throw bad('Only a resolved request can be closed.');
    data.closedAt = now;
  } else if (s === 'REOPENED') {
    if (!mine) throw ApiError.forbidden('The requester reopens the request.');
    if (!['RESOLVED', 'CLOSED'].includes(r.status)) throw bad('Only a resolved or closed request can be reopened.');
    if ((r.resolvedAt || r.closedAt) && now - (r.resolvedAt || r.closedAt) > REOPEN_DAYS * 86400000) throw bad(`It was resolved more than ${REOPEN_DAYS} days ago. Make a new request.`);
    if (!why) throw bad('Say what is still wrong.');
    Object.assign(data, { closedAt: null, resolvedAt: null, escalatedAt: null });
    if (r.assigneeId) tell = { userId: r.assigneeId, link: DESK_LINK(r.id), email: true, severity: 'ACTION_REQUIRED', title: 'A request was reopened', message: `${r.number}: ${why}` };
  } else throw bad('Unknown status.');
  await prisma.officeServiceRequest.update({ where: { id: r.id }, data });
  await comment(r.id, req.user.id, `${s.replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase())}${why ? `: ${why}` : ''}`);
  if (tell) await notify({ type: 'SERVICE_REQUEST', ...tell }).catch(() => null);
  return detail(req.user, r.id);
}

/** A message on the request. Internal notes are only for the department. When the requester answers a question, work resumes. */
export async function addComment(req, id, { body, internal } = {}) {
  const { r, handler } = await load(req.user, id);
  const msg = text(body, 4000, 'The message', true);
  const isInternal = (internal === true || internal === 'true') && handler;
  await comment(r.id, req.user.id, msg, isInternal ? 'INTERNAL' : 'COMMENT');
  if (r.requesterId === req.user.id && r.status === 'AWAITING_INFORMATION') {
    await prisma.officeServiceRequest.update({ where: { id: r.id }, data: { status: 'IN_PROGRESS' } });
  }
  if (!isInternal) {
    const to = r.requesterId === req.user.id ? r.assigneeId : r.requesterId;
    if (to && to !== req.user.id) await notify({ userId: to, type: 'SERVICE_REQUEST', title: `New message on ${r.number}`, message: msg.slice(0, 160), link: to === r.requesterId ? LINK(r.id) : DESK_LINK(r.id) }).catch(() => null);
  }
  return detail(req.user, r.id);
}

export async function addFiles(req, id, files = []) {
  const { r } = await load(req.user, id);
  const existing = Array.isArray(r.attachments) ? r.attachments : [];
  if (existing.length + files.length > 10) throw bad('At most 10 files.');
  await prisma.officeServiceRequest.update({ where: { id: r.id }, data: { attachments: [...existing, ...await storeFiles(files, 5)] } });
  return detail(req.user, r.id);
}

export async function file(req, id, index) {
  const { r } = await load(req.user, id);
  const f = (Array.isArray(r.attachments) ? r.attachments : [])[Number(index)];
  if (!f) throw ApiError.notFound('That file was not found.');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

/* ── Reading ──────────────────────────────────────────────────────────── */

const late = (r, now = new Date()) => OPEN.includes(r.status) && r.resolutionDueAt < now;

function shape(r, people, cats) {
  const cat = cats.get(r.categoryId);
  return {
    id: r.id, number: r.number, subject: r.subject, department: r.department, departmentLabel: DEPARTMENT_LABEL[r.department],
    category: r.categoryId, categoryName: cat?.name || r.categoryId, priority: r.priority, status: r.status,
    requester: people.get(r.requesterId) || null, assignee: people.get(r.assigneeId) || null, approver: people.get(r.approverId) || null,
    responseDueAt: r.responseDueAt, resolutionDueAt: r.resolutionDueAt, firstResponseAt: r.firstResponseAt, resolvedAt: r.resolvedAt, closedAt: r.closedAt,
    overdue: late(r), responseLate: !r.firstResponseAt && OPEN.includes(r.status) && r.responseDueAt < new Date(),
    createdAt: r.createdAt, updatedAt: r.updatedAt, escalatedAt: r.escalatedAt,
  };
}

/** Departments this user handles. */
async function myDepartments(user, companyId) {
  const cats = await categoriesOf(companyId);
  return DEPARTMENTS.filter((d) => cats.some((x) => x.department === d && (x.handlerRoles.includes(ownRole(user)) || canManageDepartment(user, d))));
}

/** box: mine | approve | department (the department's queue) | assigned (given to me). */
export async function list(req, { box = 'mine', status, department, q, overdue, page = 1, pageSize = 30 } = {}) {
  const user = req.user;
  let where;
  let depts = [];
  if (box === 'mine') where = { requesterId: user.id };
  else if (box === 'approve') where = { approverId: user.id, status: 'AWAITING_APPROVAL' };
  else if (box === 'assigned') where = { assigneeId: user.id };
  else if (box === 'department') {
    const companies = await accessibleCompanyIds(user);
    const companyId = await resolveWriteCompanyId(user, { actingCompanyId: req.actingCompanyId }).catch(() => user.companyId);
    depts = await myDepartments(user, companyId);
    if (!depts.length) throw ApiError.forbidden('You do not handle service requests.');
    const chosen = department && depts.includes(department) ? [department] : depts;
    where = { department: { in: chosen }, status: { not: 'AWAITING_APPROVAL' }, ...(companies === 'ALL' ? {} : { companyId: { in: companies } }) };
  } else throw bad('Unknown list.');
  if (status === 'OPEN') where.status = { in: OPEN };
  else if (status && STATUSES.includes(status)) where.status = status;
  if (overdue === 'true' || overdue === true) { where.status = { in: OPEN }; where.resolutionDueAt = { lt: new Date() }; }
  const search = String(q || '').trim();
  if (search) where.OR = [{ subject: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }];
  const size = Math.min(100, Math.max(1, Number(pageSize) || 30));
  const base = { ...where };
  delete base.status; delete base.resolutionDueAt; delete base.OR;
  if (box === 'approve') base.status = 'AWAITING_APPROVAL';
  const [rows, total, open, lateCount, awaitingMe] = await Promise.all([
    prisma.officeServiceRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }], skip: (Math.max(1, Number(page) || 1) - 1) * size, take: size }),
    prisma.officeServiceRequest.count({ where }),
    prisma.officeServiceRequest.count({ where: { ...base, status: { in: OPEN } } }),
    prisma.officeServiceRequest.count({ where: { ...base, status: { in: OPEN }, resolutionDueAt: { lt: new Date() } } }),
    box === 'mine' ? prisma.officeServiceRequest.count({ where: { requesterId: user.id, status: { in: ['AWAITING_INFORMATION', 'RESOLVED'] } } }) : 0,
  ]);
  const people = await peopleById(rows.flatMap((r) => [r.requesterId, r.assigneeId, r.approverId]));
  const cats = new Map();
  for (const companyId of [...new Set(rows.map((r) => r.companyId))]) for (const x of await categoriesOf(companyId, { includeInactive: true })) cats.set(x.code, x);
  return { rows: rows.map((r) => shape(r, people, cats)), total, counts: { open, overdue: lateCount, awaitingMe }, departments: depts };
}

export async function detail(user, id) {
  const { r, cat, handler } = await load(user, id);
  const comments = await prisma.officeServiceComment.findMany({ where: { requestId: r.id, ...(handler ? {} : { kind: { not: 'INTERNAL' } }) }, orderBy: { createdAt: 'asc' } });
  const people = await peopleById([r.requesterId, r.assigneeId, r.approverId, ...comments.map((c2) => c2.userId)]);
  const handlers = handler ? (await handlersOf(cat, r.companyId)).map(person) : [];
  const open = OPEN.includes(r.status);
  const mine = r.requesterId === user.id;
  return {
    ...shape(r, people, new Map([[cat.code, cat]])), description: r.description, resolution: r.resolution, approvedAt: r.approvedAt,
    files: (Array.isArray(r.attachments) ? r.attachments : []).map((f, index) => ({ index, name: f.name, type: f.type, size: f.size })),
    comments: comments.map((x) => ({ id: x.id, kind: x.kind, body: x.body, at: x.createdAt, by: people.get(x.userId) || null })),
    handlers,
    can: {
      decide: r.approverId === user.id && r.status === 'AWAITING_APPROVAL',
      assign: handler && open,
      work: handler && open,
      close: mine && r.status === 'RESOLVED',
      reopen: mine && ['RESOLVED', 'CLOSED'].includes(r.status),
      comment: !['REJECTED'].includes(r.status),
      internal: handler,
    },
  };
}

/** The department's workload: open by status, overdue, per handler, and how fast it was resolved in the last 30 days. */
export async function workload(req, { department } = {}) {
  const companyId = await resolveWriteCompanyId(req.user, { actingCompanyId: req.actingCompanyId }).catch(() => req.user.companyId);
  const depts = await myDepartments(req.user, companyId);
  if (!depts.length) throw ApiError.forbidden('You do not handle service requests.');
  const chosen = department && depts.includes(department) ? [department] : depts;
  const companies = await accessibleCompanyIds(req.user);
  const scope = { department: { in: chosen }, ...(companies === 'ALL' ? {} : { companyId: { in: companies } }) };
  const since = new Date(Date.now() - 30 * 86400000);
  const [byStatus, byAssignee, overdue, resolved] = await Promise.all([
    prisma.officeServiceRequest.groupBy({ by: ['status'], where: { ...scope, status: { in: OPEN } }, _count: true }),
    prisma.officeServiceRequest.groupBy({ by: ['assigneeId'], where: { ...scope, status: { in: OPEN } }, _count: true }),
    prisma.officeServiceRequest.count({ where: { ...scope, status: { in: OPEN }, resolutionDueAt: { lt: new Date() } } }),
    prisma.officeServiceRequest.findMany({ where: { ...scope, resolvedAt: { gte: since } }, select: { createdAt: true, resolvedAt: true, resolutionDueAt: true }, take: 5000 }),
  ]);
  const people = await peopleById(byAssignee.map((x) => x.assigneeId));
  const hours = resolved.map((x) => (x.resolvedAt - x.createdAt) / 3600000);
  return {
    departments: depts,
    open: Object.fromEntries(byStatus.map((x) => [x.status, x._count])),
    overdue,
    people: byAssignee.map((x) => ({ assignee: x.assigneeId ? people.get(x.assigneeId) || null : null, open: x._count })).sort((a, b) => b.open - a.open),
    resolved30: resolved.length,
    onTime30: resolved.filter((x) => x.resolvedAt <= x.resolutionDueAt).length,
    averageHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
  };
}

/* ── Scheduler (every 15 minutes) ─────────────────────────────────────── */

export async function runServiceDeskJobs(now = new Date()) {
  // Nobody answered in time: mark it and tell the handlers again.
  const unanswered = await prisma.officeServiceRequest.findMany({ where: { status: { in: ['SUBMITTED', 'REOPENED'] }, firstResponseAt: null, responseBreachedAt: null, responseDueAt: { lt: now } }, take: 300 });
  for (const r of unanswered) {
    const claimed = await prisma.officeServiceRequest.updateMany({ where: { id: r.id, responseBreachedAt: null }, data: { responseBreachedAt: now } });
    if (claimed.count) await tellHandlers(r, await categoryFor(r), 'A request is waiting past its response time');
  }
  // Past the resolution time: raised with the department head by the SERVICE escalation rule (escalation.service.js).
  // Resolved and not closed or reopened for a week: close it.
  const closeBefore = new Date(now.getTime() - AUTO_CLOSE_DAYS * 86400000);
  const closed = await prisma.officeServiceRequest.updateMany({ where: { status: 'RESOLVED', resolvedAt: { lt: closeBefore } }, data: { status: 'CLOSED', closedAt: now } });
  return { responseBreached: unanswered.length, autoClosed: closed.count };
}
