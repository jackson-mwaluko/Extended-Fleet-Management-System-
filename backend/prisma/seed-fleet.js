import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { FLEET_ROLE_BUNDLES } from '../src/config/fleetPermissions.js';

const prisma = new PrismaClient();
const fleetKey = (value) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
async function syncSeedFleetIdentity(assetType, asset) {
  const registrationKey = fleetKey(asset.registrationNumber);
  const chassisKey = fleetKey(asset.chassisNumber);
  if (!registrationKey) return;
  await prisma.fleetAssetIdentity.upsert({
    where: { assetType_assetId_identifierKind: { assetType, assetId: asset.id, identifierKind: 'REGISTRATION' } },
    update: { companyId: asset.companyId, identifierKey: registrationKey },
    create: { companyId: asset.companyId, assetType, assetId: asset.id, identifierKind: 'REGISTRATION', identifierKey: registrationKey },
  });
  if (chassisKey) {
    await prisma.fleetAssetIdentity.upsert({
      where: { assetType_assetId_identifierKind: { assetType, assetId: asset.id, identifierKind: 'CHASSIS' } },
      update: { companyId: asset.companyId, identifierKey: chassisKey },
      create: { companyId: asset.companyId, assetType, assetId: asset.id, identifierKind: 'CHASSIS', identifierKey: chassisKey },
    });
  }
}
const hash = (pw) => bcrypt.hashSync(pw, 10);
const token = () => crypto.randomBytes(32).toString('base64url');

async function ensureUser(email, firstName, lastName, role, companyId, jobTitle) {
  return prisma.user.upsert({ where: { email }, update: { companyId }, create: { email, firstName, lastName, role, companyId, jobTitle, passwordHash: hash('Password123!') } });
}
async function grant(userId, permission, companyId, grantedById) {
  return prisma.fleetAccessGrant.upsert({
    where: { userId_permission_companyId: { userId, permission, companyId: companyId || null } },
    update: { isActive: true }, create: { userId, permission, companyId: companyId || null, grantedById, reason: 'Seed bundle' },
  });
}
async function grantBundle(user, bundle, companyId, grantedById) {
  for (const p of FLEET_ROLE_BUNDLES[bundle]) await grant(user.id, p, companyId, grantedById);
  console.log(`  + ${bundle} -> ${user.email}${companyId ? ' @company' : ' (group)'}`);
}

async function ensureVehicle(companyId, data, createdById) {
  const v = await prisma.vehicle.upsert({
    where: { companyId_registrationNumber: { companyId, registrationNumber: data.registrationNumber } },
    update: {}, create: { companyId, createdById, updatedById: createdById, ...data },
  });
  await syncSeedFleetIdentity('VEHICLE', v);
  const existingQr = await prisma.qRCodeRecord.findFirst({ where: { vehicleId: v.id } });
  if (!existingQr) await prisma.qRCodeRecord.create({ data: { companyId, entityType: 'VEHICLE', vehicleId: v.id, token: token() } });
  return v;
}
async function ensureTrailer(companyId, data, createdById) {
  const t = await prisma.trailer.upsert({
    where: { companyId_registrationNumber: { companyId, registrationNumber: data.registrationNumber } },
    update: {}, create: { companyId, createdById, updatedById: createdById, ...data },
  });
  await syncSeedFleetIdentity('TRAILER', t);
  const existingQr = await prisma.qRCodeRecord.findFirst({ where: { trailerId: t.id } });
  if (!existingQr) await prisma.qRCodeRecord.create({ data: { companyId, entityType: 'TRAILER', trailerId: t.id, token: token() } });
  return t;
}

