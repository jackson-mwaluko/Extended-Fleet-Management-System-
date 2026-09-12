import ApiError from '../utils/ApiError.js';
import { hasPayrollPermission } from '../utils/payrollAccess.js';

/*
 * requirePayrollPermission('payroll.salary.view') — async, grant-based.
 * Resolves the target company from the acting-company header (or body/query)
 * so a company-scoped grant is honoured. A group-level grant (companyId null)
 * satisfies any company. Roles are NOT consulted.
 */
export const requirePayrollPermission = (...permissions) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    const companyId = req.actingCompanyId || req.body?.companyId || req.query?.companyId || null;
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await hasPayrollPermission(req.user, p, companyId);
      if (!ok) return next(ApiError.forbidden('You do not have payroll permission for this action'));
    }
    return next();
  } catch (e) { return next(e); }
};

/** ANY one of the listed payroll permissions. */
export const requireAnyPayrollPermission = (...permissions) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    const companyId = req.actingCompanyId || req.body?.companyId || req.query?.companyId || null;
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      if (await hasPayrollPermission(req.user, p, companyId)) return next();
    }
    return next(ApiError.forbidden('You do not have payroll permission for this action'));
  } catch (e) { return next(e); }
};

export default requirePayrollPermission;
