import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { hrCompanyScopeWhere } from '../utils/hrScope.js';
import { canAccessCompany, resolveWriteCompanyId } from '../utils/companyScope.js';
import { employeeScopeWhere } from '../utils/hrScope.js';
import { cached, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';

/**
 * CRUD factory for HR organizational-config models (Branch, Site, CostCentre,
 * Position, JobGrade, EmploymentType, WorkLocation). Company-scoped, soft-
 * deleting, and audit-logged — the HR counterpart to crudFactory.js.
 */
export function hrCrud(model, { searchFields = [], include = undefined, entity } = {}) {
  const label = entity || model;
  const delegate = prisma[model];

  return {
    list: asyncHandler(async (req, res) => {
      const { search } = req.query;
      const scope = await hrCompanyScopeWhere(req.user, req.actingCompanyId);
      const and = [scope, { deletedAt: null }];
      if (search && searchFields.length) {
        and.push({ OR: searchFields.map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) });
      }
      const data = await delegate.findMany({ where: { AND: and }, include, orderBy: { createdAt: 'desc' }, take: 500 });
      res.json({ success: true, data });
    }),

    get: asyncHandler(async (req, res) => {
      const item = await delegate.findUnique({ where: { id: req.params.id }, include });
      if (!item || item.deletedAt) throw ApiError.notFound(`${label} not found`);
      if (item.companyId && !(await canAccessCompany(req.user, item.companyId))) throw ApiError.notFound(`${label} not found`);
      res.json({ success: true, data: item });
    }),

    create: asyncHandler(async (req, res) => {
      // Resolve + validate the company so a stale acting-company (deleted/reseeded)
      // never reaches Prisma as an invalid foreign key.
      const companyId = await resolveWriteCompanyId(req.user, {
        bodyCompanyId: req.body.companyId,
        actingCompanyId: req.actingCompanyId,
      });
      const item = await delegate.create({
        data: { ...req.body, companyId, createdById: req.user.id, updatedById: req.user.id },
        include,
      });
      await logActivity({ userId: req.user.id, action: 'CREATE', entity: label, entityId: item.id });
      res.status(201).json({ success: true, data: item });
    }),

    update: asyncHandler(async (req, res) => {
      const exists = await delegate.findUnique({ where: { id: req.params.id } });
      if (!exists || exists.deletedAt) throw ApiError.notFound(`${label} not found`);
      if (exists.companyId && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
      const item = await delegate.update({
        where: { id: req.params.id },
        data: { ...req.body, updatedById: req.user.id },
        include,
      });
      await logActivity({ userId: req.user.id, action: 'UPDATE', entity: label, entityId: item.id });
      res.json({ success: true, data: item });
    }),

    remove: asyncHandler(async (req, res) => {
      const exists = await delegate.findUnique({ where: { id: req.params.id } });
      if (!exists || exists.deletedAt) throw ApiError.notFound(`${label} not found`);
      if (exists.companyId && !(await canAccessCompany(req.user, exists.companyId))) throw ApiError.forbidden('Not permitted');
      await delegate.update({ where: { id: req.params.id }, data: { deletedAt: new Date(), isActive: false } });
      await logActivity({ userId: req.user.id, action: 'DELETE', entity: label, entityId: req.params.id });
      res.json({ success: true, message: `${label} archived` });
    }),
  };
}

// GET /api/hr/dashboard — headcount + status/department/onboarding breakdowns.
// Read-only aggregate, so the payload is cached per viewer + acting company.
// `?fresh=1` (Refresh) recomputes. Scope resolution stays inside the build so
// the figures always reflect the viewer's own access.
export const hrDashboard = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const build = () => buildHrDashboard(req.user, req.actingCompanyId);
  const data = fresh
    ? await build()
    : await cached(`hr:dash:${req.user.id}:${req.actingCompanyId || 'ALL'}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function buildHrDashboard(user, actingCompanyId) {
  const scope = await employeeScopeWhere(user, actingCompanyId);
  const base = { AND: [scope, { deletedAt: null }] };

  const companyScope = await hrCompanyScopeWhere(user, actingCompanyId);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [total, active, onboardingCount, byStatusRaw, openOnboarding, openOffboarding, totalDrivers, activeDrivers, pendingLeave, attendanceToday, payrollAwaiting, latestPayroll] = await Promise.all([
    prisma.employee.count({ where: base }),
    prisma.employee.count({ where: { AND: [scope, { deletedAt: null, status: 'ACTIVE' }] } }),
    prisma.employee.count({ where: { AND: [scope, { deletedAt: null, status: 'ONBOARDING' }] } }),
    prisma.employee.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    prisma.onboardingWorkflow.count({ where: { AND: [companyScope, { deletedAt: null, status: 'IN_PROGRESS' }] } }),
    prisma.offboardingWorkflow.count({ where: { AND: [companyScope, { deletedAt: null, status: 'IN_PROGRESS' }] } }),
    prisma.driverProfile.count({ where: { AND: [companyScope, { deletedAt: null }] } }).catch(() => 0),
    prisma.driverProfile.count({ where: { AND: [companyScope, { deletedAt: null, isActive: true, opStatus: { not: 'SUSPENDED' } }] } }).catch(() => 0),
    prisma.leaveRequest.count({ where: { AND: [companyScope, { status: { in: ['SUBMITTED','PENDING_MANAGER','PENDING_HR','PENDING_FINAL_APPROVAL'] } }] } }).catch(() => 0),
    prisma.attendanceRecord.count({ where: { AND: [companyScope, { workDate: { gte: today } }] } }).catch(() => 0),
    prisma.payrollRun.count({ where: { AND: [companyScope, { status: { in: ['PENDING_HR_REVIEW','PENDING_FINANCE_REVIEW','PENDING_GENERAL_MANAGER_REVIEW','PENDING_FINAL_APPROVAL'] } }] } }).catch(() => 0),
    prisma.payrollRun.findFirst({ where: companyScope, orderBy: { createdAt: 'desc' }, select: { id: true, reference: true, status: true, employeeCount: true, createdAt: true } }).catch(() => null),
  ]);

  const byStatus = byStatusRaw.map((r) => ({ status: r.status, count: r._count._all }));
  const activeDriverPercent = totalDrivers ? Math.round((activeDrivers / totalDrivers) * 100) : 0;
  return {
    total, active, onboarding: onboardingCount, byStatus, openOnboarding, openOffboarding,
    drivers: { total: totalDrivers, active: activeDrivers, activePercent: activeDriverPercent },
    pendingLeave, attendanceToday, payroll: { awaiting: payrollAwaiting, latest: latestPayroll },
  };
}
