/*
 * Trip Control — what every trip still owes, and to whom.
 *
 * One engine checks each open trip against what it needs at its stage: a fuel
 * plan and a real fuel source, driver mileage worked out, approved and paid,
 * trip expenses planned, approved and paid, a transport rate, loading weight,
 * proof of delivery, an invoice and financial closure. Each requirement gets a
 * status (never "done" because something is missing — missing is its own
 * status), a severity that grows with the trip's stage, the department that
 * must act, and a link to the screen where it is fixed.
 *
 * From the requirements it derives the trip's separate statuses — operational,
 * fuel, expense, billing, financial — and its overall health.
 *
 * Open requirements become tracked actions (OperationalActionRequest) for the
 * right department; they close themselves when the requirement is met. Some of
 * them also block: departure and financial closure (GATE_CODES, enforced in
 * tripControlGate.service.js) unless an authorised exception lifts the gate.
 *
 * Everything is batched: evaluateTrips() reads all the trips' fuel, mileage,
 * expenses, invoices and reviews in one query per table.
 */
import prisma from '../../config/prisma.js';
import { createActionRequest } from '../operationalFlow.service.js';
import { settlementOf } from './advanceSettlement.service.js';

const DAY = 24 * 60 * 60 * 1000;
const num = (v) => (v == null ? 0 : Number(v));
const round = (v, d = 2) => Math.round(Number(v || 0) * 10 ** d) / 10 ** d;

/* ── Where a trip is ─────────────────────────────────────────────────── */

// The trip's stage, coarse enough for rules: what is due depends on it.
export const STAGE = {
  PLANNING: 0, LOADING: 1, TRANSIT: 2, ARRIVED: 3, DELIVERED: 4, CLOSED: 5,
};
const STATUS_STAGE = {
  DRAFT: 'PLANNING', AWAITING_APPROVAL: 'PLANNING', OFFERED_TO_DRIVER: 'PLANNING', ACCEPTED: 'PLANNING',
  PRE_TRIP_INSPECTION: 'PLANNING', READY_FOR_LOADING: 'PLANNING', ALLOCATED: 'PLANNING',
  LOADING: 'LOADING', LOADED: 'LOADING',
  DEPARTED: 'TRANSIT', IN_TRANSIT: 'TRANSIT', DELAYED: 'TRANSIT', AT_BORDER: 'TRANSIT', SUSPENDED: 'TRANSIT',
  ARRIVED: 'ARRIVED', OFFLOADING: 'ARRIVED',
  OFFLOADED: 'DELIVERED', DELIVERED: 'DELIVERED', RETURN_JOURNEY: 'DELIVERED', COMPLETED: 'DELIVERED',
  CLOSED: 'CLOSED',
};
export const stageOf = (status) => STATUS_STAGE[String(status || '').toUpperCase()] || 'PLANNING';
const atLeast = (trip, stage) => STAGE[stageOf(trip.status)] >= STAGE[stage];

