/*
 * The truck's components — the parts you can click on the 3D truck.
 *
 * A defect is an ordinary ServiceReport raised through Report an Issue (photos,
 * severity, SHEQ workflow, workshop job). VehicleComponentReport pins it to a
 * part; VehicleComponentCheck records an inspection of a part. This file works
 * out, from those, what condition each part is in:
 *
 *   CRITICAL      an open defect reported SERIOUS or CRITICAL, or the last
 *                 inspection said critical
 *   WARNING       an open MINOR / MODERATE defect, or the last inspection said
 *                 it needs attention
 *   UNDER_REPAIR  every open defect on it has a workshop job (the workshop has
 *                 it; it stays blue until the report itself is closed)
 *   GOOD          inspected and fine, or its defects have all been resolved
 *   NOT_INSPECTED nothing on record
 *
 * An open defect always outranks an inspection: a part someone reported broken
 * does not turn green because someone else ticked it as fine.
 *
 * Inspections come from two places: someone recording one on the 3D truck
 * (VehicleComponentCheck), and the driver's post-trip checklist, whose answers
 * are mapped onto parts (checksFromPostTrip). A failed checklist answer that
 * raised a workshop job shows the part as in the workshop until the job is
 * released, then as good.
 */
import prisma from '../../config/prisma.js';

export const CLOSED_REPORT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED'];
export const CHECK_STATUSES = ['GOOD', 'WARNING', 'CRITICAL'];
const SERIOUS = new Set(['SERIOUS', 'CRITICAL']);
const RANK = { GOOD: 0, WARNING: 1, CRITICAL: 2 };
const TYRES = [
  'STEER_TYRE_LEFT', 'STEER_TYRE_RIGHT',
  'DRIVE_TYRE_LEFT_AXLE_1', 'DRIVE_TYRE_LEFT_AXLE_2', 'DRIVE_TYRE_LEFT_AXLE_3',
  'DRIVE_TYRE_RIGHT_AXLE_1', 'DRIVE_TYRE_RIGHT_AXLE_2', 'DRIVE_TYRE_RIGHT_AXLE_3',
  'TRAILER_TYRE_LEFT', 'TRAILER_TYRE_RIGHT',
];

/*
 * Which parts each question of the standard checklists checks. SHEQ can set
 * this per question in the checklist editor; these apply where they have not.
 * Questions about things that are not parts of the model (steering, the first
 * aid kit, dashboard lights) map to nothing and colour nothing.
 */
export const DEFAULT_ITEM_PARTS = {
  SERVICE_BRAKES: ['BRAKE_SYSTEM'],
  PARKING_BRAKE: ['BRAKE_SYSTEM'],
  TYRES_FRONT_LEFT: ['STEER_TYRE_LEFT'],
  TYRES_FRONT_RIGHT: ['STEER_TYRE_RIGHT'],
  TYRES_REAR: TYRES.filter((code) => !code.startsWith('STEER_')),
  TYRES,
  ENGINE: ['ENGINE'],
  OIL_LEAK: ['ENGINE'],
  COOLANT: ['RADIATOR_COOLING'],
  SUSPENSION: ['SUSPENSION_AXLES'],
  HEADLIGHTS: ['HEADLIGHT_LEFT', 'HEADLIGHT_RIGHT'],
  BRAKE_LIGHTS: ['REAR_LIGHTS'],
  INDICATORS: ['WIPERS_INDICATORS'],
  LIGHTS: ['HEADLIGHT_LEFT', 'HEADLIGHT_RIGHT', 'REAR_LIGHTS', 'WIPERS_INDICATORS'],
  BATTERY: ['BATTERY_ELECTRICAL'],
  MIRRORS: ['SIDE_MIRRORS'],
  WINDSCREEN: ['CABIN_WINDOWS'],
  DOORS: ['CABIN_DOOR_LEFT', 'CABIN_DOOR_RIGHT'],
};

/** The parts one checklist question checks: SHEQ's choice, else the standard mapping. */
export function partsForItem(item) {
  const chosen = Array.isArray(item?.componentCodes) ? item.componentCodes.filter(Boolean) : [];
  // NONE is SHEQ saying "this question checks no part", which an empty list
  // cannot say: empty means "not chosen", and falls back to the standard mapping.
  if (chosen.includes('NONE')) return [];
  return chosen.length ? chosen : DEFAULT_ITEM_PARTS[item?.code || item?.itemCode] || [];
}

