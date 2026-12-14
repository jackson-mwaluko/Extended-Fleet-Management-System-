/*
 * Workshop reports (Workshop & Stores phase 4), for one company and a period:
 *
 *  - Cost per truck and per km: job card costs (labour, parts, outside work)
 *    for jobs opened in the period, km from the fuel fills' odometer readings
 *    in the period (the reading the Fuel team already records).
 *  - Downtime: days each truck spent on open job cards, clipped to the period.
 *  - Upcoming services: maintenance plans overdue or due soon.
 *  - Parts used: Stores ISSUE movements (less RETURNs), by item and by truck.
 *  - Tyre life: km each tyre ran (from its fit/remove history), by brand.
 *  - Stock: value, low and slow-moving lines (the Stores stock picture).
 *  - Workshop fuel: fuel recorded against job cards, apart from trip fuel.
 *  - Budget vs actual: Setting workshop.budget.<companyId>
 *    { currency, monthly, months: { 'YYYY-MM': amount } } against the job costs
 *    and workshop fuel of each month.
 *
 * Amounts are in the company's working currency; job cards in another currency
 * are listed apart (otherCurrencies) rather than added up.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { dueStatus } from './maintenance.service.js';
import { lifeSummary } from './components.service.js';
import { loadStockPicture } from '../stores/stores.service.js';

const DAY = 864e5;
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const r1 = (n) => Math.round(Number(n || 0) * 10) / 10;
const num = (v) => (v == null ? 0 : Number(v));
const monthOf = (d) => new Date(d).toISOString().slice(0, 7);
export const budgetKey = (companyId) => `workshop.budget.${companyId}`;

/** The months a period covers, as YYYY-MM. */
export function monthsBetween(from, to) {
  const out = [];
  const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  const end = new Date(to);
  while (d <= end && out.length < 60) { out.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return out;
}

/** Days a job was open inside [from, to] (open jobs count up to `now`). */
export function downtimeDays(job, from, to, now = new Date()) {
  const start = Math.max(new Date(job.createdAt).getTime(), new Date(from).getTime());
  const endAt = job.releasedAt ? new Date(job.releasedAt) : (job.status === 'RELEASED' ? new Date(job.updatedAt || job.createdAt) : now);
  const end = Math.min(endAt.getTime(), new Date(to).getTime());
  return end > start ? (end - start) / DAY : 0;
}

/** km per truck from odometer readings: the highest less the lowest reading in the period. */
export function kmByVehicle(readings = []) {
  const span = new Map();
  for (const r of readings) {
    const v = num(r.odometer);
    if (!r.vehicleId || !(v > 0)) continue;
    const s = span.get(r.vehicleId) || { min: v, max: v };
    s.min = Math.min(s.min, v); s.max = Math.max(s.max, v);
    span.set(r.vehicleId, s);
  }
  return new Map([...span].map(([k, s]) => [k, s.max - s.min]));
}

/** Cost and km per truck, with cost per km where the km are known. */
export function costPerVehicle(jobs = [], km = new Map(), { from, to, now = new Date(), currency } = {}) {
  const by = new Map();
  for (const j of jobs) {
    if (currency && j.currency && j.currency !== currency) continue;
    const row = by.get(j.vehicleId) || { vehicleId: j.vehicleId, jobs: 0, labour: 0, parts: 0, total: 0, downtimeDays: 0 };
    row.jobs += 1;
    row.labour += num(j.labourCost);
    row.parts += num(j.partsCost);
    row.total += num(j.totalCost);
    row.downtimeDays += downtimeDays(j, from, to, now);
    by.set(j.vehicleId, row);
  }
  return [...by.values()].map((r) => {
    const k = km.get(r.vehicleId) || 0;
    return { ...r, labour: r2(r.labour), parts: r2(r.parts), total: r2(r.total), downtimeDays: r1(r.downtimeDays), km: k ? Math.round(k) : null, costPerKm: k > 0 ? r2(r.total / k) : null };
  }).sort((a, b) => b.total - a.total);
}

/** Parts issued less returned, by item and by truck. */
export function partsUsed(movements = [], itemName = () => null) {
  const items = new Map(); const trucks = new Map();
  for (const m of movements) {
    // Stores signs movements by stock direction (an ISSUE is negative, a RETURN positive);
    // consumption is the opposite: an issue uses parts up, a return gives them back.
    const sign = m.kind === 'RETURN' ? -1 : 1;
    const qty = sign * Math.abs(num(m.qty ?? m.quantity));
    const cost = sign * Math.abs(num(m.totalCost));
    const it = items.get(m.itemId) || { itemId: m.itemId, name: itemName(m.itemId), qty: 0, cost: 0 };
    it.qty += qty; it.cost += cost; items.set(m.itemId, it);
    if (m.vehicleId) {
      const t = trucks.get(m.vehicleId) || { vehicleId: m.vehicleId, qty: 0, cost: 0 };
      t.qty += qty; t.cost += cost; trucks.set(m.vehicleId, t);
    }
  }
  const tidy = (r) => ({ ...r, qty: Math.round(r.qty * 1000) / 1000, cost: r2(r.cost) });
  return { byItem: [...items.values()].map(tidy).filter((r) => r.qty || r.cost).sort((a, b) => b.cost - a.cost), byVehicle: [...trucks.values()].map(tidy).sort((a, b) => b.cost - a.cost) };
}

/** Tyre life by brand: km run per tyre from the fit/remove history, and cost per km. */
export function tyreLife(tyres = [], eventsByTyre = new Map()) {
  const brands = new Map();
  for (const t of tyres) {
    const life = lifeSummary(eventsByTyre.get(t.id) || []);
    const km = life.totalKm || 0;
    const b = brands.get(t.brand || 'Unknown') || { brand: t.brand || 'Unknown', tyres: 0, finished: 0, km: 0, cost: 0, costedKm: 0 };
    b.tyres += 1;
    if (t.status === 'SCRAP') b.finished += 1;
    b.km += km;
    if (num(t.cost) > 0 && km > 0) { b.cost += num(t.cost); b.costedKm += km; }
    brands.set(b.brand, b);
  }
  return [...brands.values()].map((b) => ({
    brand: b.brand, tyres: b.tyres, scrapped: b.finished, totalKm: Math.round(b.km),
    avgKm: b.tyres ? Math.round(b.km / b.tyres) : 0, costPerKm: b.costedKm > 0 ? Math.round((b.cost / b.costedKm) * 1000) / 1000 : null,
  })).sort((a, b) => b.avgKm - a.avgKm);
}

/** The budget for each month, against what was spent. */
export function budgetVsActual(budget, months = [], spentByMonth = new Map()) {
  const planned = (m) => {
    if (!budget) return null;
    if (budget.months && budget.months[m] != null && budget.months[m] !== '') return num(budget.months[m]);
    return budget.monthly != null && budget.monthly !== '' ? num(budget.monthly) : null;
  };
  const rows = months.map((m) => {
    const b = planned(m); const a = r2(spentByMonth.get(m) || 0);
    return { month: m, budget: b, actual: a, variance: b == null ? null : r2(a - b), usedPct: b ? Math.round((a / b) * 100) : null };
  });
  const tb = rows.some((r) => r.budget != null) ? r2(rows.reduce((s, r) => s + (r.budget || 0), 0)) : null;
  const ta = r2(rows.reduce((s, r) => s + r.actual, 0));
  return { rows, total: { budget: tb, actual: ta, variance: tb == null ? null : r2(ta - tb), usedPct: tb ? Math.round((ta / tb) * 100) : null } };
}

export async function getBudget(companyId) {
  const row = await prisma.setting.findUnique({ where: { key: budgetKey(companyId) } }).catch(() => null);
  if (!row?.value) return null;
  try { return typeof row.value === 'string' ? JSON.parse(row.value) : row.value; } catch { return null; }
}

export async function saveBudget(companyId, input = {}, actor) {
  const months = {};
  for (const [k, v] of Object.entries(input.months || {})) {
    if (!/^\d{4}-\d{2}$/.test(k)) throw ApiError.badRequest('Months are YYYY-MM');
    if (v === '' || v == null) continue;
    if (!(Number(v) >= 0)) throw ApiError.badRequest(`The budget for ${k} must be zero or more`);
    months[k] = Number(v);
  }
  const monthly = input.monthly === '' || input.monthly == null ? null : Number(input.monthly);
  if (monthly != null && !(monthly >= 0)) throw ApiError.badRequest('The monthly budget must be zero or more');
  const value = { currency: input.currency || null, monthly, months, updatedById: actor?.id || null, updatedAt: new Date().toISOString() };
  const json = JSON.stringify(value);
  await prisma.setting.upsert({ where: { key: budgetKey(companyId) }, create: { key: budgetKey(companyId), value: json }, update: { value: json } });
  return value;
}

export async function workshopReports(companyId, { from, to, now = new Date() } = {}) {
  const end = to ? new Date(to) : now;
  const start = from ? new Date(from) : new Date(end.getFullYear(), end.getMonth() - 2, 1);
  if (!(start < end)) throw ApiError.badRequest('The period must start before it ends');
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } }).catch(() => null);
  const where = { companyId };
  const [jobs, readings, movements, plans, tyres, workshopFuel, budget, stock] = await Promise.all([
    prisma.workshopJob.findMany({
      where: { ...where, OR: [{ createdAt: { gte: start, lte: end } }, { AND: [{ createdAt: { lt: start } }, { OR: [{ releasedAt: null, status: { not: 'RELEASED' } }, { releasedAt: { gte: start } }] }] }] },
      select: { id: true, vehicleId: true, jobNumber: true, status: true, createdAt: true, updatedAt: true, releasedAt: true, labourCost: true, partsCost: true, totalCost: true, currency: true, source: true },
      take: 5000,
    }),
    prisma.fuelTransaction.findMany({ where: { ...where, filledAt: { gte: start, lte: end }, odometer: { not: null } }, select: { vehicleId: true, odometer: true }, take: 20000 }),
    prisma.stockMovement.findMany({ where: { ...where, kind: { in: ['ISSUE', 'RETURN'] }, createdAt: { gte: start, lte: end } }, select: { itemId: true, kind: true, qty: true, quantity: true, totalCost: true, vehicleId: true, jobId: true }, take: 20000 }),
    prisma.maintenancePlan.findMany({ where: { ...where, isActive: true }, take: 3000 }).catch(() => []),
    prisma.tyre.findMany({ where, select: { id: true, brand: true, status: true, cost: true }, take: 5000 }),
    prisma.fuelTransaction.findMany({ where: { ...where, purpose: 'WORKSHOP', filledAt: { gte: start, lte: end } }, select: { vehicleId: true, litres: true, totalAmount: true, currency: true, filledAt: true, workshopJobId: true } }),
    getBudget(companyId),
    loadStockPicture({ companyId }, now).catch(() => null),
  ]);

  const tally = {};
  for (const j of jobs) if (j.currency) tally[j.currency] = (tally[j.currency] || 0) + 1;
  const currency = budget?.currency || Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || 'TZS';
  const vehicleIds = [...new Set([...jobs.map((j) => j.vehicleId), ...movements.map((m) => m.vehicleId), ...plans.map((p) => p.vehicleId), ...workshopFuel.map((f) => f.vehicleId)].filter(Boolean))];
  const itemIds = [...new Set(movements.map((m) => m.itemId))];
  const [vehicles, items, tyreEvents] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, currentOdometer: true, engineHours: true } }) : [],
    itemIds.length ? prisma.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true, sku: true, unit: true, category: true } }) : [],
    tyres.length ? prisma.componentEvent.findMany({ where: { componentType: 'TYRE', componentId: { in: tyres.map((t) => t.id) } }, select: { componentId: true, action: true, vehicleId: true, position: true, odometer: true, createdAt: true } }).catch(() => []) : [],
  ]);
  const veh = new Map(vehicles.map((v) => [v.id, v]));
  const reg = (id) => veh.get(id)?.registrationNumber || null;
  const item = new Map(items.map((i) => [i.id, i]));

  const km = kmByVehicle(readings);
  const perVehicle = costPerVehicle(jobs, km, { from: start, to: end, now, currency }).map((r) => ({ ...r, registrationNumber: reg(r.vehicleId) }));
  const otherCurrencies = {};
  for (const j of jobs) if (j.currency && j.currency !== currency) otherCurrencies[j.currency] = r2((otherCurrencies[j.currency] || 0) + num(j.totalCost));

  const upcoming = plans.map((p) => {
    const v = veh.get(p.vehicleId);
    const due = dueStatus(p, { odometer: v?.currentOdometer != null ? Number(v.currentOdometer) : null, engineHours: v?.engineHours != null ? Number(v.engineHours) : null, now });
    return { id: p.id, vehicleId: p.vehicleId, registrationNumber: reg(p.vehicleId), taskName: p.taskName, status: due.status, dueInKm: due.dueInKm, dueInDays: due.dueInDays, dueInHours: due.dueInHours, nextDueDate: due.nextDueDate, reasons: due.reasons };
  }).filter((p) => ['OVERDUE', 'DUE_SOON'].includes(p.status))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'OVERDUE' ? -1 : 1) || (a.dueInDays ?? 9e9) - (b.dueInDays ?? 9e9));

  const parts = partsUsed(movements, (id) => item.get(id)?.name || null);
  parts.byItem = parts.byItem.slice(0, 100).map((r) => ({ ...r, sku: item.get(r.itemId)?.sku || null, unit: item.get(r.itemId)?.unit || null, category: item.get(r.itemId)?.category || null }));
  parts.byVehicle = parts.byVehicle.slice(0, 100).map((r) => ({ ...r, registrationNumber: reg(r.vehicleId) }));

  const eventsByTyre = new Map();
  for (const e of tyreEvents) { if (!eventsByTyre.has(e.componentId)) eventsByTyre.set(e.componentId, []); eventsByTyre.get(e.componentId).push(e); }

  const months = monthsBetween(start, end);
  const spent = new Map();
  for (const j of jobs) if (!j.currency || j.currency === currency) { const m = monthOf(j.createdAt); if (new Date(j.createdAt) >= start) spent.set(m, (spent.get(m) || 0) + num(j.totalCost)); }
  const fuelByVehicle = new Map();
  let fuelLitres = 0; let fuelCost = 0;
  for (const f of workshopFuel) {
    fuelLitres += num(f.litres);
    if (!f.currency || f.currency === currency) { fuelCost += num(f.totalAmount); spent.set(monthOf(f.filledAt), (spent.get(monthOf(f.filledAt)) || 0) + num(f.totalAmount)); }
    const row = fuelByVehicle.get(f.vehicleId) || { vehicleId: f.vehicleId, registrationNumber: reg(f.vehicleId), litres: 0, cost: 0 };
    row.litres += num(f.litres); row.cost += num(f.totalAmount); fuelByVehicle.set(f.vehicleId, row);
  }

  const totalCost = r2(perVehicle.reduce((s, r) => s + r.total, 0));
  const totalKm = perVehicle.reduce((s, r) => s + (r.km || 0), 0);
  const costedCost = perVehicle.filter((r) => r.km).reduce((s, r) => s + r.total, 0);
  return {
    company: company ? { id: company.id, name: company.name } : { id: companyId },
    period: { from: start, to: end }, currency, otherCurrencies,
    summary: {
      jobs: jobs.length, totalCost, labour: r2(perVehicle.reduce((s, r) => s + r.labour, 0)), parts: r2(perVehicle.reduce((s, r) => s + r.parts, 0)),
      costPerKm: totalKm > 0 ? r2(costedCost / totalKm) : null, downtimeDays: r1(perVehicle.reduce((s, r) => s + r.downtimeDays, 0)),
      overdueServices: upcoming.filter((u) => u.status === 'OVERDUE').length, dueSoonServices: upcoming.filter((u) => u.status === 'DUE_SOON').length,
      partsCost: r2(parts.byItem.reduce((s, r) => s + r.cost, 0)), workshopFuelLitres: r2(fuelLitres), workshopFuelCost: r2(fuelCost),
      stockValue: stock?.totalValue ?? null,
    },
    costPerVehicle: perVehicle,
    downtime: perVehicle.filter((r) => r.downtimeDays > 0).map((r) => ({ vehicleId: r.vehicleId, registrationNumber: r.registrationNumber, days: r.downtimeDays, jobs: r.jobs })).sort((a, b) => b.days - a.days),
    upcomingServices: upcoming.slice(0, 200),
    partsUsed: parts,
    tyreLife: tyreLife(tyres, eventsByTyre),
    stock: stock ? {
      totalValue: stock.totalValue,
      low: (stock.low || []).slice(0, 100).map((r) => ({ itemId: r.itemId, name: r.name, unit: r.unit, free: r.free, reorderLevel: r.reorderLevel })),
      slowMoving: (stock.slowMoving || []).slice(0, 100).map((r) => ({ itemId: r.itemId, name: r.name, unit: r.unit, quantity: r.quantity, value: r.value, idleDays: r.idleDays })),
    } : null,
    workshopFuel: [...fuelByVehicle.values()].map((r) => ({ ...r, litres: r2(r.litres), cost: r2(r.cost) })).sort((a, b) => b.cost - a.cost),
    budget: { setting: budget, ...budgetVsActual(budget, months, spent) },
    basis: 'Job cards opened in the period (and open ones carried in); km from fuel-fill odometer readings in the period.',
  };
}

