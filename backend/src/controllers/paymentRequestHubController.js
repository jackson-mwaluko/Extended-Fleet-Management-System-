/*
 * The Payment Requests page (services/payments/requestHub.service.js): any
 * signed-in user raises and follows their requests; Finance sees its
 * companies'; who may open one is checked per request (canSeeRequest).
 */
import multer from 'multer';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { canSeeRequest } from './paymentRequestsController.js';
import * as hub from '../services/payments/requestHub.service.js';
import { amend as amendRequest } from '../services/payments/requestAmend.service.js';
import { importLines, templateXlsx } from '../services/payments/requestImport.js';

export const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

async function visible(req) {
  const r = await prisma.paymentRequest.findUnique({ where: { id: String(req.params.id) } });
  if (!r || r.deletedAt) throw ApiError.notFound('Payment request not found');
  if (!(await canSeeRequest(req.user, r))) throw ApiError.forbidden('You cannot open this payment request');
  return r;
}

export const options = asyncHandler(async (req, res) => ok(res, await hub.options(req, { companyId: req.query.companyId })));
export const list = asyncHandler(async (req, res) => ok(res, await hub.hub(req, { tab: req.query.tab, q: req.query.q, type: req.query.type, department: req.query.department })));
export const check = asyncHandler(async (req, res) => ok(res, await hub.check(req, req.body || {})));
export const create = asyncHandler(async (req, res) => ok(res, await hub.create(req, req.body || {}), 201));
export const detail = asyncHandler(async (req, res) => { await visible(req); ok(res, await hub.detail(req, req.params.id)); });
export const updateDraft = asyncHandler(async (req, res) => ok(res, await hub.updateDraft(req, req.params.id, req.body || {})));
export const submitDraft = asyncHandler(async (req, res) => ok(res, await hub.submitDraft(req, req.params.id)));
export const deleteDraft = asyncHandler(async (req, res) => ok(res, await hub.deleteDraft(req, req.params.id)));
export const importFile = asyncHandler(async (req, res) => {
  const lines = await importLines(req.file);
  let fleetAssets;
  try { fleetAssets = req.body?.fleetAssets ? JSON.parse(req.body.fleetAssets) : []; }
  catch { throw ApiError.badRequest('Choose trucks and trailers from the fleet register.'); }
  ok(res, await hub.check(req, { ...(req.body || {}), requestType: req.body?.requestType || 'BULK_PAYMENT', lines, fleetAssets }));
});
export const template = asyncHandler(async (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="payment-schedule-template.xlsx"');
  res.send(await templateXlsx());
});
export const voucher = asyncHandler(async (req, res) => {
  await visible(req);
  const out = await hub.voucherPdf(req, req.params.id);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`);
  res.send(out.buffer);
});
export const amend = asyncHandler(async (req, res) => {
  await visible(req);
  await amendRequest(req, req.params.id, req.body || {});
  ok(res, await hub.detail(req, req.params.id));
});
