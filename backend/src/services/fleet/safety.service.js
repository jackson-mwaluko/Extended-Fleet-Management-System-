import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

// Default checklist used when a company hasn't configured a template. Critical
// items block departure on failure.
export const DEFAULT_CHECKLIST = [
  { label: 'Brakes', critical: true }, { label: 'Brake lights', critical: true }, { label: 'Headlights', critical: false },
  { label: 'Indicators', critical: false }, { label: 'Tyres', critical: true }, { label: 'Tyre pressure', critical: false },
  { label: 'Fire extinguisher', critical: true }, { label: 'First-aid kit', critical: false }, { label: 'Reflective triangles', critical: false },
  { label: 'Seat belts', critical: true }, { label: 'Mirrors', critical: false }, { label: 'Windscreen & wipers', critical: false },
  { label: 'Oil', critical: false }, { label: 'Coolant', critical: false }, { label: 'Trailer coupling', critical: true },
  { label: 'GPS tracker', critical: false }, { label: 'Insurance valid', critical: true }, { label: 'Road licence valid', critical: true },
  { label: 'Driver licence valid', critical: true },
];

// Start an inspection for a trip, seeding items from a template (or the default).
export async function startInspection({ tripId, vehicleId, driverId, companyId, templateId }, actor) {
  let items = DEFAULT_CHECKLIST;
  if (templateId) {
    const tmpl = await prisma.safetyChecklistTemplate.findUnique({ where: { id: templateId }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
    if (tmpl?.items?.length) items = tmpl.items.map((i) => ({ label: i.label, critical: i.critical }));
  }
  const inspection = await prisma.safetyInspection.create({
    data: {
      companyId, tripId: tripId || null, vehicleId: vehicleId || null, driverId: driverId || null, templateId: templateId || null,
      inspectedById: actor.id, status: 'IN_PROGRESS',
      results: { create: items.map((i) => ({ label: i.label, critical: !!i.critical, value: 'PASS' })) },
    },
    include: { results: true },
  });
  return inspection;
}

// Submit results. Any failed critical item blocks the trip; otherwise it passes
// and the trip is marked safety-cleared.
export async function submitResults(inspectionId, results, actor) {
  const inspection = await prisma.safetyInspection.findUnique({ where: { id: inspectionId }, include: { results: true } });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  if (!['IN_PROGRESS', 'BLOCKED'].includes(inspection.status)) throw ApiError.badRequest('Inspection is already finalised');

  const byId = new Map((results || []).map((r) => [r.id, r]));
  let criticalFailures = 0;
  await prisma.$transaction(async (tx) => {
    // Lock the inspection and work from its current rows, so two submissions
    // run one after the other and the count reflects both.
    await tx.$executeRaw`SELECT id FROM "SafetyInspection" WHERE id = ${inspectionId} FOR UPDATE`;
    const fresh = await tx.safetyInspection.findUnique({ where: { id: inspectionId }, include: { results: true } });
    if (!fresh) throw ApiError.notFound('Inspection not found');
    if (!['IN_PROGRESS', 'BLOCKED'].includes(fresh.status)) throw ApiError.badRequest('Inspection is already finalised');
    criticalFailures = 0;
    for (const r of fresh.results) {
      const upd = byId.get(r.id);
      const value = upd?.value || r.value;
      if (r.critical && value === 'FAIL') criticalFailures++;
      if (upd) {
        // eslint-disable-next-line no-await-in-loop
        await tx.safetyInspectionResult.update({ where: { id: r.id }, data: { value, severity: upd.severity || (r.critical && value === 'FAIL' ? 'CRITICAL' : null), comment: upd.comment ?? r.comment, correctiveAction: upd.correctiveAction ?? r.correctiveAction } });
      }
    }
    if (!criticalFailures && fresh.results.some((r) => r.critical && !['PASS', 'NOT_APPLICABLE'].includes(byId.get(r.id)?.value))) {
      throw ApiError.badRequest('Record a result for every critical inspection item before clearing the trip');
    }
    const status = criticalFailures > 0 ? 'BLOCKED' : 'PASSED';
    await tx.safetyInspection.update({ where: { id: inspectionId }, data: { status, criticalFailures } });
    if (status === 'PASSED' && fresh.tripId) await tx.trip.update({ where: { id: fresh.tripId }, data: { safetyCleared: true } });
    if (status === 'BLOCKED' && fresh.tripId) await tx.trip.update({ where: { id: fresh.tripId }, data: { safetyCleared: false } });
  });
  return { status: criticalFailures > 0 ? 'BLOCKED' : 'PASSED', criticalFailures };
}

// Authorised override of a safety block. Requires a reason; audited by caller.
export async function overrideBlock(inspectionId, actor, { reason, attachmentKey }) {
  if (!reason) throw ApiError.badRequest('An override reason is required');
  const inspection = await prisma.safetyInspection.findUnique({ where: { id: inspectionId } });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  if (inspection.status !== 'BLOCKED') throw ApiError.badRequest('Only a blocked inspection can be overridden');
  await prisma.$transaction(async (tx) => {
    // Only while still blocked: a concurrent override or re-submission wins once.
    const r = await tx.safetyInspection.updateMany({ where: { id: inspectionId, status: 'BLOCKED' }, data: { status: 'OVERRIDDEN', overriddenById: actor.id, overrideReason: reason, overrideAttachmentKey: attachmentKey || null, overriddenAt: new Date() } });
    if (r.count !== 1) throw ApiError.conflict('This inspection was changed by someone else — reload and try again');
    if (inspection.tripId) await tx.trip.update({ where: { id: inspection.tripId }, data: { safetyCleared: true } });
  });
  return { status: 'OVERRIDDEN' };
}

export default { startInspection, submitResults, overrideBlock, DEFAULT_CHECKLIST };