/** Clean a list of part codes sent by the checklist editor. */
export function cleanPartCodes(input) {
  if (!Array.isArray(input)) return [];
  const codes = input.map((c) => String(c || '').trim().toUpperCase()).filter((c) => /^[A-Z0-9_]{2,64}$/.test(c));
  return [...new Set(codes)].slice(0, 16);
}

/**
 * A submitted post-trip checklist, as inspections of parts. Several questions
 * can check one part (engine condition, oil leaks); the part takes the worst
 * answer, and the notes say which questions it came from.
 *
 * @param inspections  PostTripInspection rows with `items`
 * @param mapping      Map(itemCode -> [componentCode]) from the checklist in use
 */
export function checksFromPostTrip(inspections = [], mapping = new Map()) {
  const checks = [];
  for (const inspection of inspections) {
    if (inspection.status !== 'SUBMITTED') continue;
    const at = inspection.submittedAt || inspection.updatedAt || inspection.createdAt;
    const perPart = new Map();
    for (const item of inspection.items || []) {
      const parts = mapping.get(item.itemCode) || DEFAULT_ITEM_PARTS[item.itemCode] || [];
      const status = item.critical ? 'CRITICAL' : item.maintenanceRequired ? 'WARNING' : 'GOOD';
      const note = status === 'GOOD' ? null : [item.label, item.notes].filter(Boolean).join(' — ');
      for (const code of parts) {
        const seen = perPart.get(code);
        if (!seen) { perPart.set(code, { status, notes: note ? [note] : [], workshopJobId: item.workshopJobId || null }); continue; }
        if (RANK[status] > RANK[seen.status]) seen.status = status;
        if (note) seen.notes.push(note);
        seen.workshopJobId ||= item.workshopJobId || null;
      }
    }
    for (const [componentCode, seen] of perPart) {
      checks.push({
        id: `pt-${inspection.id}-${componentCode}`,
        componentCode,
        status: seen.status,
        notes: seen.notes.join('; ') || null,
        inspectedByName: 'Post-trip checklist',
        inspectedAt: at,
        source: 'POST_TRIP',
        tripId: inspection.tripId || null,
        workshopJobId: seen.workshopJobId,
      });
    }
  }
  return checks;
}
const SECTIONS = new Set(['Tractor', 'Trailer']);

/** A component as sent by the page, or null when it does not look like one. */
export function normaliseComponent(input) {
  if (!input || typeof input !== 'object') return null;
  const code = String(input.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,64}$/.test(code)) return null;
  const name = input.name ? String(input.name).trim().slice(0, 120) : null;
  const section = SECTIONS.has(input.section) ? input.section : null;
  return { code, name, section };
}

const isOpen = (report) => report && !CLOSED_REPORT_STATUSES.includes(String(report.status || '').toUpperCase());

/**
 * Each component's condition.
 *
 * @param links   VehicleComponentReport rows
 * @param reports Map(reportId → ServiceReport)
 * @param jobs    WorkshopJob rows (sourceReportId links them to a report)
 * @param checks  VehicleComponentCheck rows and post-trip checks, any order
 * @param jobStatusById  Map(jobId -> status) for jobs raised from checklist answers
 * @returns {Record<string, { status, openDefects, worstSeverity, lastCheck, reports, resolved }>}
 */
