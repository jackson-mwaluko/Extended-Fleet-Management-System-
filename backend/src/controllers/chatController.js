import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { accessibleCompanyIds } from '../utils/companyScope.js';
import { operationalCoordinatorIdForVehicle } from '../services/fleet/responsibility.service.js';
import { decorate, isMember, markRead, messagePage, peopleFor, sendToThread } from './fleet/messagingController.js';

// Chats for every signed-in user (mobile Chats screen). Access is by
// membership only: you see a conversation because you are in it, so this
// needs no Fleet permission. The Fleet inbox for managers stays on
// /fleet/messages and never lists DIRECT chats.

// Drivers reach the office (their TC, transport/ops managers, workshop,
// SHEQ, road patrol…) but do not start chats with other drivers or with
// executives and finance. Anyone can still reply in a chat started with them.
const DRIVER_MANAGER_ROLES = ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];

const fullName = (u) => [u.firstName, u.lastName].filter(Boolean).join(' ');

async function driverChatRecipientIds(user) {
  const employee = await prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!employee) return [];
  const driver = await prisma.driverProfile.findFirst({
    where: { employeeId: employee.id, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, assignedVehicleId: true, assignedCoordinatorId: true },
  });
  if (!driver) return [];

  let coordinatorId = driver.assignedCoordinatorId;
  if (driver.assignedVehicleId) {
    const vehicle = await prisma.vehicle.findFirst({
      where: { id: driver.assignedVehicleId, companyId: driver.companyId, deletedAt: null },
      select: { assignedCoordinatorId: true },
    });
    if (vehicle) coordinatorId = await operationalCoordinatorIdForVehicle({
      companyId: driver.companyId,
      vehicleId: driver.assignedVehicleId,
      permanentCoordinatorId: vehicle.assignedCoordinatorId || coordinatorId,
    });
  }

  const [managerUsers, coordinator] = await Promise.all([
    prisma.user.findMany({
      where: {
        isActive: true,
        accountType: 'EMPLOYEE',
        role: { in: DRIVER_MANAGER_ROLES },
        OR: [{ companyId: driver.companyId }, { companies: { some: { id: driver.companyId } } }],
      },
      select: { id: true },
    }),
    coordinatorId ? prisma.employee.findUnique({ where: { id: coordinatorId }, select: { userId: true } }) : null,
  ]);
  const coordinatorUser = coordinator?.userId ? await prisma.user.findFirst({
    where: { id: coordinator.userId, isActive: true, role: 'TRANSPORT_COORDINATOR' },
    select: { id: true },
  }) : null;
  return [...new Set([...managerUsers.map((u) => u.id), coordinatorUser?.id].filter((id) => id && id !== user.id))];
}

function allowedDriverThread(thread, userId, recipientIds) {
  const allowed = new Set(recipientIds);
  const others = new Set([...((Array.isArray(thread.participants) && thread.participants) || []), thread.createdById].filter((id) => id && id !== userId));
  return others.size > 0 && [...others].every((id) => allowed.has(id));
}

// Who the caller may start a chat with: active staff logins in the caller's
// companies (the acting company only, when one is selected).
async function reachableWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  const acting = req.actingCompanyId && (ids === 'ALL' || ids.includes(req.actingCompanyId)) ? [req.actingCompanyId] : null;
  const companyIds = req.user.role === 'DRIVER' ? null : (acting || (ids === 'ALL' ? null : ids));
  const where = {
    id: { not: req.user.id },
    isActive: true,
    accountType: 'EMPLOYEE',
    ...(companyIds ? { OR: [{ companyId: { in: companyIds } }, { companies: { some: { id: { in: companyIds } } } }] } : {}),
  };
  if (req.user.role === 'DRIVER') where.id = { in: await driverChatRecipientIds(req.user) };
  return where;
}

