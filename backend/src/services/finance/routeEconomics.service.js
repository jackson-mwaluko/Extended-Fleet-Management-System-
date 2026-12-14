/*
 * Route economics: what a route should earn and cost per trip, and which of
 * the known paths between two places is the most profitable.
 *
 * Costs:   fuel (fleet consumption × distance × recent fuel price), driver
 *          mileage and allowance, and every charge on the way — road tolls,
 *          toll gates, weighbridges, border fees, facilitation, parking,
 *          permits, police — each with its own amount and basis.
 * Income:  client rate cards between the two places, and what past trips
 *          between them actually earned.
 * Paths:   every saved route between the two places (via different borders,
 *          roads or distances), scored on actual trip history where there is
 *          enough of it, otherwise on the modelled figures.
 *
 * Road distances come from the routes and trips FleetOps knows; FleetOps does
 * not call a mapping service.
 */
import prisma from '../../config/prisma.js';
import { round2 } from './money.js';
import { REVENUE_TRIP_STATUSES } from './constants.js';
import { converterFor, loadCostLines, revenueForTrips, TRIP_SELECT } from './ledger.service.js';
import { chargeLines, recentFuelPrice } from './tripCalibration.service.js';
import { sameEnd } from '../fleet/routePlaces.service.js';
import { pickPrice } from '../fuel/price.service.js';

const MIN_HISTORY = 3;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Charge types offered on the route form → expense category codes. */
export const ROUTE_CHARGE_KINDS = [
  ['TOLL', 'Road toll'], ['TOLL_GATE', 'Toll gate'], ['WEIGHBRIDGE', 'Weighbridge'], ['BORDER_FEE', 'Border fee'],
  ['FACILITATION', 'Clearing & facilitation'], ['ROAD_PERMIT', 'Permit'], ['POLICE_CHARGE', 'Police / authorised charge'],
  ['PARKING', 'Parking'], ['OTHER', 'Other charge'],
];

/** Places matching typed origin / destination names (lookup only, never created). */
export async function findPlaces(companyId, names) {
  const places = await prisma.location.findMany({ where: { companyId, deletedAt: null }, select: { id: true, name: true, country: true } });
  const find = (n) => (n ? places.find((p) => sameEnd(p.name, n) || sameEnd(`${p.name}, ${p.country || ''}`, n)) || null : null);
  return names.map(find);
}

/** Fleet fuel consumption (L/100 km): actual history › generic profile › trucks' rated km/L. */
export async function fleetConsumption(companyId, operation) {
  const since = new Date(Date.now() - 180 * 864e5);
  const [fuel, odometer, profiles, vehicles] = await Promise.all([
    prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { companyId, tripId: { not: null }, filledAt: { gte: since } }, _sum: { litres: true } }),
    prisma.tripCompliance.findMany({ where: { companyId, distanceKm: { gt: 0 }, createdAt: { gte: since } }, select: { tripId: true, distanceKm: true } }).catch(() => []),
    prisma.fuelProfile.findMany({ where: { companyId, isActive: true, vehicleId: null, routeId: null } }).catch(() => []),
    prisma.vehicle.findMany({ where: { companyId, deletedAt: null, kmPerLitre: { gt: 0 } }, select: { kmPerLitre: true } }),
  ]);
  const kmBy = new Map(odometer.map((o) => [o.tripId, Number(o.distanceKm)]));
  const pairs = fuel.map((f) => ({ litres: Number(f._sum.litres || 0), km: kmBy.get(f.tripId) || 0 })).filter((p) => p.km > 50 && p.litres > 0);
  if (pairs.length >= MIN_HISTORY) {
    const litres = pairs.reduce((s, p) => s + p.litres, 0);
    const km = pairs.reduce((s, p) => s + p.km, 0);
    return { litresPer100Km: round2((litres / km) * 100), source: `fleet history, ${pairs.length} trips` };
  }
  const profile = profiles.find((p) => p.operation === operation) || profiles.find((p) => !p.operation);
  if (profile) return { litresPer100Km: Number(profile.litresPer100Km), source: `profile ${profile.name}` };
  if (vehicles.length) {
    const kmpl = avg(vehicles.map((v) => Number(v.kmPerLitre)));
    return { litresPer100Km: round2(100 / kmpl), source: `average of ${vehicles.length} trucks' rated km/L` };
  }
  return null;
}

