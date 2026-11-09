import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { getHrPayrollSummary } from '../services/hrClient.js';

/**
 * Resolve the driver's HR employee code from their DriverProfile.
 * Returns null (not an error) when the driver has no HR link yet.
 */
async function hrCodeForUser(userId, companyId) {
  const profile = await prisma.driverProfile.findFirst({
    where: {
      employee: { userId, companyId, deletedAt: null, isActive: true },
    },
    select: { hrEmployeeCode: true },
  });
  return profile?.hrEmployeeCode || null;
}

/** GET /self/payroll
 *  Returns the HR payroll summary for the signed-in driver.
 *  Falls back gracefully when the driver has no HR link configured. */
export const myPayroll = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.notFound('No employee payroll profile is linked to this account.');

  const hrCode = await hrCodeForUser(req.user.id, companyId);
  if (!hrCode) {
    // No HR link — return a shell so the frontend shows the "not linked" state
    return res.json({ success: true, data: null });
  }

  let summary;
  try {
    summary = await getHrPayrollSummary(hrCode);
  } catch (err) {
    if (err.status === 404) return res.json({ success: true, data: null });
    throw ApiError.internal(err.message || 'HR system unavailable');
  }
  if (!summary) return res.json({ success: true, data: null });

  // Normalise the HR response to the shape DriverWorkspace.jsx already expects
  const hr = summary;
  res.json({
    success: true,
    data: {
      employee: hr.employee,
      salary: hr.salary
        ? {
            basicSalary: hr.salary.basic_salary,
            currency: hr.salary.currency,
            housingAllowance: hr.salary.housing_allowance,
            transportAllowance: hr.salary.transport_allowance,
          }
        : null,
      payrollHistory: (hr.payslips || []).map((p) => ({
        id: p.id,
        netPay: p.net_pay,
        grossPay: p.gross_pay,
        currency: p.currency,
        period: { name: p.period_label, periodCode: p.period_label, payDate: null },
      })),
      loans: (hr.advances || [])
        .filter((a) => a.category === 'loan')
        .map((a) => ({
          id: a.id,
          reference: a.application_number,
          outstanding: a.outstanding_balance,
          status: a.status,
        })),
      leaveBalances: (hr.leave_balances || []).map((b) => ({
        leaveType: { name: b.leave_type_label || b.leave_type },
        available: b.available ?? b.balance ?? 0,
      })),
      leaveTypes: (hr.leave_types || []).map((t) => ({
        id: t.value,
        name: t.label,
      })),
      leaveRequests: (hr.leave_requests || []).map((r) => ({
        id: r.id,
        leaveType: { name: r.leave_type },
        startDate: r.start_date,
        endDate: r.end_date,
        status: r.status,
      })),
      advanceRequests: (hr.advances || [])
        .filter((a) => a.category !== 'loan')
        .map((a) => ({
          id: a.id,
          reference: a.application_number,
          requestedAmount: a.amount,
          approvedAmount: a.approved_amount,
          outstanding: a.outstanding_balance,
          status: a.status,
        })),
    },
  });
});

/**
 * GET /self/truck-history
 * Returns the signed-in driver's full truck assignment timeline.
 */
export const myTruckHistory = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;

  const profile = await prisma.driverProfile.findFirst({
    where: { employee: { userId: req.user.id, companyId, deletedAt: null } },
    select: { id: true },
  });
  if (!profile) return res.json({ success: true, data: [] });

  const assignments = await prisma.vehicleDriverAssignment.findMany({
    where: { driverId: profile.id },
    include: { vehicle: { select: { registrationNumber: true, make: true, model: true } } },
    orderBy: { assignedAt: 'desc' },
  });

  // Batch-fetch names for assignedBy user IDs
  const actorIds = [...new Set(assignments.map((a) => a.assignedById).filter(Boolean))];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, firstName: true, lastName: true },
      })
    : [];
  const actorMap = Object.fromEntries(actors.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));

  const now = new Date();
  const data = assignments.map((a) => {
    const end = a.unassignedAt || now;
    const msPerDay = 86400000;
    const days = Math.max(1, Math.round((end - a.assignedAt) / msPerDay) + 1);
    return {
      id: a.id,
      vehicle: a.vehicle
        ? { registrationNumber: a.vehicle.registrationNumber, make: a.vehicle.make, model: a.vehicle.model }
        : null,
      assignedAt: a.assignedAt,
      unassignedAt: a.unassignedAt,
      days,
      isCurrent: !a.unassignedAt,
      reason: a.reason,
      assignedBy: a.assignedById ? actorMap[a.assignedById] || null : null,
    };
  });

  res.json({ success: true, data });
});