// GET /chat/people?q= — the "New chat" picker.
export const listPeople = asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const where = await reachableWhere(req);
  if (q) {
    where.AND = [{ OR: [
      { firstName: { contains: q, mode: 'insensitive' } },
      { lastName: { contains: q, mode: 'insensitive' } },
      { jobTitle: { contains: q, mode: 'insensitive' } },
      { username: { contains: q, mode: 'insensitive' } },
    ] }];
  }
  const users = await prisma.user.findMany({
    where,
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 50,
    select: { id: true, firstName: true, lastName: true, jobTitle: true, company: { select: { name: true } } },
  });
  // peopleFor adds the drivers' fleet names and the best phone number.
  const details = new Map((await peopleFor(users.map((u) => u.id))).map((p) => [p.id, p]));
  res.json({ success: true, data: users.map((u) => ({
    ...details.get(u.id),
    name: details.get(u.id)?.name || fullName(u),
    jobTitle: u.jobTitle || null,
    companyName: u.company?.name || null,
  })) });
});

// POST /chat/direct { userId } — opens the one conversation between the
// caller and that person, creating it the first time.
export const openDirect = asyncHandler(async (req, res) => {
  const otherId = String(req.body?.userId || '');
  if (!otherId || otherId === req.user.id) throw ApiError.badRequest('Choose someone to chat with');
  const reachable = await reachableWhere(req);
  const other = await prisma.user.findFirst({ where: { ...reachable, AND: [...(reachable.AND || []), { id: otherId }] }, select: { id: true, firstName: true, lastName: true, companyId: true } });
  if (!other) throw ApiError.forbidden('You cannot start a chat with this person');
  const pair = [req.user.id, otherId];
  const companyId = req.actingCompanyId || req.user.companyId || other.companyId;
  // Lock both people (in id order, so two opposite requests can't deadlock)
  // across the lookup and the create: two people opening a chat with each
  // other at the same moment would otherwise get two parallel threads.
  const { thread, created } = await prisma.$transaction(async (tx) => {
    for (const id of [...pair].sort()) await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
    // Reuse any existing two-person thread, including a TC ↔ driver trip chat,
    // so the same two people never end up with parallel conversations.
    const shared = await tx.messageThread.findMany({
      where: { AND: pair.map((id) => ({ participants: { array_contains: [id] } })) },
      orderBy: { lastMessageAt: 'desc' },
      take: 20,
    });
    const existing = shared.find((t) => participantCount(t) === 2);
    if (existing) return { thread: existing, created: false };
    if (!companyId) throw ApiError.badRequest('Select a company before starting a chat');
    const fresh = await tx.messageThread.create({ data: {
      companyId,
      scope: 'DIRECT',
      subject: `${fullName(req.user)} · ${fullName(other)}`,
      participants: pair,
      createdById: req.user.id,
      lastMessageAt: new Date(),
    } });
    return { thread: fresh, created: true };
  });
  res.status(created ? 201 : 200).json({ success: true, data: (await decorate([thread], req.user.id))[0] });
});

function participantCount(thread) {
  return Array.isArray(thread.participants) ? new Set(thread.participants.filter(Boolean)).size : 0;
}

async function memberThread(req) {
  const thread = await prisma.messageThread.findUnique({ where: { id: req.params.id } });
  if (!thread || !isMember(thread, req.user.id)) throw ApiError.notFound('Chat not found');
  if (req.user.role === 'DRIVER' && !allowedDriverThread(thread, req.user.id, await driverChatRecipientIds(req.user))) {
    throw ApiError.forbidden('Drivers can chat only with their assigned Transport Coordinator and company Transport/Operations Managers');
  }
  return thread;
}

// GET /chat/threads — every conversation I am in, newest first.
export const listMyThreads = asyncHandler(async (req, res) => {
  const threads = await prisma.messageThread.findMany({
    where: { OR: [{ participants: { array_contains: [req.user.id] } }, { createdById: req.user.id }] },
    orderBy: { lastMessageAt: 'desc' },
    take: 100,
  });
  const driverRecipients = req.user.role === 'DRIVER' ? await driverChatRecipientIds(req.user) : null;
  const visibleThreads = driverRecipients ? threads.filter((thread) => allowedDriverThread(thread, req.user.id, driverRecipients)) : threads;
  res.json({ success: true, data: await decorate(visibleThreads, req.user.id) });
});

export const listThreadMessages = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await messagePage(await memberThread(req), req) });
});

export const postThreadMessage = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await sendToThread(await memberThread(req), req) });
});

export const readThread = asyncHandler(async (req, res) => {
  await markRead(await memberThread(req), req.user.id);
  res.json({ success: true });
});
