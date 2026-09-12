/*
 * Seeds realistic Trip Closeout & Compliance demo data:
 * compliant trip, overspeeding, harsh-braking, night-driving, excessive-idling,
 * no-go-zone, fuel variance, oil top-up, workshop repair, a road-patrol finding
 * and a fully-signed-off closed trip.
 *
 * Idempotent: removes any prior demo rows (trip numbers prefixed SSNDEMO-CO-)
 * before recreating them. Run with:  node prisma/seed-fleet-compliance.js
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const PREFIX = 'SSNDEMO-CO-';

const WEIGHTS = {
  OVERSPEEDING: 8, HARSH_BRAKING: 5, NIGHT_DRIVING: 6, EXCESSIVE_IDLING: 3,
  CONTINUOUS_DRIVING_24H: 15, CONTINUOUS_DRIVING_10H: 8, NO_GO_ZONE: 12, UNAUTHORIZED_PARKING: 4, OTHER: 3,
};
const scoreFor = (violations) => {
  const counts = {};
  for (const v of violations) counts[v.type] = (counts[v.type] || 0) + 1;
  const deduction = Object.entries(counts).reduce((a, [t, c]) => a + (WEIGHTS[t] || 0) * c, 0);
  return Math.max(0, Math.min(100, 100 - deduction));
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5);

async function main() {
  const company = await prisma.company.findFirst({ where: { OR: [{ code: 'SCG' }, { name: 'Six Continental Group' }] } });
  if (!company) { console.log('No company found — run the base seed first.'); return; }
  const companyId = company.id;
  console.log(`Seeding compliance demo for: ${company.name}`);

  const vehicle = await prisma.vehicle.findFirst({ where: { companyId, deletedAt: null } });
  const driver = await prisma.driverProfile.findFirst({ where: { companyId, deletedAt: null } });
  if (!vehicle) { console.log('No vehicle found — run seed-fleet-demo first.'); return; }

  // Global safety rule.
  const existingRule = await prisma.fleetSafetyRule.findFirst({ where: { companyId: null } });
  if (!existingRule) {
    await prisma.fleetSafetyRule.create({ data: { companyId: null, maxSpeedKph: 80, maxContinuousHours: 10, maxDailyHours: 24, nightStartHour: 22, nightEndHour: 5, allowedNightMinutes: 0, maxIdleMinutes: 15, weights: WEIGHTS, scoreBase: 100 } });
    console.log('Created global safety rule.');
  }

  // Clean prior demo rows.
  const priorTrips = await prisma.trip.findMany({ where: { number: { startsWith: PREFIX } }, select: { id: true } });
  const priorIds = priorTrips.map((t) => t.id);
  if (priorIds.length) {
    await prisma.tripCompliance.deleteMany({ where: { tripId: { in: priorIds } } }); // cascades violations + signoffs
    await prisma.tripViolation.deleteMany({ where: { tripId: { in: priorIds } } }).catch(() => {});
    await prisma.roadPatrolInspection.deleteMany({ where: { tripId: { in: priorIds } } }).catch(() => {});
    await prisma.vehicleLogbookEntry.deleteMany({ where: { tripId: { in: priorIds } } }).catch(() => {});
    await prisma.offloadingRecord.deleteMany({ where: { tripId: { in: priorIds } } }).catch(() => {});
    await prisma.trip.deleteMany({ where: { id: { in: priorIds } } });
    console.log(`Removed ${priorIds.length} prior demo trips.`);
  }

  const scenarios = [
    { key: 'compliant', cargo: 'General cargo', violations: [] },
    { key: 'overspeed', cargo: 'Fuel tanker', violations: [{ type: 'OVERSPEEDING', recordedValue: 104, allowedLimit: 80, location: 'A104 Chalinze' }, { type: 'OVERSPEEDING', recordedValue: 96, allowedLimit: 80, location: 'Morogoro bypass' }] },
    { key: 'harsh', cargo: 'Containers', violations: [{ type: 'HARSH_BRAKING', recordedValue: 9.2, allowedLimit: 6, location: 'Mikumi' }] },
    { key: 'night', cargo: 'Perishables', violations: [{ type: 'NIGHT_DRIVING', recordedValue: 85, allowedLimit: 0, durationMinutes: 85, location: 'Iringa' }] },
    { key: 'idling', cargo: 'Cement', violations: [{ type: 'EXCESSIVE_IDLING', recordedValue: 42, allowedLimit: 15, durationMinutes: 42, location: 'Dodoma weighbridge' }] },
    { key: 'nogo', cargo: 'Copper', violations: [{ type: 'NO_GO_ZONE', recordedValue: 1, allowedLimit: 0, durationMinutes: 20, location: 'Restricted mine road' }] },
  ];

  let i = 1;
  for (const sc of scenarios) {
    const number = `${PREFIX}${String(i).padStart(3, '0')}`;
    const startOdo = 100000 + i * 1500;
    const endOdo = startOdo + 620;
    const trip = await prisma.trip.create({ data: {
      number, companyId, vehicleId: vehicle.id, driverId: driver?.id || null,
      origin: 'Dar es Salaam', destination: 'Mbeya', cargoDescription: sc.cargo, status: 'OFFLOADING',
      actualDeparture: daysAgo(i + 2), actualArrival: daysAgo(i), currency: 'TZS',
    } });

    const compliance = await prisma.tripCompliance.create({ data: {
      companyId, tripId: trip.id, status: 'AWAITING_TRACKING', podStatus: 'RECEIVED',
      startOdometer: startOdo, endOdometer: endOdo, distanceKm: endOdo - startOdo, maxSpeedKph: sc.violations.find((v) => v.type === 'OVERSPEEDING')?.recordedValue || null,
    } });

    for (const v of sc.violations) {
      await prisma.tripViolation.create({ data: {
        companyId, complianceId: compliance.id, tripId: trip.id, vehicleId: vehicle.id, driverId: driver?.id || null,
        type: v.type, recordedAt: daysAgo(i + 1), recordedValue: v.recordedValue, allowedLimit: v.allowedLimit, durationMinutes: v.durationMinutes || null,
        location: v.location, trackingReference: 'GPS-DEMO', source: 'GPS_IMPORT', status: 'OPEN',
      } });
    }
    const score = scoreFor(sc.violations);
    await prisma.tripCompliance.update({ where: { id: compliance.id }, data: {
      safetyScore: score, totalViolations: sc.violations.length, reviewStatus: sc.violations.length ? (score < 60 ? 'FLAGGED' : 'IN_REVIEW') : 'CLEARED',
      scoreBreakdown: { base: 100, deduction: 100 - score, lines: Object.entries(sc.violations.reduce((a, v) => ({ ...a, [v.type]: (a[v.type] || 0) + 1 }), {})).map(([type, count]) => ({ type, count, weight: WEIGHTS[type], points: WEIGHTS[type] * count })) },
    } });

    // Logbook: fuel (with variance) + oil top-up + one repair on the overspeed trip.
    await prisma.vehicleLogbookEntry.create({ data: { companyId, vehicleId: vehicle.id, tripId: trip.id, driverId: driver?.id || null, type: 'FUEL', startOdometer: startOdo, endOdometer: endOdo, distanceKm: endOdo - startOdo, fuelLitres: sc.key === 'overspeed' ? 260 : 210, fuelOdometer: endOdo, fuelStation: 'Oryx Mbeya', fuelCost: sc.key === 'overspeed' ? 780000 : 630000, status: 'VERIFIED' } });
    if (sc.key === 'idling') await prisma.vehicleLogbookEntry.create({ data: { companyId, vehicleId: vehicle.id, tripId: trip.id, type: 'OIL', oilLitres: 4, oilType: '15W-40', oilOdometer: endOdo, status: 'AUTHORIZED' } });
    if (sc.key === 'harsh') await prisma.vehicleLogbookEntry.create({ data: { companyId, vehicleId: vehicle.id, tripId: trip.id, type: 'REPAIR', repairDescription: 'Brake pad replacement', partsUsed: 'Front brake pads x1 set', repairCost: 240000, status: 'AUTHORIZED' } });

    // Road patrol finding on the no-go trip (escalated).
    if (sc.key === 'nogo') {
      await prisma.roadPatrolInspection.create({ data: { companyId, tripId: trip.id, vehicleId: vehicle.id, driverId: driver?.id || null, checkpoint: 'Makambako', outcome: 'ESCALATED', roadworthy: true, driverVerified: true, licenceValid: true, tyreCondition: 'Fair', safetyEquipmentCondition: 'Complete', cargoSealCondition: 'Intact', observedViolation: 'Entered restricted corridor', observations: 'Escalated to SHEQ.', escalated: true } });
    }
    i += 1;
  }

  // A fully signed-off, CLOSED trip.
  const closedNumber = `${PREFIX}${String(i).padStart(3, '0')}`;
  const cTrip = await prisma.trip.create({ data: { number: closedNumber, companyId, vehicleId: vehicle.id, driverId: driver?.id || null, origin: 'Dar es Salaam', destination: 'Dodoma', cargoDescription: 'Retail goods', status: 'COMPLETED', actualDeparture: daysAgo(8), actualArrival: daysAgo(7), currency: 'TZS' } });
  await prisma.offloadingRecord.create({ data: { companyId, tripId: cTrip.id, podKey: 'demo/pod-closed.pdf', customerName: 'Dodoma Retail Ltd', offloadEnd: daysAgo(7) } }).catch(() => {});
  const cCompliance = await prisma.tripCompliance.create({ data: { companyId, tripId: cTrip.id, status: 'CLOSED', reviewStatus: 'CLEARED', podStatus: 'RECEIVED', safetyScore: 92, totalViolations: 1, startOdometer: 120000, endOdometer: 120450, distanceKm: 450, closedAt: daysAgo(6), scoreBreakdown: { base: 100, deduction: 8, lines: [{ type: 'OVERSPEEDING', count: 1, weight: 8, points: 8 }] } } });
  await prisma.tripViolation.create({ data: { companyId, complianceId: cCompliance.id, tripId: cTrip.id, vehicleId: vehicle.id, driverId: driver?.id || null, type: 'OVERSPEEDING', recordedValue: 88, allowedLimit: 80, recordedAt: daysAgo(7), location: 'Chalinze', source: 'GPS_IMPORT', status: 'ACTIONED', driverExplanation: 'Overtaking a slow truck downhill.', trackingOfficerComment: 'Confirmed from telematics.', tcComment: 'Noted.', sheqAction: 'Verbal coaching completed.' } });
  const stages = [['DRIVER', 'CONFIRMED', 'DRIVER'], ['TRACKING', 'VERIFIED', 'TRACKING_OFFICER'], ['TC', 'REVIEWED', 'TRANSPORT_COORDINATOR'], ['SHEQ', 'REVIEWED', 'DEPARTMENT_MANAGER'], ['MANAGEMENT', 'APPROVED', 'TRANSPORT_MANAGER']];
  let k = 6;
  for (const [stage, decision, role] of stages) { await prisma.tripSignOff.create({ data: { companyId, complianceId: cCompliance.id, tripId: cTrip.id, stage, decision, role, comment: `${stage} sign-off (demo)`, createdAt: daysAgo(k) } }); k -= 0.5; }

  console.log('✔ Compliance demo seeded: 6 scenario trips + 1 fully closed trip.');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
