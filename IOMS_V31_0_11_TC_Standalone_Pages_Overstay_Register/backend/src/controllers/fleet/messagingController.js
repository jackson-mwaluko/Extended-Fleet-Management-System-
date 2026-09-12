import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { notify } from '../../services/notification.service.js';

const isParticipantRestricted = (req) => ['TRANSPORT_COORDINATOR','DRIVER'].includes(req.user.role);
const participantIds = (thread) => Array.isArray(thread?.participants) ? thread.participants.filter(Boolean) : [];
function requireParticipant(req, thread) {
  if (isParticipantRestricted(req) && thread.createdById !== req.user.id && !participantIds(thread).includes(req.user.id)) throw ApiError.forbidden('This Fleet conversation is not assigned to you');
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

export const listThreads = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope }; if (req.query.scope) where.scope = req.query.scope; if (req.query.tripId) where.tripId = req.query.tripId;
  const found = await prisma.messageThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: isParticipantRestricted(req) ? 300 : 100, include: { _count: { select: { messages: true } } } });
  const rows = isParticipantRestricted(req) ? found.filter((thread) => thread.createdById === req.user.id || participantIds(thread).includes(req.user.id)).slice(0, 100) : found;
  res.json({ success: true, data: rows });
});

export const createThread = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  if (req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Start driver conversations from My Transport Desk so the driver relationship is verified automatically');
  if (!b.subject) throw ApiError.badRequest('subject is required');
  const participants = [...new Set([req.user.id, ...(Array.isArray(b.participants) ? b.participants : [])].filter(Boolean))];
  const thread = await prisma.messageThread.create({ data: {
    companyId, scope: b.scope || 'GENERAL', subject: b.subject, tripId: b.tripId || null,
    participants, createdById: req.user.id,
  } });
  if (b.body) await prisma.message.create({ data: { companyId, threadId: thread.id, senderId: req.user.id, body: b.body } });
  res.status(201).json({ success: true, data: thread });
});

export const listMessages = asyncHandler(async (req, res) => {
  const thread = await prisma.messageThread.findUnique({ where: { id: req.params.id } });
  if (!thread) throw ApiError.notFound('Thread not found');
  await guard(req, thread.companyId);
  requireParticipant(req, thread);
  const rows = await prisma.message.findMany({ where: { threadId: thread.id }, orderBy: { createdAt: 'asc' }, take: 500 });
  res.json({ success: true, data: { thread, messages: rows } });
});

export const postMessage = asyncHandler(async (req, res) => {
  const thread = await prisma.messageThread.findUnique({ where: { id: req.params.id } });
  if (!thread) throw ApiError.notFound('Thread not found');
  await guard(req, thread.companyId);
  requireParticipant(req, thread);
  if (!req.body.body) throw ApiError.badRequest('body is required');
  const msg = await prisma.message.create({ data: { companyId: thread.companyId, threadId: thread.id, senderId: req.user.id, body: req.body.body, attachments: req.body.attachments || null } });
  await prisma.messageThread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date() } });
  // Notify other participants.
  const others = (thread.participants || []).filter((u) => u && u !== req.user.id);
  for (const u of others) await notify({ userId: u, type: 'FLEET', title: `New message: ${thread.subject}`, message: req.body.body.slice(0, 140), link: '/fleet/messages' }).catch(() => {});
  res.status(201).json({ success: true, data: msg });
});