async function seedCompanyFleet(company, actorId) {
  const cid = company.id;
  console.log(`\nFleet demo for ${company.name} (${company.code || cid})`);

  await prisma.fleetSetting.upsert({ where: { companyId: cid }, update: {}, create: { companyId: cid, allowExternalDrivers: false, driverPaymentMode: 'TREASURY' } });

  // Vehicles + trailers (unique per company → tenant isolation is provable)
  const v1 = await ensureVehicle(cid, { registrationNumber: 'T100DEMO', make: 'Scania', model: 'R500', year: 2021, fuelType: 'DIESEL', kmPerLitre: 2.8, status: 'AVAILABLE' }, actorId);
  const v2 = await ensureVehicle(cid, { registrationNumber: 'T200DEMO', make: 'Isuzu', model: 'FVR', year: 2020, fuelType: 'DIESEL', kmPerLitre: 3.5, status: 'AVAILABLE' }, actorId);
  const tr1 = await ensureTrailer(cid, { registrationNumber: 'TR10DEMO', trailerType: 'FLATBED', axles: 3, status: 'AVAILABLE' }, actorId);

  // Drivers — link to an existing employee where possible, else external
  const emp = await prisma.employee.findFirst({ where: { companyId: cid }, select: { id: true } });
  let driver;
  if (emp) {
    driver = await prisma.driverProfile.upsert({
      where: { employeeId: emp.id }, update: {},
      create: { companyId: cid, employeeId: emp.id, licenceNumber: 'DL-DEMO-001', licenceClass: 'C+E', licenceExpiry: new Date(Date.now() + 365 * 864e5), category: 'LONG_HAUL', opStatus: 'AVAILABLE', createdById: actorId, updatedById: actorId },
    });
  } else {
    driver = await prisma.driverProfile.create({ data: { companyId: cid, externalName: 'Demo Driver', externalPhone: '0712345678', licenceNumber: 'DL-DEMO-001', licenceClass: 'C+E', licenceExpiry: new Date(Date.now() + 365 * 864e5), category: 'LONG_HAUL', opStatus: 'AVAILABLE', createdById: actorId, updatedById: actorId } });
  }
  await prisma.vehicle.update({ where: { id: v1.id }, data: { assignedDriverId: driver.id } });

  // Client + route
  const client = await prisma.client.create({ data: { companyId: cid, name: `${company.name} — Demo Client`, phone: '0733000000', createdById: actorId } }).catch(async () => (await prisma.client.findFirst({ where: { companyId: cid } })));
  const route = await prisma.route.create({ data: { companyId: cid, name: 'Dar es Salaam → Mwanza', origin: 'Dar es Salaam', destination: 'Mwanza', distanceKm: 1140, fuelStandardKmPerL: 2.8, mileageRate: 250, allowanceRate: 50000, currency: 'TZS', createdById: actorId } }).catch(async () => (await prisma.route.findFirst({ where: { companyId: cid } })));

  // Safety checklist template (a couple of critical items)
  const tmplExisting = await prisma.safetyChecklistTemplate.findFirst({ where: { companyId: cid } });
  if (!tmplExisting) {
    await prisma.safetyChecklistTemplate.create({ data: { companyId: cid, name: 'Standard pre-trip', createdById: actorId, items: { create: [
      { label: 'Brakes', critical: true, sortOrder: 1 }, { label: 'Tyres', critical: true, sortOrder: 2 },
      { label: 'Fire extinguisher', critical: true, sortOrder: 3 }, { label: 'Lights', critical: false, sortOrder: 4 },
      { label: 'Insurance valid', critical: true, sortOrder: 5 },
    ] } } });
  }

  // A couple of trips in different states
  const mkNumber = async () => { const y = new Date().getFullYear(); const last = await prisma.trip.findFirst({ where: { number: { startsWith: `TRIP-${y}-` } }, orderBy: { number: 'desc' } }); const n = last ? (parseInt(last.number.split('-').pop(), 10) || 0) + 1 : 1; return `TRIP-${y}-${String(n).padStart(6, '0')}`; };
  const active = await prisma.trip.create({ data: { number: await mkNumber(), companyId: cid, clientId: client?.id || null, routeId: route?.id || null, origin: 'Dar es Salaam', destination: 'Mwanza', vehicleId: v1.id, trailerId: tr1.id, driverId: driver.id, cargoDescription: 'General cargo', cargoWeight: 28000, priority: 'NORMAL', status: 'IN_TRANSIT', safetyCleared: true, currency: 'TZS', createdById: actorId, updatedById: actorId } });
  await prisma.tripStatusHistory.create({ data: { tripId: active.id, toStatus: 'IN_TRANSIT', changedById: actorId } });
  const completed = await prisma.trip.create({ data: { number: await mkNumber(), companyId: cid, clientId: client?.id || null, routeId: route?.id || null, origin: 'Dar es Salaam', destination: 'Arusha', vehicleId: v2.id, driverId: driver.id, cargoDescription: 'Palletised goods', status: 'COMPLETED', safetyCleared: true, currency: 'TZS', createdById: actorId, updatedById: actorId } });
  await prisma.tripStatusHistory.create({ data: { tripId: completed.id, toStatus: 'COMPLETED', changedById: actorId } });

  // A road-patrol inspection + a public emergency report
  const vqr = await prisma.qRCodeRecord.findFirst({ where: { vehicleId: v1.id } });
  await prisma.roadPatrolInspection.create({ data: { companyId: cid, qrToken: vqr?.token, vehicleId: v1.id, driverId: driver.id, officerName: 'Patrol Officer', checkpoint: 'Chalinze', outcome: 'CLEAR', roadworthy: true, documentsVerified: true } });
  const y = new Date().getFullYear();
  const lastEmg = await prisma.emergencyReport.findFirst({ where: { reference: { startsWith: `EMG-${y}-` } }, orderBy: { reference: 'desc' } });
  const emgN = lastEmg ? (parseInt(lastEmg.reference.split('-').pop(), 10) || 0) + 1 : 1;
  await prisma.emergencyReport.create({ data: { reference: `EMG-${y}-${String(emgN).padStart(6, '0')}`, companyId: cid, qrToken: vqr?.token, vehicleId: v1.id, category: 'BREAKDOWN', description: 'Reported minor breakdown near checkpoint (demo).', status: 'NEW' } });

  console.log(`  vehicles/trailers/driver/trips + QR + safety template seeded`);
}

