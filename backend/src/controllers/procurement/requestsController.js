/*
 * Centralized procurement API (/api/procurement): any department raises a
 * purchase request; Procurement works one queue; every request shows its five
 * statuses, timeline, comments and documents. Rules in
 * services/procurement/requests.service.js (and procurement.service.js for the
 * requisition and its approval chain).
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { PURCHASE_CATEGORIES } from '../../services/approvals/chain.service.js';
import { createPurchaseRequisition } from '../../services/procurement/procurement.service.js';
import {
  DEPARTMENTS, DOCUMENT_TYPES, PROCUREMENT_ROLES, addRequestComment, addRequestDocument, assignOfficer, confirmReceipt, departmentForUser,
  linkedRequests, myRequests, requestDetail, requestQueue,
} from '../../services/procurement/requests.service.js';
import { STORES_VIEW_ROLES } from '../workshop/storesController.js';
import { PURCHASE_SOURCES, resolveSource } from '../../services/procurement/sources.service.js';

const QUEUE_ROLES = [...new Set([...PROCUREMENT_ROLES, ...STORES_VIEW_ROLES])];

async function myDepartment(user) {
  const dept = user.departmentId ? await prisma.department.findUnique({ where: { id: user.departmentId }, select: { name: true } }).catch(() => null) : null;
  return { name: dept?.name || null, code: departmentForUser(user, dept?.name || '') };
}

/** GET /procurement/meta — departments, categories, document types, and the person's own department. */
export const meta = asyncHandler(async (req, res) => {
  const mine = await myDepartment(req.user);
  res.json({ success: true, data: {
    departments: Object.entries(DEPARTMENTS).map(([value, d]) => ({ value, label: d.label })),
    categories: Object.entries(PURCHASE_CATEGORIES).filter(([k]) => k !== 'ICT' || ['ICT_ADMIN', 'ICT_TECHNICIAN', 'SUPER_ADMIN'].includes(req.user.role)).map(([value, label]) => ({ value, label })),
    documentTypes: Object.entries(DOCUMENT_TYPES).map(([value, label]) => ({ value, label })),
    myDepartment: mine.code, myDepartmentName: mine.name, sourceTypes: Object.keys(PURCHASE_SOURCES),
    isProcurement: QUEUE_ROLES.includes(req.user.role),
  } });
});

/** GET /procurement/queue?department=&stage= — Procurement's queue across departments. */
export const queue = asyncHandler(async (req, res) => {
  if (!QUEUE_ROLES.includes(req.user.role)) throw ApiError.forbidden('The request queue is for Procurement and Stores');
  const where = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });
  res.json({ success: true, data: await requestQueue(where, req.user, { department: req.query.department || null, stage: req.query.stage || null }) });
});

/** GET /procurement/requests/mine — the person's (and their department's) requests. */
export const mine = asyncHandler(async (req, res) => { res.json({ success: true, data: await myRequests(req.user) }); });

/** GET /procurement/requests/linked?jobId=|materialRequisitionId=|sourceRecordType=&sourceRecordId= — a module's own purchases. */
export const linked = asyncHandler(async (req, res) => {
  const { jobId, materialRequisitionId, sourceRecordType, sourceRecordId } = req.query;
  res.json({ success: true, data: await linkedRequests(req.user, { jobId, materialRequisitionId, sourceRecordType, sourceRecordId }) });
});

/** POST /procurement/requests — any department asks Procurement to buy something. */
export const create = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const companyId = b.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId || !(await canAccessCompany(req.user, companyId))) throw ApiError.badRequest('Choose the company in the top bar');
  const own = await myDepartment(req.user);
  // The record it is for (a SHEQ case, a truck, an employee…), checked here; its label and link are built here too.
  const source = await resolveSource({ type: b.sourceRecordType || null, id: b.sourceRecordId || null }, companyId);
  const department = DEPARTMENTS[b.requestingDepartment] ? b.requestingDepartment : source?.department || own.code;
  if (String(b.category || '').toUpperCase() === 'ICT' && !['ICT_ADMIN', 'ICT_TECHNICIAN', 'SUPER_ADMIN'].includes(req.user.role)) {
    throw ApiError.badRequest('ICT equipment is requested through ICT: choose another category, or ask ICT');
  }
  const { sourceLink: _ignored, sourceLabel: _label, ...rest } = b; // never trust a link from the browser
  const pr = await createPurchaseRequisition({
    ...rest, companyId, requestingDepartment: department, department: b.department || own.name || DEPARTMENTS[department].label,
    sourceModule: source?.module || b.sourceModule || department,
    ...(source ? { sourceRecordType: source.type, sourceRecordId: source.id, sourceLabel: source.label, sourceLink: source.link, ...(source.type === 'WORKSHOP_JOB' ? { jobId: source.id } : {}) } : { sourceRecordType: null, sourceRecordId: null }),
  }, req.user);
  res.status(201).json({ success: true, data: await requestDetail(pr.id, req.user) });
});

export const detail = asyncHandler(async (req, res) => { res.json({ success: true, data: await requestDetail(req.params.id, req.user) }); });
export const assign = asyncHandler(async (req, res) => { res.json({ success: true, data: await assignOfficer(req.params.id, req.body || {}, req.user) }); });
export const confirm = asyncHandler(async (req, res) => { res.json({ success: true, data: await confirmReceipt(req.params.id, req.body || {}, req.user) }); });
export const comment = asyncHandler(async (req, res) => { res.json({ success: true, data: await addRequestComment(req.params.id, req.body || {}, req.user) }); });
export const document = asyncHandler(async (req, res) => { res.json({ success: true, data: await addRequestDocument(req.params.id, req.file, req.body || {}, req.user) }); });
