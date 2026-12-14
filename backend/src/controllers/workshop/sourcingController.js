/*
 * Stores & Procurement → suppliers and sourcing (/api/stores/…): the supplier
 * register with performance, item price history and price checks, and
 * requests for quotation (RFQ) with quote comparison and award. The rules
 * live in services/procurement/sourcing.service.js.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { PURCHASE_CATEGORIES } from '../../services/approvals/chain.service.js';
import { BUYER_ROLES } from '../../services/procurement/procurement.service.js';
import {
  SUPPLIER_STATUSES, addQuote, cancelRfq, compareQuotes, createRfq, declineQuote, itemPriceHistory, listSuppliers, loadRfq,
  priceCheck, recordQuote, saveSupplier,
} from '../../services/procurement/sourcing.service.js';
import { STORES_VIEW_ROLES } from './storesController.js';
import { procurementSettings } from '../../services/procurement/procurement.service.js';
import {
  CRITERIA, QUOTE_DOCUMENTS, REASON_TEXT, addQuoteDocument, awardStates, evaluateQuotes, recommendAward,
} from '../../services/procurement/award.service.js';

/** The company ids this user's Stores reads cover. */
async function companyIds(req) {
  const where = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });
  if (typeof where.companyId === 'string') return [where.companyId];
  if (Array.isArray(where.companyId?.in)) return where.companyId.in;
  return (await prisma.company.findMany({ select: { id: true } })).map((c) => c.id);
}
async function writeCompany(req) {
  const c = req.body?.companyId || req.actingCompanyId || req.user.companyId;
  if (!c) throw ApiError.badRequest('Choose the company in the top bar');
  if (!(await canAccessCompany(req.user, c))) throw ApiError.forbidden('No access to this company');
  return c;
}
async function assertView(req) {
  if (STORES_VIEW_ROLES.includes(req.user.role)) return;
  const kept = await prisma.storeWarehouse.count({ where: { keeperId: req.user.id, isActive: true } }).catch(() => 0);
  if (!kept) throw ApiError.forbidden('Stores is for Workshop, store keepers, Finance and managers');
}
async function rfqFor(req) {
  const rfq = await loadRfq(prisma, req.params.id);
  if (!(await canAccessCompany(req.user, rfq.companyId))) throw ApiError.notFound('Request for quotation not found');
  return rfq;
}
const shapeRfq = async (rfq, user = null) => {
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: rfq.requisitionId }, select: { number: true, status: true, category: true, estimatedTotal: true, urgency: true } });
  const cmp = compareQuotes(rfq);
  const approval = rfq.approvalChain ? (await awardStates([rfq], user)).get(rfq.id) : null;
  const order = rfq.orderId ? await prisma.purchaseOrder.findUnique({ where: { id: rfq.orderId }, select: { id: true, number: true, status: true } }) : null;
  return {
    id: rfq.id, number: rfq.number, title: rfq.title, status: rfq.status, currency: rfq.currency, dueAt: rfq.dueAt, notes: rfq.notes, createdAt: rfq.createdAt,
    awardReason: rfq.awardReason, awardedAt: rfq.awardedAt, awardedQuoteId: rfq.awardedQuoteId, cancelReason: rfq.cancelReason,
    requisition: pr ? { id: rfq.requisitionId, number: pr.number, status: pr.status, category: pr.category, categoryLabel: PURCHASE_CATEGORIES[pr.category] || pr.category, estimatedTotal: Number(pr.estimatedTotal), urgency: pr.urgency } : null,
    order,
    comparison: cmp,
    // Phase 2: the scores, the recommendation and its approval.
    evaluation: evaluateQuotes(cmp, (await procurementSettings(rfq.companyId)).evaluationWeights),
    criteria: CRITERIA, documentTypes: QUOTE_DOCUMENTS,
    recommendation: rfq.recommendedQuoteId ? {
      quoteId: rfq.recommendedQuoteId, justification: rfq.recommendation, at: rfq.recommendedAt, byId: rfq.recommendedById,
      expectedAt: rfq.awardExpectedAt, approvedAt: rfq.awardApprovedAt,
    } : null,
    approval: approval ? { ...approval, reasonText: (approval.reasons || []).map((r) => REASON_TEXT[r]), actionPath: `/approvals/award/${rfq.id}` } : null,
  };
};
const shapeFor = (req) => (rfq) => shapeRfq(rfq, req.user);

