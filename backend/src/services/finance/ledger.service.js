/*
 * The Finance ledger: revenue and cost lines read straight from the modules
 * that record them, so nothing is re-entered by Finance (proposal §5.2).
 *
 *   Revenue  ← delivered trips (issued invoice line › TripBilling › actual › expected)
 *   Costs    ← FuelTransaction (fuel issued to a truck)
 *            ← FleetEarning (driver mileage & allowances)
 *            ← TripExpense (trip costs, by category)
 *            ← Fine (company-paid only)
 *            ← WorkshopJob (labour + parts, not insurance-paid)
 *            ← FinExpense (approved general/compliance expenses)
 *            ← FinSupplierBill (approved bills not already counted elsewhere)
 *
 * Double counting is avoided by construction: a supplier bill linked to a
 * workshop job is not counted again (the job carries the cost), and bulk stock
 * bills (isInventory, e.g. depot fuel) are never an expense — the fuel is
 * counted when it is issued to a truck as a FuelTransaction.
 */
import prisma from '../../config/prisma.js';
import { companyRatesToTzs } from '../../utils/displayCurrency.js';
import { cached, TTL } from '../../utils/ttlCache.js';
import {
  COUNTED_BILL_STATUSES, DEFAULT_SETTINGS, NOT_A_COST_APPROVAL, REVENUE_TRIP_STATUSES, groupForExpenseCategory,
} from './constants.js';
import { makeConverter } from './money.js';
import { categoryIndex } from './expenseCategories.js';
import { gpsKmByTrip } from './gpsDistance.service.js';
import { ADVANCE_CODES, MILEAGE_SOURCE } from './tripMileage.service.js';
import { issuedInvoiceWhere } from './invoicePosting.js';

const inRange = (from, to) => ({ gte: from, lte: to });

/** When a trip's revenue is recognised: delivery, else arrival, else close. */
export const tripRevenueDate = (t) => t.offloadedAt || t.actualArrival || t.closedAt || t.updatedAt || t.createdAt;

function tripRevenueDateWhere(from, to) {
  return {
    OR: [
      { offloadedAt: inRange(from, to) },
      { offloadedAt: null, actualArrival: inRange(from, to) },
      { offloadedAt: null, actualArrival: null, closedAt: inRange(from, to) },
      { offloadedAt: null, actualArrival: null, closedAt: null, updatedAt: inRange(from, to) },
    ],
  };
}

/**
 * The revenue figure for one trip and where it came from. An issued invoice
 * line is the most authoritative, then the billing record, then the revenue
 * captured at offloading, then the expected revenue from the rate.
 */
const REVENUE_STATUSES = new Set(['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED']);

export function tripRevenue(trip, { billing = null, invoiceLine = null, detention = null } = {}) {
  if (invoiceLine) return { amount: Number(invoiceLine.amount), currency: invoiceLine.currency, source: 'INVOICE' };
  if (billing) return { amount: Number(billing.revenue), currency: billing.currency || 'TZS', source: 'BILLING' };
  // Delivered, not invoiced: what it will bill (rate × quantity, minimum charge, agreed detention).
  if (REVENUE_STATUSES.has(String(trip.status || '').toUpperCase()) && trip.rate != null) {
    const terms = tripBillingTerms(trip);
    if (terms.amount > 0) {
      const det = detention && Number(detention.amountAfterDiscount) > 0 && String(detention.currency || terms.currency).toUpperCase() === terms.currency ? Number(detention.amountAfterDiscount) : 0;
      return { amount: Math.round((terms.amount + det) * 100) / 100, currency: terms.currency, source: 'RATE' };
    }
  }
  if (trip.actualRevenue != null) return { amount: Number(trip.actualRevenue), currency: trip.currency || 'TZS', source: 'ACTUAL' };
  if (trip.expectedRevenue != null) return { amount: Number(trip.expectedRevenue), currency: trip.currency || 'TZS', source: 'EXPECTED' };
  return { amount: 0, currency: trip.currency || 'TZS', source: 'NONE' };
}

