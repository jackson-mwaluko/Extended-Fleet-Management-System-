import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { ticketScopeWhere, resolveWriteCompanyId } from '../utils/companyScope.js';
import { nextReportNumber, slaTargets } from '../services/sheq/report.service.js';
import { assertCompanyUser, assertCompanyRecord } from '../services/sheq/referenceValidation.service.js';
import { getReport, transitionReport, addComment as addReportComment } from './sheq/reportController.js';

/*
 * Tickets raised through this legacy API are created as unified issues (ServiceReport,
 * SR- numbers). When an id is not an old-style ticket, the legacy detail, status and
 * comment routes hand over to the unified issue so a ticket created here can be used here.
 */
async function unifiedIctIssue(id) {
  const report = await prisma.serviceReport.findUnique({ where: { id }, select: { id: true, serviceArea: true, responsibleArea: true } }).catch(() => null);
  return report && (report.serviceArea === 'ICT' || report.responsibleArea === 'ICT') ? report : null;
}
const LEGACY_TO_ISSUE_STATUS = { ON_HOLD: 'WAITING_EXTERNAL', PENDING: 'WAITING_REPORTER' };

const ticketInclude = {
  requester: { select: { id: true, firstName: true, lastName: true, email: true } },
  assignee: { select: { id: true, firstName: true, lastName: true, email: true } },
  asset: { select: { id: true, serialNumber: true, name: true } },
  slaPolicy: true,
  _count: { select: { comments: true, attachments: true } },
};




const scopedTicketWhere = async (req, id) => {
  const scope = await ticketScopeWhere(req.user, req.actingCompanyId);
  return Object.keys(scope).length ? { AND: [{ id }, scope] } : { id };
};

// GET /api/tickets  — list with filtering, search, pagination
export const listTickets = asyncHandler(async (req, res) => {
  const { status, priority, category, assigneeId, search, scope: viewScope, page = 1, limit = 20 } = req.query;
  const skip = (Number(page) - 1) * Number(limit);

  // Company scope: a ticket belongs to a company through the person who raised
  // it or the asset it concerns. Both this and the search use `OR`, so they're
  // combined under `AND` rather than overwriting each other.
  const scope = await ticketScopeWhere(req.user, req.actingCompanyId);
  const and = [];
  if (Object.keys(scope).length) and.push(scope);
  if (search) {
    and.push({
      OR: [
        { subject: { contains: search, mode: 'insensitive' } },
        { ticketNo: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ],
    });
  }

  const where = {
    ...(status && { status }),
    ...(priority && { priority }),
    ...(category && { category }),
    ...(assigneeId && { assigneeId }),
    ...(and.length && { AND: and }),
  };

  // Employees only see their own tickets.
  // Non-staff (employees, department managers) only ever see their own tickets.
  if (viewScope === 'mine' || ROLE_RANK[req.user.role] < ROLE_RANK.ICT_TECHNICIAN) where.requesterId = req.user.id;

  const [items, total] = await Promise.all([
    prisma.ticket.findMany({
      where, include: ticketInclude, orderBy: { createdAt: 'desc' },
      skip, take: Number(limit),
    }),
    prisma.ticket.count({ where }),
  ]);

  res.json({ success: true, data: items, meta: { total, page: Number(page), limit: Number(limit) } });
});

// GET /api/tickets/my-queue — tickets assigned to the current staff member,
// with quick counts. This powers the technician "My Queue" page.
export const myQueue = asyncHandler(async (req, res) => {
  const assigneeId = req.user.id;
  const OPEN_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_USER'];
  const scope = await ticketScopeWhere(req.user, req.actingCompanyId);
  const scoped = (extra) => (Object.keys(scope).length ? { AND: [scope, extra] } : extra);

  const [open, resolvedToday, all] = await Promise.all([
    prisma.ticket.findMany({
      where: scoped({ assigneeId, status: { in: OPEN_STATUSES } }),
      include: ticketInclude,
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    }),
    prisma.ticket.count({
      where: scoped({ assigneeId, status: { in: ['RESOLVED', 'CLOSED'] }, updatedAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } }),
    }),
    prisma.ticket.count({ where: scoped({ assigneeId }) }),
  ]);

  // Small breakdown by status for the header cards.
  const byStatus = open.reduce((acc, t) => { acc[t.status] = (acc[t.status] || 0) + 1; return acc; }, {});
  const overdue = open.filter((t) => t.slaBreached || (t.resolutionDueAt && new Date(t.resolutionDueAt) < new Date())).length;

  res.json({
    success: true,
    data: open,
    meta: { openCount: open.length, resolvedToday, total: all, byStatus, overdue },
  });
});