/**
 * This month's maintenance budget against what was spent, for the Finance dashboard:
 * job card costs opened this month plus workshop fuel, and the jobs waiting on a
 * garage's payment. Null when no company is in focus.
 */
export async function maintenanceBudgetSummary(companyId, now = new Date()) {
  if (!companyId) return null;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const month = monthOf(start);
  const [budget, jobs, fuel, awaiting, open] = await Promise.all([
    getBudget(companyId),
    // Totals per currency (one grouped read each, so the Finance dashboard stays quick).
    prisma.workshopJob.groupBy({ by: ['currency'], where: { companyId, createdAt: { gte: start, lte: now } }, _sum: { totalCost: true }, _count: { _all: true } }).catch(() => []),
    prisma.fuelTransaction.groupBy({ by: ['currency'], where: { companyId, purpose: 'WORKSHOP', filledAt: { gte: start, lte: now } }, _sum: { totalAmount: true } }).catch(() => []),
    prisma.workshopJob.count({ where: { companyId, status: 'AWAITING_PAYMENT' } }).catch(() => 0),
    prisma.workshopJob.count({ where: { companyId, status: { not: 'RELEASED' } } }).catch(() => 0),
  ]);
  const tally = {};
  for (const j of jobs) if (j.currency) tally[j.currency] = (tally[j.currency] || 0) + (j._count?._all || 0);
  const currency = budget?.currency || Object.entries(tally).sort((x, y) => y[1] - x[1])[0]?.[0] || 'TZS';
  const actual = jobs.filter((j) => !j.currency || j.currency === currency).reduce((t, j) => t + num(j._sum?.totalCost), 0)
    + fuel.filter((f) => !f.currency || f.currency === currency).reduce((t, f) => t + num(f._sum?.totalAmount), 0);
  const row = budgetVsActual(budget, [month], new Map([[month, actual]])).rows[0];
  return { month, currency, budget: row.budget, actual: row.actual, variance: row.variance, usedPct: row.usedPct, budgetSet: !!budget, openJobs: open, awaitingGaragePayment: awaiting };
}

export default { maintenanceBudgetSummary, workshopReports, getBudget, saveBudget, budgetVsActual, tyreLife, partsUsed, costPerVehicle, kmByVehicle, downtimeDays, monthsBetween };