const TRIP_SELECT = {
  id: true, number: true, companyId: true, clientId: true, vehicleId: true, driverId: true, status: true, currency: true,
  expectedRevenue: true, actualRevenue: true, standardDistanceKm: true, offloadedAt: true, actualArrival: true,
  closedAt: true, updatedAt: true, createdAt: true, allocationDate: true, origin: true, destination: true,
  loadingPoint: true, offloadingPoint: true, shipmentNumber: true, routeId: true,
  fuelAllocationLitres: true, mileageAllowance: true, returnMileageAllowance: true, complianceOperation: true,
  rate: true, rateBasis: true, rateMinimum: true, loadedTonnes: true, offloadedTonnes: true,
};

/**
 * What a trip bills: its agreed rate times the offloaded tonnes (loaded
 * tonnes until offloading is recorded) for a per-tonne rate, or the rate
 * itself per container. `amount` is null when the rate or tonnes are missing.
 */
export function tripBillingTerms(trip) {
  const rate = trip?.rate == null ? null : Number(trip.rate);
  const basis = trip?.rateBasis || (rate ? 'PER_TON' : null);
  const offloaded = trip?.offloadedTonnes == null ? null : Number(trip.offloadedTonnes);
  const loaded = trip?.loadedTonnes == null ? null : Number(trip.loadedTonnes);
  const tonnes = offloaded > 0 ? offloaded : loaded > 0 ? loaded : null;
  const tonnesSource = offloaded > 0 ? 'OFFLOADED' : loaded > 0 ? 'LOADED' : null;
  const distanceKm = Number(trip?.standardDistanceKm) > 0 ? Number(trip.standardDistanceKm) : null;
  // A flat rate is one amount for the truck, whatever it carried (containers are billed one per truck here).
  const quantity = basis === 'PER_CONTAINER' || basis === 'PER_TRIP' ? 1 : basis === 'PER_KM' ? distanceKm : tonnes;
  const minimum = Number(trip?.rateMinimum) > 0 ? Number(trip.rateMinimum) : null;
  const byRate = rate > 0 && quantity > 0 ? Math.round(rate * quantity * 100) / 100 : null;
  const amount = byRate == null ? null : minimum && minimum > byRate ? minimum : byRate;
  return {
    rate: rate > 0 ? rate : null, rateBasis: basis, currency: String(trip?.currency || 'TZS').toUpperCase(), tonnes, tonnesSource,
    loadedTonnes: loaded, offloadedTonnes: offloaded, distanceKm, quantity, minimum, minimumApplied: byRate != null && amount !== byRate, amount,
  };
}

/** How the trip is charged, in words, for an invoice line. */
export function basisWords(terms) {
  const r = `${terms.currency} ${terms.rate}`;
  const base = terms.rateBasis === 'PER_CONTAINER' ? 'per container'
    : terms.rateBasis === 'PER_TRIP' ? 'per trip'
      : terms.rateBasis === 'PER_KM' ? `${terms.distanceKm} km × ${r}/km`
        : `${terms.tonnes} t ${terms.tonnesSource === 'LOADED' ? 'loaded' : 'offloaded'} × ${r}/t`;
  return terms.minimumApplied ? `${base}, minimum charge ${terms.currency} ${terms.minimum}` : base;
}

/**
 * Kilometres per trip: the close-out odometer, else GPS, else the trip's
 * planned distance, else its route's distance.
 */
export async function distanceForTrips(tripIds) {
  const ids = [...new Set((tripIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const [odometer, trips, gps] = await Promise.all([
    prisma.tripCompliance.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, distanceKm: true } }).catch(() => []),
    prisma.trip.findMany({ where: { id: { in: ids } }, select: { id: true, standardDistanceKm: true, routeId: true } }).catch(() => []),
    gpsKmByTrip(ids).catch(() => new Map()),
  ]);
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const routes = routeIds.length ? await prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, distanceKm: true } }).catch(() => []) : [];
  const routeKm = new Map(routes.map((r) => [r.id, Number(r.distanceKm || 0)]));
  const odo = new Map(odometer.map((o) => [o.tripId, Number(o.distanceKm || 0)]));
  return new Map(trips.map((t) => [t.id, odo.get(t.id) || gps.get(t.id) || Number(t.standardDistanceKm || 0) || routeKm.get(t.routeId) || 0]));
}

