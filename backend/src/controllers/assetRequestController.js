import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { canAccessCompany, requestScopeWhere } from '../utils/companyScope.js';
import { nextHandoverNo } from '../utils/numberSequence.js';
import { decideOperationalApproval, notifyOperationalApprovers, operationalLevels, operationalView, startOperationalApproval } from '../services/approvals/operational.service.js';

const requestInclude = {
  asset: { select: { id: true, serialNumber: true, name: true, type: true, status: true } },
  requester: { select: { id: true, firstName: true, lastName: true, email: true } },
  reviewer: { select: { id: true, firstName: true, lastName: true } },
};

const companyOf = (request) => request.asset?.companyId || request.requester?.companyId || null;
const shapeRequest = ({ approvalProgress, ...request }, actor) => ({ ...request, approval: operationalView(approvalProgress, actor, request.requesterId) });
const tellLevel = (request, companyId) => notifyOperationalApprovers(request.approvalProgress, companyId, request.requesterId, {
  title: 'ICT asset request awaiting approval', link: '/requests', type: 'ASSET',
}).catch(() => null);

async function lockPendingRequest(tx, id, user) {
  await tx.$executeRaw`SELECT id FROM "AssetRequest" WHERE id = ${id} FOR UPDATE`;
  const request = await tx.assetRequest.findUnique({ where: { id }, include: { asset: true, requester: { select: { companyId: true } } } });
  if (!request || !(await canAccessCompany(user, companyOf(request)))) throw ApiError.notFound('Request not found');
  if (request.status !== 'PENDING') throw ApiError.conflict('This request has already been decided');
  if (!request.approvalProgress && !(ROLE_RANK[user.role] >= ROLE_RANK.ICT_ADMIN)) throw ApiError.forbidden('Insufficient privileges');
  return request;
}

async function ictRecipients() {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN'] } },
    select: { id: true },
  });
}

// GET /api/asset-requests — own requests for employees, all (filterable) for ICT staff
export const listRequests = asyncHandler(async (req, res) => {
  const isStaff = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  const { status, scope } = req.query;

  const base = {
    ...(status && { status }),
    // Employees only ever see their own; staff see all unless they ask for "mine".
    ...((!isStaff || scope === 'mine') && { requesterId: req.user.id }),
  };
  const companyScope = await requestScopeWhere(req.user, req.actingCompanyId);
  const where = Object.keys(companyScope).length ? { AND: [companyScope, base] } : base;

  const requests = await prisma.assetRequest.findMany({
    where, include: requestInclude, orderBy: { createdAt: 'desc' },
  });
  res.json({ success: true, data: requests.map((request) => shapeRequest(request, req.user)) });
});