/** Predicted income per trip from client rate cards between the two places. */
export async function rateCardIncome(companyId, originId, destinationId, tonnes, convert, clientId = null) {
  if (!originId || !destinationId) return null;
  const now = new Date();
  const all = await prisma.cargoRate.findMany({
    where: { companyId, loadingLocationId: originId, destinationLocationId: destinationId, isActive: true, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
    include: { client: { select: { name: true } } },
  });
  // For a shipment: the shipment's own client's rate when it has one.
  const own = clientId ? all.filter((r) => r.clientId === clientId) : [];
  const rates = own.length ? own : all;
  const values = rates.map((r) => {
    const perTrip = r.rateBasis === 'PER_TON' ? Number(r.rate) * tonnes : Number(r.rate);
    return { client: r.client?.name, value: convert(perTrip, r.currency), basis: r.rateBasis, rate: Number(r.rate), currency: r.currency };
  }).filter((v) => v.value != null);
  if (!values.length) return null;
  const xs = values.map((v) => v.value);
  return { expected: round2(median(xs)), low: round2(Math.min(...xs)), high: round2(Math.max(...xs)), rates: values.length, clients: [...new Set(values.map((v) => v.client))].length, detail: values, forClient: own.length > 0 };
}

/** What delivered trips actually earned and cost (per trip), and how long they took. */
export async function tripHistory(companyId, where, convert) {
  const trips = await prisma.trip.findMany({
    where: { companyId, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, createdAt: { gte: new Date(Date.now() - 365 * 864e5) }, ...where },
    select: { ...TRIP_SELECT, actualDeparture: true, loadedTonnes: true, planOverstayDays: true },
    orderBy: { createdAt: 'desc' },
    take: 40,
  });
  if (!trips.length) return { trips: 0 };
  const [revenue, lines] = await Promise.all([revenueForTrips(trips), loadCostLines({}, { tripIds: trips.map((t) => t.id) })]);
  const rev = revenue.map((r) => convert(r.amount, r.currency, r.date)).filter((v) => v != null && v > 0);
  const costBy = new Map();
  for (const l of lines) { const v = convert(l.amount, l.currency, l.date); if (v != null) costBy.set(l.tripId, (costBy.get(l.tripId) || 0) + v); }
  const costs = trips.map((t) => costBy.get(t.id) || 0).filter((v) => v > 0);
  const days = trips.map((t) => (t.actualDeparture && (t.offloadedAt || t.actualArrival) ? (new Date(t.offloadedAt || t.actualArrival) - new Date(t.actualDeparture)) / 864e5 : null)).filter((d) => d != null && d > 0);
  const tonnes = trips.map((t) => Number(t.loadedTonnes || 0)).filter((x) => x > 0);
  const revenuePerTrip = rev.length ? round2(avg(rev)) : null;
  const costPerTrip = costs.length ? round2(avg(costs)) : null;
  return {
    trips: trips.length,
    revenuePerTrip,
    costPerTrip,
    contributionPerTrip: revenuePerTrip != null && costPerTrip != null ? round2(revenuePerTrip - costPerTrip) : null,
    daysPerTrip: days.length ? round2(avg(days)) : null,
    tonnesPerTrip: tonnes.length ? round2(avg(tonnes)) : null,
  };
}

/**
 * The route's fuel (pure). Litres: the route's planned total, else distance ×
 * fleet consumption. Price: each refuelling point's station price for the
 * litres bought there, the average station price (else the recent price)
 * for the rest.
 */
export function fuelPlan({ distanceKm, consumption, price, convert, plannedLitres = null, points = [] }) {
  const suggestedLitres = distanceKm && consumption ? round2((distanceKm * consumption.litresPer100Km) / 100) : null;
  const priced = points
    .map((p) => ({ station: p.stationName || p.locationName || 'Station', litres: Number(p.expectedLitres) || 0, price: Number(p.pricePerLitre) || 0, currency: p.currency || 'TZS' }))
    .filter((p) => p.litres > 0 && p.price > 0)
    .map((p) => ({ ...p, cost: round2(convert(p.litres * p.price, p.currency) ?? 0) }));
  const pricedLitres = round2(priced.reduce((s, p) => s + p.litres, 0));
  const litres = plannedLitres || suggestedLitres || pricedLitres || null;
  if (!litres) return suggestedLitres ? { suggestedLitres } : null;
  const pricedCost = priced.reduce((s, p) => s + p.cost, 0);
  // Litres not bought at a priced station: average station price, else the recent price.
  const avgStation = pricedLitres > 0 ? pricedCost / pricedLitres : null;
  const fallback = price?.value > 0 ? convert(price.value, price.currency) : null;
  const restLitres = Math.max(0, litres - pricedLitres);
  const restPrice = avgStation ?? fallback;
  if (restLitres > 0 && restPrice == null) return { suggestedLitres, litres, cost: null };
  const cost = round2(pricedCost + restLitres * (restPrice || 0));
  return {
    litres,
    suggestedLitres,
    litresSource: plannedLitres ? 'route total' : suggestedLitres ? 'distance × consumption' : 'refuelling points',
    litresPer100Km: consumption?.litresPer100Km ?? null,
    consumptionSource: consumption?.source ?? null,
    pricePerLitre: round2(cost / litres),
    priceCurrency: null,
    priceSource: priced.length ? `${priced.length} station price(s)${restLitres > 0 ? ` + ${round2(restLitres)} L at ${avgStation != null ? 'their average' : price.source}` : ''}` : price.source,
    stations: priced,
    pricedLitres,
    unallocatedLitres: round2(Math.max(0, litres - pricedLitres)),
    cost,
  };
}

/** The pure roll-up of a route's economics. */
export function summarize({ distanceKm, fuel, driver, charges, income, history, currency }) {
  const fuelCost = fuel?.cost || 0; // fuel may only carry a suggestion (no litres yet)
  const driverCost = driver.reduce((s, d) => s + d.value, 0);
  const chargesCost = charges.reduce((s, c) => s + (c.value || 0), 0);
  const totalCost = round2(fuelCost + driverCost + chargesCost);
  // Income: what trips actually earned when there is enough history, otherwise the rate cards.
  // The shipment's own client rate first, then what trips earned, then all rate cards.
  const fromHistory = history?.trips >= MIN_HISTORY && history.revenuePerTrip;
  const expectedIncome = income?.forClient ? income.expected : fromHistory ? history.revenuePerTrip : income?.expected ?? history?.revenuePerTrip ?? null;
  const incomeSource = income?.forClient ? `this client's rate${income.rates > 1 ? ` (median of ${income.rates})` : ''}` : fromHistory ? `average of ${history.trips} past trips` : income ? `median of ${income.rates} client rate(s)` : history?.revenuePerTrip ? `${history.trips} past trip(s)` : null;
  const contribution = expectedIncome != null ? round2(expectedIncome - totalCost) : null;
  return {
    currency,
    distanceKm: Number(distanceKm) || null,
    fuel,
    driver,
    charges,
    costs: { fuel: round2(fuelCost), driver: round2(driverCost), charges: round2(chargesCost), total: totalCost },
    costPerKm: distanceKm > 0 ? round2(totalCost / distanceKm) : null,
    fuelCostPerKm: distanceKm > 0 && fuelCost ? round2(fuelCost / distanceKm) : null,
    income: { expected: expectedIncome, low: income?.low ?? null, high: income?.high ?? null, source: incomeSource, rateCards: income?.rates || 0 },
    revenuePerKm: distanceKm > 0 && expectedIncome ? round2(expectedIncome / distanceKm) : null,
    contribution,
    marginPct: expectedIncome > 0 && contribution != null ? round2((contribution / expectedIncome) * 100) : null,
    breakEvenIncome: totalCost,
    history: history?.trips ? history : null,
  };
}

/**
 * Economics of a route as entered on the form (or a saved one).
 * input: { companyId, origin, destination, distanceKm, expectedHours, complianceOperation,
 *          borders[], charges[], mileageRate, allowanceRate, routeId }
 */
export async function routeEconomics(input) {
  const { companyId } = input;
  const { convert, currency, settings } = await converterFor(companyId, null);
  const [origin, destination] = await findPlaces(companyId, [input.origin, input.destination]);
  const operation = ['CROSS_BORDER', 'TRANSIT'].includes(input.complianceOperation) ? 'TRANSIT' : 'LOCAL';
  const distanceKm = Number(input.distanceKm) || null;

  const endsWhere = input.routeId
    ? { routeId: input.routeId }
    : origin && destination ? { loadingLocationId: origin.id, destinationLocationId: destination.id } : null;
  const history = endsWhere ? await tripHistory(companyId, endsWhere, convert) : { trips: 0 };
  // A shipment's own payload wins; otherwise what past trips carried, else the typed figure.
  const tonnes = Number(input.shipmentTonnes) || history.tonnesPerTrip || Number(input.tonnes) || 30;

  const [consumption, recent, income] = await Promise.all([
    fleetConsumption(companyId, operation),
    settings.fuelPriceSource === 'SETTING' ? null : recentFuelPrice(companyId),
    rateCardIncome(companyId, origin?.id, destination?.id, tonnes, convert, input.clientId || null),
  ]);
  const price = recent?.pricePerLitre ? { value: recent.pricePerLitre, currency: recent.currency, source: `average paid, last 30 days (${recent.transactions} fills)` } : { value: Number(settings.fuelPricePerLitre || 0), currency: settings.fuelPriceCurrency || 'TZS', source: 'approved fuel rate' };
  const fuel = fuelPlan({
    distanceKm, consumption, price, convert,
    plannedLitres: Number(input.plannedFuelLitres) || null,
    points: Array.isArray(input.refuelPoints) ? input.refuelPoints : [],
  });

  const driver = [];
  if (Number(input.mileageRate) > 0 && distanceKm) driver.push({ label: `Driver mileage ${input.mileageRate}/km`, value: round2(convert(Number(input.mileageRate) * distanceKm, input.currency || 'TZS') ?? 0) });
  if (Number(input.allowanceRate) > 0) driver.push({ label: 'Route allowance', value: round2(convert(Number(input.allowanceRate), input.currency || 'TZS') ?? 0) });

  const ctx = { distanceKm, tonnes, days: Number(input.expectedHours) > 0 ? Math.max(1, Math.ceil(Number(input.expectedHours) / 24)) : 1, crossings: Array.isArray(input.borders) ? input.borders.filter((b) => b && (b.borderIn || b.borderOut)).length : 0 };
  const entered = (input.charges || []).filter((c) => Number(c.amount) > 0).map((c, i) => ({ id: c.id || `form-${i}`, code: c.code || 'OTHER', label: c.label || ROUTE_CHARGE_KINDS.find(([k]) => k === c.code)?.[1] || 'Charge', location: c.location || null, basis: c.basis || 'PER_TRIP', amount: Number(c.amount), currency: c.currency || 'TZS' }));
  const { lines, warnings } = chargeLines(entered, ctx);
  const charges = lines.map((l) => ({ ...l, value: round2(convert(l.amount, l.currency, l.date) ?? 0) }));

  const result = summarize({ distanceKm, fuel, driver, charges, income, history, currency });
  result.places = { origin: origin?.name || null, destination: destination?.name || null, known: !!(origin && destination) };
  result.assumptions = { tonnes, days: ctx.days, crossings: ctx.crossings, operation };
  result.warnings = [
    ...warnings,
    ...(!distanceKm ? ['Enter the distance to cost fuel and per-km charges'] : []),
    ...(distanceKm && !consumption ? ['No fuel consumption known: add a fuel profile or the trucks’ km per litre'] : []),
    ...(result.income.expected == null ? ['No client rate or past trips between these places: income cannot be predicted yet'] : []),
  ];
  result.incomeDetail = income?.detail || [];
  return result;
}

/**
 * Every saved path between two places, scored and ranked. The recommendation
 * is the path with the best expected contribution per trip (actual history
 * when there are at least 3 trips, the model otherwise); faster trips break ties.
 */
export async function recommendPaths({ companyId, origin, destination, draft = null, clientId = null, tonnes = null }) {
  const routes = await prisma.route.findMany({ where: { companyId, isActive: true }, orderBy: { createdAt: 'asc' }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } });
  const [o, d] = await findPlaces(companyId, [origin, destination]);
  const matches = routes.filter((r) => ((o && r.originLocationId === o.id) || sameEnd(r.origin, origin))
    && ((d && r.destinationLocationId === d.id) || sameEnd(r.destination, destination)));
  const [templates, prices] = matches.length ? await Promise.all([
    prisma.routeChargeTemplate.findMany({ where: { companyId, isActive: true, clientId: null, OR: [{ routeId: { in: matches.map((r) => r.id) } }, { routeId: null }] } }),
    prisma.fuelPrice.findMany({ where: { companyId, fuelType: 'DIESEL', effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: 'desc' }, take: 3000 }).catch(() => []),
  ]) : [[], []];
  const shipment = { clientId, shipmentTonnes: Number(tonnes) || null };

  const candidates = [];
  for (const r of matches) {
    const { points, missing } = pricedRefuelPoints(r.refuelPoints || [], prices);
    const eco = await routeEconomics({
      companyId, origin: r.origin, destination: r.destination, distanceKm: r.distanceKm, expectedHours: r.expectedHours, complianceOperation: r.complianceOperation,
      borders: r.borders, mileageRate: r.mileageRate, allowanceRate: r.allowanceRate, currency: r.currency, routeId: r.id,
      charges: templates.filter((t) => !t.routeId || t.routeId === r.id).map((t) => ({ ...t, amount: Number(t.amount) })),
      // The route's own fuel plan: its total litres and its refuel stops at their prices.
      plannedFuelLitres: r.plannedFuelLitres, refuelPoints: points,
      ...shipment,
    });
    if (missing.length) eco.warnings = [...(eco.warnings || []), `No fuel price for ${missing.join(', ')}: priced at the average instead`];
    candidates.push({ routeId: r.id, name: r.name, borders: Array.isArray(r.borders) ? r.borders : [], expectedHours: r.expectedHours == null ? null : Number(r.expectedHours), refuelStops: points.length, economics: eco });
  }
  if (draft && Number(draft.distanceKm) > 0) {
    const eco = await routeEconomics({ ...draft, companyId, ...shipment });
    candidates.push({ routeId: null, name: 'This route (as entered)', draft: true, borders: draft.borders || [], expectedHours: Number(draft.expectedHours) || null, economics: eco });
  }
  return rankPaths(candidates);
}