// GET /api/tickets/:id
export const getTicket = asyncHandler(async (req, res, next) => {
  const isIctStaff = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  const ticket = await prisma.ticket.findFirst({
    where: await scopedTicketWhere(req, req.params.id),
    include: {
      ...ticketInclude,
      comments: { where: isIctStaff ? {} : { isInternal: false }, include: { author: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'asc' } },
      history: { include: { actor: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' } },
      attachments: true,
    },
  });
  if (!ticket) {
    if (await unifiedIctIssue(req.params.id)) return getReport(req, res, next);
    throw ApiError.notFound('ICT issue not found');
  }
  // Non-staff may only view their own tickets.
  if (!isIctStaff && ticket.requesterId !== req.user.id) {
    throw ApiError.notFound('ICT issue not found');
  }
  res.json({ success: true, data: ticket });
});

// POST /api/tickets — compatibility adapter only.
// New submissions are written to the consolidated ServiceReport store so this
// endpoint cannot create a second standalone ICT reporting system.
export const createTicket = asyncHandler(async (req, res) => {
  const { subject, description, category, priority, assigneeId, assetId } = req.body;
  const companyId = await resolveWriteCompanyId(req.user, {
    actingCompanyId: req.actingCompanyId,
    required: true,
  });
  await assertCompanyUser(assigneeId, companyId, 'Assignee');
  await assertCompanyRecord(prisma.asset, assetId, companyId, 'Linked asset');
  const normalizedPriority = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(priority) ? priority : 'MEDIUM';
  const severity = { LOW: 'MINOR', MEDIUM: 'MODERATE', HIGH: 'SERIOUS', CRITICAL: 'CRITICAL' }[normalizedPriority];
  const { slaAckBy, slaResolveBy } = slaTargets(severity);
  const reportNumber = await nextReportNumber();

  const report = await prisma.serviceReport.create({
    data: {
      reportNumber,
      companyId,
      serviceArea: 'ICT',
      categoryCode: category || 'OTHER_ICT_ISSUE',
      categoryLabel: subject,
      reporterId: req.user.id,
      responsibleArea: 'ICT',
      assignedToId: assigneeId || null,
      severity,
      urgency: normalizedPriority,
      status: assigneeId ? 'ASSIGNED' : 'SUBMITTED',
      description,
      relatedAssetId: assetId || null,
      slaAckBy,
      slaResolveBy,
      createdById: req.user.id,
    },
  });
  await prisma.serviceReportStatusHistory.create({
    data: { reportId: report.id, toStatus: report.status, byUserId: req.user.id, reason: 'Created through legacy ICT API adapter' },
  });
  await logActivity({
    userId: req.user.id,
    action: 'CREATE',
    entity: 'ServiceReport',
    entityId: report.id,
    metadata: { source: 'legacy-ict-api-adapter', serviceArea: 'ICT' },
    ipAddress: req.ip,
  });

  const staff = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN'] },
      NOT: { id: req.user.id },
      OR: [{ allCompanies: true }, { role: 'SUPER_ADMIN' }, { companyId }, { companies: { some: { id: companyId } } }],
    },
    select: { id: true },
  });
  await Promise.all(staff.map((member) => notify({
    userId: member.id,
    type: 'SHEQ',
    title: `New ICT issue: ${report.reportNumber}`,
    message: `${subject} (${normalizedPriority})`,
    link: `/issues/${report.id}`,
    email: false,
  })));

  res.status(201).json({
    success: true,
    data: {
      ...report,
      issueNumber: report.reportNumber,
      ticketNo: report.reportNumber,
      subject,
      category: category || 'OTHER_ICT_ISSUE',
      priority: normalizedPriority,
      consolidated: true,
      redirectPath: `/issues/${report.id}`,
    },
    message: 'Issue created in the consolidated reporting system.',
  });
});

