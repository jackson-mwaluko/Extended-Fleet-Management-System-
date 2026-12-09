import ApiError from '../utils/ApiError.js';
import { getModuleVisibility } from '../services/moduleVisibility.service.js';
import { activeModuleMaintenance, requestCompanyIds, scopedMaintenanceError } from '../services/maintenance.service.js';

function scopedCompanyId(req) {
  const header = req.get?.('X-Acting-Company');
  if (header && header !== 'ALL') return header;
  const explicit = req.query?.companyId || req.body?.companyId;
  if (explicit && explicit !== 'ALL' && explicit !== 'GLOBAL') return explicit;
  return req.user?.companyId || null;
}

/**
 * Enforce company module subscriptions at the API boundary. Permissions still
 * decide what a subscribed user can do; this middleware decides whether the
 * company has the product module at all.
 */
export const requireSubscribedModule = (moduleOrResolver) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    if (req.user.role === 'SUPER_ADMIN') return next();
    const requested = typeof moduleOrResolver === 'function' ? moduleOrResolver(req) : moduleOrResolver;
    if (!requested) return next();
    const acceptableModules = Array.isArray(requested) ? requested : [requested];
    const modules = await getModuleVisibility(scopedCompanyId(req));
    if (!acceptableModules.some((moduleKey) => modules?.[moduleKey] !== false)) {
      return next(ApiError.forbidden(`${acceptableModules.join(' / ')} module is not enabled for this company`));
    }
    // A module under maintenance (everywhere, or for this company) is closed; the rest keeps working.
    const down = await activeModuleMaintenance([...requestCompanyIds(req), scopedCompanyId(req)], acceptableModules);
    if (down) {
      const error = new ApiError(503, down.message, scopedMaintenanceError(down));
      error.expose = true;
      return next(error);
    }
    return next();
  } catch (error) { return next(error); }
};

export const fleetApiModule = (req) => {
  const path = String(req.path || '');
  if (path === '/compliance' || path.startsWith('/compliance/')) return 'compliance';
  if (path === '/workshop' || path.startsWith('/workshop/')) return 'workshop';
  // Compliance and Workshop reuse Fleet's grant catalogue and document upload
  // infrastructure without requiring the full Fleet workspace subscription.
  if (path === '/permissions' || path.startsWith('/permissions/')) return ['fleet', 'compliance', 'workshop'];
  if (path === '/uploads' || path.startsWith('/uploads/')) return ['fleet', 'compliance', 'workshop'];
  if (path === '/routes' || path.startsWith('/routes/')) return ['fleet', 'compliance'];
  // The Fuel module has its own switch; the older fuel request/transaction
  // endpoints serve both Fleet screens and the Fuel module.
  if (path === '/fuel-module' || path.startsWith('/fuel-module/')) return 'fuel';
  if (path === '/fuel' || path.startsWith('/fuel/')) return ['fleet', 'fuel'];
  return 'fleet';
};

const reportAreaModule = (area) => {
  const code = String(area || '').toUpperCase();
  if (code === 'ICT' || code === 'FACILITIES') return 'ict';
  if (code === 'FLEET') return 'fleet';
  if (code === 'WORKSHOP') return 'workshop';
  if (['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'].includes(code)) return 'sheq';
  return null;
};

export const sheqApiModule = (req) => {
  const path = String(req.path || '');
  if (path === '/workshop-pending' || path.startsWith('/workshop-pending/')) return 'workshop';
  // ServiceReport is the shared "Report an Issue" engine used by ICT, Fleet,
  // Workshop and SHEQ. Resolve the selected area where possible instead of
  // forcing a company to subscribe to SHEQ just to use the shared engine.
  if (path === '/categories' || path.startsWith('/categories/')) {
    return reportAreaModule(req.query?.area) || ['sheq', 'ict', 'fleet', 'workshop'];
  }
  if (path === '/reports' || path.startsWith('/reports/')) {
    const direct = reportAreaModule(req.body?.serviceArea || req.query?.area);
    if (direct) return direct;
    const areas = String(req.query?.areas || '').split(',').map(reportAreaModule).filter(Boolean);
    return areas.length ? [...new Set(areas)] : ['sheq', 'ict', 'fleet', 'workshop'];
  }
  return 'sheq';
};

export default requireSubscribedModule;
