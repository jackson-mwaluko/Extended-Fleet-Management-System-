import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { notify } from '../../services/notification.service.js';
import { publish } from '../../services/eventBus.js';

const MAX_BODY = 4000;
const PAGE = 200;

const isParticipantRestricted = (req) => ['TRANSPORT_COORDINATOR','DRIVER'].includes(req.user.role);
const participantIds = (thread) => Array.isArray(thread?.participants) ? thread.participants.filter(Boolean) : [];
export const isMember = (thread, userId) => thread.createdById === userId || participantIds(thread).includes(userId);
function requireParticipant(req, thread) {
  // Direct chats are private to their two people, whatever the viewer's role.
  if ((isParticipantRestricted(req) || thread.scope === 'DIRECT') && !isMember(thread, req.user.id)) throw ApiError.forbidden('This Fleet conversation is not assigned to you');
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

// Everyone who should see live activity in a thread.
export const audience = (thread) => [...new Set([...participantIds(thread), thread.createdById].filter(Boolean))];

// Live update to each member's open app/web session (SSE `chat` event).
export function broadcast(thread, event) {
  for (const userId of audience(thread)) publish(`chat:${userId}`, { threadId: thread.id, ...event });
}

// Name, role and phone of each participant, so the chat header can offer
// "Call" and "Save contact". Drivers' fleet number wins over HR's.
export async function peopleFor(userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, firstName: true, lastName: true, role: true, phone: true, avatarUrl: true, employee: { select: { id: true, personalPhone: true } } },
  });
  const employeeIds = users.map((u) => u.employee?.id).filter(Boolean);
  const drivers = employeeIds.length
    ? await prisma.driverProfile.findMany({ where: { employeeId: { in: employeeIds }, deletedAt: null }, select: { employeeId: true, operationalName: true, operationalPhone: true } })
    : [];
  const driverByEmployee = new Map(drivers.map((d) => [d.employeeId, d]));
  return users.map((u) => {
    const driver = u.employee ? driverByEmployee.get(u.employee.id) : null;
    return {
      id: u.id,
      name: driver?.operationalName || [u.firstName, u.lastName].filter(Boolean).join(' '),
      role: u.role,
      phone: driver?.operationalPhone || u.employee?.personalPhone || u.phone || null,
      avatarUrl: u.avatarUrl || null,
    };
  });
}

// Adds lastMessage, unread (for the caller) and people to each thread.
export async function decorate(threads, userId) {
  if (!threads.length) return [];
  const ids = threads.map((t) => t.id);
  const [latest, unread, people] = await Promise.all([
    prisma.$queryRaw`
      SELECT DISTINCT ON ("threadId") "id", "threadId", "senderId", "body", "createdAt"
      FROM "Message" WHERE "threadId" IN (${Prisma.join(ids)})
      ORDER BY "threadId", "createdAt" DESC`,
    prisma.$queryRaw`
      SELECT m."threadId", COUNT(*)::int AS "count"
      FROM "Message" m
      LEFT JOIN "MessageThreadRead" r ON r."threadId" = m."threadId" AND r."userId" = ${userId}
      WHERE m."threadId" IN (${Prisma.join(ids)})
        AND m."senderId" IS DISTINCT FROM ${userId}
        AND (r."lastReadAt" IS NULL OR m."createdAt" > r."lastReadAt")
      GROUP BY m."threadId"`,
    peopleFor(threads.flatMap(audience)),
  ]);
  const latestBy = new Map(latest.map((m) => [m.threadId, m]));
  const unreadBy = new Map(unread.map((r) => [r.threadId, r.count]));
  const personBy = new Map(people.map((p) => [p.id, p]));
  return threads.map((t) => ({
    ...t,
    lastMessage: latestBy.get(t.id) || null,
    unread: unreadBy.get(t.id) || 0,
    people: audience(t).map((id) => personBy.get(id)).filter(Boolean),
  }));
}

export async function markRead(thread, userId) {
  const now = new Date();
  await prisma.messageThreadRead.upsert({
    where: { threadId_userId: { threadId: thread.id, userId } },
    create: { threadId: thread.id, userId, lastReadAt: now },
    update: { lastReadAt: now },
  });
  // The user's other devices clear their unread badge too.
  publish(`chat:${userId}`, { threadId: thread.id, type: 'read', at: now });
}

