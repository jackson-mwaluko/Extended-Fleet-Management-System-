import ApiError from '../utils/ApiError.js';
import { hasTreasuryPermission } from '../utils/treasuryAccess.js';

/*
 * requireTreasuryPermission('treasury.payment.create') — async, grant-based.
 * Resolves the target company from the acting-company header (or body/query)
 * so a company-scoped grant is honoured. A group-level grant (companyId null)
 * satisfies any company. Roles are NOT consulted (SUPER_ADMIN excepted inside
 * hasTreasuryPermission per the owner "see-all" requirement).
 */
export const requireTreasuryPermission = (...permissions) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    const companyId = req.actingCompanyId || req.body?.companyId || req.query?.companyId || null;
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await hasTreasuryPermission(req.user, p, companyId);
      if (!ok) return next(ApiError.forbidden('You do not have treasury permission for this action'));
    }
    return next();
  } catch (e) { return next(e); }
};

/** ANY one of the listed treasury permissions. */
export const requireAnyTreasuryPermission = (...permissions) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    const companyId = req.actingCompanyId || req.body?.companyId || req.query?.companyId || null;
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      if (await hasTreasuryPermission(req.user, p, companyId)) return next();
    }
    return next(ApiError.forbidden('You do not have treasury permission for this action'));
  } catch (e) { return next(e); }
};

export default requireTreasuryPermission;