/** Attach revenue (with billing / invoice lookups) to trip rows. */
export async function revenueForTrips(trips) {
  const ids = trips.map((t) => t.id);
  if (!ids.length) return [];
  const [billings, invoiceLines, odometer, gps, detentions] = await Promise.all([
    prisma.tripBilling.findMany({ where: { tripId: { in: ids } } }),
    prisma.finInvoiceLine.findMany({
      where: { tripId: { in: ids }, invoice: issuedInvoiceWhere },
      select: { tripId: true, amount: true, invoice: { select: { currency: true, number: true, status: true } } },
    }),
    // Actual distance from the trip close-out odometer readings, when recorded.
    prisma.tripCompliance.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, distanceKm: true } }).catch(() => []),
    gpsKmByTrip(ids),
    prisma.tripDetention ? prisma.tripDetention.findMany({ where: { tripId: { in: ids } } }).catch(() => []) : [],
  ]);
  const detentionBy = new Map((detentions || []).map((d) => [d.tripId, d]));
  // Actual km: odometer, else GPS, else planned.
  const odometerByTrip = new Map(odometer.map((row) => [row.tripId, Number(row.distanceKm || 0)]));
  const billingBy = new Map(billings.map((b) => [b.tripId, b]));
  const lineBy = new Map();
  const cancelledByTrip = new Map();
  for (const l of invoiceLines) {
    if (l.invoice.status === 'CANCELLED') {
      const numbers = cancelledByTrip.get(l.tripId) || new Set();
      numbers.add(l.invoice.number);
      cancelledByTrip.set(l.tripId, numbers);
      continue;
    }
    const prev = lineBy.get(l.tripId);
    const amount = Number(l.amount) + (prev ? Number(prev.amount) : 0);
    lineBy.set(l.tripId, { amount, currency: l.invoice.currency, invoiceNumber: l.invoice.number });
  }
  return trips.map((t) => {
    const rev = tripRevenue(t, { billing: billingBy.get(t.id), invoiceLine: lineBy.get(t.id), detention: detentionBy.get(t.id) });
    return {
      tripId: t.id,
      tripNumber: t.number,
      vehicleId: t.vehicleId,
      clientId: t.clientId,
      companyId: t.companyId,
      date: tripRevenueDate(t),
      amount: rev.amount,
      currency: rev.currency,
      source: rev.source,
      invoiceNumber: lineBy.get(t.id)?.invoiceNumber || (cancelledByTrip.get(t.id)?.has(billingBy.get(t.id)?.invoiceNumber) ? null : billingBy.get(t.id)?.invoiceNumber) || null,
      distanceKm: odometerByTrip.get(t.id) || gps.get(t.id) || Number(t.standardDistanceKm || 0),
      routeId: t.routeId || null,
      driverId: t.driverId || null,
      status: t.status,
    };
  });
}

/** Revenue lines for delivered trips in a window. */
export async function loadRevenueLines(companyWhere, from, to, extraWhere = {}) {
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, AND: [tripRevenueDateWhere(from, to)], ...extraWhere },
    select: TRIP_SELECT,
    take: 5000,
  });
  return revenueForTrips(trips);
}

const line = (source, row, group, amount, currency, date, label) => ({
  source,
  sourceId: row.id,
  date,
  group,
  label,
  amount: Number(amount || 0),
  currency: currency || 'TZS',
  vehicleId: row.vehicleId || null,
  tripId: row.tripId || row.sourceTripId || null,
  companyId: row.companyId || null,
});

/**
 * Cost lines from every source. Pass { from, to } for a reporting window, or
 * { tripIds } for everything ever recorded against those trips (trip costing).
 *
 * Only approved costs count (spec: total trip cost = sum of approved
 * expenses). With { includePending: true } submitted-but-unapproved items are
 * returned too, flagged `pending: true`, so screens can show them separately.
 *
 * Each line: { source, sourceId, date, group, category, label, amount,
 * currency, vehicleId, tripId, driverId, companyId, pending, hasReceipt }.
 */
