import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import prisma from '../config/prisma.js';
import {
  LEVEL_ROLES, approvalsInbox, approveExpense, getChain, peopleFor, returnExpense, saveChain, statesFor,
} from '../services/approvals/chain.service.js';

const superAdmin = (req) => { if (req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Admin sets approval chains'); };
const companyOf = (req) => String(req.query.companyId || req.body?.companyId || req.actingCompanyId || req.user.companyId || '') || null;

/** GET /approvals/chains?companyId= */
export const getChains = asyncHandler(async (req, res) => {
  superAdmin(req);
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const [chain, companies] = await Promise.all([
    getChain(companyId),
    prisma.company.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  res.json({ success: true, data: { companyId, expense: chain, roles: LEVEL_ROLES, companies } });
});

/** PUT /approvals/chains { companyId, expense } */
export const putChains = asyncHandler(async (req, res) => {
  superAdmin(req);
  const chain = await saveChain(companyOf(req), req.body?.expense, req.user);
  res.json({ success: true, data: { expense: chain } });
});

/** GET /approvals/people?companyId= : who can be named on a level. */
export const people = asyncHandler(async (req, res) => {
  superAdmin(req);
  const companyId = companyOf(req);
  if (!companyId) throw ApiError.badRequest('Choose a company');
  res.json({ success: true, data: await peopleFor(companyId) });
});

/** GET /approvals/inbox?tripId= */
export const inbox = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await approvalsInbox(req.user, { tripId: req.query.tripId || null, companyId: req.query.companyId || null }) });
});

/** GET /approvals/expense/:id : the chain and its history for one expense. */
export const expenseChain = asyncHandler(async (req, res) => {
  const e = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!e) throw ApiError.notFound('Expense not found');
  const st = (await statesFor([e], req.user)).get(e.id);
  res.json({ success: true, data: { id: e.id, status: e.status, ...st } });
});

export const approve = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await approveExpense(req.params.id, req.user, { note: req.body?.note || null, ip: req.ip }) });
});
export const sendBack = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnExpense(req.params.id, req.user, { reason: req.body?.reason, ip: req.ip }) });
});
export const reject = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await returnExpense(req.params.id, req.user, { reject: true, reason: req.body?.reason, ip: req.ip }) });
});
