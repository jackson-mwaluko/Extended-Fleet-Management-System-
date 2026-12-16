/*
 * "Send for signature" from other modules. The server makes the record's own
 * PDF (the same one its page downloads), after the module's own access check,
 * and only once the record has been through its approvals — signing never
 * stands in for an approval chain:
 *
 *   PURCHASE_ORDER   a purchase order (created only from an approved requisition), not cancelled
 *   INVOICE          a customer invoice, approved (not a draft, not cancelled)
 *   INCIDENT_REPORT  an issued SHEQ incident report
 *   TREASURY_BANK_INSTRUCTION  a Treasury payment's letter to the bank, released on its chain
 *   TREASURY_TRANSFER  a Treasury transfer's bank instruction, released on its chain
 *
 * The signing request starts as a draft for the sender to choose signers and
 * place boxes. A record has one live request at a time.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { assertView, inScope, inPurchaseScope } from '../../controllers/workshop/procurementController.js';
import { incidentReportFile, openable } from '../../controllers/sheq/incidentReportController.js';
import { purchaseOrderPdf } from '../procurement/purchaseOrderPdf.service.js';
import { invoicePdf } from '../finance/invoicePdf.service.js';
import { loadOwned } from '../finance/guards.js';
import { FINANCE_VIEW_ROLES } from '../finance/constants.js';
import { canView, createDraft } from './signing.service.js';
import * as treasuryDocs from '../treasury/documents.service.js';

const bad = (m) => ApiError.badRequest(m);
const LIVE = ['DRAFT', 'AWAITING_SIGNATURE', 'PARTIALLY_SIGNED', 'AWAITING_STAMP', 'RETURNED'];

export const SOURCES = {
  PURCHASE_ORDER: {
    label: 'Purchase order', category: 'PROCUREMENT',
    async load(req, id) {
      await assertView(req);
      const po = await inScope(req, await prisma.purchaseOrder.findUnique({ where: { id }, include: { requisition: { select: { category: true } } } }), 'Purchase order');
      inPurchaseScope(req, po.requisition?.category || null, 'Purchase order');
      if (po.status === 'CANCELLED') throw bad('A cancelled purchase order cannot be sent for signature.');
      const out = await purchaseOrderPdf(po.id, String(req.body?.kind || 'PO').toUpperCase() === 'LPO' ? 'LPO' : 'PO');
      if (!out) throw ApiError.notFound('Purchase order not found');
      return { companyId: po.companyId, title: `Purchase order ${out.number}`, pdf: out.buffer, name: `${out.number}.pdf` };
    },
  },
  INVOICE: {
    label: 'Invoice', category: 'FINANCE',
    async load(req, id) {
      if (!FINANCE_VIEW_ROLES.includes(req.user.role)) throw ApiError.forbidden('Your role cannot open invoices.');
      const inv = await loadOwned(req, 'finInvoice', id);
      if (inv.status === 'DRAFT') throw bad('Approve the invoice first: a draft cannot be sent for signature.');
      if (inv.status === 'CANCELLED') throw bad('A cancelled invoice cannot be sent for signature.');
      const out = await invoicePdf(inv.id);
      if (!out) throw ApiError.notFound('Invoice not found');
      return { companyId: inv.companyId, title: `Invoice ${inv.number} · ${inv.customerName}`, pdf: out.buffer, name: `${inv.number}.pdf` };
    },
  },
  INCIDENT_REPORT: {
    label: 'Incident report', category: 'OPERATIONS',
    async load(req, id) {
      const ir = await openable(id, req.user);
      const { buf } = await incidentReportFile(ir, 'pdf');
      return { companyId: ir.companyId, title: `Incident report ${ir.number} · ${ir.title}`, pdf: buf, name: `${ir.number}.pdf` };
    },
  },
  TREASURY_BANK_INSTRUCTION: {
    label: 'Bank instruction', category: 'FINANCE',
    async load(req, id) {
      const out = await treasuryDocs.bankInstructionPdf(req, id);
      return { companyId: out.companyId, title: out.title, pdf: out.buffer, name: out.name };
    },
  },
  TREASURY_TRANSFER: {
    label: 'Transfer instruction', category: 'FINANCE',
    async load(req, id) {
      const out = await treasuryDocs.transferInstructionPdf(req, id);
      return { companyId: out.companyId, title: out.title, pdf: out.buffer, name: out.name };
    },
  },
};

const sourceOf = (key) => {
  const k = String(key || '').toUpperCase();
  if (!SOURCES[k]) throw bad('That kind of record cannot be sent for signature.');
  return k;
};

/** The signing requests for a record that this user can see. */
export async function forRecord(user, source, id) {
  const k = sourceOf(source);
  const rows = await prisma.signDocument.findMany({ where: { sourceModule: k, sourceId: String(id) }, include: { steps: { select: { signerId: true, actedById: true, status: true } } }, orderBy: { createdAt: 'desc' }, take: 20 });
  const out = [];
  for (const d of rows) {
    if (await canView(user, d)) out.push({ id: d.id, number: d.number, title: d.title, status: d.status, createdAt: d.createdAt, completedAt: d.completedAt, verifyCode: d.verifyCode });
  }
  return out;
}

/** Starts (or returns the live) signing request for a record. */
export async function sendRecord(req, source, id) {
  const k = sourceOf(source);
  const live = await prisma.signDocument.findFirst({ where: { sourceModule: k, sourceId: String(id), status: { in: LIVE } }, include: { steps: { select: { signerId: true, actedById: true, status: true } } } });
  if (live) {
    if (!(await canView(req.user, live))) throw ApiError.conflict(`This ${SOURCES[k].label.toLowerCase()} already has a signing request (${live.number}) started by someone else.`);
    return { id: live.id, existing: true };
  }
  const rec = await SOURCES[k].load(req, String(id));
  const draft = await createDraft(req, { buffer: rec.pdf, originalname: rec.name, mimetype: 'application/pdf' }, {
    title: rec.title, category: SOURCES[k].category, companyId: rec.companyId, sourceModule: k, sourceId: String(id),
  });
  return { id: draft.id, existing: false };
}
