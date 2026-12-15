import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { resolveUserPermissions, resolveCompanyAccess, permHas } from '../services/access/permissions.service.js';
import prisma from '../config/prisma.js';

// Existing operational roles retain their module policies. Executives must
// satisfy the same explicit matrix permission shown by navigation.
export const executiveModuleAccess = (module) => asyncHandler(async (req, _res, next) => {
  const executive = ['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(req.user?.role);
  if (module === 'governance') {
    // The audit register and activity log are group-wide records.
    const permissions = await resolveUserPermissions(req.user.id, req.actingCompanyId);
    if (!permHas(permissions, 'system.audit.view')) throw ApiError.forbidden('Audit access is required');
    if (req.user.role !== 'SUPER_ADMIN' && !(await resolveCompanyAccess(req.user.id)).group) throw ApiError.forbidden('Global audit history requires group-wide company access');
    if (executive && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) throw ApiError.forbidden('Executive access to this module is read-only');
    return next();
  }
  if (!executive) return next();
  const path = req.path;
  const resource = String(req.baseUrl || '').split('/').pop();
  if (module === 'ict' && resource === 'asset-requests'
    && ((req.method === 'POST' && (path === '/' || /^\/[^/]+\/cancel$/.test(path)))
      || (req.method === 'GET' && req.query?.scope === 'mine'))) return next();
  if (module === 'sheq' && (path === '/categories' || (path === '/reports' && req.method === 'GET' && req.query?.scope === 'mine'))) return next();
  const ownReport = module === 'sheq' && path.match(/^\/reports\/([^/]+)(?:\/(comments|attachments))?$/);
  if (ownReport && (['GET', 'HEAD'].includes(req.method) || (req.method === 'POST' && ownReport[2]))) {
    const report = await prisma.serviceReport.findUnique({ where: { id: ownReport[1] }, select: { reporterId: true } });
    if (report?.reporterId === req.user.id) return next();
  }
  if (module === 'sheq' && req.method === 'POST' && (path === '/reports' || path === '/observations')) return next();
  // Personal SHEQ items: my schedule and acknowledging a controlled document apply to every user.
  if (module === 'sheq' && ((req.method === 'GET' && path === '/my-schedule') || (req.method === 'POST' && /^\/documents\/[^/]+\/acknowledge$/.test(path)))) return next();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) throw ApiError.forbidden('Executive access to this module is read-only');
  const ictPermissions = {
    assets: ['ict.asset.view'], assignments: ['ict.asset.manage'], 'asset-categories': ['ict.asset.view', 'ict.asset.manage'],
    inventory: ['ict.inventory.manage'], printers: ['ict.asset.manage', 'ict.inventory.manage'],
    toners: ['ict.asset.manage', 'ict.inventory.manage'], 'asset-requests': ['ict.asset.view', 'ict.asset.manage'],
  };
  const permission = module === 'ict' ? (ictPermissions[resource] || ['ict.dashboard.view'])
    : module === 'workshop' || module === 'stores' ? 'workshop.view'
    : path.startsWith('/settings') ? 'sheq.settings.manage'
      : /\.(pdf|docx|xlsx)$/.test(path) || path.startsWith('/management-report') ? 'sheq.report.export'
        : path.startsWith('/fleet-safety') || path.startsWith('/driver-coaching') ? 'sheq.fleet_safety.view'
          : path.startsWith('/reports') || path.startsWith('/actions') ? 'sheq.case.view' : 'sheq.dashboard.view';
  const permissions = await resolveUserPermissions(req.user.id, req.actingCompanyId);
  const codes = Array.isArray(permission) ? permission : [permission];
  if (!codes.some((code) => permHas(permissions, code))) throw ApiError.forbidden('This module is not available for your account');
  next();
});
