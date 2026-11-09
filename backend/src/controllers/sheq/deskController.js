import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';
import { enrichReportsWithFleetContext } from '../../services/sheq/reportFleetContext.service.js';

const SHEQ_AREAS = ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'];
const OPEN = ['SUBMITTED', 'ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'REOPENED'];
const CA_OPEN = ['PROPOSED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'OVERDUE'];

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

const selectReport = {
  id: true, reportNumber: true, companyId: true, serviceArea: true, categoryCode: true, categoryLabel: true,
  severity: true, urgency: true, status: true, description: true, location: true, assignedToId: true,
  relatedVehicleId: true, relatedDriverId: true, relatedTripId: true, relatedIncidentType: true,
  slaAckBy: true, slaResolveBy: true, slaAckRemindedAt: true, slaResolveRemindedAt: true,
  slaAckEscalatedAt: true, slaResolveEscalatedAt: true,
  escalationLevel: true, createdAt: true, updatedAt: true, lastResponseAt: true,
};

// GET /sheq/desk — the operational home screen for SHEQ officers/managers.
export const desk = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const now = new Date();
  const base = { ...scope, status: { in: OPEN }, OR: [{ serviceArea: { in: SHEQ_AREAS } }, { sheqLinked: true }] };

  const managerView = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'GENERAL_MANAGER', 'GCEO'].includes(req.user.role);
  const actionWhere = managerView
    ? { ...scope, status: { in: CA_OPEN } }
    : { ...scope, status: { in: CA_OPEN }, responsibleUserId: req.user.id };
  const inspectionWhere = managerView
    ? { ...scope, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } }
    : { ...scope, status: { in: ['SCHEDULED', 'IN_PROGRESS'] }, OR: [{ inspectorId: req.user.id }, { inspectorId: null }] };

  const [myCases, unassigned, critical, overdue, ackOverdue, actions, inspections, recentResponses] = await Promise.all([
    prisma.serviceReport.findMany({ where: { ...base, assignedToId: req.user.id }, orderBy: [{ severity: 'desc' }, { createdAt: 'desc' }], take: 100, select: selectReport }),
    prisma.serviceReport.findMany({ where: { ...base, assignedToId: null }, orderBy: [{ severity: 'desc' }, { createdAt: 'desc' }], take: 100, select: selectReport }),
    prisma.serviceReport.findMany({ where: { ...base, severity: { in: ['CRITICAL', 'SERIOUS'] } }, orderBy: { createdAt: 'desc' }, take: 100, select: selectReport }),
    prisma.serviceReport.findMany({ where: { ...base, slaResolveBy: { lt: now } }, orderBy: { slaResolveBy: 'asc' }, take: 100, select: selectReport }),
    prisma.serviceReport.findMany({ where: { ...base, status: 'SUBMITTED', acknowledgedAt: null, slaAckBy: { lt: now } }, orderBy: { slaAckBy: 'asc' }, take: 100, select: selectReport }),
    prisma.correctiveAction.findMany({ where: actionWhere, orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 100 }),
    prisma.inspection.findMany({ where: inspectionWhere, orderBy: [{ scheduledFor: 'asc' }, { createdAt: 'desc' }], take: 80 }),
    prisma.sheqCaseResponse.findMany({ where: { report: { is: { ...scope, OR: [{ serviceArea: { in: SHEQ_AREAS } }, { sheqLinked: true }] } } }, orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);

  const uniqueCases = [...new Map([...myCases, ...unassigned, ...critical, ...overdue, ...ackOverdue].map((row) => [row.id, row])).values()];
  const enrichedCases = await enrichReportsWithFleetContext(uniqueCases);
  const caseMap = new Map(enrichedCases.map((row) => [row.id, row]));
  const hydrate = (list) => list.map((row) => caseMap.get(row.id) || row);
  const dueActions = actions.filter((a) => a.dueDate && new Date(a.dueDate) < now).length;
  const dueInspections = inspections.filter((i) => i.scheduledFor && new Date(i.scheduledFor) < now).length;
  res.json({ success: true, data: {
    generatedAt: now.toISOString(),
    counts: {
      myCases: myCases.length, unassigned: unassigned.length, critical: critical.length, overdue: overdue.length, ackOverdue: ackOverdue.length,
      myActions: actions.length, overdueActions: dueActions, inspectionsDue: inspections.length, overdueInspections: dueInspections,
    },
    myCases: hydrate(myCases), unassigned: hydrate(unassigned), critical: hydrate(critical), overdue: hydrate(overdue), ackOverdue: hydrate(ackOverdue), actions, inspections, recentResponses,
  } });
});

// GET /sheq/assignees — company-scoped SHEQ staff for assignment pickers.
export const assignees = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      ...(scope.companyId ? { AND: [
        { OR: [{ companyId: { in: scope.companyId.in } }, { allCompanies: true }, { companies: { some: { id: { in: scope.companyId.in } } } }] },
        { OR: [
          { role: { in: ['SHEQ_OFFICER', 'SHEQ_MANAGER'] } },
          { role: 'DEPARTMENT_MANAGER', department: { is: { name: { contains: 'SHEQ', mode: 'insensitive' } } } },
        ] },
      ] } : { OR: [
        { role: { in: ['SHEQ_OFFICER', 'SHEQ_MANAGER'] } },
        { role: 'DEPARTMENT_MANAGER', department: { is: { name: { contains: 'SHEQ', mode: 'insensitive' } } } },
      ] }),
    },
    select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, companyId: true, department: { select: { name: true } } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 300,
  });
  res.json({ success: true, data: users.map((u) => ({ ...u, displayName: `${u.firstName} ${u.lastName}`.trim() })) });
});

export default { desk, assignees };
