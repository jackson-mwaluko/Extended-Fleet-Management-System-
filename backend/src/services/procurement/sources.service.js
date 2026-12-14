/*
 * Where a purchase request comes from (retest gap 3): the record in another module
 * a department raised it from, checked on the server. Each kind knows how to load
 * the record, which company it belongs to, how to name it, and the page that shows
 * it, so the request's "From" link is built here, never taken from the browser.
 *
 *   WORKSHOP_JOB   a workshop job card              /workshop/issues?job=<id>
 *   SHEQ_REPORT    a SHEQ case (incident, hazard…)  /sheq/cases/<id>
 *   SHEQ_ACTION    a SHEQ corrective action         /sheq/actions (no page per action)
 *   VEHICLE        a truck or trailer (repairs…)    /fleet/vehicles/<id>
 *   TRIP           a trip                           /fleet/trips/<id>/timeline
 *   COMPLIANCE_DOC a permit, licence or certificate /compliance/trucks|trailers|drivers/<asset>?doc=<id>&type=<code>
 *   EMPLOYEE       an employee (onboarding, kit)    /hr/employees/<id>
 *   ICT_TICKET     an ICT issue (unified or legacy) /ict/issues/<id>
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

const person = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ');
const pretty = (code) => String(code || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

export const PURCHASE_SOURCES = {
  WORKSHOP_JOB: {
    department: 'WORKSHOP', module: 'WORKSHOP',
    load: (id) => prisma.workshopJob.findUnique({ where: { id }, select: { id: true, companyId: true, jobNumber: true } }),
    label: (r) => `Job card ${r.jobNumber}`, link: (r) => `/workshop/issues?job=${r.id}`,
  },
  SHEQ_REPORT: {
    department: 'SHEQ', module: 'SHEQ',
    load: (id) => prisma.serviceReport.findUnique({ where: { id }, select: { id: true, companyId: true, reportNumber: true } }),
    label: (r) => `SHEQ case ${r.reportNumber}`, link: (r) => `/sheq/cases/${r.id}`,
  },
  SHEQ_ACTION: {
    department: 'SHEQ', module: 'SHEQ',
    load: (id) => prisma.correctiveAction.findUnique({ where: { id }, select: { id: true, companyId: true, actionNumber: true } }),
    label: (r) => `Corrective action ${r.actionNumber}`, link: () => '/sheq/actions',
  },
  VEHICLE: {
    department: 'FLEET', module: 'FLEET',
    load: (id) => prisma.vehicle.findUnique({ where: { id }, select: { id: true, companyId: true, registrationNumber: true } }),
    label: (r) => `Truck ${r.registrationNumber}`, link: (r) => `/fleet/vehicles/${r.id}`,
  },
  TRIP: {
    department: 'FLEET', module: 'FLEET',
    load: (id) => prisma.trip.findUnique({ where: { id }, select: { id: true, companyId: true, number: true } }),
    label: (r) => `Trip ${r.number}`, link: (r) => `/fleet/trips/${r.id}/timeline`,
  },
  COMPLIANCE_DOC: {
    department: 'COMPLIANCE', module: 'COMPLIANCE',
    load: (id) => prisma.complianceDocument.findUnique({ where: { id }, select: { id: true, companyId: true, number: true, typeCode: true, vehicleId: true, trailerId: true, driverId: true } }),
    label: (r) => [pretty(r.typeCode) || 'Compliance document', r.number].filter(Boolean).join(' '),
    // The asset's own compliance page, with this document highlighted (by its type too, so it
    // is still found after a renewal replaces it).
    link: (r) => `${r.vehicleId ? `/compliance/trucks/${r.vehicleId}` : r.trailerId ? `/compliance/trailers/${r.trailerId}` : r.driverId ? `/compliance/drivers/${r.driverId}` : '/compliance/documents'}?doc=${r.id}${r.typeCode ? `&type=${encodeURIComponent(r.typeCode)}` : ''}`,
  },
  EMPLOYEE: {
    department: 'HR', module: 'HR',
    load: (id) => prisma.employee.findUnique({ where: { id }, select: { id: true, companyId: true, employeeNo: true, firstName: true, lastName: true } }),
    label: (r) => `Employee ${person(r)} (${r.employeeNo})`, link: (r) => `/hr/employees/${r.id}`,
  },
  ICT_TICKET: {
    department: 'ICT', module: 'ICT',
    // New ICT issues are unified issues (ServiceReport, ICT area: SR-…); older ones legacy tickets.
    load: async (id) => {
      const issue = await prisma.serviceReport.findUnique({ where: { id }, select: { id: true, companyId: true, reportNumber: true, serviceArea: true, responsibleArea: true } }).catch(() => null);
      if (issue && (issue.serviceArea === 'ICT' || issue.responsibleArea === 'ICT')) return { id: issue.id, companyId: issue.companyId, ticketNo: issue.reportNumber };
      const t = await prisma.ticket.findUnique({ where: { id }, select: { id: true, ticketNo: true, requester: { select: { companyId: true } } } }).catch(() => null);
      return t ? { ...t, companyId: t.requester?.companyId || null } : null;
    },
    label: (r) => `ICT issue ${r.ticketNo}`, link: (r) => `/ict/issues/${r.id}`,
  },
};

/**
 * The checked source of a new purchase request: the record must exist and belong to
 * the request's company (records shared across companies have no company). Returns
 * { type, id, label, link, module, department } or null when none is given.
 */
export async function resolveSource({ type = null, id = null }, companyId) {
  if (!type && !id) return null;
  const kind = PURCHASE_SOURCES[String(type || '').toUpperCase()];
  if (!kind || !id) throw ApiError.badRequest('Unknown source record for the purchase request');
  const rec = await kind.load(String(id)).catch(() => null);
  if (!rec) throw ApiError.badRequest('The record this purchase is for was not found');
  if (rec.companyId && companyId && rec.companyId !== companyId) throw ApiError.badRequest('The record this purchase is for belongs to another company');
  return { type: String(type).toUpperCase(), id: rec.id, label: kind.label(rec), link: kind.link(rec), module: kind.module, department: kind.department };
}
