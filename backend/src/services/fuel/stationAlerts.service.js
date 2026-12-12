/*
 * Petrol station alerts for the fuel team:
 *  - the contract ends in 30, 20, 10, 5, 3 and 1 day(s), and when it has ended
 *    (a short contract skips the early steps: a one-month contract starts at 10 days);
 *  - the credit left drops below 30%, 20%, 10%, 5% of the limit, and when it is used up;
 *  - a monthly-price station has not had its new price entered: on the first
 *    Wednesday, 3 and 6 days later, and when issuing stops on the 8th day.
 * Each step is sent once. What was sent is kept in the Setting table
 * (key fuel.station.alerts:<stationId>), so no schema change is needed. A new
 * contract end date starts the contract steps again; credit going back above
 * 30% (after Finance reconciles fills) starts the credit steps again.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { creditPositions, withCredit } from './station.service.js';
import { GRACE_DAYS, contractLengthDays, niceDay, priceStatusOf } from './monthlyPrice.service.js';

export const CONTRACT_DAYS = [30, 20, 10, 5, 3, 1];
export const CREDIT_BANDS = [30, 20, 10, 5, 0];
export const PRICE_STEPS = [0, 3, GRACE_DAYS - 1, GRACE_DAYS];

/**
 * The contract steps that make sense for its length: a step is used only when
 * it falls in the second half of the contract, so a one-month contract is not
 * warned 30 or 20 days before it ends (it starts at 10).
 */
export function contractMilestones(lengthDays) {
  if (lengthDays == null) return CONTRACT_DAYS;
  return CONTRACT_DAYS.filter((m) => m <= lengthDays / 2);
}
const NOTIFY_KEYS = ['fleet.fuel.station.manage', 'fleet.fuel.settings'];
const DAY = 86400000;
const stateKey = (id) => `fuel.station.alerts:${id}`;
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

/** Whole days from today to the contract end (0 = ends today, negative = ended). */
export function daysLeft(end, now = new Date()) {
  const a = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const e = new Date(end);
  const b = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
  return Math.round((b - a) / DAY);
}

/**
 * The contract step due now, or null. A step is the smallest milestone at or
 * above the days left that has not been sent; when a day was missed (the
 * server was off) only the most urgent step is sent. 0 means "has ended".
 */
export function contractStep(days, sent = [], milestones = CONTRACT_DAYS) {
  if (days == null) return null;
  if (days <= 0) return sent.includes(0) ? null : 0;
  const due = milestones.filter((m) => days <= m);
  if (!due.length) return null;
  const step = Math.min(...due);
  return sent.includes(step) ? null : step;
}

/** The credit band for the share of the limit still available (null above 30%). */
export function creditBand(leftPct) {
  if (leftPct == null) return null;
  if (leftPct <= 0) return 0;
  const hit = CREDIT_BANDS.filter((b) => b > 0 && leftPct <= b);
  return hit.length ? Math.min(...hit) : null;
}

async function readState(id) {
  const row = await prisma.setting.findUnique({ where: { key: stateKey(id) } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : {}; } catch { return {}; }
}
async function writeState(id, state) {
  const value = JSON.stringify(state);
  await prisma.setting.upsert({ where: { key: stateKey(id) }, create: { key: stateKey(id), value }, update: { value } });
}

/** People who look after stations in this company: the fuel manager and fuel settings holders. */
export async function stationWatchers(companyId) {
  const now = new Date();
  const grants = await prisma.fleetAccessGrant.findMany({
    where: {
      permission: { in: NOTIFY_KEYS }, isActive: true, effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }, { OR: [{ companyId: null }, { companyId }] }],
    },
    select: { userId: true },
  });
  let ids = [...new Set(grants.map((g) => g.userId))];
  if (ids.length) {
    const live = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
    ids = live.map((u) => u.id);
  }
  if (!ids.length) {
    const admins = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN', isActive: true }, select: { id: true }, take: 10 });
    ids = admins.map((u) => u.id);
  }
  return ids;
}

async function tell(station, { title, message, severity }) {
  const ids = await stationWatchers(station.companyId);
  await Promise.all(ids.map((userId) => notify({
    userId, type: 'FLEET', severity, title, message, link: `/fuel?tab=stations&station=${station.id}`,
    groupKey: `fuel-station:${station.id}:${title}`,
  }).catch(() => null)));
  return ids.length;
}

export function contractMessage(station, step, end) {
  const when = new Date(end).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  if (step === 0) return { title: `${station.name}: fuel contract has ended`, message: `The contract${station.contractRef ? ` ${station.contractRef}` : ''} with ${station.name} ended on ${when}. Renew it or update the station.`, severity: 'CRITICAL' };
  return {
    title: `${station.name}: contract ends in ${step} day${step === 1 ? '' : 's'}`,
    message: `The fuel contract${station.contractRef ? ` ${station.contractRef}` : ''} with ${station.name} ends on ${when}. Start the renewal so trucks can keep filling there.`,
    severity: step <= 5 ? 'CRITICAL' : step <= 10 ? 'WARNING' : 'INFO',
  };
}

