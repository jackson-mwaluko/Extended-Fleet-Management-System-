/*
 * The checklist a driver is given, and who decides what is on it.
 *
 * The post-trip truck condition checklist used to be a hardcoded list of 21
 * item codes written out three times — in the backend validator, the web
 * dialog and the mobile screen. Adding one question meant a release, and three
 * copies of the same list is three chances for them to disagree.
 *
 * This module is now the single source. SHEQ edits a template; drivers are
 * given whichever template is active for their company. A company that has
 * never touched it gets BUILT_IN, which is character-for-character the old
 * list — so deploying this changes nothing on anyone's phone until somebody in
 * SHEQ decides it should.
 */

import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const CHECKLIST_KINDS = ['PRE_TRIP', 'POST_TRIP'];

/*
 * The list as it stood before checklists were editable. Brakes and steering
 * are critical: a truck that fails one of these is grounded rather than noted.
 * Kept verbatim so an upgrade is invisible to drivers.
 */
export const BUILT_IN = {
  POST_TRIP: [
    ['Brakes', 'SERVICE_BRAKES', 'Service brakes', true],
    ['Brakes', 'PARKING_BRAKE', 'Parking brake', true],
    ['Steering', 'STEERING', 'Steering', true],
    ['Tyres', 'TYRES_FRONT_LEFT', 'Front-left tyre', false],
    ['Tyres', 'TYRES_FRONT_RIGHT', 'Front-right tyre', false],
    ['Tyres', 'TYRES_REAR', 'Rear tyres', false],
    ['Engine', 'ENGINE', 'Engine condition', false],
    ['Engine', 'OIL_LEAK', 'Oil leaks', false],
    ['Engine', 'COOLANT', 'Coolant system', false],
    ['Suspension', 'SUSPENSION', 'Suspension', false],
    ['Lights & Electrical', 'HEADLIGHTS', 'Headlights', false],
    ['Lights & Electrical', 'BRAKE_LIGHTS', 'Brake lights', false],
    ['Lights & Electrical', 'INDICATORS', 'Indicators', false],
    ['Lights & Electrical', 'BATTERY', 'Battery', false],
    ['Lights & Electrical', 'DASHBOARD_WARNINGS', 'Dashboard warning lights', false],
    ['Body', 'MIRRORS', 'Mirrors', false],
    ['Body', 'WINDSCREEN', 'Windscreen', false],
    ['Body', 'DOORS', 'Doors', false],
    ['Safety Equipment', 'FIRE_EXTINGUISHER', 'Fire extinguisher', false],
    ['Safety Equipment', 'TRIANGLES', 'Reflective triangles', false],
    ['Safety Equipment', 'FIRST_AID', 'First aid kit', false],
  ].map(([section, code, label, critical], i) => ({
    section, code, label, critical, requiresNote: false, sortOrder: i,
  })),

  PRE_TRIP: [
    ['Brakes', 'SERVICE_BRAKES', 'Service brakes', true],
    ['Brakes', 'PARKING_BRAKE', 'Parking brake', true],
    ['Steering', 'STEERING', 'Steering', true],
    ['Tyres', 'TYRES', 'Tyres and pressure', false],
    ['Lights & Electrical', 'LIGHTS', 'Lights and indicators', false],
    ['Fluids', 'FLUIDS', 'Oil, coolant and fuel levels', false],
    ['Body', 'MIRRORS', 'Mirrors and windscreen', false],
    ['Safety Equipment', 'SAFETY_KIT', 'Fire extinguisher, triangles, first aid', false],
    ['Documents', 'DOCUMENTS', 'Licence, permits and trip papers', false],
  ].map(([section, code, label, critical], i) => ({
    section, code, label, critical, requiresNote: false, sortOrder: i,
  })),
};

/** A code the clients can submit: stable, shouty, no punctuation to mistype. */
export const slugCode = (value) => String(value || '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

const normaliseStored = (item, index) => ({
  id: item.id,
  section: item.section || 'General',
  // Older rows predate the code column; derive one so they still work.
  code: item.code || slugCode(item.label) || `ITEM_${index + 1}`,
  label: item.label,
  critical: Boolean(item.critical),
  requiresNote: Boolean(item.requiresNote),
  sortOrder: item.sortOrder ?? index,
});

/**
 * The checklist to give a driver right now.
 *
 * Always returns something usable. `source` says where it came from, so a
 * screen can tell the operator they are looking at the built-in list rather
 * than one their own SHEQ team wrote.
 */
export async function resolveChecklist(companyId, kind = 'POST_TRIP') {
  const checklistKind = CHECKLIST_KINDS.includes(kind) ? kind : 'POST_TRIP';
  const fallback = {
    templateId: null,
    name: checklistKind === 'POST_TRIP' ? 'Truck condition (standard)' : 'Pre-trip safety (standard)',
    kind: checklistKind,
    source: 'BUILT_IN',
    items: BUILT_IN[checklistKind].map((item, i) => normaliseStored(item, i)),
  };
  if (!companyId) return fallback;

  const template = await prisma.safetyChecklistTemplate.findFirst({
    where: { companyId, kind: checklistKind, isActive: true },
    orderBy: { updatedAt: 'desc' },
    include: { items: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } } },
  }).catch(() => null);

  // An active template with every item switched off would hand drivers an
  // empty checklist and silently stop grounding unsafe trucks. Fall back.
  if (!template?.items?.length) return fallback;

  return {
    templateId: template.id,
    name: template.name,
    description: template.description,
    kind: template.kind,
    source: 'TEMPLATE',
    items: template.items.map(normaliseStored),
  };
}