// POST /api/asset-requests — request a specific free asset
export const createRequest = asyncHandler(async (req, res) => {
  const { assetId, reason } = req.body;
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset || !(await canAccessCompany(req.user, asset.companyId))) throw ApiError.notFound('Asset not found');
  if (asset.status !== 'IN_STOCK') throw ApiError.conflict('That asset is no longer available to request');
  const companyId = asset.companyId || req.user.companyId;

  // Lock the requester so a double submit can't pass the duplicate check twice.
  const request = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${req.user.id} FOR UPDATE`;
    const dup = await tx.assetRequest.findFirst({
      where: { assetId, requesterId: req.user.id, status: 'PENDING' },
    });
    if (dup) throw ApiError.conflict('You already have a pending request for this asset');
    const approvalProgress = startOperationalApproval(await operationalLevels(tx, companyId, 'ictAsset'), 'ictAsset');
    return tx.assetRequest.create({
      data: { assetId, requesterId: req.user.id, reason: reason || null, ...(approvalProgress && { approvalProgress }) },
      include: requestInclude,
    });
  });

  // Notify ICT staff that an approval is waiting.
  if (request.approvalProgress) await tellLevel(request, companyId);
  else await Promise.all((await ictRecipients()).map((s) => notify({
    userId: s.id, type: 'ASSET',
    title: 'New asset request',
    message: `${request.requester.firstName} ${request.requester.lastName} requested ${asset.name} (${asset.serialNumber}).`,
    link: '/requests', email: false,
  })));

  await logActivity({ userId: req.user.id, action: 'REQUEST', entity: 'AssetRequest', entityId: request.id, metadata: { assetId } });
  res.status(201).json({ success: true, data: shapeRequest(request, req.user) });
});

// POST /api/asset-requests/:id/approve — approve and assign the asset to the requester
export const approveRequest = asyncHandler(async (req, res) => {
  const { comment } = req.body;
  const { request, updated } = await prisma.$transaction(async (tx) => {
    const request = await lockPendingRequest(tx, req.params.id, req.user);
    const approval = decideOperationalApproval(request.approvalProgress, req.user, request.requesterId, { note: comment });
    if (!request.asset || request.asset.status !== 'IN_STOCK') throw ApiError.conflict('The requested asset is no longer available');
    if (!approval.final) {
      const updated = await tx.assetRequest.update({ where: { id: request.id }, data: { approvalProgress: approval.progress }, include: requestInclude });
      return { request, updated };
    }
    const updated = await tx.assetRequest.update({
      where: { id: request.id },
      data: { status: 'APPROVED', reviewerId: req.user.id, reviewComment: comment || null, decidedAt: new Date(), ...(approval.progress && { approvalProgress: approval.progress }) },
      include: requestInclude,
    });
    const claimed = await tx.asset.updateMany({ where: { id: request.assetId, status: 'IN_STOCK' }, data: { status: 'ASSIGNED' } });
    if (claimed.count !== 1) throw ApiError.conflict('The requested asset is no longer available');
    const documentNo = await nextHandoverNo(tx);
    await tx.assetAssignment.create({
      data: {
        assetId: request.assetId, employeeId: request.requesterId, issuedById: req.user.id,
        conditionOut: 'Issued via approved request', handover: { create: { documentNo } },
      },
    });
    await tx.assetHistory.create({
      data: { assetId: request.assetId, action: 'ASSIGNED', details: `Assigned via request (doc ${documentNo})`, performedBy: req.user.id },
    });
    return { request, updated };
  });

  if (updated.status === 'PENDING') await tellLevel(updated, companyOf(request));
  else {
    await notify({
      userId: request.requesterId, type: 'ASSET', title: 'Asset request approved',
      message: `Your request for ${request.asset.name} (${request.asset.serialNumber}) was approved${comment ? `: "${comment}"` : '.'}`,
      link: '/requests', email: true,
    });
  }
  await logActivity({ userId: req.user.id, action: updated.status === 'PENDING' ? 'APPROVE_STEP' : 'APPROVE', entity: 'AssetRequest', entityId: request.id });
  res.json({ success: true, data: shapeRequest(updated, req.user) });
});

// POST /api/asset-requests/:id/reject — reject with a required comment
export const rejectRequest = asyncHandler(async (req, res) => {
  const { comment } = req.body;
  if (!comment || !comment.trim()) throw ApiError.badRequest('Please include a reason when rejecting');
  const { request, updated } = await prisma.$transaction(async (tx) => {
    const request = await lockPendingRequest(tx, req.params.id, req.user);
    decideOperationalApproval(request.approvalProgress, req.user, request.requesterId, { reject: true });
    const updated = await tx.assetRequest.update({
      where: { id: request.id },
      data: { status: 'REJECTED', reviewerId: req.user.id, reviewComment: comment.trim(), decidedAt: new Date() }, include: requestInclude,
    });
    return { request, updated };
  });
  await notify({
    userId: request.requesterId, type: 'ASSET', title: 'Asset request declined',
    message: `Your request for ${request.asset?.name || 'an asset'} was declined: "${comment.trim()}"`,
    link: '/requests', email: true,
  });
  await logActivity({ userId: req.user.id, action: 'REJECT', entity: 'AssetRequest', entityId: request.id });
  res.json({ success: true, data: shapeRequest(updated, req.user) });
});

// POST /api/asset-requests/:id/cancel — requester cancels their own pending request
export const cancelRequest = asyncHandler(async (req, res) => {
  const request = await prisma.assetRequest.findUnique({ where: { id: req.params.id } });
  if (!request) throw ApiError.notFound('Request not found');
  if (request.requesterId !== req.user.id) throw ApiError.forbidden('You can only cancel your own requests');
  if (request.status !== 'PENDING') throw ApiError.badRequest('Only pending requests can be cancelled');

  const cancelled = await prisma.assetRequest.updateMany({ where: { id: request.id, requesterId: req.user.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  if (cancelled.count !== 1) throw ApiError.conflict('Only pending requests can be cancelled');
  const updated = await prisma.assetRequest.findUnique({ where: { id: request.id }, include: requestInclude });
  res.json({ success: true, data: updated });
});