export function componentStates({ links = [], reports = new Map(), jobs = [], checks = [], jobStatusById = new Map() }) {
  const jobsByReport = new Map();
  for (const job of jobs) {
    if (!job.sourceReportId) continue;
    if (!jobsByReport.has(job.sourceReportId)) jobsByReport.set(job.sourceReportId, []);
    jobsByReport.get(job.sourceReportId).push(job);
  }
  const states = {};
  const stateOf = (code) => {
    if (!states[code]) states[code] = { status: 'NOT_INSPECTED', openDefects: 0, worstSeverity: null, lastCheck: null, reports: 0, resolved: 0 };
    return states[code];
  };

  const openByCode = new Map();
  for (const link of links) {
    const report = reports.get(link.reportId);
    if (!report) continue;
    const state = stateOf(link.componentCode);
    state.reports += 1;
    if (isOpen(report)) {
      if (!openByCode.has(link.componentCode)) openByCode.set(link.componentCode, []);
      openByCode.get(link.componentCode).push(report);
    } else {
      state.resolved += 1;
    }
  }

  const latest = new Map();
  for (const check of checks) {
    const seen = latest.get(check.componentCode);
    if (!seen || new Date(check.inspectedAt) > new Date(seen.inspectedAt)) latest.set(check.componentCode, check);
  }
  for (const [code, check] of latest) {
    stateOf(code).lastCheck = {
      status: check.status, at: check.inspectedAt, by: check.inspectedByName || null, notes: check.notes || null,
      source: check.source || 'MANUAL', workshopJobId: check.workshopJobId || null,
    };
  }

  for (const [code, state] of Object.entries(states)) {
    const open = openByCode.get(code) || [];
    state.openDefects = open.length;
    if (open.length) {
      state.worstSeverity = open.some((r) => String(r.severity).toUpperCase() === 'CRITICAL') ? 'CRITICAL'
        : open.some((r) => SERIOUS.has(String(r.severity).toUpperCase())) ? 'SERIOUS'
          : open.some((r) => String(r.severity).toUpperCase() === 'MODERATE') ? 'MODERATE' : 'MINOR';
      const allInWorkshop = open.every((r) => (jobsByReport.get(r.id) || []).length > 0);
      state.status = allInWorkshop ? 'UNDER_REPAIR' : SERIOUS.has(state.worstSeverity) ? 'CRITICAL' : 'WARNING';
    } else if (state.lastCheck) {
      const failed = state.lastCheck.status !== 'GOOD';
      const job = state.lastCheck.workshopJobId ? jobStatusById.get(state.lastCheck.workshopJobId) : null;
      // A failed checklist answer that went to the workshop: blue while the
      // job is open, good once it is released.
      if (failed && job) state.status = job === 'RELEASED' ? 'GOOD' : 'UNDER_REPAIR';
      else state.status = CHECK_STATUSES.includes(state.lastCheck.status) ? state.lastCheck.status : 'GOOD';
    } else if (state.resolved) {
      state.status = 'GOOD';
    }
  }
  return states;
}

/** The trailer hooked to a truck right now, if any. */
export async function hookedTrailerId(vehicleId) {
  const assignment = await prisma.vehicleTrailerAssignment.findFirst({
    where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true },
  });
  return assignment?.trailerId || null;
}

/**
 * Pins a just-created report to the part of the truck it is about. Trailer
 * parts also carry the trailer hooked now, so the defect stays with the
 * trailer if it is later swapped onto another truck.
 */
export async function linkReportToComponent({ report, component, userId = null }) {
  const part = normaliseComponent(component);
  if (!part || !report?.relatedVehicleId) return null;
  const trailerId = part.section === 'Trailer' ? await hookedTrailerId(report.relatedVehicleId) : null;
  return prisma.vehicleComponentReport.create({
    data: {
      companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, trailerId,
      componentCode: part.code, componentName: part.name, section: part.section, createdById: userId,
    },
  });
}

/** Pin a report to every part it names — an accident can take a tyre, a mirror and the bumper at once. */
export async function linkReportToComponents({ report, components = [], userId = null }) {
  const parts = [...new Map(components.map(normaliseComponent).filter(Boolean).map((p) => [p.code, p])).values()];
  if (!parts.length || !report?.relatedVehicleId) return [];
  const needsTrailer = parts.some((p) => p.section === 'Trailer');
  const trailerId = needsTrailer ? await hookedTrailerId(report.relatedVehicleId) : null;
  await prisma.vehicleComponentReport.createMany({
    data: parts.map((part) => ({
      companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, trailerId: part.section === 'Trailer' ? trailerId : null,
      componentCode: part.code, componentName: part.name, section: part.section, createdById: userId,
    })),
    skipDuplicates: true,
  });
  return parts;
}

export default {
  componentStates, normaliseComponent, linkReportToComponent, linkReportToComponents, hookedTrailerId, checksFromPostTrip, partsForItem, cleanPartCodes, DEFAULT_ITEM_PARTS,
};