async function main() {
  console.log('Seeding Fleet & Transport Operations demo data...');
  const superAdmin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } });
  if (!superAdmin) { console.error('No SUPER_ADMIN found — run the base seed first.'); return; }

  const companies = await prisma.company.findMany({ take: 2, orderBy: { createdAt: 'asc' } });
  if (companies.length < 2) { console.error('Need at least two companies — run the base seed first.'); return; }
  const [coA, coB] = companies;

  // Demo fleet users (company-scoped grants → cannot see the other company)
  const tmA = await ensureUser('transportmgr@ioms.local', 'Tabu', 'Manager', 'TRANSPORT_MANAGER', coA.id, 'Transport Manager');
  const coordA = await ensureUser('coordinator@ioms.local', 'Coco', 'Coordinator', 'TRANSPORT_COORDINATOR', coA.id, 'Transport Coordinator');
  const driverA = await ensureUser('driver1@ioms.local', 'Dan', 'Driver', 'DRIVER', coA.id, 'Driver');
  const patrol = await ensureUser('roadpatrol@ioms.local', 'Ruth', 'Patrol', 'EMPLOYEE', coA.id, 'Road Patrol Officer');
  const tmB = await ensureUser('transportmgr.b@ioms.local', 'Baraka', 'Manager', 'TRANSPORT_MANAGER', coB.id, 'Transport Manager');

  console.log('\nGranting fleet role bundles:');
  await grantBundle(tmA, 'TRANSPORT_MANAGER', coA.id, superAdmin.id);
  await grantBundle(coordA, 'TRANSPORT_COORDINATOR', coA.id, superAdmin.id);
  await grantBundle(driverA, 'DRIVER', coA.id, superAdmin.id);
  await grantBundle(patrol, 'ROAD_PATROL', coA.id, superAdmin.id); // ✅ FIXED: Use coA.id instead of null
  await grantBundle(tmB, 'TRANSPORT_MANAGER', coB.id, superAdmin.id);

  await seedCompanyFleet(coA, superAdmin.id);
  await seedCompanyFleet(coB, superAdmin.id);

  console.log('\nFleet demo seed complete. Demo users use password Password123!');
  console.log('Tenant isolation: transportmgr@ (Company A) and transportmgr.b@ (Company B) each see only their own fleet.');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());