/*
 * E-Office audit log (spec phase 3, §18 and Administration → Audit Logs):
 * who did what to which E-Office record and when, from the activity log the
 * E-Office actions already write (the actual actor, also when acting for
 * someone). Read only.
 *
 * For the Super Admin, Group CEO, General Manager, HR Manager and Compliance
 * Manager, limited to people in their companies.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { ownRole, personName } from './stamps.service.js';

export const AUDIT_ROLES = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER', 'COMPLIANCE_MANAGER'];
export const ENTITIES = {
  SignDocument: 'Signing', Document: 'Signing', Sign: 'Signing', Signed: 'Signing', SignDelegation: 'Delegation',
  ComposedDocument: 'Letters and documents', DocTemplate: 'Templates', CompanyStamp: 'Stamps', Letterhead: 'Letterheads',
  Correspondence: 'Correspondence', OfficeTask: 'Tasks', OfficeAppointment: 'Appointments', OfficeAvailability: 'Appointments',
  OfficeNotice: 'Notices', OfficeMeeting: 'Meetings', Meeting: 'Meetings', OfficeServiceRequest: 'Service desk', OfficeServiceCategory: 'Service desk',
  OfficeResource: 'Resources', OfficeReservation: 'Resources', KnowledgeDocument: 'Knowledge centre',
  OfficeVisitor: 'Visitors', OfficeVisitorSetting: 'Visitors', OfficeSettings: 'E-Office Settings',
  RetentionRule: 'Records', UserSignature: 'Signing',
};
const AREAS = [...new Set(Object.values(ENTITIES))];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function auditLog(user, { from, to, area, userId, q, companyId, page = 1, pageSize = 50 } = {}) {
  if (!AUDIT_ROLES.includes(ownRole(user))) throw ApiError.forbidden('The E-Office audit log is for the Super Admin, Group CEO, General Manager, HR Manager and Compliance Manager.');
  const entities = area && AREAS.includes(area) ? Object.keys(ENTITIES).filter((e) => ENTITIES[e] === area) : Object.keys(ENTITIES);
  const where = { entity: { in: entities } };
  const end = DATE.test(String(to || '')) ? new Date(`${to}T23:59:59.999Z`) : new Date();
  const start = DATE.test(String(from || '')) ? new Date(`${from}T00:00:00Z`) : new Date(end.getTime() - 30 * 86400000);
  where.createdAt = { gte: start, lte: end };
  if (userId) where.userId = String(userId);
  const search = String(q || '').trim();
  if (search) where.OR = [{ action: { contains: search, mode: 'insensitive' } }, { entityId: search }];
  // Only people in the viewer's companies (or the chosen one).
  let companies;
  if (companyId) {
    if (!(await canAccessCompany(user, String(companyId)))) throw ApiError.forbidden('Not one of your companies.');
    companies = [String(companyId)];
  } else companies = await accessibleCompanyIds(user);
  if (companies !== 'ALL') where.user = { OR: [{ companyId: { in: companies } }, { companies: { some: { id: { in: companies } } } }] };
  const size = Math.min(200, Math.max(1, Number(pageSize) || 50));
  const skip = (Math.max(1, Number(page) || 1) - 1) * size;
  const [rows, total] = await Promise.all([
    prisma.activityLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: size, include: { user: { select: { id: true, firstName: true, lastName: true, role: true } } } }),
    prisma.activityLog.count({ where }),
  ]);
  return {
    total, page: skip / size + 1, pageSize: size, areas: AREAS,
    from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10),
    rows: rows.map((r) => ({
      id: r.id, at: r.createdAt, action: r.action, area: ENTITIES[r.entity] || r.entity, entity: r.entity, entityId: r.entityId,
      by: r.user ? { id: r.user.id, name: personName(r.user), role: r.user.role } : null, ipAddress: r.ipAddress,
      detail: r.metadata && typeof r.metadata === 'object' ? r.metadata : null,
    })),
  };
}
