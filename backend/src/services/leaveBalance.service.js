import prisma from '../config/prisma.js';

const num = (v) => Number(v || 0);
export const leaveYearOf = (date) => new Date(date).getUTCFullYear();

/**
 * PURE available-balance formula (the spec's equation):
 *   opening + accrued + adjustments + carriedForward
 *   − approved − taken − expired  = available
 */
export function computeAvailable(c) {
  const v = num(c.openingBalance) + num(c.accrued) + num(c.adjustments) + num(c.carriedForward)
    - num(c.approvedDays) - num(c.takenDays) - num(c.expiredDays);
  return Math.round(v * 100) / 100;
}

/** Get or create the balance row for an employee/type/year. */
export async function ensureBalance(client, { companyId, employeeId, leaveTypeId, year }) {
  const existing = await client.leaveBalance.findUnique({
    where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
  });
  if (existing) return existing;
  return client.leaveBalance.create({ data: { companyId, employeeId, leaveTypeId, year } });
}

/**
 * Recompute a balance row from source records. Opening/carriedForward/expired/
 * encashed are treated as stored ledger values; accrued/adjustments/approved/
 * taken are re-derived from their tables so the number can never drift.
 */
export async function recomputeBalance(client, { companyId, employeeId, leaveTypeId, year }) {
  const db = client || prisma;
  const row = await ensureBalance(db, { companyId, employeeId, leaveTypeId, year });

  const [accrualAgg, adjustments, approvedAgg, takenAgg] = await Promise.all([
    db.leaveAccrual.aggregate({ _sum: { amount: true }, where: { employeeId, leaveTypeId, year } }),
    db.leaveAdjustment.findMany({ where: { employeeId, leaveTypeId, year }, select: { type: true, days: true } }),
    db.leaveRequest.aggregate({
      _sum: { totalDays: true },
      where: { employeeId, leaveTypeId, status: 'APPROVED', startDate: yearRange(year) },
    }),
    db.leaveRequest.aggregate({
      _sum: { totalDays: true },
      where: { employeeId, leaveTypeId, status: 'COMPLETED', startDate: yearRange(year) },
    }),
  ]);

  const adjustmentTotal = adjustments.reduce((s, a) => s + (a.type === 'DEBIT' ? -num(a.days) : num(a.days)), 0);

  const components = {
    openingBalance: row.openingBalance,
    accrued: num(accrualAgg._sum.amount),
    adjustments: adjustmentTotal,
    carriedForward: row.carriedForward,
    approvedDays: num(approvedAgg._sum.totalDays),
    takenDays: num(takenAgg._sum.totalDays),
    expiredDays: row.expiredDays,
  };
  const available = computeAvailable(components);

  return db.leaveBalance.update({
    where: { id: row.id },
    data: {
      accrued: components.accrued,
      adjustments: components.adjustments,
      approvedDays: components.approvedDays,
      takenDays: components.takenDays,
      available,
    },
  });
}

function yearRange(year) {
  return { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) };
}

/** Record an accrual event and refresh the balance. */
export async function applyAccrual(client, { companyId, employeeId, leaveTypeId, year, amount, source = 'SCHEDULED', periodLabel, note, createdById }) {
  const db = client || prisma;
  await db.leaveAccrual.create({ data: { companyId, employeeId, leaveTypeId, year, amount, source, periodLabel, note, createdById } });
  return recomputeBalance(db, { companyId, employeeId, leaveTypeId, year });
}

export default { computeAvailable, ensureBalance, recomputeBalance, applyAccrual, leaveYearOf };