/* Suppliers */
export const suppliers = asyncHandler(async (req, res) => {
  await assertView(req);
  const out = await listSuppliers(await companyIds(req), { companyId: req.actingCompanyId || req.user.companyId });
  res.json({ success: true, data: { ...out, statuses: SUPPLIER_STATUSES, categories: Object.entries(PURCHASE_CATEGORIES).filter(([k]) => k !== 'ICT').map(([value, label]) => ({ value, label })), canManage: BUYER_ROLES.includes(req.user.role) } });
});
export const createSupplier = asyncHandler(async (req, res) => {
  const out = await saveSupplier(await writeCompany(req), req.body || {}, req.user);
  res.status(201).json({ success: true, data: out });
});
export const updateSupplier = asyncHandler(async (req, res) => {
  const out = await saveSupplier(await writeCompany(req), req.body || {}, req.user, req.params.vendorId);
  res.json({ success: true, data: out });
});

/* Prices */
export const itemPrices = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await itemPriceHistory(await companyIds(req), req.params.id) });
});
export const checkPrices = asyncHandler(async (req, res) => {
  await assertView(req);
  res.json({ success: true, data: await priceCheck(await companyIds(req), Array.isArray(req.body?.lines) ? req.body.lines : []) });
});

/* Requests for quotation */
export const listRfqs = asyncHandler(async (req, res) => {
  await assertView(req);
  const rows = await prisma.purchaseRfq.findMany({ where: { companyId: { in: await companyIds(req) }, ...(req.query.status ? { status: String(req.query.status) } : {}) }, include: { lines: true, quotes: { include: { lines: true } } }, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json({ success: true, data: await Promise.all(rows.map(shapeFor(req))) });
});
export const getRfq = asyncHandler(async (req, res) => { await assertView(req); res.json({ success: true, data: await shapeFor(req)(await rfqFor(req)) }); });
export const postRfq = asyncHandler(async (req, res) => {
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: String(req.body?.requisitionId || '') }, select: { companyId: true } });
  if (!pr || !(await canAccessCompany(req.user, pr.companyId))) throw ApiError.notFound('Purchase requisition not found');
  res.status(201).json({ success: true, data: await shapeFor(req)(await createRfq(req.body || {}, req.user)) });
});
export const postQuote = asyncHandler(async (req, res) => { await rfqFor(req); res.json({ success: true, data: await shapeFor(req)(await addQuote(req.params.id, req.body || {}, req.user)) }); });
export const putQuote = asyncHandler(async (req, res) => { await rfqFor(req); res.json({ success: true, data: await shapeFor(req)(await recordQuote(req.params.id, req.params.quoteId, req.body || {}, req.user)) }); });
export const postDecline = asyncHandler(async (req, res) => { await rfqFor(req); res.json({ success: true, data: await shapeFor(req)(await declineQuote(req.params.id, req.params.quoteId, req.user)) }); });
/**
 * POST /stores/rfqs/:id/recommend { quoteId, justification, expectedAt?, warehouseId? }:
 * the best-scored quote within the approved amount is ordered at once; any other
 * choice goes to the second approval. /award is the same call (older clients).
 */
export const postRecommend = asyncHandler(async (req, res) => {
  await rfqFor(req);
  const b = req.body || {};
  const out = await recommendAward(req.params.id, { ...b, justification: b.justification ?? b.reason }, req.user);
  res.json({ success: true, data: { rfq: await shapeFor(req)(out.rfq), order: out.order ? { id: out.order.id, number: out.order.number } : null, approvalNeeded: out.approvalNeeded, reasons: out.reasons || [] } });
});
export const postAward = postRecommend;
/** POST /stores/rfqs/:id/quotes/:quoteId/documents (file, docType): a quotation or proforma. */
export const postQuoteDocument = asyncHandler(async (req, res) => {
  await rfqFor(req);
  res.json({ success: true, data: await shapeFor(req)(await addQuoteDocument(req.params.id, req.params.quoteId, req.file, req.body || {}, req.user)) });
});
export const postCancel = asyncHandler(async (req, res) => { await rfqFor(req); res.json({ success: true, data: await shapeFor(req)(await cancelRfq(req.params.id, req.body || {}, req.user)) }); });
