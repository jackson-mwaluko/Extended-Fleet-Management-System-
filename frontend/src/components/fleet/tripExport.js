/*
 * Trips as a spreadsheet: who, what, where, and the date of every step of the
 * journey — allocated, loaded, journey started, border in and out, arrived at
 * the offloading site, offloaded, closed — with the days each leg took.
 *
 * Built from the rows already on screen, so the file is exactly what was
 * filtered. Days are worked out between the recorded dates; a leg missing
 * either date is left blank rather than guessed.
 */

const pad = (n) => String(n).padStart(2, '0');
/** "2026-11-14 10:41" in the viewer's time — sortable, and Excel reads it as a date. */
export const stamp = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const daysBetween = (a, b) => {
  if (!a || !b) return '';
  const n = (new Date(b) - new Date(a)) / 864e5;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : '';
};

/** Each step's date, from the trip and, for an older shipment, its loading/offloading record. */
export function tripDates(t) {
  return {
    allocated: t.allocationDate || t.createdAt || null,
    loaded: t.loadedAt || t.loadingRecords?.[0]?.loadedAt || null,
    departed: t.actualDeparture || t.inTransitAt || null,
    borderIn: t.borderArrivalAt || null,
    borderOut: t.borderExitAt || null,
    atOffloading: t.offloadingSiteArrivalAt || null,
    offloaded: t.offloadedAt || t.offloadingRecords?.[0]?.offloadedDate || null,
    closed: t.closedAt || null,
  };
}

export const EXPORT_HEAD = [
  'Trip No.', 'Type', 'Client', 'From', 'To', 'Cargo', 'Truck', 'Planned weight', 'Loaded t', 'Offloaded t', 'Status',
  'Allocated', 'Loaded', 'Journey started', 'Border in', 'Border out', 'Arrived at offloading site', 'Offloaded', 'Closed',
  'Days: loading', 'Days: waiting to depart', 'Days: to border', 'Days: at border', 'Days: to offloading', 'Days: offloading', 'Days: total',
];

export function exportRow(t, now = new Date()) {
  const d = tripDates(t);
  const leaveBorder = d.borderOut || null;
  return [
    t.number, t.tripKind === 'CARGO_MOVEMENT' ? 'Cargo' : 'Dispatch', t.clientName, t.loadingPoint || t.origin, t.offloadingPoint || t.destination,
    t.cargoDescription || t.cargoType?.name, t.truckNumber, t.cargoWeight, t.loadedTonnes, t.offloadedTonnes, t.status,
    stamp(d.allocated), stamp(d.loaded), stamp(d.departed), stamp(d.borderIn), stamp(d.borderOut), stamp(d.atOffloading), stamp(d.offloaded), stamp(d.closed),
    daysBetween(d.allocated, d.loaded),
    daysBetween(d.loaded, d.departed),
    daysBetween(d.departed, d.borderIn),
    daysBetween(d.borderIn, d.borderOut),
    // From the border on a cross-border run, from departure otherwise.
    daysBetween(leaveBorder || d.departed, d.atOffloading),
    daysBetween(d.atOffloading, d.offloaded),
    // Allocation to offloaded; a trip still going is measured to now.
    daysBetween(d.allocated, d.offloaded || d.closed || now),
  ];
}

/** The CSV text, with a byte-order mark so Excel keeps "→" and accents intact. */
export function tripsCsv(rows, now = new Date()) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return `﻿${[EXPORT_HEAD, ...rows.map((t) => exportRow(t, now))].map((r) => r.map(cell).join(',')).join('\n')}`;
}
