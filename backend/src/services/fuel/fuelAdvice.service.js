/*
 * Fuel stop advice: how many litres to buy at each of a route's refuel stops
 * so the trip costs least, while the tank never drops below the reserve and
 * never holds more than it can.
 *
 * Inputs come from FleetOps: the route's distance and refuel stops (their km
 * from the origin and their price: the stop's own, else the station's
 * current price), the truck's tank (the chosen truck, else the route's fuel
 * profile, else the fleet's usual tank), consumption (the route's fuel
 * standard, else its planned litres over its distance), and the company's
 * fuel reserve setting.
 *
 * The method is the classic one for refuelling along a fixed road: at each
 * stop, if a cheaper stop can be reached on what the tank holds, buy only
 * enough to get there with the reserve; otherwise buy what the rest of the
 * trip needs, up to a full tank. FleetOps does not know detours, opening
 * hours or credit at stations: only the route's own stops are considered.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { round2 } from '../finance/money.js';
import { converterFor } from '../finance/ledger.service.js';
import { listRoutePlans } from './routePlan.service.js';

const r1 = (n) => Math.round(Number(n) * 10) / 10;
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Plan litres per stop (pure).
 * stops: [{ key, name, km, price }] with price in one currency.
 * Returns { stops: [{ ...stop, arriveLitres, litres, cost, departLitres }], litres, cost, arriveEndLitres, warnings }.
 */
export function planFuelStops({ distanceKm, litresPerKm, tankLitres = null, reserveLitres = 0, startLitres = 0, stops = [] }) {
  const cap = tankLitres > 0 ? tankLitres : Infinity;
  const warnings = [];
  const list = [...stops].filter((s) => s.km != null && s.km >= 0 && s.km <= distanceKm && s.price > 0).sort((a, b) => a.km - b.km);
  const range = (cap - reserveLitres) / litresPerKm; // km a full tank covers above the reserve
  let fuel = Math.min(startLitres, cap);
  let pos = 0;
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const s = list[i];
    const arrive = fuel - (s.km - pos) * litresPerKm;
    if (arrive < reserveLitres - 0.05) warnings.push(`Reaches ${s.name} with ${r1(Math.max(0, arrive))} L, below the ${r1(reserveLitres)} L reserve${pos === 0 ? ': leave with more fuel' : ''}`);
    fuel = Math.max(0, arrive);
    pos = s.km;
    const cheaper = list.slice(i + 1).find((n) => n.price < s.price && n.km - s.km <= range);
    const target = cheaper
      ? (cheaper.km - s.km) * litresPerKm + reserveLitres
      : Math.min(cap, (distanceKm - s.km) * litresPerKm + reserveLitres);
    const litres = Math.max(0, r1(target - fuel));
    fuel += litres;
    const next = list[i + 1]?.km ?? distanceKm;
    if ((next - s.km) * litresPerKm > cap - reserveLitres + 0.05) warnings.push(`${r1(next - s.km)} km after ${s.name} is more than a full tank covers above the reserve`);
    out.push({ ...s, arriveLitres: r1(arrive), litres, cost: round2(litres * s.price), departLitres: r1(fuel) });
  }
  const arriveEnd = fuel - (distanceKm - pos) * litresPerKm;
  if (arriveEnd < reserveLitres - 0.05) warnings.push(`Arrives with ${r1(Math.max(0, arriveEnd))} L, below the ${r1(reserveLitres)} L reserve`);
  return {
    stops: out,
    litres: r1(out.reduce((t, s) => t + s.litres, 0)),
    cost: round2(out.reduce((t, s) => t + s.cost, 0)),
    arriveEndLitres: r1(arriveEnd),
    warnings: [...new Set(warnings)],
  };
}