export async function loadCostLines(companyWhere, { from = null, to = null, tripIds = null, vehicleId = null, includePending = false } = {}) {
  const byTrip = Array.isArray(tripIds);
  if (byTrip && !tripIds.length) return [];
  const tripFilter = byTrip ? { tripId: { in: tripIds } } : {};
  const dated = (field) => (byTrip || !from ? {} : { [field]: inRange(from, to) });
  const datedOrCreated = (field) => (byTrip || !from ? {} : {
    OR: [{ [field]: inRange(from, to) }, { [field]: null, createdAt: inRange(from, to) }],
  });

  const [fuel, earnings, expenses, fines, jobs, finExpenses, bills] = await Promise.all([
    prisma.fuelTransaction.findMany({
      where: { ...companyWhere, ...tripFilter, ...dated('filledAt') },
      select: { id: true, companyId: true, tripId: true, vehicleId: true, driverId: true, purpose: true, litres: true, totalAmount: true, currency: true, filledAt: true, stationName: true, receiptKey: true, voucherNumber: true, reconciled: true, isAdditional: true },
    }),
    prisma.fleetEarning.findMany({
      where: { ...companyWhere, ...tripFilter, ...dated('createdAt'), status: { notIn: NOT_A_COST_APPROVAL } },
      select: { id: true, companyId: true, tripId: true, driverId: true, kind: true, amount: true, currency: true, createdAt: true, status: true },
    }),
    prisma.tripExpense.findMany({
      where: { ...companyWhere, ...tripFilter, ...datedOrCreated('expenseDate'), status: { notIn: NOT_A_COST_APPROVAL } },
      select: { id: true, companyId: true, tripId: true, vehicleId: true, driverId: true, category: true, categoryCode: true, description: true, amount: true, currency: true, createdAt: true, expenseDate: true, receiptKey: true, status: true, workshopJobId: true },
    }),
    prisma.fine.findMany({
      where: { ...companyWhere, ...tripFilter, ...datedOrCreated('fineDate'), responsibleParty: 'COMPANY', status: { not: 'CANCELLED' }, approvalStatus: { notIn: ['REJECTED', 'DRAFT'] } },
      select: { id: true, companyId: true, tripId: true, vehicleId: true, driverId: true, category: true, amount: true, currency: true, fineDate: true, createdAt: true, approvalStatus: true },
    }),
    // Trip costing takes only workshop jobs raised against those trips
    // (trip-specific repairs); general maintenance stays with the truck.
    prisma.workshopJob.findMany({
      where: {
        ...companyWhere,
        ...(byTrip ? { sourceTripId: { in: tripIds } } : {}),
        totalCost: { gt: 0 },
        AND: [{ OR: [{ costResponsibility: null }, { costResponsibility: { not: 'INSURANCE' } }] }],
        ...(from && !byTrip ? { OR: [{ releasedAt: inRange(from, to) }, { releasedAt: null, createdAt: inRange(from, to) }] } : {}),
      },
      select: { id: true, companyId: true, vehicleId: true, sourceTripId: true, jobNumber: true, category: true, description: true, labourCost: true, partsCost: true, totalCost: true, currency: true, releasedAt: true, createdAt: true, parts: { select: { name: true, totalCost: true } } },
    }),
    prisma.finExpense.findMany({
      where: { ...companyWhere, ...tripFilter, ...dated('expenseDate'), status: { in: ['SUBMITTED', 'VERIFIED', 'APPROVED'] } },
      select: { id: true, companyId: true, tripId: true, vehicleId: true, category: true, subcategory: true, description: true, amount: true, currency: true, expenseDate: true, status: true, documentKey: true },
    }),
    prisma.finSupplierBill.findMany({
      where: { ...companyWhere, ...tripFilter, ...dated('billDate'), status: { in: COUNTED_BILL_STATUSES }, isInventory: false, workshopJobId: null },
      select: { id: true, companyId: true, tripId: true, vehicleId: true, category: true, supplierName: true, description: true, amount: true, currency: true, billDate: true },
    }),
  ]);

  // Driver payroll cost (salary, statutory employer costs) shared across the
  // trucks they drove, by days on each truck. Trip costing does not take it:
  // it is a period cost of the truck, not of one trip.
  const payrollShares = byTrip ? [] : await prisma.payrollCostAllocation.findMany({
    where: { ...companyWhere, vehicleId: vehicleId ? vehicleId : { not: null }, ...(from ? { postingDate: inRange(from, to) } : {}) },
    select: { id: true, companyId: true, vehicleId: true, driverId: true, employeeId: true, days: true, periodCode: true, amount: true, currency: true, postingDate: true },
  }).catch(() => []);

  // Depot shrinkage / gains from dip readings: company fuel cost with no truck.
  const depotAdjustments = byTrip || vehicleId ? [] : await prisma.fuelDepotMovement.findMany({
    where: { ...companyWhere, type: 'DIP_ADJUSTMENT', ...(from ? { movedAt: inRange(from, to) } : {}), NOT: { totalCost: 0 } },
    include: { depot: { select: { name: true, currency: true } } },
  }).catch(() => []);
  // Cash advanced to a driver is paid out of the trip's mileage earning: the
  // part the mileage took off (advanceDeducted) is already in that earning's
  // cost, so that much of the advance is not counted again. Advances beyond it
  // (e.g. given after the mileage was paid up front) stay a real cost.
  const advanceTrips = [...new Set(expenses.filter((e) => ADVANCE_CODES.includes(e.categoryCode) && e.tripId).map((e) => e.tripId))];
  const coveredBy = new Map();
  if (advanceTrips.length) {
    const mileage = await prisma.fleetEarning.findMany({ where: { tripId: { in: advanceTrips }, source: MILEAGE_SOURCE }, select: { tripId: true, advanceDeducted: true } }).catch(() => []);
    for (const m of mileage) coveredBy.set(m.tripId, (coveredBy.get(m.tripId) || 0) + Number(m.advanceDeducted || 0));
  }
  const advanceShare = new Map(); // expense id -> amount still a cost
  for (const e of expenses.filter((x) => ADVANCE_CODES.includes(x.categoryCode) && coveredBy.has(x.tripId) && String(x.currency || 'TZS').toUpperCase() === 'TZS')) {
    const left = coveredBy.get(e.tripId);
    const take = Math.min(left, Number(e.amount || 0));
    coveredBy.set(e.tripId, left - take);
    advanceShare.set(e.id, Math.round((Number(e.amount || 0) - take) * 100) / 100);
  }
  const advanceCovered = (e) => advanceShare.has(e.id) && advanceShare.get(e.id) <= 0;
  const companyIds = [...new Set(expenses.map((e) => e.companyId))];
  const categoryOf = await categoryIndex(companyIds);
  const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase();

  const lines = [
    ...fuel.map((r) => ({ ...line('FUEL', r, r.purpose === 'WORKSHOP' ? 'WORKSHOP' : 'FUEL', r.totalAmount, r.currency, r.filledAt, `${Number(r.litres)} L${r.stationName ? ` · ${r.stationName}` : ''}`), category: r.purpose === 'WORKSHOP' ? 'WORKSHOP' : 'FUEL', litres: Number(r.litres), hasReceipt: !!(r.receiptKey || r.voucherNumber), reconciled: r.reconciled, isAdditional: r.isAdditional })),
    ...earnings.map((r) => ({ ...line('DRIVER_EARNING', r, 'DRIVER', r.amount, r.currency, r.createdAt, pretty(r.kind)), category: 'DRIVER_ALLOWANCE', pending: !APPROVED_PAYABLE.includes(r.status), status: r.status, hasReceipt: true })),
    // A trip expense linked to a workshop job is counted on the job, not twice.
    ...expenses.filter((r) => !r.workshopJobId && !advanceCovered(r)).map((r) => (advanceShare.has(r.id) ? { ...r, amount: advanceShare.get(r.id) } : r)).map((r) => {
      const cfg = categoryOf(r.companyId, r.categoryCode);
      return {
        ...line('TRIP_EXPENSE', r, cfg?.costGroup || groupForExpenseCategory(r.category), r.amount, r.currency, r.expenseDate || r.createdAt, r.description || cfg?.label || pretty(r.category)),
        category: r.categoryCode || r.category,
        hasReceipt: !!r.receiptKey,
        requiresReceipt: cfg ? cfg.requiresReceipt !== false : true,
        pending: !APPROVED_PAYABLE.includes(r.status),
        status: r.status,
      };
    }),
    ...fines.map((r) => ({ ...line('FINE', r, 'FINES', r.amount, r.currency, r.fineDate || r.createdAt, r.category), category: 'FINE', pending: !APPROVED_FINE.includes(r.approvalStatus), status: r.approvalStatus, hasReceipt: true })),
    ...jobs.map((r) => ({ ...line('WORKSHOP_JOB', r, 'WORKSHOP', r.totalCost, r.currency, r.releasedAt || r.createdAt, `Job ${r.jobNumber}${r.description ? ` · ${r.description}` : ''}`), category: workshopKind(r), tripSpecific: !!r.sourceTripId, hasReceipt: true })),
    ...finExpenses.map((r) => ({ ...line('FIN_EXPENSE', r, r.category, r.amount, r.currency, r.expenseDate, r.description), category: r.subcategory || r.category, pending: r.status !== 'APPROVED', status: r.status, hasReceipt: !!r.documentKey })),
    ...bills.map((r) => ({ ...line('SUPPLIER_BILL', r, r.category, r.amount, r.currency, r.billDate, r.supplierName), category: r.category, hasReceipt: true })),
    ...payrollShares.map((r) => ({ ...line('PAYROLL', r, 'DRIVER', r.amount, r.currency, r.postingDate, `Driver payroll ${r.periodCode} · ${r.days} day${r.days === 1 ? '' : 's'}`), category: 'DRIVER_SALARY', hasReceipt: true })),
    ...depotAdjustments.map((r) => ({ ...line('DEPOT_LOSS', r, 'FUEL', -Number(r.totalCost), r.depot.currency, r.movedAt, `${r.depot.name}: ${Number(r.litres) < 0 ? 'shortage' : 'gain'} ${Math.abs(Number(r.litres))} L at dip`), category: 'DEPOT_LOSS', hasReceipt: true })),
  ];

  // Costs recorded against a trip but not a truck or driver (driver earnings,
  // some expenses) belong to the truck and driver that ran the trip.
  const orphanTrips = [...new Set(lines.filter((l) => (!l.vehicleId || !l.driverId) && l.tripId).map((l) => l.tripId))];
  if (orphanTrips.length) {
    const trips = await prisma.trip.findMany({ where: { id: { in: orphanTrips } }, select: { id: true, vehicleId: true, driverId: true } });
    const byId = new Map(trips.map((t) => [t.id, t]));
    for (const l of lines) {
      if (!l.tripId) continue;
      if (!l.vehicleId) l.vehicleId = byId.get(l.tripId)?.vehicleId || null;
      if (!l.driverId) l.driverId = byId.get(l.tripId)?.driverId || null;
    }
  }
  const scoped = vehicleId ? lines.filter((l) => l.vehicleId === vehicleId) : lines;
  return includePending ? scoped : scoped.filter((l) => !l.pending);
}

