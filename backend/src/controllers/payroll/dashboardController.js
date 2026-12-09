/*
 * /api/payroll/dashboard — the Payroll dashboard, name discrepancies (with HR
 * accepting a difference) and the company's payroll display settings.
 */
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { payrollScopeWhere, canAccessPayrollCompany } from '../../utils/payrollAccess.js';
import { dashboard as buildDashboard } from '../../services/payroll/dashboard.service.js';
import { acceptDifference } from '../../services/payroll/names.service.js';
import { getDisplaySettings, saveDisplaySettings } from '../../services/payroll/displaySettings.service.js';
import prisma from '../../config/prisma.js';

/** The one company settings belong to: the acting company, else the user's own. */
async function settingsCompany(req) {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Choose a company first.');
  if (!(await canAccessPayrollCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');
  return companyId;
}

export const dashboard = asyncHandler(async (req, res) => {
  const scope = await payrollScopeWhere(req.user, req.actingCompanyId);
  const display = req.user.companyId || req.actingCompanyId ? await getDisplaySettings(req.actingCompanyId || req.user.companyId) : null;
  const data = await buildDashboard(scope, {
    months: req.query.months || display?.months,
    population: req.query.population || display?.population,
  });
  res.json({ success: true, data: { ...data, display } });
});

export const acceptNames = asyncHandler(async (req, res) => {
  const employee = await prisma.employee.findUnique({ where: { id: req.params.employeeId }, select: { id: true, companyId: true } });
  if (!employee || !(await canAccessPayrollCompany(req.user, employee.companyId))) throw ApiError.notFound('Employee not found');
  try {
    const variation = await acceptDifference(employee.companyId, employee.id, { userId: req.user.id, reason: String(req.body?.reason || '').trim() || null });
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'EmployeeNameVariation', entityId: variation.id, metadata: { accepted: true, sourceName: variation.sourceName, comparedName: variation.comparedName } });
    res.json({ success: true, data: variation });
  } catch (e) {
    throw new ApiError(e.status || 400, e.message);
  }
});

export const getDisplay = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getDisplaySettings(await settingsCompany(req)) });
});

export const saveDisplay = asyncHandler(async (req, res) => {
  const companyId = await settingsCompany(req);
  const data = await saveDisplaySettings(companyId, req.body || {});
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Setting', entityId: `payroll.display.${companyId}`, metadata: data });
  res.json({ success: true, data });
});