/** Advice for one route (and optionally one truck), in the company's reporting currency. */
export async function routeFuelAdvice(companyId, routeId, { vehicleId = null, startLitres = null } = {}) {
  const plans = await listRoutePlans(companyId);
  const route = plans.find((r) => r.id === routeId);
  if (!route) throw ApiError.notFound('Route not found');
  const [{ convert, currency }, vehicle, profile, fleetTanks, setting] = await Promise.all([
    converterFor(companyId, null),
    vehicleId ? prisma.vehicle.findFirst({ where: { id: vehicleId, companyId, deletedAt: null }, select: { registrationNumber: true, tankCapacity: true, kmPerLitre: true } }) : null,
    prisma.fuelProfile.findFirst({ where: { companyId, isActive: true, routeId, tankCapacityL: { gt: 0 } } }).catch(() => null),
    prisma.vehicle.findMany({ where: { companyId, deletedAt: null, tankCapacity: { gt: 0 } }, select: { tankCapacity: true }, take: 500 }).catch(() => []),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
  ]);
  const caveats = [];
  const distanceKm = num(route.distanceKm);
  if (!distanceKm) throw ApiError.badRequest('This route has no distance: add it before asking for fuel advice');

  // Consumption: the route's standard, else its planned litres over its distance, else the truck's rating.
  const kmPerL = num(route.fuelStandardKmPerL) || (num(route.plannedFuelLitres) ? distanceKm / num(route.plannedFuelLitres) : null) || num(vehicle?.kmPerLitre);
  if (!kmPerL) throw ApiError.badRequest('This route has no fuel standard or planned litres: add one before asking for fuel advice');
  const litresPerKm = 1 / kmPerL;
  const tripLitres = r1(distanceKm * litresPerKm);

  // Tank: the truck's, else the route's profile, else the fleet's usual (median) tank.
  const tanks = fleetTanks.map((v) => Number(v.tankCapacity)).sort((a, b) => a - b);
  const tank = num(vehicle?.tankCapacity) || num(profile?.tankCapacityL) || (tanks.length ? tanks[Math.floor(tanks.length / 2)] : null);
  const tankSource = num(vehicle?.tankCapacity) ? `truck ${vehicle.registrationNumber}` : num(profile?.tankCapacityL) ? `fuel profile ${profile.name}` : tanks.length ? `usual fleet tank (${tanks.length} trucks)` : null;
  if (!tank) caveats.push('No tank size is recorded: advice assumes the tank can hold what the trip needs');
  const reservePct = num(profile?.reservePct) ?? num(setting?.fuelReservePercent) ?? 10;
  const reserveLitres = r1(((tank || tripLitres) * reservePct) / 100);
  // Fuel at the start: what the plan issues before the first stop (unassigned litres), plus the reserve.
  const start = num(startLitres) ?? r1(reserveLitres + Math.max(0, num(route.unassignedLitres) || 0));

  const stops = [];
  for (const p of route.refuelPoints || []) {
    const name = p.stationName || p.locationName || `Stop ${p.sequence}`;
    const km = num(p.distanceFromOriginKm);
    const price = p.pricePerLitre != null ? convert(Number(p.pricePerLitre), p.currency || route.currency) : null;
    if (km == null) { caveats.push(`${name} has no distance from the origin, so it is left out`); continue; }
    if (price == null) { caveats.push(`${name} has no fuel price (or no exchange rate), so it is left out`); continue; }
    stops.push({ key: p.id, name, km, price: round2(price), currentLitres: num(p.expectedLitres) || 0 });
  }
  if (!stops.length) caveats.push('No refuel stop has both a distance and a price: nothing to optimise');

  const plan = planFuelStops({ distanceKm, litresPerKm, tankLitres: tank, reserveLitres, startLitres: start, stops });
  const current = stops.reduce((t, s) => ({ litres: t.litres + s.currentLitres, cost: t.cost + s.currentLitres * s.price }), { litres: 0, cost: 0 });
  const avg = (c) => (c.litres > 0 ? round2(c.cost / c.litres) : null);
  return {
    route: { id: route.id, name: route.name, origin: route.origin, destination: route.destination, distanceKm, kmPerL: round2(kmPerL), currency },
    assumptions: { tripLitres, tankLitres: tank, tankSource, reservePct, reserveLitres, startLitres: start, startSource: num(startLitres) != null ? 'entered' : 'reserve plus litres issued before the first stop' },
    plan,
    current: { litres: r1(current.litres), cost: round2(current.cost), pricePerLitre: avg(current) },
    advised: { litres: plan.litres, cost: plan.cost, pricePerLitre: avg(plan) },
    // Savings per litre bought en route, so a plan that buys more or less is compared fairly.
    savingPerLitre: avg(current) != null && avg(plan) != null ? round2(avg(current) - avg(plan)) : null,
    caveats: [...new Set(caveats)],
  };
}