async function loadThread(req) {
  const thread = await prisma.messageThread.findUnique({ where: { id: req.params.id } });
  if (!thread) throw ApiError.notFound('Thread not found');
  await guard(req, thread.companyId);
  requireParticipant(req, thread);
  return thread;
}

export const listThreads = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  // Private direct chats never show in the Fleet inbox.
  const where = { ...scope, scope: req.query.scope && req.query.scope !== 'DIRECT' ? req.query.scope : { not: 'DIRECT' } }; if (req.query.tripId) where.tripId = req.query.tripId;
  const found = await prisma.messageThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: isParticipantRestricted(req) ? 300 : 100, include: { _count: { select: { messages: true } } } });
  const rows = isParticipantRestricted(req) ? found.filter((thread) => thread.createdById === req.user.id || participantIds(thread).includes(req.user.id)).slice(0, 100) : found;
  res.json({ success: true, data: await decorate(rows, req.user.id) });
});

export const createThread = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  if (b.scope === 'DIRECT') throw ApiError.badRequest('Start direct chats from the Chats screen');
  if (req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Start driver conversations from My Transport Desk so the driver relationship is verified automatically');
  if (!b.subject) throw ApiError.badRequest('subject is required');
  const participants = [...new Set([req.user.id, ...(Array.isArray(b.participants) ? b.participants : [])].filter(Boolean))];
  const thread = await prisma.messageThread.create({ data: {
    companyId, scope: b.scope || 'GENERAL', subject: b.subject, tripId: b.tripId || null,
    participants, createdById: req.user.id,
  } });
  if (b.body) {
    const msg = await prisma.message.create({ data: { companyId, threadId: thread.id, senderId: req.user.id, body: b.body } });
    broadcast(thread, { type: 'message', message: msg });
  }
  res.status(201).json({ success: true, data: thread });
});

// GET .../messages?before=<ISO date> — newest page first time, older pages
// when the user scrolls up. Opening the thread marks it read.
export const listMessages = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await messagePage(await loadThread(req), req) });
});

export async function messagePage(thread, req) {
  const before = req.query.before ? new Date(req.query.before) : null;
  const page = await prisma.message.findMany({
    where: { threadId: thread.id, ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: PAGE,
  });
  if (!before) await markRead(thread, req.user.id);
  const [decorated] = await decorate([thread], req.user.id);
  return { thread: decorated, messages: page.reverse(), hasMore: page.length === PAGE };
}

export const postMessage = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await sendToThread(await loadThread(req), req) });
});

export async function sendToThread(thread, req) {
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!body) throw ApiError.badRequest('body is required');
  if (body.length > MAX_BODY) throw ApiError.badRequest(`Messages are limited to ${MAX_BODY} characters`);
  const msg = await prisma.message.create({ data: { companyId: thread.companyId, threadId: thread.id, senderId: req.user.id, body, attachments: req.body.attachments || null } });
  await prisma.messageThread.update({ where: { id: thread.id }, data: { lastMessageAt: msg.createdAt } });
  await markRead(thread, req.user.id);
  // clientId lets the sender's app swap its "sending" bubble for the real one.
  broadcast(thread, { type: 'message', message: msg, clientId: req.body.clientId || null });
  // Bell + phone push for everyone else. groupKey folds a burst of messages
  // into one unread alert per conversation instead of one per message.
  // Direct chats can be between any staff, so their alert is not tied to
  // the Fleet module (whose alerts only Fleet users receive).
  const direct = thread.scope === 'DIRECT';
  const others = audience(thread).filter((u) => u !== req.user.id);
  const sender = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || 'New message';
  for (const u of others) {
    notify({
      userId: u, type: direct ? 'SYSTEM' : 'FLEET', title: sender, message: body.slice(0, 140),
      link: direct ? `/chat?thread=${thread.id}` : `/fleet/messages?thread=${thread.id}`, groupKey: `chat:${thread.id}`,
    }).catch(() => {});
  }
  return msg;
}

export const markThreadRead = asyncHandler(async (req, res) => {
  const thread = await loadThread(req);
  await markRead(thread, req.user.id);
  res.json({ success: true });
});