// PATCH /api/tickets/:id  — update fields & track history
export const updateTicket = asyncHandler(async (req, res, next) => {
  const existing = await prisma.ticket.findFirst({ where: await scopedTicketWhere(req, req.params.id) });
  if (!existing) {
    if (!(await unifiedIctIssue(req.params.id))) throw ApiError.notFound('ICT issue not found');
    // A unified issue: a status change moves the issue; other edits are made on the issue itself.
    if (!req.body?.status) throw ApiError.badRequest(`This issue is managed in Issues: change its assignee or details at /issues/${req.params.id}`);
    req.body = { toStatus: LEGACY_TO_ISSUE_STATUS[req.body.status] || req.body.status, reason: req.body.reason || req.body.comment || null };
    return transitionReport(req, res, next);
  }

  const { status, priority, assigneeId, category, subject, description } = req.body;
  const historyRows = [];
  const data = {};

  // Only ICT_ADMIN+ may unassign a ticket (clear the assignee) or reassign it
  // away from the current owner. Technicians can pick up / progress tickets but
  // not drop or hand off someone else's — this keeps accountability intact.
  const isAdmin = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_ADMIN;
  if (assigneeId !== undefined && !isAdmin) {
    const clearing = !assigneeId; // null or empty string
    const reassigningAway = existing.assigneeId && assigneeId && assigneeId !== existing.assigneeId;
    if (clearing || reassigningAway) {
      throw ApiError.forbidden('Only an ICT Admin or Super Admin can unassign or reassign an ICT issue.');
    }
  }

  const track = (field, oldVal, newVal) => {
    if (newVal !== undefined && String(newVal) !== String(oldVal ?? '')) {
      data[field] = newVal;
      historyRows.push({ actorId: req.user.id, field, oldValue: String(oldVal ?? ''), newValue: String(newVal) });
    }
  };

  track('status', existing.status, status);
  track('priority', existing.priority, priority);
  track('assigneeId', existing.assigneeId, assigneeId);
  track('category', existing.category, category);
  track('subject', existing.subject, subject);
  track('description', existing.description, description);

  // Workflow side effects
  if (status === 'ASSIGNED' && assigneeId) data.assigneeId = assigneeId;
  if (status === 'RESOLVED') data.resolvedAt = new Date();
  if (status === 'CLOSED') data.closedAt = new Date();
  if (assigneeId && existing.status === 'OPEN' && !status) data.status = 'ASSIGNED';

  // Lock the ticket and make sure nobody changed the owner or status since it
  // was read: two technicians picking up the same unassigned issue must not
  // both pass the reassignment guard above.
  const ticket = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Ticket" WHERE id = ${existing.id} FOR UPDATE`;
    const now = await tx.ticket.findUnique({ where: { id: existing.id }, select: { assigneeId: true, status: true } });
    if (!now || now.assigneeId !== existing.assigneeId || now.status !== existing.status) {
      throw ApiError.conflict('This ICT issue was just changed by someone else — reload it and try again.');
    }
    return tx.ticket.update({
      where: { id: existing.id },
      data: { ...data, history: { create: historyRows } },
      include: ticketInclude,
    });
  });

  // Notify the new assignee
  if (data.assigneeId && data.assigneeId !== existing.assigneeId) {
    await notify({
      userId: data.assigneeId, type: 'TICKET',
      title: `ICT issue ${ticket.ticketNo} assigned to you`,
      message: ticket.subject, link: `/issues/legacy-ict/${ticket.id}`, email: true,
    });
  }

  // Keep the requester in the loop when the status changes.
  if (data.status && data.status !== existing.status && ticket.requesterId !== req.user.id) {
    const pretty = data.status.replace(/_/g, ' ').toLowerCase();
    await notify({
      userId: ticket.requesterId, type: 'TICKET',
      title: `ICT issue ${ticket.ticketNo} is now ${pretty}`,
      message: ticket.subject,
      link: `/issues/legacy-ict/${ticket.id}`,
      email: ['RESOLVED', 'CLOSED'].includes(data.status),
    });
  }

  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Ticket', entityId: ticket.id, metadata: data });
  res.json({ success: true, data: ticket });
});