/** The operational status the spec names, from the trip's own status. */
export function operationalStatus(status) {
  const s = String(status || '').toUpperCase();
  if (['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED'].includes(s)) return 'PLANNED';
  if (['PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED'].includes(s)) return 'AWAITING_DISPATCH';
  if (['LOADING', 'LOADED'].includes(s)) return 'LOADING';
  if (s === 'DEPARTED') return 'DISPATCHED';
  if (['IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'SUSPENDED'].includes(s)) return 'IN_TRANSIT';
  if (['ARRIVED', 'OFFLOADING'].includes(s)) return 'OFFLOADING';
  if (['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY'].includes(s)) return 'DELIVERED';
  return 'OPERATIONALLY_COMPLETED';
}

// Trips the engine watches: everything live, and finished trips until Finance closes them.
export const WATCHED_STATUSES = Object.keys(STATUS_STAGE).filter((s) => s !== 'DRAFT');
const DONE_EXPENSE = new Set(['PAID']);
const PAYABLE = new Set(['APPROVED', 'SENT_TO_TREASURY']);
const IN_APPROVAL = new Set(['SUBMITTED', 'COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED']);
const NOT_SUBMITTED = new Set(['DRAFT', 'RETURNED']);
const LIVE_INVOICE = new Set(['DRAFT', 'APPROVED', 'ISSUED', 'PARTIALLY_PAID', 'PAID']);

// What blocks at each gate. DEPARTURE: the truck may not leave (or be moved past
// leaving). FINANCIAL_CLOSE: Finance may not reconcile the trip.
export const GATE_CODES = {
  DEPARTURE: ['RATE', 'FUEL_PLAN', 'FUEL_SOURCE', 'EXPENSE_PLAN', 'MILEAGE_OUT'],
  FINANCIAL_CLOSE: ['RATE', 'FUEL_SOURCE', 'MILEAGE_OUT', 'MILEAGE_RETURN', 'EXPENSE_SUBMIT', 'EXPENSE_APPROVAL', 'EXPENSE_PAYMENT', 'ADVANCE_RECOVERY', 'LOAD_WEIGHT', 'POD', 'OFFLOAD_WEIGHT', 'INVOICE'],
};

/* ── One requirement ─────────────────────────────────────────────────── */

const SEVERITY_RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
// Statuses that mean the requirement is met or does not apply.
const SETTLED = new Set(['COMPLETED', 'NOT_APPLICABLE', 'AUTHORIZED_EXCEPTION']);

function req(code, fields) {
  return { code, severity: 'INFO', amount: null, currency: null, action: null, ...fields };
}

/** A trip's rate is approved when it came from an approved rate card, Finance approved it, or an invoice priced it. */
export function rateApproved(trip, issuedInvoice = false) {
  if (issuedInvoice) return true;
  if (!(num(trip.rate) > 0)) return false;
  return !!(trip.cargoRateId || trip.rateApprovedAt);
}

/* ── The rules ───────────────────────────────────────────────────────── */

/**
 * Pure: a trip's requirements from its facts. `f` holds what evaluateTrips
 * loaded for this trip (fills, earnings, expenses, planned charges, invoice
 * lines, financial review, route). Exported for the tests.
 */
export function requirementsFor(trip, f, now = new Date()) {
  const out = [];
  const tripLink = `/fleet/trips/${trip.id}/updates`;
  const stage = stageOf(trip.status);
  const moving = atLeast(trip, 'TRANSIT');
  const ccy = trip.currency || 'TZS';

  // 1. Transport rate — revenue and billing depend on it.
  const issuedInvoice = f.invoiceLines.some((l) => ['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(l.invoice?.status));
  // An issued invoice priced the trip, even when the trip row carries no rate.
  const hasRate = (trip.rate != null && Number(trip.rate) > 0) || issuedInvoice;
  const approvedRate = rateApproved(trip, issuedInvoice);
  out.push(req('RATE', hasRate && !approvedRate
    ? {
      // Typed on the trip, not taken from an approved rate card: it bills nothing until Finance approves it.
      label: 'Transport rate', department: 'FINANCE', status: 'PENDING_APPROVAL', severity: 'CRITICAL',
      detail: `A rate of ${num(trip.rate).toLocaleString('en-US')} ${ccy} ${String(trip.rateBasis || '').replace('PER_', 'per ').toLowerCase()} was entered on the trip, not taken from an approved rate card. Finance must approve it before the trip can leave or be invoiced.`.replace('  ', ' '),
      why: 'Only an approved rate may price a trip.',
      action: { label: 'Approve the trip rate', kind: 'approveTripRate', to: tripLink },
    }
    : hasRate
    ? { label: 'Transport rate', department: 'COMMERCIAL', status: 'COMPLETED', detail: num(trip.rate) > 0 ? `${num(trip.rate).toLocaleString('en-US')} ${ccy} ${String(trip.rateBasis || '').replace('PER_', 'per ').toLowerCase()}`.trim() : 'Priced on the issued invoice' }
    : {
      label: 'Transport rate', department: 'COMMERCIAL', status: 'MISSING_INFORMATION',
      // A trip without an approved rate is critical from allocation on.
      severity: 'CRITICAL',
      ...(f.pendingRate
        ? {
          department: 'FINANCE', status: 'PENDING_APPROVAL',
          detail: `A rate for this lane (${f.pendingRate.currency} ${num(f.pendingRate.rate).toLocaleString('en-US')} ${String(f.pendingRate.rateBasis || '').replace('PER_', 'per ').toLowerCase()}) is waiting for Finance's approval. The trip is priced as soon as it is approved.`,
          action: { label: 'Approve the rate', to: '/fleet/cargo/rates?status=PENDING_APPROVAL' },
        }
        : {
          detail: 'No approved customer rate on this trip, so its revenue is unknown and it cannot be invoiced.',
          action: { label: 'Set transport rate', to: '/fleet/cargo/rates' },
        }),
      why: 'Without a rate the trip earns nothing on paper and Finance cannot bill it.',
    }));

  // 2. Fuel plan.
  const planned = num(trip.fuelAllocationLitres);
  out.push(req('FUEL_PLAN', planned > 0
    ? { label: 'Fuel plan', department: 'FUEL', status: 'COMPLETED', detail: `${planned.toLocaleString('en-US')} L planned` }
    : {
      label: 'Fuel plan', department: 'FUEL', status: 'MISSING_INFORMATION',
      // Required before departure (also when the truck runs on fuel already in its tank).
      severity: moving ? 'CRITICAL' : 'HIGH',
      detail: 'No fuel is planned for this trip. Set the route\'s planned litres or plan the trip\'s fuel.',
      action: { label: 'Plan fuel', to: '/fuel?tab=prep' },
    }));

  // 3. A real fuel source: fuel issued to the trip, or a recorded tank balance that covers the plan.
  const issued = round(f.fills.reduce((s, t) => s + num(t.litres), 0));
  const unlinked = round(f.truckFills.reduce((s, t) => s + num(t.litres), 0));
  // The tank's starting level: recorded on this trip, or carried over from the truck's last trip (estimated).
  const carried = num(f.carriedTank?.litres);
  const recordedTank = Math.max(num(f.prep?.tankLitres), num(f.openingTank));
  const tank = Math.max(recordedTank, carried);
  const tankNote = carried > recordedTank ? ` (carried over from ${f.carriedTank.fromTrip}, estimated)` : '';
  const pendingRequest = f.fuelRequests.find((r) => r.status === 'REQUESTED');
  const approvedRequest = f.fuelRequests.find((r) => r.status === 'APPROVED');
  const fuelCost = round(f.fills.reduce((s, t) => s + num(t.totalAmount), 0));
  let fuelSource;
  if (issued > 0 && (planned <= 0 || issued + tank >= planned * 0.95)) {
    fuelSource = { status: 'COMPLETED', detail: `${issued.toLocaleString('en-US')} L issued${tank ? ` + ${tank.toLocaleString('en-US')} L in the tank${tankNote}` : ''}` };
  } else if (issued > 0) {
    fuelSource = {
      status: 'PARTIALLY_COMPLETED', severity: moving ? 'MEDIUM' : 'LOW',
      detail: `${issued.toLocaleString('en-US')} L of ${planned.toLocaleString('en-US')} L issued.`,
      action: { label: 'Issue remaining fuel', kind: 'issueFuel', to: '/fuel?tab=requests' },
    };
  } else if (planned > 0 && tank >= planned) {
    fuelSource = { status: 'COMPLETED', detail: `Tank holds ${tank.toLocaleString('en-US')} L${tankNote}, enough for the ${planned.toLocaleString('en-US')} L plan` };
  } else if (unlinked > 0) {
    // The screenshot case: fuel was put in the truck but recorded against the truck, not the trip.
    fuelSource = {
      status: 'MISSING_INFORMATION', severity: moving ? 'MEDIUM' : 'LOW',
      detail: `${unlinked.toLocaleString('en-US')} L was filled on this truck during the trip but is not linked to it, so the trip shows 0 L issued.`,
      why: 'Fuel not linked to the trip is missing from its cost and from fuel reconciliation.',
      action: { label: 'Link the fill to this trip', to: '/fuel?tab=requests' },
    };
  } else if (!atLeast(trip, 'LOADING')) {
    fuelSource = { status: 'NOT_STARTED', detail: 'Fuel is issued before the truck leaves.' };
  } else {
    fuelSource = {
      status: pendingRequest ? 'PENDING_APPROVAL' : approvedRequest ? 'APPROVED' : 'MISSING_INFORMATION',
      severity: moving ? 'CRITICAL' : 'HIGH',
      detail: atLeast(trip, 'DELIVERED')
        ? 'The trip was delivered with no fuel issued to it and no tank balance recorded.'
        : moving
        ? `The truck is ${stage === 'TRANSIT' ? 'on the road' : 'at offloading'} with no fuel issued and no tank balance recorded.`
        : `Loaded with no fuel issued${pendingRequest ? ' — a fuel request is waiting for approval' : approvedRequest ? ' — fuel is approved but not yet issued' : ''}.`,
      why: 'A truck moving without a recorded fuel source means fuel is unaccounted for.',
      action: { label: pendingRequest ? 'Approve fuel request' : 'Issue fuel', kind: pendingRequest ? null : 'issueFuel', to: '/fuel?tab=requests' },
    };
  }
  out.push(req('FUEL_SOURCE', { label: 'Fuel issued', department: 'FUEL', amount: fuelCost || null, currency: fuelCost ? ccy : null, ...fuelSource }));

  // 4. Driver mileage — outbound from loading, return once delivered.
  const mileageLegs = [
    { code: 'MILEAGE_OUT', kind: 'ONGOING_MILEAGE', label: 'Driver mileage (outbound)', amount: trip.mileageAllowance, due: 'LOADING' },
    { code: 'MILEAGE_RETURN', kind: 'RETURN_MILEAGE', label: 'Driver mileage (return)', amount: trip.returnMileageAllowance, due: 'DELIVERED' },
  ];
  for (const leg of mileageLegs) {
    const earning = f.earnings.find((e) => e.kind === leg.kind);
    const expected = num(leg.amount) > 0 || earning || (leg.kind === 'ONGOING_MILEAGE' && num(f.route?.mileageRate) > 0);
    if (!expected) {
      // A driven trip with no outbound mileage set anywhere is a setup gap, not "nothing due":
      // the driver would leave unpaid. The return leg follows the outbound one.
      if (leg.kind === 'ONGOING_MILEAGE' && trip.driverId) {
        out.push(req(leg.code, {
          label: leg.label, department: 'FLEET', status: 'MISSING_INFORMATION', severity: atLeast(trip, 'LOADING') ? 'HIGH' : 'LOW',
          detail: 'No driver mileage is set on this trip or its route, so the driver has nothing to be paid.',
          why: 'A driver sent without mileage is either unpaid or paid outside the system.',
          action: { label: 'Set the route\'s mileage', to: '/fleet/routes' },
        }));
        continue;
      }
      out.push(req(leg.code, { label: leg.label, department: 'FLEET', status: 'NOT_APPLICABLE', detail: 'No mileage allowance on this trip or its route.' }));
      continue;
    }
    if (!atLeast(trip, leg.due)) { out.push(req(leg.code, { label: leg.label, department: 'FLEET', status: 'NOT_STARTED', detail: leg.kind === 'ONGOING_MILEAGE' ? 'Due when the truck is loaded.' : 'Due when the trip is delivered.' })); continue; }
    const amount = num(earning?.amount ?? leg.amount) || null;
    const late = atLeast(trip, leg.kind === 'ONGOING_MILEAGE' ? 'ARRIVED' : 'CLOSED');
    if (!earning) {
      out.push(req(leg.code, {
        label: leg.label, department: 'FLEET', status: 'MISSING_INFORMATION', severity: late ? 'HIGH' : 'MEDIUM', amount, currency: ccy,
        detail: 'Mileage has not been worked out for this trip.',
        action: { label: 'Work out mileage', kind: 'mileage', to: tripLink },
      }));
    } else if (earning.status === 'PAID') {
      out.push(req(leg.code, { label: leg.label, department: 'TREASURY', status: 'COMPLETED', amount, currency: ccy, detail: 'Paid' }));
    } else if (PAYABLE.has(earning.status)) {
      out.push(req(leg.code, {
        label: leg.label, department: 'TREASURY', status: 'AWAITING_PAYMENT', severity: late ? 'HIGH' : 'MEDIUM', amount, currency: ccy,
        detail: late ? 'The truck has reached offloading and the driver\'s mileage is still unpaid.' : 'Approved, waiting to be paid.',
        action: { label: 'Pay mileage', kind: 'mileage', to: '/treasury/queue' },
      }));
    } else if (IN_APPROVAL.has(earning.status)) {
      out.push(req(leg.code, { label: leg.label, department: 'FINANCE', status: 'PENDING_APPROVAL', severity: 'MEDIUM', amount, currency: ccy, detail: 'Waiting for approval.', action: { label: 'Review mileage', to: '/finance/payables' } }));
    } else if (earning.status === 'REJECTED') {
      out.push(req(leg.code, { label: leg.label, department: 'FLEET', status: 'REJECTED', severity: 'MEDIUM', amount, currency: ccy, detail: 'Mileage was rejected — correct and resubmit.', action: { label: 'Review mileage', kind: 'mileage', to: tripLink } }));
    } else {
      out.push(req(leg.code, { label: leg.label, department: 'FLEET', status: 'PENDING_SUBMISSION', severity: 'MEDIUM', amount, currency: ccy, detail: 'Mileage is drafted but not submitted.', action: { label: 'Submit mileage', kind: 'mileage', to: tripLink } }));
    }
  }

  // 4b. Driver advances beyond the trip's mileage: the driver owes them back.
  const adv = settlementOf({ trip, advances: f.expenses.filter((e) => ['DRIVER_ADVANCE', 'DRIVER_ALLOWANCE'].includes(e.categoryCode)), earnings: f.earnings, recoveries: f.recoveries || [] });
  if (adv.owedByDriver > 0) {
    out.push(req('ADVANCE_RECOVERY', {
      label: 'Driver advance to recover', department: 'FINANCE', status: adv.final ? 'OVERDUE' : 'MISSING_INFORMATION',
      severity: adv.final ? 'HIGH' : 'MEDIUM', amount: adv.owedByDriver, currency: 'TZS',
      detail: adv.final
        ? `The driver was advanced ${adv.advanced.toLocaleString('en-US')} TZS; the trip's mileage settled ${adv.settled.toLocaleString('en-US')}${adv.recovered ? ` and ${adv.recovered.toLocaleString('en-US')} was recovered` : ''}. ${adv.owedByDriver.toLocaleString('en-US')} TZS is owed back.`
        : `Advances (${adv.advanced.toLocaleString('en-US')} TZS) are more than the trip's whole mileage (${adv.mileage.toLocaleString('en-US')} TZS).`,
      why: 'An advance not covered by mileage is money the driver holds; until it is recovered it is a loss.',
      action: { label: 'Record recovery', kind: 'advanceRecovery', to: tripLink },
    }));
  }

  // 5. Trip expenses: planned, then submitted, approved and paid.
  // Advances are part of the mileage, not trip expenses (the code is on categoryCode; category is the base type).
  const isAdvance = (e) => ['DRIVER_ADVANCE', 'DRIVER_ALLOWANCE'].includes(e.categoryCode || e.category);
  const expenses = f.expenses.filter((e) => !isAdvance(e));
  const plannedTotal = round(f.planned.reduce((s, c) => s + num(c.plannedAmount), 0));
  const actualTotal = round(expenses.filter((e) => e.status !== 'REJECTED').reduce((s, e) => s + num(e.amount), 0));
  const sum = (set) => round(expenses.filter((e) => set.has(e.status)).reduce((s, e) => s + num(e.amount), 0));
  out.push(req('EXPENSE_PLAN', f.planned.some((line) => !['HISTORY', 'CONTINGENCY'].includes(line.source) && num(line.plannedAmount) > 0)
    ? { label: 'Planned expenses', department: 'FLEET', status: 'COMPLETED', amount: plannedTotal, currency: ccy, detail: `${f.planned.length} planned line${f.planned.length === 1 ? '' : 's'}` }
    : {
      label: 'Planned expenses', department: 'FLEET', status: 'MISSING_INFORMATION', severity: atLeast(trip, 'LOADING') ? 'MEDIUM' : 'LOW',
      why: 'Without a plan there is nothing to compare actual spending against, and the trip\'s profit looks better than it is.',
      ...(f.routeHasCharges
        // The route has standard expenses: this trip just has not been filled from them yet.
        ? {
          detail: 'No expenses are planned for this trip, but its route has standard expenses (tolls, border, parking, loading charges…). Fill the plan from the route.',
          action: { label: 'Fill from the route', kind: 'planFromRoute', to: tripLink },
        }
        : trip.routeId
          ? {
            detail: 'No expenses are planned for this trip, and its route has no standard expenses (tolls, border, parking, loading charges…). Set them on the route once: this trip and every later trip on it are then planned with them.',
            action: { label: 'Set the route\'s standard expenses', to: `/finance/route-costs?route=${trip.routeId}` },
          }
          : {
            detail: 'No expenses are planned for this trip and it has no route to take standard expenses from. Plan them on the trip.',
            action: { label: 'Plan trip expenses', to: '/finance/route-costs' },
          }),
    }));
  const awaitingApproval = sum(IN_APPROVAL);
  const awaitingPayment = sum(PAYABLE);
  const notSubmitted = expenses.filter((e) => NOT_SUBMITTED.has(e.status));
  if (notSubmitted.length) {
    out.push(req('EXPENSE_SUBMIT', { label: 'Expenses not submitted', department: 'FLEET', status: 'PENDING_SUBMISSION', severity: atLeast(trip, 'DELIVERED') ? 'HIGH' : 'MEDIUM', amount: round(notSubmitted.reduce((s, e) => s + num(e.amount), 0)), currency: ccy, detail: `${notSubmitted.length} expense${notSubmitted.length === 1 ? ' is' : 's are'} drafted or returned and not submitted.`, action: { label: 'Submit expenses', kind: 'addExpense', to: tripLink } }));
  }
  if (awaitingApproval > 0) {
    out.push(req('EXPENSE_APPROVAL', { label: 'Expenses waiting for approval', department: 'FINANCE', status: 'PENDING_APPROVAL', severity: atLeast(trip, 'DELIVERED') ? 'HIGH' : 'MEDIUM', amount: awaitingApproval, currency: ccy, detail: `${expenses.filter((e) => IN_APPROVAL.has(e.status)).length} expense(s) in the approval chain.`, action: { label: 'Review pending approvals', to: '/finance/expenses' } }));
  }
  if (awaitingPayment > 0) {
    out.push(req('EXPENSE_PAYMENT', { label: 'Approved expenses not paid', department: 'TREASURY', status: 'AWAITING_PAYMENT', severity: atLeast(trip, 'ARRIVED') ? 'HIGH' : 'MEDIUM', amount: awaitingPayment, currency: ccy, detail: `${expenses.filter((e) => PAYABLE.has(e.status)).length} approved expense(s) waiting for payment.`, action: { label: 'Process payment', to: '/treasury/queue' } }));
  }
  if (plannedTotal > 0 && actualTotal > plannedTotal * 1.1) {
    out.push(req('EXPENSE_BUDGET', { label: 'Expenses over budget', department: 'FINANCE', status: 'MISSING_INFORMATION', severity: 'MEDIUM', amount: round(actualTotal - plannedTotal), currency: ccy, detail: `${actualTotal.toLocaleString('en-US')} spent against ${plannedTotal.toLocaleString('en-US')} planned (${Math.round((actualTotal / plannedTotal - 1) * 100)}% over).`, action: { label: 'Review trip costs', to: '/finance/trips' } }));
  }
  // Planned lines with nothing recorded once the trip is delivered.
  if (atLeast(trip, 'DELIVERED') && f.planned.length) {
    const recorded = new Set(expenses.map((e) => e.categoryCode || e.category));
    const missing = f.planned.filter((c) => !recorded.has(c.categoryCode || c.category));
    if (missing.length) {
      out.push(req('EXPENSE_UNRECORDED', { label: 'Planned expenses not recorded', department: 'FLEET', status: 'MISSING_INFORMATION', severity: 'MEDIUM', amount: round(missing.reduce((s, c) => s + num(c.plannedAmount), 0)), currency: ccy, detail: `Planned but not recorded: ${missing.map((c) => String(c.categoryCode || c.category).replace(/_/g, ' ').toLowerCase()).join(', ')}. Record them, or note why they were not spent.`, action: { label: 'Add expense', kind: 'addExpense', to: tripLink } }));
    }
  }

  // 6. Loading weight, needed for per-tonne billing.
  const perTonne = String(trip.rateBasis || '').toUpperCase() === 'PER_TON';
  if (atLeast(trip, 'TRANSIT') || (atLeast(trip, 'LOADING') && String(trip.status).toUpperCase() === 'LOADED')) {
    const has = num(trip.loadedTonnes) > 0;
    out.push(req('LOAD_WEIGHT', has
      ? { label: 'Loaded weight', department: 'FLEET', status: 'COMPLETED', detail: `${num(trip.loadedTonnes).toLocaleString('en-US')} t` }
      : { label: 'Loaded weight', department: 'FLEET', status: 'MISSING_INFORMATION', severity: perTonne ? 'HIGH' : 'LOW', detail: perTonne ? 'This trip is billed per tonne and has no loaded weight.' : 'No loaded weight recorded.', action: { label: 'Record loading', to: tripLink } }));
  }

  // 7. Proof of delivery once offloaded.
  if (atLeast(trip, 'DELIVERED')) {
    const pod = String(trip.podStatus || '').toUpperCase() === 'UPLOADED';
    out.push(req('POD', pod
      ? { label: 'Proof of delivery', department: 'FLEET', status: 'COMPLETED', detail: 'Uploaded' }
      : { label: 'Proof of delivery', department: 'FLEET', status: 'MISSING_INFORMATION', severity: 'HIGH', detail: 'Delivered with no proof of delivery uploaded.', why: 'Customers dispute invoices without a signed POD.', action: { label: 'Upload proof of delivery', to: tripLink } }));
    if (perTonne) {
      out.push(req('OFFLOAD_WEIGHT', num(trip.offloadedTonnes) > 0
        ? { label: 'Offloaded weight', department: 'FLEET', status: 'COMPLETED', detail: `${num(trip.offloadedTonnes).toLocaleString('en-US')} t` }
        : { label: 'Offloaded weight', department: 'FLEET', status: 'MISSING_INFORMATION', severity: 'MEDIUM', detail: 'No offloaded weight — the invoice will fall back to the loaded weight.', action: { label: 'Record offloading', to: tripLink } }));
    }
  }

  // 8. Invoice once delivered.
  const lines = f.invoiceLines.filter((l) => LIVE_INVOICE.has(l.invoice?.status));
  const inv = lines[0]?.invoice || null;
  if (atLeast(trip, 'DELIVERED')) {
    const deliveredAt = trip.offloadedAt || trip.actualArrival || trip.updatedAt;
    const waitingDays = deliveredAt ? Math.floor((now - new Date(deliveredAt)) / DAY) : 0;
    if (!inv) {
      out.push(req('INVOICE', {
        label: 'Customer invoice', department: 'FINANCE', status: waitingDays > 3 ? 'OVERDUE' : 'PENDING_SUBMISSION',
        severity: !approvedRate ? 'HIGH' : waitingDays > 3 ? 'HIGH' : 'MEDIUM',
        amount: num(trip.expectedRevenue) || null, currency: ccy,
        detail: !hasRate ? 'Delivered but cannot be invoiced: the trip has no rate.'
          : !approvedRate ? 'Delivered but cannot be invoiced: its rate is waiting for Finance\'s approval.'
          : String(trip.podStatus || '').toUpperCase() !== 'UPLOADED' ? `Delivered ${waitingDays} day${waitingDays === 1 ? '' : 's'} ago and not invoiced. The draft invoice is prepared once the proof of delivery is uploaded.`
          : `Delivered ${waitingDays} day${waitingDays === 1 ? '' : 's'} ago and not invoiced.`,
        action: { label: 'Generate invoice', to: '/finance/receivables' },
      }));
    } else if (['DRAFT', 'APPROVED'].includes(inv.status)) {
      const auto = inv.source === 'AUTO_DELIVERY' && inv.status === 'DRAFT';
      out.push(req('INVOICE', { label: 'Customer invoice', department: 'FINANCE', status: 'PENDING_APPROVAL', severity: 'LOW', amount: num(inv.total) || null, currency: inv.currency || ccy, detail: auto ? `Draft invoice ${inv.number || ''} was prepared when the truck offloaded. Check it, then approve and issue it.`.replace('  ', ' ') : `Invoice ${inv.number || ''} is ${inv.status.toLowerCase()}, not yet issued.`.replace('  ', ' '), action: { label: auto ? 'Check the draft invoice' : 'Issue invoice', to: '/finance/receivables' } }));
    } else {
      out.push(req('INVOICE', { label: 'Customer invoice', department: 'FINANCE', status: 'COMPLETED', amount: num(inv.total) || null, currency: inv.currency || ccy, detail: `Invoice ${inv.number || ''} ${inv.status === 'PAID' ? 'paid' : inv.status === 'PARTIALLY_PAID' ? 'partly paid' : 'issued'}`.replace('  ', ' ') }));
    }
  }

  // 9. Financial closure once the trip is operationally complete.
  if (['COMPLETED', 'CLOSED'].includes(String(trip.status).toUpperCase())) {
    const review = f.review?.status;
    const doneAt = trip.closedAt || trip.updatedAt;
    const age = doneAt ? Math.floor((now - new Date(doneAt)) / DAY) : 0;
    out.push(req('FINANCIAL_CLOSE', review === 'RECONCILED'
      ? { label: 'Financial closure', department: 'FINANCE', status: 'COMPLETED', detail: 'Reconciled' }
      : { label: 'Financial closure', department: 'FINANCE', status: age > 14 ? 'OVERDUE' : 'NOT_STARTED', severity: age > 14 ? 'MEDIUM' : 'LOW', detail: review ? `Financial review is ${review.replace(/_/g, ' ').toLowerCase()}.` : 'The trip has not been reconciled by Finance.', action: { label: 'Reconcile trip', to: '/finance/reconciliation' } }));
  }

  // 9. A delivered trip that makes a loss (costs above revenue), from Finance's profit figures.
  if (atLeast(trip, 'DELIVERED') && f.profit && f.profit.contribution != null && f.profit.contribution < 0) {
    const p = f.profit;
    const fmt = (v) => `${p.currency} ${Math.round(num(v)).toLocaleString('en-US')}`;
    out.push(req('LOSS', {
      label: 'Trip makes a loss', department: 'FINANCE', status: 'ATTENTION', severity: 'HIGH',
      amount: Math.abs(num(p.contribution)), currency: p.currency,
      detail: `Costs ${fmt(p.totalCost)} are above revenue ${fmt(p.revenue)}: a loss of ${fmt(Math.abs(p.contribution))}${p.marginPct != null ? ` (${p.marginPct}% margin)` : ''}.${p.provisional ? ' Provisional: the figures are not final yet.' : ''}`,
      why: 'A loss-making trip needs a reason (rate too low, cost overrun, wrong cost on the trip) before Finance closes it.',
      action: { label: 'Review the trip profit', to: '/finance/trips' },
    }));
  }

  // Once Finance has reconciled the trip, what is still missing is history:
  // shown as "closed with this missing", never chased.
  if (f.review?.status === 'RECONCILED') {
    return out.map((r) => (SETTLED.has(r.status) || r.status === 'NOT_STARTED'
      ? { ...r, open: false }
      : { ...r, status: 'CLOSED_INCOMPLETE', severity: 'INFO', action: null, open: false }));
  }
  return out.map((r) => ({ ...r, open: !SETTLED.has(r.status) && r.status !== 'NOT_STARTED' }));
}

/* ── Gates and exceptions on each requirement ────────────────────────── */

const beforeDeparture = (trip) => STAGE[stageOf(trip.status)] <= STAGE.LOADING && !['CANCELLED', 'SUSPENDED'].includes(String(trip.status).toUpperCase());
const delivered = (trip) => atLeast(trip, 'DELIVERED');

/**
 * Mark which open requirements block the trip's next gate, and attach their
 * exception (pending or approved). An approved exception lifts the gate but
 * the requirement stays open; once its corrective action is overdue it becomes
 * critical. Exported for the tests.
 */
export function withGates(trip, reqs, exceptions = [], now = new Date()) {
  const gate = beforeDeparture(trip) ? 'DEPARTURE' : delivered(trip) ? 'FINANCIAL_CLOSE' : null;
  const liveApproved = (e) => e.status === 'APPROVED' && (!e.expiresAt || new Date(e.expiresAt) > now);
  return reqs.map((r) => {
    // The exception that matters: approved (any gate, newest first), else a pending one.
    const mine = exceptions.filter((e) => e.code === r.code);
    const approved = mine.find(liveApproved) || mine.find((e) => e.status === 'APPROVED' && e.gate === 'DEPARTURE' && !beforeDeparture(trip));
    const ex = approved || mine.find((e) => e.status === 'PENDING') || null;
    const out = { ...r };
    if (ex) {
      out.exception = {
        id: ex.id, status: ex.status, gate: ex.gate, reason: ex.reason, correctiveAction: ex.correctiveAction,
        correctiveDueAt: ex.correctiveDueAt, expiresAt: ex.expiresAt, requestedById: ex.requestedById, decidedById: ex.decidedById,
      };
      if (ex.status === 'APPROVED' && r.open && new Date(ex.correctiveDueAt) < now) {
        out.severity = 'CRITICAL';
        out.detail = `${r.detail} Allowed by exception, but the corrective action ("${ex.correctiveAction}") was due ${new Date(ex.correctiveDueAt).toISOString().slice(0, 10)}.`;
      }
    }
    const waivedHere = ex && ex.status === 'APPROVED' && ex.gate === gate && liveApproved(ex);
    out.blocks = gate && r.open && GATE_CODES[gate].includes(r.code) && !waivedHere ? gate : null;
    return out;
  });
}

/* ── Derived statuses ────────────────────────────────────────────────── */

/** The trip's separate statuses and health, from its requirements. Exported for the tests. */
export function summarise(trip, reqs, f) {
  const by = Object.fromEntries(reqs.map((r) => [r.code, r]));
  const planned = num(trip.fuelAllocationLitres);
  const issued = f.fills.reduce((s, t) => s + num(t.litres), 0);

  let fuel = 'NOT_PLANNED';
  if (issued > 0) fuel = planned > 0 && issued < planned * 0.95 ? 'PARTIALLY_ISSUED' : f.fills.every((t) => t.reconciled) ? 'RECONCILED' : 'FULLY_ISSUED';
  else if (by.FUEL_SOURCE?.status === 'COMPLETED') fuel = 'FULLY_ISSUED';
  else if (f.fuelRequests.some((r) => r.status === 'REQUESTED')) fuel = 'AWAITING_APPROVAL';
  else if (f.fuelRequests.some((r) => r.status === 'APPROVED')) fuel = 'ALLOCATED';
  else if (planned > 0) fuel = 'PLANNED';
  if (fuel === 'FULLY_ISSUED' && atLeast(trip, 'DELIVERED') && issued > 0) fuel = 'RECONCILIATION_PENDING';

  const exp = f.expenses.filter((e) => e.status !== 'REJECTED');
  let expense = f.planned.length ? 'PLANNED' : 'NOT_PLANNED';
  if (exp.length) {
    const paid = exp.filter((e) => DONE_EXPENSE.has(e.status)).length;
    if (exp.some((e) => IN_APPROVAL.has(e.status) || NOT_SUBMITTED.has(e.status))) expense = 'PENDING_APPROVAL';
    else if (paid === exp.length) expense = f.review?.status === 'RECONCILED' ? 'RECONCILED' : atLeast(trip, 'DELIVERED') ? 'RECONCILIATION_PENDING' : 'PAID';
    else if (paid > 0) expense = 'PARTIALLY_PAID';
    else expense = 'AWAITING_PAYMENT';
  }

  const inv = f.invoiceLines.find((l) => LIVE_INVOICE.has(l.invoice?.status))?.invoice;
  let billing = by.RATE?.status === 'COMPLETED' ? 'NOT_DUE' : 'RATE_MISSING';
  if (atLeast(trip, 'DELIVERED')) {
    if (inv) billing = { DRAFT: 'DRAFT_INVOICE', APPROVED: 'DRAFT_INVOICE', ISSUED: 'INVOICED', PARTIALLY_PAID: 'PARTIALLY_PAID', PAID: 'FULLY_PAID' }[inv.status] || 'INVOICED';
    else if (billing !== 'RATE_MISSING') billing = (by.POD?.open || by.OFFLOAD_WEIGHT?.open) ? 'BILLING_INFORMATION_INCOMPLETE' : 'READY_FOR_BILLING';
  }

  let financial = 'OPEN';
  if (f.review?.status === 'RECONCILED') financial = 'FINANCIALLY_CLOSED';
  else if (atLeast(trip, 'DELIVERED')) {
    const expensesOpen = ['EXPENSE_SUBMIT', 'EXPENSE_APPROVAL', 'EXPENSE_PAYMENT', 'MILEAGE_OUT', 'MILEAGE_RETURN', 'ADVANCE_RECOVERY'].some((c) => by[c]?.open);
    if (expensesOpen) financial = 'PENDING_EXPENSES';
    else if (!['INVOICED', 'PARTIALLY_PAID', 'FULLY_PAID'].includes(billing)) financial = 'PENDING_BILLING';
    else if (['COMPLETED', 'CLOSED'].includes(String(trip.status).toUpperCase())) financial = f.review ? 'PENDING_RECONCILIATION' : 'READY_FOR_CLOSURE';
  }

  const open = reqs.filter((r) => r.open);
  const worst = open.reduce((w, r) => Math.min(w, SEVERITY_RANK[r.severity] ?? 4), 4);
  const health = worst === 0 ? 'CRITICAL' : worst === 1 ? 'AT_RISK' : open.some((r) => r.severity !== 'INFO') ? 'ATTENTION_REQUIRED' : 'HEALTHY';
  const applicable = reqs.filter((r) => r.status !== 'NOT_APPLICABLE');
  const met = applicable.filter((r) => SETTLED.has(r.status)).length;

  return {
    operational: operationalStatus(trip.status),
    fuel, expense, billing, financial, health,
    readinessPct: applicable.length ? Math.round((met / applicable.length) * 100) : 100,
    openCount: open.length,
    closedIncomplete: reqs.filter((r) => r.status === 'CLOSED_INCOMPLETE').length,
    criticalCount: open.filter((r) => r.severity === 'CRITICAL').length,
    // Money the company still owes or has to approve on this trip (not revenue).
    outstanding: round(open.filter((r) => r.amount && r.code !== 'INVOICE' && ['AWAITING_PAYMENT', 'PENDING_APPROVAL', 'PENDING_SUBMISSION'].includes(r.status))
      .reduce((s, r) => s + num(r.amount), 0)),
  };
}

/* ── Loading the facts for many trips at once ────────────────────────── */

export const TRIP_SELECT = {
  id: true, companyId: true, number: true, status: true, vehicleId: true, driverId: true, routeId: true, clientId: true, complianceOperation: true,
  rate: true, rateBasis: true, cargoRateId: true, rateApprovedAt: true, expectedRevenue: true, currency: true,
  cargoTypeId: true, loadingLocationId: true, destinationLocationId: true, containerSize: true,
  loadedTonnes: true, offloadedTonnes: true, podStatus: true, fuelAllocationLitres: true,
  mileageAllowance: true, returnMileageAllowance: true, allocationDate: true, createdAt: true, updatedAt: true,
  loadedAt: true, actualDeparture: true, actualArrival: true, offloadedAt: true, closedAt: true,
};

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) { const k = r[key]; if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
};

/**
 * Pure: the fuel a finished trip should have left in the tank — its starting
 * level plus fuel issued, less what its plan expected it to burn. Exported for the tests.
 */
export function leftInTank({ opening = 0, issued = 0, planned = 0 }) {
  if (!(Number(planned) > 0)) return 0;
  return Math.max(0, round(Number(opening) + Number(issued) - Number(planned)));
}

const FINISHED = ['OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED'];
const startOf = (t) => new Date(t.allocationDate || t.createdAt).getTime();
const endOf = (t) => new Date(t.closedAt || t.offloadedAt || t.actualArrival || t.updatedAt).getTime();

/**
 * Tank carried over: for each trip, what its truck's previous finished trip
 * should have left in the tank (estimated from that trip's records and plan).
 */
async function carriedTanks(trips, ids) {
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  if (!vehicleIds.length) return new Map();
  const earliest = Math.min(...trips.map(startOf));
  const safe = (p) => p.catch(() => []);
  const prev = await safe(prisma.trip.findMany({
    where: { vehicleId: { in: vehicleIds }, id: { notIn: ids }, deletedAt: null, status: { in: FINISHED }, updatedAt: { gte: new Date(earliest - 120 * DAY) } },
    select: { id: true, number: true, vehicleId: true, fuelAllocationLitres: true, allocationDate: true, createdAt: true, closedAt: true, offloadedAt: true, actualArrival: true, updatedAt: true },
  }));
  if (!prev.length) return new Map();
  const prevIds = prev.map((t) => t.id);
  const [pFills, pReqs, pPreps] = await Promise.all([
    safe(prisma.fuelTransaction.findMany({ where: { tripId: { in: prevIds } }, select: { tripId: true, litres: true, tankLevelBefore: true } })),
    safe(prisma.fuelRequest.findMany({ where: { tripId: { in: prevIds } }, select: { tripId: true, availableLitres: true } })),
    safe(prisma.fuelPrep.findMany({ where: { tripId: { in: prevIds }, status: { not: 'CANCELLED' } }, select: { tripId: true, tankLitres: true } })),
  ]);
  const fillsOf = groupBy(pFills, 'tripId'); const reqsOf = groupBy(pReqs, 'tripId'); const prepOf = new Map(pPreps.map((p) => [p.tripId, p]));
  const out = new Map();
  for (const trip of trips) {
    if (!trip.vehicleId) continue;
    const last = prev.filter((p) => p.vehicleId === trip.vehicleId && endOf(p) <= startOf(trip)).sort((a, b) => endOf(b) - endOf(a))[0];
    if (!last) continue;
    const own = fillsOf.get(last.id) || [];
    const opening = Math.max(0, num(prepOf.get(last.id)?.tankLitres), ...(reqsOf.get(last.id) || []).map((r) => num(r.availableLitres)), ...own.map((x) => num(x.tankLevelBefore)));
    const litres = leftInTank({ opening, issued: own.reduce((sum, x) => sum + num(x.litres), 0), planned: num(last.fuelAllocationLitres) });
    if (litres > 0) out.set(trip.id, { litres, fromTrip: last.number, fromTripId: last.id });
  }
  return out;
}

/** Evaluate trips (rows with TRIP_SELECT fields): [{ trip, requirements, summary }]. */
export async function evaluateTrips(trips, now = new Date()) {
  if (!trips.length) return [];
  const ids = trips.map((t) => t.id);
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const earliest = new Date(Math.min(...trips.map((t) => new Date(t.allocationDate || t.createdAt).getTime())));
  const safe = (p) => p.catch(() => []);
  const [fills, truckFills, requests, preps, earnings, expenses, planned, lines, reviews, routes, exceptions, recoveries] = await Promise.all([
    safe(prisma.fuelTransaction.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, litres: true, totalAmount: true, reconciled: true, tankLevelBefore: true, filledAt: true } })),
    vehicleIds.length ? safe(prisma.fuelTransaction.findMany({ where: { tripId: null, vehicleId: { in: vehicleIds }, filledAt: { gte: earliest } }, select: { vehicleId: true, litres: true, filledAt: true } })) : [],
    safe(prisma.fuelRequest.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, status: true, availableLitres: true } })),
    safe(prisma.fuelPrep.findMany({ where: { tripId: { in: ids }, status: { not: 'CANCELLED' } }, select: { tripId: true, tankLitres: true, plannedLitres: true } })),
    safe(prisma.fleetEarning.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, kind: true, status: true, amount: true, advanceDeducted: true } })),
    safe(prisma.tripExpense.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, category: true, categoryCode: true, status: true, amount: true, currency: true } })),
    safe(prisma.tripPlannedCharge.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, category: true, categoryCode: true, source: true, plannedAmount: true } })),
    safe(prisma.finInvoiceLine.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, invoice: { select: { status: true, number: true, total: true, currency: true, source: true } } } })),
    safe(prisma.tripFinancialReview.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, status: true } })),
    routeIds.length ? safe(prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, mileageRate: true, isCrossBorder: true } })) : [],
    safe(prisma.tripControlException.findMany({ where: { tripId: { in: ids }, status: { in: ['PENDING', 'APPROVED'] } }, orderBy: { requestedAt: 'desc' } })),
    safe(prisma.driverAdvanceRecovery.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, amount: true, currency: true } })),
  ]);
  const carryBy = await carriedTanks(trips, ids);
  // Routes with standard expenses (their own, or charges for every route).
  const { chargeTemplatesFor, chargeCoverage } = await import('./routeChargeCoverage.service.js');
  const templates = routeIds.length ? await chargeTemplatesFor([...new Set(trips.map((t) => t.companyId))], routeIds) : [];
  const covered = chargeCoverage(templates);
  // Profit of delivered trips (to flag a loss), from the same engine as Finance.
  const deliveredIds = trips.filter((t) => FINISHED.includes(String(t.status).toUpperCase())).map((t) => t.id);
  const profitBy = deliveredIds.length
    ? await import('../finance/tripFinance.service.js').then((m) => m.profitsForTrips(deliveredIds)).catch(() => new Map())
    : new Map();
  // Rates waiting for approval on the lanes of unpriced trips.
  const unpriced = trips.filter((t) => t.rate == null && t.clientId);
  const pendingRates = unpriced.length ? await safe(prisma.cargoRate.findMany({
    where: { status: 'PENDING_APPROVAL', isActive: true, clientId: { in: [...new Set(unpriced.map((t) => t.clientId))] } },
    select: { clientId: true, cargoTypeId: true, loadingLocationId: true, destinationLocationId: true, containerSize: true, rate: true, rateBasis: true, currency: true },
  })) : [];
  const laneKey = (r) => [r.clientId, r.cargoTypeId, r.loadingLocationId, r.destinationLocationId, r.containerSize].join('|');
  const pendingBy = new Map(pendingRates.map((r) => [laneKey(r), r]));
  const fillsBy = groupBy(fills, 'tripId');
  const truckFillsBy = groupBy(truckFills, 'vehicleId');
  const requestsBy = groupBy(requests, 'tripId');
  const prepBy = new Map(preps.map((p) => [p.tripId, p]));
  const earningsBy = groupBy(earnings, 'tripId');
  const expensesBy = groupBy(expenses, 'tripId');
  const plannedBy = groupBy(planned, 'tripId');
  const linesBy = groupBy(lines, 'tripId');
  const reviewBy = new Map(reviews.map((r) => [r.tripId, r]));
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const exceptionsBy = groupBy(exceptions, 'tripId');
  const recoveriesBy = groupBy(recoveries, 'tripId');

  return trips.map((trip) => {
    const from = new Date(trip.allocationDate || trip.createdAt);
    const to = trip.closedAt ? new Date(trip.closedAt) : now;
    const own = fillsBy.get(trip.id) || [];
    const f = {
      fills: own,
      // Fills on the truck during the trip but not linked to any trip.
      truckFills: (truckFillsBy.get(trip.vehicleId) || []).filter((t) => t.filledAt && new Date(t.filledAt) >= from && new Date(t.filledAt) <= to),
      fuelRequests: requestsBy.get(trip.id) || [],
      prep: prepBy.get(trip.id) || null,
      openingTank: Math.max(0, ...(requestsBy.get(trip.id) || []).map((r) => num(r.availableLitres)), ...own.map((t) => num(t.tankLevelBefore))),
      earnings: earningsBy.get(trip.id) || [],
      expenses: expensesBy.get(trip.id) || [],
      planned: plannedBy.get(trip.id) || [],
      invoiceLines: linesBy.get(trip.id) || [],
      review: reviewBy.get(trip.id) || null,
      route: routeBy.get(trip.routeId) || null,
      recoveries: recoveriesBy.get(trip.id) || [],
      carriedTank: carryBy.get(trip.id) || null,
      pendingRate: trip.rate == null ? pendingBy.get(laneKey(trip)) || null : null,
      profit: profitBy.get(trip.id) || null,
      routeHasCharges: !!trip.routeId && covered(trip, routeBy.get(trip.routeId)),
    };
    const requirements = withGates(trip, requirementsFor(trip, f, now), exceptionsBy.get(trip.id) || [], now);
    return { trip, requirements, summary: summarise(trip, requirements, f) };
  });
}

