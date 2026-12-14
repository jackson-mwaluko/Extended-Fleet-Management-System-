/*
 * Compliance → money for renewals.
 *
 * POST /fleet/compliance/documents/:id/payment-requests   ask Finance to pay a renewal (or an extra amount)
 * GET  /fleet/compliance/documents/:id/payment-requests   that document's requests and where each stands
 * GET  /fleet/compliance/payment-requests                 every renewal request: approval, payment and renewal
 *
 * The document keeps its own validity and verification; the request carries
 * approval and payment; the renewal stage follows from both
 * (services/payments/paymentRequest.service.js).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { docStatus } from '../../services/fleet/compliance.service.js';
import { categoryForComplianceDoc } from '../../services/payments/categories.js';
import { createPaymentRequest, describeRequests, listRequests, requestsForSource } from '../../services/payments/paymentRequest.service.js';

const SOURCE = 'COMPLIANCE_DOCUMENT';
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** "T 123 ABC · Insurance · No. 4471 · expires 12 Jan 2027" */
export async function documentLabel(doc) {
  const owner = doc.vehicleId
    ? (await prisma.vehicle.findUnique({ where: { id: doc.vehicleId }, select: { registrationNumber: true } }).catch(() => null))?.registrationNumber
    : doc.trailerId
      ? (await prisma.trailer.findUnique({ where: { id: doc.trailerId }, select: { registrationNumber: true } }).catch(() => null))?.registrationNumber
      : doc.driverId
        ? (await prisma.driverProfile.findUnique({ where: { id: doc.driverId }, select: { operationalName: true, licenceName: true } }).catch(() => null))?.operationalName
        : null;
  return [owner, pretty(doc.typeCode || doc.kind), doc.number ? `No. ${doc.number}` : null, doc.expiryDate ? `expires ${new Date(doc.expiryDate).toISOString().slice(0, 10)}` : null].filter(Boolean).join(' · ');
}

async function documentFor(req) {
  const doc = await prisma.complianceDocument.findUnique({ where: { id: String(req.params.id) } });
  if (!doc) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, doc.companyId))) throw ApiError.forbidden('No fleet access to this company');
  return doc;
}

/** The document and the ones it was renewed from (their requests belong to the same renewal). */
async function documentChain(doc) {
  const ids = [doc.id];
  const logs = await prisma.activityLog.findMany({ where: { entity: 'ComplianceDocument', action: 'RENEW', entityId: doc.id }, select: { metadata: true }, take: 5 }).catch(() => []);
  for (const l of logs) if (l.metadata?.previousDocumentId) ids.push(String(l.metadata.previousDocumentId));
  return ids;
}

export const createDocumentPaymentRequest = asyncHandler(async (req, res) => {
  const doc = await documentFor(req);
  if (!doc.isCurrent) throw ApiError.badRequest('This document has been replaced: request the money on its current version');
  // Insurance put on the register by a policy is paid through the policy's instalments, never twice.
  const cover = await prisma.insurancePolicyAsset.findFirst({ where: { complianceDocumentId: doc.id }, select: { policy: { select: { reference: true, policyNumber: true } } } }).catch(() => null);
  if (cover) throw ApiError.conflict(`This insurance comes from policy ${cover.policy.policyNumber || cover.policy.reference}: pay its premium from the policy's instalments in Insurance`);
  const b = req.body || {};
  const open = await prisma.paymentRequest.findFirst({ where: { sourceRecordType: SOURCE, sourceRecordId: doc.id, status: { in: ['SUBMITTED', 'RETURNED', 'APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'] }, deletedAt: null }, select: { number: true } });
  // A second request while one is open is an additional amount (a penalty, a higher fee): it says so and goes one band higher.
  if (open && b.additional !== true) throw ApiError.conflict(`${open.number} is already open for this document. Request it as an additional amount if more money is needed.`);
  const label = await documentLabel(doc);
  const category = categoryForComplianceDoc(doc);
  const row = await createPaymentRequest({
    companyId: doc.companyId, category,
    source: { type: SOURCE, id: doc.id, label, department: category === 'INSURANCE_PREMIUM' ? 'INSURANCE' : 'COMPLIANCE' },
    description: b.description || `${b.additional ? 'Additional amount for' : 'Renewal of'} ${pretty(doc.typeCode || doc.kind)}`,
    justification: b.justification || null, amount: b.amount, currency: b.currency || 'TZS',
    dueDate: b.dueDate || doc.expiryDate || null, payee: b.payee || null, isEmergency: b.isEmergency === true, additional: !!open,
    documents: Array.isArray(b.documents) ? b.documents : [], actor: req.user,
  });
  res.status(201).json({ success: true, data: (await describeRequests([row], req.user))[0] });
});

export const documentPaymentRequests = asyncHandler(async (req, res) => {
  const doc = await documentFor(req);
  const requests = await requestsForSource(SOURCE, await documentChain(doc), req.user);
  res.json({ success: true, data: {
    document: { id: doc.id, validity: docStatus(doc.expiryDate), verificationStatus: doc.verificationStatus, isCurrent: doc.isCurrent },
    requests,
  } });
});

/** GET /fleet/compliance/payment-requests?queue=all|approval|topay|paid|returned|closed */
export const compliancePaymentRequests = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await listRequests({ ...scope, sourceRecordType: SOURCE }, { queue: String(req.query.queue || 'all'), search: req.query.q || null });
  res.json({ success: true, data: await describeRequests(rows, req.user) });
});