/** Validate and clean what SHEQ submitted, before anything is written. */
export function prepareItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw ApiError.badRequest('A checklist needs at least one item');
  }
  if (rawItems.length > 200) throw ApiError.badRequest('A checklist cannot have more than 200 items');

  const seen = new Set();
  return rawItems.map((raw, index) => {
    const label = String(raw?.label || '').trim();
    if (!label) throw ApiError.badRequest(`Item ${index + 1} needs a question or label`);

    const code = slugCode(raw?.code) || slugCode(label) || `ITEM_${index + 1}`;
    /*
     * Codes are how an answer is matched back to its question, including on
     * checklists submitted before an edit. Two items sharing one would make
     * an answer ambiguous for good, so this is refused rather than renamed.
     */
    if (seen.has(code)) throw ApiError.badRequest(`"${label}" has the same code as another item (${code}). Give it a different name or code.`);
    seen.add(code);

    return {
      code,
      section: raw?.section ? String(raw.section).trim().slice(0, 80) : 'General',
      label: label.slice(0, 160),
      critical: Boolean(raw?.critical),
      requiresNote: Boolean(raw?.requiresNote),
      isActive: raw?.isActive !== false,
      sortOrder: index,
    };
  });
}

/**
 * Save a template and make it the one in use, in one transaction.
 *
 * Activation deactivates the previous template for the same (company, kind).
 * Doing that outside a transaction risks a window with none active, where
 * every driver silently drops back to the built-in list.
 */
export async function saveTemplate({ companyId, templateId, name, description, kind, items, activate }, actor) {
  if (!companyId) throw ApiError.badRequest('Select a company first');
  const checklistKind = CHECKLIST_KINDS.includes(kind) ? kind : 'POST_TRIP';
  const cleanName = String(name || '').trim();
  if (!cleanName) throw ApiError.badRequest('Give the checklist a name');
  const prepared = prepareItems(items);

  return prisma.$transaction(async (tx) => {
    let template;
    if (templateId) {
      const existing = await tx.safetyChecklistTemplate.findUnique({ where: { id: templateId } });
      if (!existing) throw ApiError.notFound('Checklist not found');
      if (existing.companyId !== companyId) throw ApiError.forbidden('That checklist belongs to another company');
      template = await tx.safetyChecklistTemplate.update({
        where: { id: templateId },
        data: { name: cleanName, description: description || null, kind: checklistKind, updatedById: actor?.id || null },
      });
      // Items are replaced wholesale: the editor edits the list as one thing,
      // and a partial save could leave a removed question still being asked.
      await tx.safetyChecklistItem.deleteMany({ where: { templateId } });
    } else {
      template = await tx.safetyChecklistTemplate.create({
        data: {
          companyId, name: cleanName, description: description || null, kind: checklistKind,
          isActive: false, createdById: actor?.id || null, updatedById: actor?.id || null,
        },
      });
    }

    await tx.safetyChecklistItem.createMany({
      data: prepared.map((item) => ({ ...item, templateId: template.id })),
    });

    if (activate) {
      await tx.safetyChecklistTemplate.updateMany({
        where: { companyId, kind: checklistKind, isActive: true, NOT: { id: template.id } },
        data: { isActive: false },
      });
      template = await tx.safetyChecklistTemplate.update({ where: { id: template.id }, data: { isActive: true } });
    }

    return tx.safetyChecklistTemplate.findUnique({
      where: { id: template.id },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
  });
}

/** Promote one template; whatever was active for that kind steps down. */
export async function activateTemplate(templateId, companyId) {
  const template = await prisma.safetyChecklistTemplate.findUnique({
    where: { id: templateId },
    include: { items: { where: { isActive: true } } },
  });
  if (!template) throw ApiError.notFound('Checklist not found');
  if (template.companyId !== companyId) throw ApiError.forbidden('That checklist belongs to another company');
  if (!template.items.length) {
    throw ApiError.badRequest('This checklist has no active items, so drivers would be given nothing to fill in');
  }
  return prisma.$transaction(async (tx) => {
    await tx.safetyChecklistTemplate.updateMany({
      where: { companyId, kind: template.kind, isActive: true, NOT: { id: templateId } },
      data: { isActive: false },
    });
    return tx.safetyChecklistTemplate.update({ where: { id: templateId }, data: { isActive: true } });
  });
}

export default { BUILT_IN, CHECKLIST_KINDS, resolveChecklist, prepareItems, saveTemplate, activateTemplate, slugCode };