/** One trip's control view. */
export async function evaluateTrip(tripId, now = new Date()) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: TRIP_SELECT });
  if (!trip) return null;
  const [one] = await evaluateTrips([trip], now);
  return one;
}

/* ── Tracked actions ─────────────────────────────────────────────────── */

const PRIORITY = { CRITICAL: 'CRITICAL', HIGH: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW' };
const DUE_HOURS = { CRITICAL: 4, HIGH: 24, MEDIUM: 72, LOW: 168 };
export const ACTION_PREFIX = 'TRIP_CONTROL_';
const keyFor = (trip, code) => `${trip.companyId}:TRIP_CONTROL:${code}:${trip.id}`;
// Trips finished more than a week ago get their actions without a notification:
// the first run must not flood people with old history.
const QUIET_AFTER_DAYS = 7;
const isQuiet = (trip, now = Date.now()) => ['COMPLETED', 'CLOSED'].includes(String(trip.status).toUpperCase())
  && now - new Date(trip.closedAt || trip.updatedAt || now).getTime() > QUIET_AFTER_DAYS * DAY;

const RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
/** Pure: an escalated action keeps its raised priority while the rule's own severity is lower. Exported for the tests. */
export function keepEscalated(rulePriority, existing) {
  if (!Number(existing?.metadata?.escalationLevel || 0)) return rulePriority;
  return (RANK[existing.priority] ?? 9) < (RANK[rulePriority] ?? 9) ? existing.priority : rulePriority;
}

/** Which requirements become tracked actions: open, and at least low severity. */
export const actionable = (r) => r.open && r.severity !== 'INFO';

/**
 * Raise a tracked action for each actionable requirement (one per trip and
 * requirement, never duplicated), raise its priority when the trip's stage
 * makes it more urgent, and close the ones whose requirement is now met.
 */
export async function syncActions(evaluations) {
  let created = 0; let updated = 0; let closed = 0;
  const wanted = new Set();
  for (const { trip, requirements } of evaluations) {
    for (const r of requirements.filter(actionable)) {
      const dedupeKey = keyFor(trip, r.code);
      wanted.add(dedupeKey);
      const title = `${r.label} · ${trip.number}`;
      const description = [r.detail, r.why].filter(Boolean).join(' ');
      const existing = await prisma.operationalActionRequest.findUnique({ where: { dedupeKey }, select: { id: true, status: true, priority: true, description: true, metadata: true } }).catch(() => null);
      if (existing && !['COMPLETED', 'VERIFIED', 'CANCELLED'].includes(existing.status)) {
        const priority = keepEscalated(PRIORITY[r.severity], existing);
        if (existing.priority !== priority || existing.description !== description) {
          await prisma.operationalActionRequest.update({ where: { id: existing.id }, data: { priority, title, description } }).catch(() => null);
          updated++;
        }
        continue;
      }
      await createActionRequest({
        companyId: trip.companyId, sourceModule: 'TRIP_CONTROL', targetModule: r.department,
        actionCode: `${ACTION_PREFIX}${r.code}`, sourceType: 'Trip', sourceId: trip.id,
        vehicleId: trip.vehicleId, driverId: trip.driverId, tripId: trip.id,
        title, description, priority: PRIORITY[r.severity],
        dueAt: new Date(Date.now() + (DUE_HOURS[r.severity] || 72) * 36e5),
        actionLink: r.action?.to && !r.action.to.startsWith('/fleet/trips/') ? r.action.to : `/fleet/trips/${trip.id}/updates`,
        autoGenerated: true, dedupeKey, silent: isQuiet(trip),
        metadata: { requirement: r.code, status: r.status, amount: r.amount, currency: r.currency },
      }).catch(() => null);
      created++;
    }
  }
  // Close the evaluated trips' actions whose requirement is now met.
  const tripIds = evaluations.map((e) => e.trip.id);
  if (tripIds.length) {
    const open = await prisma.operationalActionRequest.findMany({
      where: { autoGenerated: true, sourceModule: 'TRIP_CONTROL', status: { notIn: ['COMPLETED', 'VERIFIED', 'CANCELLED'] }, tripId: { in: tripIds } },
      select: { id: true, dedupeKey: true, tripId: true },
    }).catch(() => []);
    for (const a of open) {
      if (wanted.has(a.dedupeKey)) continue;
      await prisma.operationalActionRequest.update({
        where: { id: a.id },
        data: { status: 'VERIFIED', completedAt: new Date(), verifiedAt: new Date(), verificationNote: 'Requirement met — closed automatically by Trip Control.' },
      }).catch(() => null);
      closed++;
    }
  }
  return { created, updated, closed };
}

/* ── Running it ──────────────────────────────────────────────────────── */

const WATCH_DAYS = 90;

/** Every watched trip, evaluated and synced. Runs on the scheduler. */
export async function runTripControlSweep(now = new Date()) {
  const found = await prisma.trip.findMany({
    where: {
      deletedAt: null,
      status: { in: WATCHED_STATUSES },
      // Finished trips stay watched for a while, until Finance reconciles them.
      OR: [
        { status: { notIn: ['COMPLETED', 'CLOSED'] } },
        { updatedAt: { gte: new Date(now.getTime() - WATCH_DAYS * DAY) } },
      ],
    },
    select: TRIP_SELECT,
    orderBy: { updatedAt: 'desc' },
    take: 5000,
  });
  const finished = found.filter((t) => ['COMPLETED', 'CLOSED'].includes(t.status)).map((t) => t.id);
  const reconciled = finished.length
    ? new Set((await prisma.tripFinancialReview.findMany({ where: { tripId: { in: finished }, status: 'RECONCILED' }, select: { tripId: true } }).catch(() => [])).map((r) => r.tripId))
    : new Set();
  const trips = found.filter((t) => !reconciled.has(t.id));
  let result = { created: 0, updated: 0, closed: 0 };
  for (let i = 0; i < trips.length; i += 200) {
    const evaluations = await evaluateTrips(trips.slice(i, i + 200), now);
    const r = await syncActions(evaluations);
    result = { created: result.created + r.created, updated: result.updated + r.updated, closed: result.closed + r.closed };
  }
  // Trips that left the watch list (cancelled, reconciled, deleted): close their actions.
  const watched = new Set(trips.map((t) => t.id));
  const stale = await prisma.operationalActionRequest.findMany({ where: { autoGenerated: true, sourceModule: 'TRIP_CONTROL', status: { notIn: ['COMPLETED', 'VERIFIED', 'CANCELLED'] } }, select: { id: true, tripId: true } }).catch(() => []);
  for (const a of stale) {
    if (watched.has(a.tripId)) continue;
    await prisma.operationalActionRequest.update({ where: { id: a.id }, data: { status: 'VERIFIED', completedAt: new Date(), verifiedAt: new Date(), verificationNote: 'Trip no longer open — closed automatically by Trip Control.' } }).catch(() => null);
    result.closed++;
  }
  return { checked: trips.length, ...result };
}

// Re-check a trip shortly after something changes on it (status, fuel, expense,
// payment). Several changes in a row are folded into one check.
const pending = new Set();
let timer = null;
export function queueTripControl(tripId) {
  if (!tripId || process.env.NODE_ENV === 'test') return;
  pending.add(tripId);
  if (timer) return;
  timer = setTimeout(async () => {
    const ids = [...pending]; pending.clear(); timer = null;
    try {
      const trips = await prisma.trip.findMany({ where: { id: { in: ids } }, select: TRIP_SELECT });
      await syncActions(await evaluateTrips(trips));
    } catch { /* the 15-minute sweep catches up */ }
  }, 3000);
  timer.unref?.();
}

export default { evaluateTrip, evaluateTrips, runTripControlSweep, queueTripControl, requirementsFor, summarise };

/* ── Re-check on change, wherever the change came from ───────────────── */

// Writes to these tables change what a trip still owes. Each returns the trip ids to re-check.
const ID = (v) => (typeof v === 'string' ? v : null);
const WATCH = {
  Trip: (args, result) => [result?.id, ID(args.where?.id)],
  FuelTransaction: (args, result) => [result?.tripId, ID(args.data?.tripId)],
  FuelRequest: (args, result) => [result?.tripId, ID(args.data?.tripId)],
  FuelPrep: (args, result) => [result?.tripId, ID(args.data?.tripId)],
  FleetEarning: (args, result) => [result?.tripId, ID(args.data?.tripId), ID(args.where?.tripId)],
  TripExpense: (args, result) => [result?.tripId, ID(args.data?.tripId), ID(args.where?.tripId)],
  TripPlannedCharge: (args, result) => [result?.tripId, ...(Array.isArray(args.data) ? args.data.map((d) => d?.tripId) : [args.data?.tripId]), ID(args.where?.tripId)],
  FinInvoiceLine: (args, result) => [result?.tripId, ...(Array.isArray(args.data) ? args.data.map((d) => d?.tripId) : [args.data?.tripId])],
  TripFinancialReview: (args, result) => [result?.tripId, ID(args.where?.tripId)],
  DriverAdvanceRecovery: (args, result) => [result?.tripId, ID(args.data?.tripId)],
};
const WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/** Trip ids a Prisma write affects. Exported for the tests. */
export function tripsTouched(params, result) {
  const pick = WATCH[params.model];
  if (!pick || !WRITES.has(params.action)) return [];
  return [...new Set(pick(params.args || {}, result).filter((id) => typeof id === 'string' && id))];
}

// An invoice's status (issued, cancelled, paid) changes billing for all of its trips.
async function invoiceTrips(params) {
  if (params.model !== 'FinInvoice' || !['update', 'updateMany'].includes(params.action)) return [];
  const id = ID(params.args?.where?.id);
  if (!id) return [];
  const lines = await prisma.finInvoiceLine.findMany({ where: { invoiceId: id, tripId: { not: null } }, select: { tripId: true } }).catch(() => []);
  return lines.map((l) => l.tripId);
}

/**
 * A write that changes a trip's rate without also recording who approved it
 * (or which approved rate card it came from) clears the approval: a rate typed
 * on a trip needs Finance's approval again. Writing the same rate again (a form
 * that sends every field) keeps it. `current(where)` reads the stored trip.
 * Exported for the tests.
 */
export async function clearRateApproval(params, current = null) {
  if (params?.model !== 'Trip') return params;
  const val = (v) => (v && typeof v === 'object' && 'set' in v ? v.set : v);
  const needs = (data) => data && typeof data === 'object' && 'rate' in data
    && !('rateApprovedAt' in data) && !(data.cargoRateId && val(data.cargoRateId));
  const clear = (data) => { data.rateApprovedAt = null; data.rateApprovedById = null; };
  const a = params.args || {};
  if (params.action === 'update' && needs(a.data)) {
    const was = current ? await current(a.where).catch(() => null) : null;
    const same = was && Number(was.rate ?? NaN) === Number(val(a.data.rate) ?? NaN)
      && (!('rateBasis' in a.data) || val(a.data.rateBasis) === was.rateBasis)
      && (!('currency' in a.data) || val(a.data.currency) === was.currency);
    if (!same) clear(a.data);
  } else if (['create', 'updateMany'].includes(params.action) && needs(a.data)) clear(a.data);
  else if (params.action === 'createMany') (Array.isArray(a.data) ? a.data : [a.data]).forEach((d) => needs(d) && clear(d));
  else if (params.action === 'upsert') { if (needs(a.create)) clear(a.create); if (needs(a.update)) clear(a.update); }
  return params;
}

export function installTripControl(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__tripControl) return false;
  client.__tripControl = true;
  client.$use(async (params, next) => {
    try {
      await clearRateApproval(params, (where) => client.trip.findUnique({ where, select: { rate: true, rateBasis: true, currency: true } }));
    } catch { /* never block the write */ }
    const result = await next(params);
    try {
      for (const id of tripsTouched(params, result)) queueTripControl(id);
      if (params.model === 'FinInvoice') invoiceTrips(params).then((ids) => ids.forEach(queueTripControl)).catch(() => {});
    } catch { /* checking must never affect the write itself */ }
    return result;
  });
  return true;
}