// Fleet approval ladder states that count: verified by Finance onwards
// (SUBMITTED → COORDINATOR → MANAGER are still pending).
export const APPROVED_PAYABLE = ['FINANCE_APPROVED', 'APPROVED', 'SENT_TO_TREASURY', 'PAID'];
const APPROVED_FINE = ['MANAGER_APPROVED', 'GM_APPROVED', 'SENT_TO_TREASURY', 'PAID'];

/** Oil / filters / tyres / general maintenance, from the job and its parts. */
export function workshopKind(job) {
  const text = `${job.category || ''} ${job.description || ''} ${(job.parts || []).map((p) => p.name).join(' ')}`.toLowerCase();
  if (/tyre|tire/.test(text)) return 'TYRES';
  if (/filter/.test(text)) return 'FILTERS';
  if (/oil|lubric|grease/.test(text)) return 'OIL_LUBRICANTS';
  if (/breakdown|emergency/.test(text)) return 'EMERGENCY_REPAIR';
  if (/service|maintenance/.test(text)) return 'MAINTENANCE';
  return 'REPAIR';
}

/* ── Settings ─────────────────────────────────────────────────────────────── */

export const settingsKey = (companyId) => `finance.settings.${companyId || 'GLOBAL'}`;

export async function getFinanceSettings(companyId) {
  const rows = await prisma.setting.findMany({ where: { key: { in: [settingsKey(null), settingsKey(companyId)] } } });
  const parse = (key) => { try { return JSON.parse(rows.find((r) => r.key === key)?.value || '{}'); } catch { return {}; } };
  const companySettings = companyId ? parse(settingsKey(companyId)) : {};
  const settings = { ...DEFAULT_SETTINGS, ...parse(settingsKey(null)), ...companySettings };
  settings.paymentRequestCharges = (companyId ? companySettings.paymentRequestCharges : settings.paymentRequestCharges) || [];
  if (companyId && !companySettings.reportingCurrency) {
    const company = await cached(`companies:finance-currency:${companyId}`, TTL.COMPANY_LIST,
      () => prisma.company.findUnique({ where: { id: companyId }, select: { currency: true } }));
    if (company?.currency) settings.reportingCurrency = company.currency;
  }
  return settings;
}

