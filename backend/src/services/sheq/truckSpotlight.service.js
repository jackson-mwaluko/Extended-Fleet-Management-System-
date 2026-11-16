/*
 * The rotating truck on the SHEQ dashboard.
 *
 * The dashboard's counts say "three trucks have defects"; this says which
 * three, with their drivers. Each truck is filed once, under the most serious
 * thing about it, and carries four plain checks so the card can tick or flag
 * each one.
 *
 * Trucks with something wrong also carry `parts` — the condition of each part
 * of the 3D truck that has a problem (truckComponents.service), so the card can
 * show the truck in 3D with those parts coloured.
 *
 * Pure: the controller fetches, this decides. Nothing here writes or reads.
 */

/* Most serious first. A truck with a defect AND an expired-training driver is
 * shown as a defect — the thing that keeps it off the road today. */
export const SPOTLIGHT_CATEGORIES = [
  { key: 'DEFECTS', label: 'Reported not in order' },
  { key: 'HOLD', label: 'On SHEQ hold' },
  { key: 'PARTS', label: 'Part reported' },
  { key: 'AWAITING_TEST', label: 'Awaiting SHEQ test' },
  { key: 'HIGH_RISK', label: 'High-risk journey' },
  { key: 'TRAINING', label: 'Driver training expired' },
  { key: 'CLEAR', label: 'Clear' },
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * @param {object} input
 * @param {{id, registrationNumber, assignedDriverId}[]} input.vehicles
 * @param {Map<string,string>} input.driverNames        driverProfileId -> name
 * @param {{vehicleId, status, defects, critical}[]} input.postTrips  open post-trip inspections
 * @param {{vehicleId, reportId, reportNumber, reason}[]} input.holds
 * @param {{vehicleId, jobNumber}[]} input.awaitingTest
 * @param {{vehicleId, reportId, reportNumber}[]} input.highRisk
 * @param {Set<string>} input.expiredTrainingDriverIds
 * @param {Map<string,number>} input.openCases          vehicleId -> open SHEQ cases
 * @param {Map<string,object>} input.partStates        vehicleId -> { CODE: { status, reportId, … } } (parts with a problem)
 *
 * Each truck also carries `caseId`: the SHEQ case behind what is wrong with
 * it (its hold, its worst reported part, its high-risk journey), so the card
 * can open that case directly. Null for a clear truck, and for problems that
 * are not a case (a post-trip checklist, a job awaiting its test).
 */
export function buildTruckSpotlight({
  vehicles = [], driverNames = new Map(), postTrips = [], holds = [], awaitingTest = [], highRisk = [],
  expiredTrainingDriverIds = new Set(), openCases = new Map(), partStates = new Map(),
} = {}) {
  const first = (rows) => {
    const map = new Map();
    for (const row of rows) if (row.vehicleId && !map.has(row.vehicleId)) map.set(row.vehicleId, row);
    return map;
  };
  // A truck can have more than one open post-trip record; the one with defects wins.
  const postTripBy = first([...postTrips].sort((a, b) => (b.defects || 0) - (a.defects || 0)));
  const holdBy = first(holds); const testBy = first(awaitingTest); const riskBy = first(highRisk);

  return vehicles.map((vehicle) => {
    const driverId = vehicle.assignedDriverId || null;
    const postTrip = postTripBy.get(vehicle.id) || null;
    const hold = holdBy.get(vehicle.id) || null;
    const test = testBy.get(vehicle.id) || null;
    const risk = riskBy.get(vehicle.id) || null;
    const trainingExpired = Boolean(driverId && expiredTrainingDriverIds.has(driverId));
    const cases = openCases.get(vehicle.id) || 0;
    const hasDefects = Boolean(postTrip && postTrip.defects > 0);
    const parts = partStates.get(vehicle.id) || null;
    const partCount = parts ? Object.keys(parts).length : 0;
    const RANK = { CRITICAL: 0, WARNING: 1, UNDER_REPAIR: 2 };
    const worstPart = parts ? Object.values(parts).filter((p) => p.reportId).sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9))[0] : null;

    let category = 'CLEAR';
    let reason = 'No SHEQ concerns on this truck.';
    if (hasDefects) {
      category = 'DEFECTS';
      reason = `Driver reported ${plural(postTrip.defects, 'defect')} after the trip${postTrip.critical ? `, ${postTrip.critical} critical` : ''} — blocked from allocation until SHEQ reviews it.`;
    } else if (hold) {
      category = 'HOLD';
      reason = `On SHEQ hold${hold.reportNumber ? ` under ${hold.reportNumber}` : ''}${hold.reason ? ` — ${hold.reason}` : ''}.`;
    } else if (partCount) {
      category = 'PARTS';
      reason = `${plural(partCount, 'part')} of this truck reported with a problem.`;
    } else if (test) {
      category = 'AWAITING_TEST';
      reason = `Repaired${test.jobNumber ? ` on job ${test.jobNumber}` : ''} and waiting for SHEQ to test and release it.`;
    } else if (risk) {
      category = 'HIGH_RISK';
      reason = `On a journey flagged high-risk${risk.reportNumber ? ` (${risk.reportNumber})` : ''}.`;
    } else if (trainingExpired) {
      category = 'TRAINING';
      reason = 'The assigned driver has required training that has expired.';
    }

    return {
      vehicleId: vehicle.id,
      truck: vehicle.registrationNumber,
      driver: driverId ? driverNames.get(driverId) || null : null,
      category,
      reason,
      parts,
      caseId: hold?.reportId || worstPart?.reportId || risk?.reportId || null,
      checks: {
        postTrip: !postTrip ? { ok: true, text: 'Nothing waiting' }
          : hasDefects ? { ok: false, text: plural(postTrip.defects, 'defect') }
            : postTrip.status === 'PENDING' ? { ok: false, text: 'Checklist not done' }
              : { ok: true, text: 'Signed off clean' },
        hold: hold || test ? { ok: false, text: hold ? 'On hold' : 'Awaiting test' } : { ok: true, text: 'No hold' },
        training: !driverId ? { ok: false, text: 'No driver' }
          : trainingExpired ? { ok: false, text: 'Expired' } : { ok: true, text: 'In date' },
        cases: cases ? { ok: false, text: plural(cases, 'open case') } : { ok: true, text: 'None open' },
      },
    };
  });
}

/**
 * What the card rotates through: every truck with something wrong, plus a
 * handful of clear ones so the card still moves — and still shows good news —
 * on a quiet day. `pick` chooses the clear sample (random in production).
 */
export function spotlightSelection(items = [], { clearSample = 30, pick = (list, n) => list.slice(0, n) } = {}) {
  const order = new Map(SPOTLIGHT_CATEGORIES.map((c, i) => [c.key, i]));
  const flagged = items.filter((item) => item.category !== 'CLEAR')
    .sort((a, b) => order.get(a.category) - order.get(b.category));
  const clear = pick(items.filter((item) => item.category === 'CLEAR'), clearSample);
  const counts = Object.fromEntries(SPOTLIGHT_CATEGORIES.map((c) => [c.key, items.filter((i) => i.category === c.key).length]));
  return { items: [...flagged, ...clear], counts, totalTrucks: items.length };
}

export default { SPOTLIGHT_CATEGORIES, buildTruckSpotlight, spotlightSelection };
