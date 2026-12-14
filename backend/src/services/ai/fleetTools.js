/*
 * Fleet and Fuel tools for the AI assistant: saved routes, route options
 * with their costs, route fuel plans, fuel efficiency, fuel losses and fuel
 * prices. Each passes the same module and permission checks as the page's
 * route, then reads as the asking user. Nothing writes.
 *
 * Drivers are not named: loss cases and per-driver efficiency use "Driver 1",
 * "Driver 2"... within one answer, so patterns show without sending names.
 * Driver explanations (free text) are not sent, only whether one exists.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { requireSubscribedModule } from '../../middleware/moduleSubscription.js';
import { requireAnyFleetPermission as ANY, requireFleetPermission as P } from '../../middleware/fleetPermission.js';
import { fleetScopeWhere } from '../../utils/fleetAccess.js';
import * as fm from '../../controllers/fuel/fuelModuleController.js';
import * as routeCtrl from '../../controllers/fleet/routeController.js';
import { NONE_SCHEMA, callHandler, day, num, pick, pseudonyms, top } from './toolKit.js';

const ROUTE_MODULES = requireSubscribedModule(['fleet', 'compliance']);
const FUEL_MODULE = requireSubscribedModule('fuel');
const OPS_OR_FINANCE = fm.allow(fm.OPS_KEYS, { finance: true });
const dateOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : undefined);
const count = (v) => (Array.isArray(v) ? v.length : 0);

export const FLEET_TOOLS = {
  saved_routes: {
    description: 'Saved routes: origin, destination, distance, expected hours, cross-border or local, border crossings, fuel standard (km per litre), planned fuel litres, number of refuel stops and rest stops, and how many cargo trips used each route and when last.',
    guards: [ROUTE_MODULES, P('fleet.route.view')], schema: NONE_SCHEMA, page: 'Fleet · Routes', link: '/fleet/routes',
    async run(req) {
      const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
      const rows = await prisma.route.findMany({
        where: { ...scope, isActive: true },
        select: { id: true, name: true, origin: true, destination: true, distanceKm: true, expectedHours: true, isCrossBorder: true, borders: true, restStops: true, fuelStandardKmPerL: true, plannedFuelLitres: true, _count: { select: { refuelPoints: true } } },
        orderBy: { name: 'asc' }, take: 200,
      });
      const usage = rows.length ? await prisma.trip.groupBy({ by: ['routeId'], where: { routeId: { in: rows.map((r) => r.id) }, deletedAt: null }, _count: { _all: true }, _max: { allocationDate: true } }) : [];
      const use = new Map(usage.map((u) => [u.routeId, u]));
      const routes = rows.map((r) => ({
        name: r.name, origin: r.origin, destination: r.destination, distanceKm: num(r.distanceKm), expectedHours: num(r.expectedHours),
        crossBorder: r.isCrossBorder, borderCrossings: count(r.borders), restStops: count(r.restStops),
        fuelStandardKmPerL: num(r.fuelStandardKmPerL), plannedFuelLitres: num(r.plannedFuelLitres), refuelStops: r._count.refuelPoints,
        trips: use.get(r.id)?._count._all || 0, lastTrip: use.get(r.id)?._max.allocationDate || null,
      }));
      const caveats = [];
      const noFuel = routes.filter((r) => !r.plannedFuelLitres && !r.fuelStandardKmPerL).length;
      if (noFuel) caveats.push(`${noFuel} route${noFuel === 1 ? ' has' : 's have'} no fuel plan or fuel standard`);
      const noDistance = routes.filter((r) => !r.distanceKm).length;
      if (noDistance) caveats.push(`${noDistance} route${noDistance === 1 ? ' has' : 's have'} no distance`);
      return { period: 'current', data: { routes: routes.slice(0, 80), routeCount: routes.length }, caveats };
    },
  },

  route_options: {
    description: 'All saved paths between two places, each costed (fuel, driver, charges, cost per km), with expected income and contribution when the user may see income, history of past trips, and the recommended path with reasons. Use place names as they appear in saved routes.',
    guards: [ROUTE_MODULES, ANY('fleet.route.view', 'fleet.route.manage', 'fleet.trip.create', 'fleet.cargo.allocate')],
    schema: { type: 'object', additionalProperties: false, required: ['origin', 'destination'], properties: { origin: { type: 'string' }, destination: { type: 'string' } } },
    page: 'Fleet · Route options', link: '/fleet/routes',
    async run(req, input) {
      const origin = String(input?.origin || '').trim(); const destination = String(input?.destination || '').trim();
      if (!origin || !destination) throw ApiError.badRequest('origin and destination are required');
      const d = (await callHandler(routeCtrl.recommendRoute, req, { body: { origin, destination } })).data;
      const paths = (d.paths || []).map((p) => {
        const e = p.economics || {};
        return {
          name: p.name, borders: count(p.borders), expectedHours: num(p.expectedHours),
          distanceKm: e.distanceKm, costs: e.costs, costPerKm: e.costPerKm, fuelCostPerKm: e.fuelCostPerKm,
          fuel: e.fuel ? pick(e.fuel, ['litres', 'litresSource', 'litresPer100Km', 'pricePerLitre', 'priceSource', 'cost', 'unallocatedLitres']) : null,
          income: e.incomeHidden ? 'hidden for your role' : e.income, contribution: e.contribution, marginPct: e.marginPct,
          history: e.history ? pick(e.history, ['trips', 'revenuePerTrip', 'costPerTrip', 'contributionPerTrip', 'tonnesPerTrip']) : null,
          score: p.score, warnings: e.warnings || [],
        };
      });
      const caveats = [...new Set(paths.flatMap((p) => p.warnings))];
      if (!paths.length) caveats.push(`No saved route between ${origin} and ${destination}`);
      return {
        period: 'current', link: `/fleet/routes?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`,
        data: { currency: paths[0] ? (d.paths[0].economics?.currency || null) : null, origin, destination, paths, recommended: d.recommended, incomeHidden: !!d.incomeHidden },
        caveats,
      };
    },
  },

  route_fuel_plans: {
    description: 'Fuel plan of each active route: planned litres, litres from distance and fuel standard, litres assigned to refuel stops and unassigned, upcoming trips, and each refuel stop with its station, expected litres and price per litre.',
    guards: [FUEL_MODULE, fm.allow([...fm.OPS_KEYS, 'fleet.route.view'], { finance: true })], schema: NONE_SCHEMA, page: 'Fuel · Routes', link: '/fuel?tab=routes',
    async run(req) {
      const rows = (await callHandler(fm.listRoutes, req)).data || [];
      const routes = rows.slice(0, 60).map((r) => ({
        ...pick(r, ['name', 'origin', 'destination', 'distanceKm', 'fuelStandardKmPerL', 'isCrossBorder', 'currency', 'plannedFuelLitres', 'allocationLitres', 'pointsLitres', 'unassignedLitres', 'expectedFromDistanceLitres', 'upcomingTrips']),
        refuelStops: (r.refuelPoints || []).map((p) => pick(p, ['sequence', 'locationName', 'stationName', 'distanceFromOriginKm', 'expectedLitres', 'pricePerLitre', 'currency'])),
      }));
      const unpriced = routes.reduce((s, r) => s + r.refuelStops.filter((p) => p.pricePerLitre == null).length, 0);
      return { period: 'current', data: { routes, routeCount: rows.length }, caveats: unpriced ? [`${unpriced} refuel stop${unpriced === 1 ? ' has' : 's have'} no fuel price`] : [] };
    },
  },

  fuel_efficiency: {
    description: 'Fuel efficiency for a period grouped by vehicle, driver or route: trips, km, litres, expected litres, litres per 100 km, km per litre, how far over expected, and excess litres. Drivers are shown as Driver 1, Driver 2...',
    guards: [FUEL_MODULE, OPS_OR_FINANCE],
    schema: {
      type: 'object', additionalProperties: false, required: ['groupBy', 'from', 'to'],
      properties: { groupBy: { type: 'string', enum: ['vehicle', 'driver', 'route'] }, from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } },
    },
    page: 'Fuel · Efficiency', link: '/fuel?tab=efficiency',
    async run(req, input) {
      const groupBy = ['vehicle', 'driver', 'route'].includes(input?.groupBy) ? input.groupBy : 'vehicle';
      const d = (await callHandler(fm.efficiency, req, { query: { groupBy, from: dateOrNull(input?.from), to: dateOrNull(input?.to) } })).data;
      const alias = pseudonyms('Driver');
      const rows = top(d.rows, 30, 'litres').map((r) => ({ ...pick(r, ['trips', 'km', 'litres', 'expectedLitres', 'lPer100', 'kmPerL', 'overRatio', 'excessLitres']), name: groupBy === 'driver' ? alias(r.key) : r.label }));
      const p = d.period || {};
      return { period: `${day(p.from)} to ${day(p.to)}`, data: { groupBy, basis: d.basis, total: d.total, rows, rowCount: (d.rows || []).length }, caveats: d.basis && /issued/i.test(String(d.basis)) ? ['Consumption is based on fuel issued, not measured tank use, where tank readings are missing'] : [] };
    },
  },

  fuel_losses: {
    description: 'Fuel loss cases: counts and amounts by status, and the cases (open ones by default) with trip, truck, route, loaded or empty, planned and actual km, litres allocated, issued, expected, tolerance and excess, expected and actual litres per 100 km, excess amount, cause and whether tank readings or a driver explanation exist. Drivers are shown as Driver 1, Driver 2...',
    guards: [FUEL_MODULE, fm.allow(fm.LOSS_KEYS)],
    schema: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['OPEN', 'ALL'] } } },
    page: 'Fuel · Losses', link: '/fuel?tab=loss',
    async run(req, input) {
      const d = (await callHandler(fm.listLoss, req, { query: input?.status === 'ALL' ? {} : { status: 'OPEN' } })).data;
      const alias = pseudonyms('Driver');
      const cases = (d.rows || []).slice(0, 40).map((r) => ({
        number: r.number, status: r.status, opened: r.createdAt, trip: r.tripNumber, truck: r.horseReg, route: r.routeName, loadState: r.loadState,
        plannedKm: num(r.plannedKm), actualKm: num(r.actualKm), allocatedLitres: num(r.allocatedLitres), issuedLitres: num(r.issuedLitres), expectedLitres: num(r.expectedLitres),
        toleranceLitres: num(r.toleranceLitres), excessLitres: num(r.excessLitres), expectedLPer100: num(r.expectedLPer100), actualLPer100: num(r.actualLPer100), overRatio: num(r.overRatio),
        excessAmount: num(r.excessAmount), currency: r.currency, cause: r.cause, tankReadingsMissing: !!r.readingMissing, driverExplained: !!r.driverExplanation,
        driver: alias(r.driverId || r.driverName),
      }));
      return { period: input?.status === 'ALL' ? 'latest 500 cases' : 'open cases', data: { byStatus: d.counts, cases, caseCount: (d.rows || []).length }, caveats: cases.some((c) => c.tankReadingsMissing) ? ['Some cases have no tank readings: their excess is based on fuel issued'] : [] };
    },
  },

  fuel_stop_advice: {
    description: 'Fuel stop advice for one route: how many litres to buy at each refuel stop for the least cost, keeping the tank above the reserve and within its size, compared with the route\'s current plan (litres, cost, price per litre), with the assumptions (consumption, tank, reserve, starting fuel) and warnings for legs a tank cannot cover. Give the route name as in saved routes.',
    guards: [FUEL_MODULE, fm.allow([...fm.OPS_KEYS, 'fleet.route.view'], { finance: true })],
    schema: { type: 'object', additionalProperties: false, required: ['route'], properties: { route: { type: 'string', description: 'Route name (or part of it)' } } },
    page: 'Fuel · Route fuel advice', link: '/fuel?tab=routes',
    async run(req, input) {
      const want = String(input?.route || '').trim().toLowerCase();
      if (!want) throw ApiError.badRequest('route is required');
      const routes = (await callHandler(fm.listRoutes, req)).data || [];
      const hits = routes.filter((r) => String(r.name || '').toLowerCase() === want);
      const match = hits[0] || routes.find((r) => String(r.name || '').toLowerCase().includes(want) || `${r.origin} ${r.destination}`.toLowerCase().includes(want));
      if (!match) throw ApiError.notFound(`No route called "${input.route}"`);
      const d = (await callHandler(fm.routeAdvice, req, { params: { id: match.id } })).data;
      return {
        period: 'current', link: `/fuel?tab=routes&advice=${match.id}`,
        data: { route: d.route, assumptions: d.assumptions, advised: d.advised, current: d.current, savingPerLitre: d.savingPerLitre, stops: d.plan.stops.map((x) => pick(x, ['name', 'km', 'price', 'currentLitres', 'litres', 'cost', 'arriveLitres', 'departLitres'])), arriveEndLitres: d.plan.arriveEndLitres, warnings: d.plan.warnings },
        caveats: d.caveats,
      };
    },
  },

  fuel_loss_case: {
    description: 'One fuel loss case in detail, by its number (e.g. FLR-2026-0001): the trip, truck, route, km planned and actual and where actual km came from, litres allocated, issued, used, expected, tolerance and excess, tank readings and their source, consumption against expected, the calculation settings (tolerance, idle allowance), each fuel fill (date, station, litres, amount), the case history, the driver\'s explanation, and recovery totals. The driver is shown as "the driver".',
    guards: [FUEL_MODULE, fm.allow(fm.LOSS_KEYS)],
    schema: { type: 'object', additionalProperties: false, required: ['number'], properties: { number: { type: 'string' } } },
    page: 'Fuel · Loss case', link: '/fuel?tab=loss',
    async run(req, input) {
      const number = String(input?.number || '').trim();
      if (!number) throw ApiError.badRequest('number is required');
      const list = (await callHandler(fm.listLoss, req, { query: { q: number } })).data?.rows || [];
      const hit = list.find((r) => String(r.number).toLowerCase() === number.toLowerCase());
      if (!hit) throw ApiError.notFound(`No fuel loss case ${number}`);
      const c = (await callHandler(fm.getLoss, req, { params: { id: hit.id } })).data;
      const sum = (rows, k) => num((rows || []).reduce((t, r) => t + Number(r[k] || 0), 0));
      return {
        period: c.tripStart ? `trip ${day(c.tripStart)}${c.tripEnd ? ` to ${day(c.tripEnd)}` : ''}` : 'case',
        link: `/fuel?tab=loss&case=${c.id}`,
        data: {
          number: c.number, status: c.status, detectedBy: c.detectedBy, opened: c.createdAt, trip: c.tripNumber, truck: c.horseReg, trailer: c.trailerReg, route: c.routeName, origin: c.origin, destination: c.destination,
          loadState: c.loadState, operation: c.operation, tripStart: c.tripStart, tripEnd: c.tripEnd,
          plannedKm: num(c.plannedKm), actualKm: num(c.actualKm), kmSource: c.kmSource,
          allocatedLitres: num(c.allocatedLitres), issuedLitres: num(c.issuedLitres), tankStartLitres: num(c.tankStartLitres), tankEndLitres: num(c.tankEndLitres), tankReadingsMissing: !!c.readingMissing,
          usedLitres: num(c.usedLitres), expectedLitres: num(c.expectedLitres), toleranceLitres: num(c.toleranceLitres), excessLitres: num(c.excessLitres),
          expectedLPer100: num(c.expectedLPer100), actualLPer100: num(c.actualLPer100), overRatio: num(c.overRatio), pricePerLitre: num(c.pricePerLitre), excessAmount: num(c.excessAmount), currency: c.currency,
          cause: c.cause, calculation: c.calculation,
          fills: (c.transactions || []).map((t) => ({ date: t.filledAt, station: t.stationName, litres: num(t.litres), amount: num(t.amount), currency: t.currency })),
          history: (c.events || []).map((e) => ({ date: e.createdAt, action: e.action, from: e.fromStatus, to: e.toStatus })),
          driverExplanation: c.driverExplanation ? String(c.driverExplanation).slice(0, 800) : null,
          decisionNote: c.decisionNote ? String(c.decisionNote).slice(0, 500) : null,
          recovery: { amount: num(c.recoveryAmount), recovered: num(c.recoveredAmount), balance: num(c.balance), payments: (c.recoveries || []).length, paid: sum(c.recoveries, 'amount') },
        },
        caveats: [
          ...(c.readingMissing ? ['Tank readings are missing: used litres are taken as litres issued'] : []),
          ...(c.kmSource === 'PLANNED' ? ['Actual km is not recorded: planned km is used'] : []),
        ],
      };
    },
  },

  fuel_prices: {
    description: 'Current diesel prices by station, depot or region (price per litre, currency, since when) and fuel depots with their average cost.',
    guards: [FUEL_MODULE, OPS_OR_FINANCE], schema: NONE_SCHEMA, page: 'Fuel · Prices', link: '/fuel?tab=prices',
    async run(req) {
      const d = (await callHandler(fm.listPrices, req)).data;
      return {
        period: 'current',
        data: { fuelType: d.fuelType, prices: (d.current || []).slice(0, 60).map((p) => ({ place: p.place, kind: p.kind, pricePerLitre: num(p.pricePerLitre), currency: p.currency, since: p.effectiveFrom })), depots: (d.depots || []).map((x) => pick(x, ['name', 'avgCost', 'currency'])) },
        caveats: (d.current || []).length ? [] : ['No fuel prices are recorded'],
      };
    },
  },
};
