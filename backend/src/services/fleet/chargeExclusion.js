/** A charge decision applies only to this trip and the exact quoted charge. */
export const chargeCode = (trip, line) => 'ROUTE_CHARGE:' + JSON.stringify([
  trip.routeId, trip.clientId, line.templateId, line.currency,
  Number(line.plannedAmount ?? line.amount), line.categoryCode ?? line.code, line.location,
  line.description ?? line.label, line.basis,
]);

export const isChargeCode = (code) => code?.startsWith('ROUTE_CHARGE:');

export async function approvedChargeCodes(db, tripId) {
  const rows = await db.tripControlException.findMany({
    where: { tripId, gate: 'EXPENSE_PLAN', status: 'APPROVED' }, select: { code: true },
  });
  return new Set(rows.map((row) => row.code));
}
