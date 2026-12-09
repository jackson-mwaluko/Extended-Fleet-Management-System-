import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { leaveCompanyScopeWhere } from '../utils/leaveScope.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../utils/exporter.js';

const num = (v) => Number(v || 0);
const empName = (e) => (e ? `${e.firstName} ${e.lastName}` : '—');
const currentYear = () => new Date().getUTCFullYear();

// Return JSON, or stream an xlsx when ?export=xlsx.
async function respond(req, res, { title, columns, rows }) {
  if (req.query.export === 'xlsx') {
    const wb = await buildListWorkbook({ title, columns, rows, companyName: await firstCompanyName() });
    return sendWorkbook(res, wb, `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`);
  }
  res.json({ success: true, data: rows, meta: { report: title, count: rows.length } });
}

const balanceInclude = {
  employee: { select: { firstName: true, lastName: true, employeeNo: true, department: { select: { name: true } }, company: { select: { name: true } } } },
  leaveType: { select: { name: true } },
};

// 1. Leave balances
export const balancesReport = asyncHandler(async (req, res) => {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const year = Number(req.query.year) || currentYear();
  const balances = await prisma.leaveBalance.findMany({ where: { AND: [scope, { year }] }, include: balanceInclude, orderBy: [{ employee: { lastName: 'asc' } }] });
  const rows = balances.map((b) => ({
    employee: empName(b.employee), employeeNo: b.employee?.employeeNo, department: b.employee?.department?.name || '—',
    leaveType: b.leaveType?.name, opening: num(b.openingBalance), accrued: num(b.accrued), adjustments: num(b.adjustments),
    carriedForward: num(b.carriedForward), approved: num(b.approvedDays), taken: num(b.takenDays), expired: num(b.expiredDays), available: num(b.available),
  }));
  await respond(req, res, {
    title: 'Leave Balances',
    columns: [
      { header: 'Employee', key: 'employee', width: 24 }, { header: 'No', key: 'employeeNo', width: 12 }, { header: 'Department', key: 'department', width: 20 },
      { header: 'Leave Type', key: 'leaveType', width: 18 }, { header: 'Opening', key: 'opening', width: 10 }, { header: 'Accrued', key: 'accrued', width: 10 },
      { header: 'Adjust', key: 'adjustments', width: 10 }, { header: 'Carried', key: 'carriedForward', width: 10 }, { header: 'Approved', key: 'approved', width: 10 },
      { header: 'Taken', key: 'taken', width: 10 }, { header: 'Expired', key: 'expired', width: 10 }, { header: 'Available', key: 'available', width: 10 },
    ],
    rows,
  });
});

// 2. Leave utilization (used vs entitled)
export const utilizationReport = asyncHandler(async (req, res) => {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const year = Number(req.query.year) || currentYear();
  const balances = await prisma.leaveBalance.findMany({ where: { AND: [scope, { year }] }, include: balanceInclude });
  const rows = balances.map((b) => {
    const entitled = num(b.openingBalance) + num(b.accrued) + num(b.adjustments) + num(b.carriedForward);
    const used = num(b.approvedDays) + num(b.takenDays);
    return { employee: empName(b.employee), leaveType: b.leaveType?.name, entitled, used, utilizationPct: entitled > 0 ? Math.round((used / entitled) * 1000) / 10 : 0 };
  });
  await respond(req, res, {
    title: 'Leave Utilization',
    columns: [{ header: 'Employee', key: 'employee', width: 24 }, { header: 'Leave Type', key: 'leaveType', width: 18 }, { header: 'Entitled', key: 'entitled', width: 12 }, { header: 'Used', key: 'used', width: 12 }, { header: 'Utilization %', key: 'utilizationPct', width: 14 }],
    rows,
  });
});

// 3. Leave liability (outstanding balance in days, by type)
export const liabilityReport = asyncHandler(async (req, res) => {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const year = Number(req.query.year) || currentYear();
  const balances = await prisma.leaveBalance.findMany({ where: { AND: [scope, { year }] }, include: { leaveType: { select: { name: true } } } });
  const byType = {};
  for (const b of balances) {
    const key = b.leaveType?.name || '—';
    byType[key] = byType[key] || { leaveType: key, outstandingDays: 0, employees: 0 };
    byType[key].outstandingDays += num(b.available);
    byType[key].employees += 1;
  }
  const rows = Object.values(byType).map((r) => ({ ...r, outstandingDays: Math.round(r.outstandingDays * 100) / 100 }));
  await respond(req, res, { title: 'Leave Liability', columns: [{ header: 'Leave Type', key: 'leaveType', width: 20 }, { header: 'Employees', key: 'employees', width: 12 }, { header: 'Outstanding Days', key: 'outstandingDays', width: 18 }], rows });
});

// Shared: fetch scoped requests with optional status/date filters.
async function scopedRequests(req, { statuses, extra = {} }) {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const and = [scope, { deletedAt: null }, extra];
  if (statuses) and.push({ status: { in: statuses } });
  return prisma.leaveRequest.findMany({
    where: { AND: and },
    include: {
      leaveType: { select: { name: true } },
      employee: { select: { firstName: true, lastName: true, employeeNo: true, department: { select: { name: true } }, company: { select: { name: true } } } },
    },
    orderBy: { startDate: 'asc' },
  });
}

