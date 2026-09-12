import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { companyScopeWhere } from '../utils/companyScope.js';
import { managedDepartmentIds } from '../utils/hrScope.js';

/*
 * Calendar visibility differs from the request list: a plain employee should
 * see who in *their department* is off (so they can plan), not just themselves —
 * but only approved leave, and only within their own company/department.
 */
async function calendarWhere(user, actingCompanyId) {
  const company = await companyScopeWhere(user, 'companyId', actingCompanyId, { includeShared: false });
  const rank = ROLE_RANK[user.role] || 0;

  if (rank >= ROLE_RANK.ICT_TECHNICIAN) {
    return { where: company, statuses: ['APPROVED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'] };
  }

  if (user.role === 'DEPARTMENT_MANAGER') {
    const deptIds = await managedDepartmentIds(user);
    const or = [{ employee: { userId: user.id } }];
    if (deptIds.length) or.push({ employee: { departmentId: { in: deptIds } } });
    const w = Object.keys(company).length ? { AND: [company, { OR: or }] } : { OR: or };
    return { where: w, statuses: ['APPROVED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'] };
  }

  // Plain employee → their department's approved leave (peers) + their own.
  const me = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { departmentId: true, companyId: true } });
  const peer = me?.departmentId
    ? { employee: { departmentId: me.departmentId, companyId: me.companyId ?? undefined } }
    : { employee: { userId: user.id } };
  return { where: peer, statuses: ['APPROVED'] };
}

// GET /api/leave/calendar?from=&to=
export const teamCalendar = asyncHandler(async (req, res) => {
  const from = req.query.from ? new Date(req.query.from) : new Date();
  const to = req.query.to ? new Date(req.query.to) : new Date(Date.now() + 60 * 86400000);
  const { where, statuses } = await calendarWhere(req.user, req.actingCompanyId);

  const items = await prisma.leaveRequest.findMany({
    where: {
      AND: [
        where,
        { deletedAt: null, status: { in: statuses } },
        { startDate: { lte: to } },
        { endDate: { gte: from } },
      ],
    },
    select: {
      id: true, number: true, startDate: true, endDate: true, startPeriod: true, endPeriod: true, totalDays: true, status: true,
      leaveType: { select: { id: true, name: true, colorHex: true } },
      employee: { select: { id: true, firstName: true, lastName: true, departmentId: true } },
    },
    orderBy: { startDate: 'asc' },
  });

  res.json({ success: true, data: items, meta: { from, to } });
});