// POST /api/tickets/:id/comments
export const addComment = asyncHandler(async (req, res, next) => {
  const { body, isInternal } = req.body;
  const isIctStaff = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  const ticket = await prisma.ticket.findFirst({ where: await scopedTicketWhere(req, req.params.id) });
  if (!ticket) {
    if (await unifiedIctIssue(req.params.id)) return addReportComment(req, res, next);
    throw ApiError.notFound('ICT issue not found');
  }
  if (!isIctStaff && ticket.requesterId !== req.user.id) throw ApiError.notFound('ICT issue not found');

  const comment = await prisma.ticketComment.create({
    data: { ticketId: ticket.id, authorId: req.user.id, body, isInternal: !!isInternal && isIctStaff },
    include: { author: { select: { id: true, firstName: true, lastName: true } } },
  });

  // Mark first response for SLA if this is staff replying.
  if (!ticket.firstRespondedAt && isIctStaff) {
    // Only the first reply sets it, even when two staff reply together.
    await prisma.ticket.updateMany({ where: { id: ticket.id, firstRespondedAt: null }, data: { firstRespondedAt: new Date() } });
  }

  // Notify the other party about the new reply.
  const isStaffAuthor = isIctStaff;
  const recipients = new Set();
  if (isInternal && isIctStaff) {
    // Internal notes: only loop in the assignee (not the requester).
    if (ticket.assigneeId && ticket.assigneeId !== req.user.id) recipients.add(ticket.assigneeId);
  } else if (isStaffAuthor) {
    // Staff replied → tell the requester.
    if (ticket.requesterId !== req.user.id) recipients.add(ticket.requesterId);
  } else {
    // Requester replied → tell the assignee (or the ICT team if unassigned).
    if (ticket.assigneeId) recipients.add(ticket.assigneeId);
    else {
      const staff = await prisma.user.findMany({
        where: { isActive: true, role: { in: ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN'] } }, select: { id: true },
      });
      staff.forEach((s) => recipients.add(s.id));
    }
  }
  await Promise.all([...recipients].map((userId) => notify({
    userId, type: 'TICKET',
    title: `New reply on ${ticket.ticketNo}`,
    message: `${req.user.firstName || 'Someone'} commented: ${body.slice(0, 80)}${body.length > 80 ? '…' : ''}`,
    link: `/issues/legacy-ict/${ticket.id}`, email: false,
  })));

  res.status(201).json({ success: true, data: comment });
});

// DELETE /api/tickets/:id
export const deleteTicket = asyncHandler(async (req, res) => {
  const ticket = await prisma.ticket.findFirst({ where: await scopedTicketWhere(req, req.params.id), select: { id: true } });
  if (!ticket) throw ApiError.notFound('ICT issue not found');
  await prisma.ticket.delete({ where: { id: ticket.id } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'Ticket', entityId: ticket.id });
  res.json({ success: true, message: 'ICT issue deleted' });
});