/**
 * Each refuel stop with the price FleetOps would pay there (pure): the price
 * typed on the stop, else the station's (or its region's) current price.
 * Returns the stops and the names of those with no price at all.
 */
export function pricedRefuelPoints(points, prices, date = new Date()) {
  const missing = [];
  const out = points.map((p) => {
    const own = Number(p.pricePerLitre) > 0 ? { pricePerLitre: Number(p.pricePerLitre), currency: p.currency || 'TZS', source: 'route' } : null;
    const found = own || (() => {
      const hit = pickPrice(prices, { stationId: p.stationId || null, region: p.region || null, country: p.country || null, date });
      return hit ? { pricePerLitre: Number(hit.pricePerLitre), currency: hit.currency, source: String(hit.level || 'region').toLowerCase() } : null;
    })();
    const name = p.stationName || p.locationName || `Stop ${p.sequence}`;
    if (!found && Number(p.expectedLitres) > 0) missing.push(name);
    return { stationName: name, locationName: p.locationName, expectedLitres: p.expectedLitres == null ? null : Number(p.expectedLitres), pricePerLitre: found?.pricePerLitre ?? null, currency: found?.currency || p.currency || 'TZS', priceSource: found?.source || null };
  });
  return { points: out, missing };
}

/** Score and order candidate paths (pure). */
export function rankPaths(candidates) {
  const scored = candidates.map((c) => {
    const e = c.economics;
    const useHistory = e.history?.trips >= MIN_HISTORY && e.history.contributionPerTrip != null;
    const contribution = useHistory ? e.history.contributionPerTrip : e.contribution;
    const days = e.history?.daysPerTrip || (c.expectedHours ? c.expectedHours / 24 : null);
    return { ...c, score: { contribution, basis: useHistory ? 'ACTUAL' : 'MODEL', perDay: contribution != null && days ? round2(contribution / days) : null, days: days ? round2(days) : null, costPerKm: e.costPerKm } };
  });
  scored.sort((a, b) => (b.score.contribution ?? -Infinity) - (a.score.contribution ?? -Infinity) || (a.score.days ?? Infinity) - (b.score.days ?? Infinity));
  const best = scored.find((c) => c.score.contribution != null) || null;
  const reasons = [];
  if (best) {
    const others = scored.filter((c) => c !== best && c.score.contribution != null);
    reasons.push(`Highest expected contribution per trip (${best.score.basis === 'ACTUAL' ? `actual average of ${best.economics.history.trips} trips` : 'modelled'})`);
    const next = others[0];
    if (next) reasons.push(`${round2(best.score.contribution - next.score.contribution).toLocaleString()} more per trip than ${next.name}`);
    if (next && best.score.costPerKm != null && next.score.costPerKm != null && best.score.costPerKm < next.score.costPerKm) reasons.push(`Lower cost per km (${best.score.costPerKm} vs ${next.score.costPerKm})`);
    if (next && best.score.days != null && next.score.days != null && best.score.days < next.score.days) reasons.push(`Faster (${best.score.days} vs ${next.score.days} days)`);
    if (next && best.borders.length < next.borders.length) reasons.push(`Fewer border crossings (${best.borders.length} vs ${next.borders.length})`);
  }
  // The two other ways dispatch looks at it: lowest direct cost, earliest arrival.
  const costOf = (c) => c.economics?.costs?.total;
  const cheapest = scored.filter((c) => costOf(c) > 0).sort((a, b) => costOf(a) - costOf(b))[0] || null;
  const fastest = scored.filter((c) => c.score.days != null).sort((a, b) => a.score.days - b.score.days)[0] || null;
  return {
    paths: scored,
    recommended: best ? { routeId: best.routeId, name: best.name, draft: !!best.draft, reasons } : null,
    cheapest: cheapest ? { routeId: cheapest.routeId, name: cheapest.name, cost: costOf(cheapest) } : null,
    fastest: fastest ? { routeId: fastest.routeId, name: fastest.name, days: fastest.score.days } : null,
  };
}

/** Replace a route's own standard charges (company-wide and client ones are untouched). */
export async function saveRouteCharges(tx, { companyId, routeId, charges, userId }) {
  await tx.routeChargeTemplate.deleteMany({ where: { companyId, routeId, clientId: null } });
  const rows = (charges || []).filter((c) => Number(c.amount) > 0).map((c, i) => {
    const code = ROUTE_CHARGE_KINDS.some(([k]) => k === c.code) ? c.code : 'OTHER';
    const basis = ['PER_TRIP', 'PER_KM', 'PER_TONNE', 'PER_DAY', 'PER_CROSSING'].includes(c.basis) ? c.basis : 'PER_TRIP';
    return {
      companyId, routeId, code, basis, amount: Number(c.amount), currency: String(c.currency || 'TZS').toUpperCase().slice(0, 3),
      label: String(c.label || '').trim() || ROUTE_CHARGE_KINDS.find(([k]) => k === code)[1], location: c.location ? String(c.location).trim() : null,
      operation: null, loadState: null, sequence: (i + 1) * 10, createdById: userId,
    };
  });
  if (rows.length) await tx.routeChargeTemplate.createMany({ data: rows });
  return rows.length;
}

