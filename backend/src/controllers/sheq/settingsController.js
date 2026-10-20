import asyncHandler from '../../utils/asyncHandler.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { getEscalationRules, saveEscalationRules } from '../../services/sheq/autoEscalation.service.js';
import ApiError from '../../utils/ApiError.js';

export const getFleetEscalationRules = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId || null;
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: await getEscalationRules(companyId) });
});

export const updateFleetEscalationRules = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId || req.user.companyId || null;
  if (!companyId) throw ApiError.badRequest('companyId is required to update escalation rules');
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: await saveEscalationRules(companyId, req.body) });
});

export default { getFleetEscalationRules, updateFleetEscalationRules };
