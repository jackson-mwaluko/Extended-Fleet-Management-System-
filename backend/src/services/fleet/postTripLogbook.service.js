/*
 * The post-trip checklist writes the vehicle logbook.
 *
 * When a driver (or a TC/SHEQ for them) submits the checklist SHEQ wrote, its
 * readings and findings become the trip's logbook entries:
 *   - the odometer reading → a TRIP entry: start and end km and the distance
 *   - fuel litres          → a FUEL entry
 *   - oil litres           → an OIL entry
 *   - every item rated 1-2 or "not working" → a DEFECT entry
 * Other readings are kept on the TRIP entry's notes.
 *
 * Entries are marked source POST_TRIP and point at the checklist, so they are
 * never typed in twice and a re-submission cannot duplicate them.
 */

/** Largest plausible trip, in km. A bigger jump is a mistyped or reset odometer. */
export const MAX_TRIP_KM = 20000;
const LIMITS = { ODOMETER: 10_000_000, FUEL_LITRES: 5000, OIL_LITRES: 500, READING: 1e12 };

/**
 * Check one typed reading. Returns the number, or null when it was left blank;
 * throws a message a driver can act on when it is not a sensible number.
 */
export function readValue(raw, answerType, label) {
  if (raw === '' || raw == null) return null;
  const value = Number(String(raw).replace(/,/g, '').trim());
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label}: enter a number of 0 or more`);
  if (value > (LIMITS[answerType] || LIMITS.READING)) throw new Error(`${label}: ${value.toLocaleString()} is too large — check the number`);
  return answerType === 'ODOMETER' ? Math.round(value) : Math.round(value * 100) / 100;
}

/**
 * Where the trip started on the odometer: the close-out's own start reading,
 * else where the truck's logbook last left it, else the first odometer a
 * driver gave on this trip's daily updates.
 */
export function startOdometer({ closeoutStart, lastLogbook, firstDailyUpdate }) {
  for (const v of [closeoutStart, lastLogbook, firstDailyUpdate]) {
    if (v != null && Number.isFinite(Number(v))) return Math.round(Number(v));
  }
  return null;
}

/**
 * The logbook entries one submitted checklist produces.
 * `items` are the checked answers (answerType, value, rating, works, notes,
 * maintenanceRequired, critical, label). `start` is from startOdometer().
 */
export function postTripLogbook({ items, inspection, start, submittedBy, at = new Date() }) {
  const base = {
    companyId: inspection.companyId, vehicleId: inspection.vehicleId, tripId: inspection.tripId, driverId: inspection.driverId || null,
    entryDate: at, source: 'POST_TRIP', postTripInspectionId: inspection.id, status: 'SUBMITTED', createdById: submittedBy || null,
  };
  const reading = (type) => items.find((x) => x.answerType === type && x.value != null)?.value ?? null;
  const end = reading('ODOMETER');
  const fuel = reading('FUEL_LITRES');
  const oil = reading('OIL_LITRES');
  const others = items.filter((x) => x.answerType === 'READING' && x.value != null).map((x) => `${x.label}: ${Number(x.value).toLocaleString()}`);

  let distance = null;
  let note = null;
  if (end != null && start != null) {
    const d = end - start;
    if (d >= 0 && d <= MAX_TRIP_KM) distance = d;
    else note = `Odometer ${end.toLocaleString()} km against a start of ${start.toLocaleString()} km — distance left out, check the readings`;
  }

  const entries = [];
  if (end != null || others.length) {
    entries.push({
      ...base, type: 'TRIP',
      startOdometer: end != null ? start : null, endOdometer: end, distanceKm: distance,
      notes: [note, others.length ? `Readings — ${others.join(' · ')}` : null].filter(Boolean).join('\n') || null,
    });
  }
  if (fuel) entries.push({ ...base, type: 'FUEL', fuelLitres: fuel, fuelOdometer: end });
  if (oil) entries.push({ ...base, type: 'OIL', oilLitres: oil, oilOdometer: end });
  for (const x of items.filter((i) => i.answerType === 'RATING' && i.maintenanceRequired)) {
    entries.push({
      ...base, type: 'DEFECT',
      repairDescription: `${x.label}${x.notes ? ` — ${x.notes}` : ''}`.slice(0, 500),
      notes: `Post-trip check: rated ${x.rating}/5${x.works === false ? ', not working' : ''}${x.critical ? ' · critical' : ''}`,
    });
  }
  return { entries, odometer: { start: end != null ? start : null, end, distance } };
}