/** Converter into the reporting currency with the company's rates, dated when a date is given. */
export async function converterFor(companyId, currency) {
  const [settings, rates] = await Promise.all([getFinanceSettings(companyId), companyRatesToTzs(companyId || null)]);
  const target = String(currency || settings.reportingCurrency || 'TZS').toUpperCase();
  // Each amount converts at the rate in force on its own date (when the caller
  // passes one), so a past expense keeps the value it had when it was paid.
  return { convert: makeConverter(target, rates?.toTzs || { TZS: 1 }, rates?.history || null), currency: target, settings, ratesAvailable: !!rates };
}

/**
 * Trip budget lines (proposal §6.1): the fuel allocation at the approved fuel
 * rate, the driver's mileage allowances, and every planned charge.
 */
/**
 * A trip's budget. With a calibrated estimate (made when the trip was
 * created), fuel and driver pay come from it; otherwise from the fuel
 * allocation at the approved fuel price and the trip's mileage. Planned
 * charges (calibrated and manual) are added either way, grouped by their
 * configurable category when known.
 */
export function tripBudgetLines(trip, plannedCharges, settings, { estimate = null, categoryOf = null } = {}) {
  const lines = [];
  const estLines = Array.isArray(estimate?.lines) ? estimate.lines : null;
  if (estLines) {
    for (const l of estLines.filter((x) => x.source === 'FUEL' || x.source === 'DRIVER_RATE')) {
      lines.push({ group: l.source === 'FUEL' ? 'FUEL' : 'DRIVER', label: l.label, amount: Number(l.amount), currency: l.currency || 'TZS', source: l.source === 'FUEL' ? 'ESTIMATE_FUEL' : 'ESTIMATE_DRIVER' });
    }
  } else {
    const litres = Number(trip.fuelAllocationLitres || 0);
    if (litres > 0) {
      lines.push({ group: 'FUEL', label: `${litres} L × ${settings.fuelPricePerLitre}`, amount: litres * Number(settings.fuelPricePerLitre || 0), currency: settings.fuelPriceCurrency || 'TZS', source: 'FUEL_ALLOCATION' });
    }
    const mileage = Number(trip.mileageAllowance || 0) + Number(trip.returnMileageAllowance || 0);
    if (mileage > 0) lines.push({ group: 'DRIVER', label: 'Mileage allowance', amount: mileage, currency: 'TZS', source: 'MILEAGE_ALLOWANCE' });
  }
  for (const c of plannedCharges) {
    const cfg = categoryOf ? categoryOf(trip.companyId, c.categoryCode) : null;
    const group = c.categoryCode === 'FINE' ? 'FINES' : cfg?.costGroup || groupForExpenseCategory(c.category);
    lines.push({ group, label: c.description || String(c.categoryCode || c.category).replace(/_/g, ' ').toLowerCase(), amount: Number(c.plannedAmount), currency: c.currency || 'TZS', source: c.source && c.source !== 'MANUAL' ? c.source : 'PLANNED_CHARGE' });
  }
  return lines;
}

export { TRIP_SELECT };