const requestRow = (r) => ({
  number: r.number, employee: empName(r.employee), department: r.employee?.department?.name || '—', company: r.employee?.company?.name || '—',
  leaveType: r.leaveType?.name, start: r.startDate.toISOString().slice(0, 10), end: r.endDate.toISOString().slice(0, 10), days: num(r.totalDays), status: r.status,
});
const requestColumns = [
  { header: 'Request', key: 'number', width: 12 }, { header: 'Employee', key: 'employee', width: 22 }, { header: 'Department', key: 'department', width: 18 },
  { header: 'Leave Type', key: 'leaveType', width: 16 }, { header: 'Start', key: 'start', width: 12 }, { header: 'End', key: 'end', width: 12 }, { header: 'Days', key: 'days', width: 8 }, { header: 'Status', key: 'status', width: 16 },
];

// 4. Currently on leave
export const currentlyOnLeaveReport = asyncHandler(async (req, res) => {
  const today = new Date();
  const rows = (await scopedRequests(req, { statuses: ['APPROVED'], extra: { startDate: { lte: today }, endDate: { gte: today } } })).map(requestRow);
  await respond(req, res, { title: 'Currently On Leave', columns: requestColumns, rows });
});

// 5. Upcoming leave
export const upcomingReport = asyncHandler(async (req, res) => {
  const today = new Date();
  const horizon = new Date(Date.now() + (Number(req.query.days) || 30) * 86400000);
  const rows = (await scopedRequests(req, { statuses: ['APPROVED'], extra: { startDate: { gt: today, lte: horizon } } })).map(requestRow);
  await respond(req, res, { title: 'Upcoming Leave', columns: requestColumns, rows });
});

// 6. Leave by department  /  7. by company  /  8. by type  (grouped aggregates)
function groupReport(keyFn, keyLabel) {
  return asyncHandler(async (req, res) => {
    const requests = await scopedRequests(req, { statuses: ['APPROVED', 'COMPLETED'] });
    const groups = {};
    for (const r of requests) {
      const key = keyFn(r);
      groups[key] = groups[key] || { [keyLabel]: key, requests: 0, days: 0 };
      groups[key].requests += 1;
      groups[key].days += num(r.totalDays);
    }
    const rows = Object.values(groups).map((g) => ({ ...g, days: Math.round(g.days * 100) / 100 }));
    const title = keyLabel === 'department' ? 'Leave By Department' : keyLabel === 'company' ? 'Leave By Company' : 'Leave By Type';
    await respond(req, res, { title, columns: [{ header: keyLabel[0].toUpperCase() + keyLabel.slice(1), key: keyLabel, width: 24 }, { header: 'Requests', key: 'requests', width: 12 }, { header: 'Days', key: 'days', width: 12 }], rows });
  });
}
export const byDepartmentReport = groupReport((r) => r.employee?.department?.name || '—', 'department');
export const byCompanyReport = groupReport((r) => r.employee?.company?.name || '—', 'company');
export const byTypeReport = groupReport((r) => r.leaveType?.name || '—', 'type');

// 9. Rejected leave
export const rejectedReport = asyncHandler(async (req, res) => {
  const rows = (await scopedRequests(req, { statuses: ['REJECTED'] })).map(requestRow);
  await respond(req, res, { title: 'Rejected Leave', columns: requestColumns, rows });
});

// 10. Expired leave (balances with expired days)
export const expiredReport = asyncHandler(async (req, res) => {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const year = Number(req.query.year) || currentYear();
  const balances = await prisma.leaveBalance.findMany({ where: { AND: [scope, { year, expiredDays: { gt: 0 } }] }, include: balanceInclude });
  const rows = balances.map((b) => ({ employee: empName(b.employee), leaveType: b.leaveType?.name, expired: num(b.expiredDays), year: b.year }));
  await respond(req, res, { title: 'Expired Leave', columns: [{ header: 'Employee', key: 'employee', width: 24 }, { header: 'Leave Type', key: 'leaveType', width: 18 }, { header: 'Expired Days', key: 'expired', width: 14 }, { header: 'Year', key: 'year', width: 8 }], rows });
});

// 11. Carry-forward balances
export const carryForwardReport = asyncHandler(async (req, res) => {
  const scope = await leaveCompanyScopeWhere(req.user, req.actingCompanyId);
  const year = Number(req.query.year) || currentYear();
  const balances = await prisma.leaveBalance.findMany({ where: { AND: [scope, { year, carriedForward: { gt: 0 } }] }, include: balanceInclude });
  const rows = balances.map((b) => ({ employee: empName(b.employee), leaveType: b.leaveType?.name, carriedForward: num(b.carriedForward), year: b.year }));
  await respond(req, res, { title: 'Carry-Forward Balances', columns: [{ header: 'Employee', key: 'employee', width: 24 }, { header: 'Leave Type', key: 'leaveType', width: 18 }, { header: 'Carried Forward', key: 'carriedForward', width: 16 }, { header: 'Year', key: 'year', width: 8 }], rows });
});