export function creditMessage(s, band) {
  const left = `${fmt(s.creditAvailable)} ${s.currency} of ${fmt(s.creditLimit)} ${s.currency}`;
  if (band === 0) return { title: `${s.name}: fuel credit used up`, message: `No credit is left at ${s.name} (${left}). Pay the station or fill elsewhere.`, severity: 'CRITICAL' };
  return { title: `${s.name}: under ${band}% of fuel credit left`, message: `${left} left at ${s.name}. Arrange payment before trucks are turned away.`, severity: band <= 10 ? 'CRITICAL' : 'WARNING' };
}

/** Check one station's contract and credit and send any step due. Returns what was sent. */
export async function checkStation(station, { position, now = new Date() } = {}) {
  const sent = [];
  const state = await readState(station.id);
  let changed = false;

  if (station.contractEnd) {
    const endIso = new Date(station.contractEnd).toISOString().slice(0, 10);
    if (state.contractEnd !== endIso) { state.contractEnd = endIso; state.contractSent = []; changed = true; }
    const days = daysLeft(station.contractEnd, now);
    const step = contractStep(days, state.contractSent || [], contractMilestones(contractLengthDays(station.contractStart, station.contractEnd)));
    if (step != null) {
      await tell(station, contractMessage(station, step, station.contractEnd));
      // Every milestone at or above this one is now behind us.
      state.contractSent = [...new Set([...(state.contractSent || []), ...CONTRACT_DAYS.filter((m) => m >= step), ...(step === 0 ? [0] : [])])];
      changed = true;
      sent.push({ kind: 'CONTRACT', step });
    }
  } else if (state.contractEnd) { delete state.contractEnd; delete state.contractSent; changed = true; }

  if (station.creditLimit != null && Number(station.creditLimit) > 0) {
    const s = withCredit(station, position);
    const leftPct = (Number(s.creditAvailable) / Number(s.creditLimit)) * 100;
    const band = creditBand(leftPct);
    const last = state.creditBand ?? null;
    if (band == null) {
      if (last != null) { state.creditBand = null; changed = true; }
    } else if (last == null || band < last) {
      await tell(station, creditMessage(s, band));
      state.creditBand = band;
      changed = true;
      sent.push({ kind: 'CREDIT', band });
    } else if (band > last) { state.creditBand = band; changed = true; }
  }

  // Monthly price: remind from the first Wednesday until the new price is entered.
  const price = await priceStatusOf(station, now).catch(() => null);
  if (price && price.state !== 'OK') {
    if (state.priceCycle !== price.cycleStart) { state.priceCycle = price.cycleStart; state.priceSent = []; changed = true; }
    const done = state.priceSent || [];
    const due = PRICE_STEPS.filter((d) => price.day >= d && !done.includes(d));
    if (due.length) {
      const step = Math.max(...due);
      await tell(station, priceMessage(station, price, step));
      state.priceSent = [...new Set([...done, ...PRICE_STEPS.filter((d) => d <= step)])];
      changed = true;
      sent.push({ kind: 'PRICE', step });
    }
  }

  if (changed) await writeState(station.id, state);
  return sent;
}

export function priceMessage(station, st, step) {
  if (step >= GRACE_DAYS) {
    return { title: `${station.name}: fuel issuing stopped, price not updated`, message: `The ${st.month} price per litre for ${station.name} was not entered within ${GRACE_DAYS} days of the new prices (${niceDay(st.cycleStart)}). Fuel cannot be issued there until the price is updated.`, severity: 'CRITICAL' };
  }
  const left = GRACE_DAYS - step;
  return {
    title: step === 0 ? `${station.name}: new fuel prices from today, update the price per litre` : `${station.name}: update the fuel price, ${left} day${left === 1 ? '' : 's'} left`,
    message: `New fuel prices start on the first Wednesday of the month (${niceDay(st.cycleStart)}). Enter the ${st.month} price per litre agreed with ${station.name}. Fuel can be issued at the old price until ${niceDay(st.lastGraceDay)}; after that it is refused until the price is updated.`,
    severity: step === 0 ? 'WARNING' : 'CRITICAL',
  };
}

/** After a fill on a station account: check its credit straight away. */
export async function checkStationCredit(stationId) {
  const station = await prisma.fuelStation.findUnique({ where: { id: stationId } });
  if (!station?.isActive || station.creditLimit == null) return [];
  const credit = await creditPositions(station.companyId, [station.id]);
  return checkStation(station, { position: credit.get(station.id) });
}

/** Daily sweep over every active station. */
export async function runStationAlerts(now = new Date()) {
  const stations = await prisma.fuelStation.findMany({ where: { isActive: true, OR: [{ contractEnd: { not: null } }, { creditLimit: { not: null } }] } });
  const byCompany = new Map();
  for (const s of stations) byCompany.set(s.companyId, [...(byCompany.get(s.companyId) || []), s]);
  let sent = 0;
  for (const [companyId, list] of byCompany) {
    // eslint-disable-next-line no-await-in-loop
    const credit = await creditPositions(companyId, list.map((s) => s.id));
    for (const s of list) {
      try {
        // eslint-disable-next-line no-await-in-loop
        sent += (await checkStation(s, { position: credit.get(s.id), now })).length;
      } catch (e) { logger.warn({ err: e.message, stationId: s.id }, 'station alert failed'); }
    }
  }
  return { stations: stations.length, sent };
}
