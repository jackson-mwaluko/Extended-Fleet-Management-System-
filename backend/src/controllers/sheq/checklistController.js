/*
 * SHEQ owns the checklists drivers fill in.
 *
 * Until now the post-trip truck condition list lived in code, so adding a
 * question meant a release. These endpoints let SHEQ (and Super Admin) write
 * the list instead: add, remove, reorder, rename, mark an item critical, or
 * force a note when something is reported broken.
 *
 * Two deliberate properties:
 *   - Saving and activating are separate. A draft can be worked on without
 *     changing what drivers are being handed right now.
 *   - Deleting the active checklist is refused rather than silently dropping
 *     drivers back to the built-in list.
 */

import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany } from '../../utils/fleetAccess.js';
import {
  BUILT_IN, CHECKLIST_KINDS, resolveChecklist, saveTemplate, activateTemplate,
} from '../../services/fleet/checklistTemplate.service.js';
import { partsForItem } from '../../services/fleet/truckComponents.service.js';

async function companyOf(req) {
  const companyId = req.body?.companyId || req.query?.companyId || req.actingCompanyId;
  if (!companyId || companyId === 'ALL') throw ApiError.badRequest('Select a company first, then manage its checklists');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('You do not have access to this company');
  return companyId;
}

const shape = (template) => ({
  id: template.id,
  name: template.name,
  description: template.description,
  kind: template.kind,
  isActive: template.isActive,
  updatedAt: template.updatedAt,
  itemCount: template.items?.length || 0,
  criticalCount: template.items?.filter((i) => i.critical).length || 0,
  items: (template.items || []).map((item) => ({
    id: item.id,
    code: item.code,
    section: item.section || 'General',
    label: item.label,
    critical: item.critical,
    requiresNote: item.requiresNote,
    isActive: item.isActive,
    sortOrder: item.sortOrder,
    // The truck parts this question checks, as they will actually be used:
    // SHEQ's choice, else the standard mapping for its code.
    componentCodes: partsForItem(item),
  })),
});

/** GET /sheq/checklists — every checklist this company has, plus what is live. */
export const listChecklists = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const templates = await prisma.safetyChecklistTemplate.findMany({
    where: { companyId, ...(req.query.kind ? { kind: String(req.query.kind).toUpperCase() } : {}) },
    orderBy: [{ kind: 'asc' }, { isActive: 'desc' }, { updatedAt: 'desc' }],
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });

  // What a driver would actually be handed right now, per kind. A company with
  // no template of its own is told plainly that it is on the built-in list.
  const live = {};
  for (const kind of CHECKLIST_KINDS) live[kind] = await resolveChecklist(companyId, kind);

  res.json({ success: true, data: { templates: templates.map(shape), live, kinds: CHECKLIST_KINDS } });
});

/** GET /sheq/checklists/starter?kind=POST_TRIP — the built-in list, to start from. */
export const getStarterChecklist = asyncHandler(async (req, res) => {
  const kind = CHECKLIST_KINDS.includes(String(req.query.kind || '').toUpperCase())
    ? String(req.query.kind).toUpperCase() : 'POST_TRIP';
  res.json({
    success: true,
    data: {
      kind,
      name: kind === 'POST_TRIP' ? 'Truck condition' : 'Pre-trip safety',
      // A copy, so editing a starter can never mutate the module-level list.
      items: BUILT_IN[kind].map((item) => ({ ...item, componentCodes: partsForItem(item) })),
    },
  });
});

/** POST /sheq/checklists — create. */
export const createChecklist = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const template = await saveTemplate({
    companyId,
    name: req.body?.name,
    description: req.body?.description,
    kind: req.body?.kind,
    items: req.body?.items,
    activate: req.body?.activate === true,
  }, req.user);
  await logActivity({
    userId: req.user.id, action: 'CREATE', entity: 'SafetyChecklistTemplate', entityId: template.id,
    metadata: { name: template.name, kind: template.kind, items: template.items.length, activated: template.isActive }, ipAddress: req.ip,
  });
  res.status(201).json({ success: true, data: shape(template) });
});

/** PUT /sheq/checklists/:id — replace name, description and the whole item list. */
export const updateChecklist = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const template = await saveTemplate({
    companyId,
    templateId: req.params.id,
    name: req.body?.name,
    description: req.body?.description,
    kind: req.body?.kind,
    items: req.body?.items,
    activate: req.body?.activate === true,
  }, req.user);
  await logActivity({
    userId: req.user.id, action: 'UPDATE', entity: 'SafetyChecklistTemplate', entityId: template.id,
    metadata: { name: template.name, kind: template.kind, items: template.items.length }, ipAddress: req.ip,
  });
  res.json({ success: true, data: shape(template) });
});

/** POST /sheq/checklists/:id/activate — make this the one drivers are given. */
export const activateChecklist = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const template = await activateTemplate(req.params.id, companyId);
  await logActivity({
    userId: req.user.id, action: 'ACTIVATE', entity: 'SafetyChecklistTemplate', entityId: template.id,
    metadata: { name: template.name, kind: template.kind }, ipAddress: req.ip,
  });
  res.json({ success: true, data: { id: template.id, isActive: true, kind: template.kind } });
});

/** DELETE /sheq/checklists/:id */
export const deleteChecklist = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const template = await prisma.safetyChecklistTemplate.findUnique({ where: { id: req.params.id } });
  if (!template) throw ApiError.notFound('Checklist not found');
  if (template.companyId !== companyId) throw ApiError.forbidden('That checklist belongs to another company');
  if (template.isActive) {
    // Deleting the live list would drop every driver back to the built-in one
    // without anyone intending it. Make the swap explicit instead.
    throw ApiError.badRequest('This is the checklist drivers are currently given. Activate another one first, then delete this.');
  }
  // Past inspections keep their own copy of every question and answer, so
  // removing a template never rewrites history.
  // Delete only while it is still inactive: an activation racing this
  // delete can't leave drivers pointed at a removed checklist.
  const removed = await prisma.safetyChecklistTemplate.deleteMany({ where: { id: template.id, isActive: false } });
  if (removed.count !== 1) throw ApiError.conflict('This checklist was just activated or removed by someone else. Refresh and try again.');
  await logActivity({
    userId: req.user.id, action: 'DELETE', entity: 'SafetyChecklistTemplate', entityId: template.id,
    metadata: { name: template.name, kind: template.kind }, ipAddress: req.ip,
  });
  res.json({ success: true, data: { id: template.id } });
});

/**
 * GET /fleet/checklists/active?kind=POST_TRIP
 *
 * What the driver's app and the web dialog render. Always answers, falling
 * back to the built-in list, so a checklist can never fail to open because
 * nobody has configured one.
 */
export const getActiveChecklist = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId;
  const kind = CHECKLIST_KINDS.includes(String(req.query.kind || '').toUpperCase())
    ? String(req.query.kind).toUpperCase() : 'POST_TRIP';
  res.json({ success: true, data: await resolveChecklist(companyId, kind) });
});

export default {
  listChecklists, getStarterChecklist, createChecklist, updateChecklist,
  activateChecklist, deleteChecklist, getActiveChecklist,
};
