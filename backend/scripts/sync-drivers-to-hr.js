#!/usr/bin/env node
/**
 * One-time script: push all unlinked Fleet drivers to the HR enrollment queue.
 * Run from backend directory: node scripts/sync-drivers-to-hr.js
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const HR_API_URL = (process.env.FLEET_HR_API_URL || '').replace(/\/$/, '');
const HR_SERVICE_KEY = process.env.FLEET_HR_SERVICE_KEY || '';

if (!HR_API_URL || !HR_SERVICE_KEY) {
  console.error('Missing FLEET_HR_API_URL or FLEET_HR_SERVICE_KEY in .env');
  process.exit(1);
}

console.log(`HR API: ${HR_API_URL}`);
console.log(`Service key: ${HR_SERVICE_KEY.slice(0, 6)}...`);

async function pushDriver(driver, companyId) {
  const vehicle = driver.assignedVehicleId
    ? await prisma.vehicle.findUnique({
        where: { id: driver.assignedVehicleId },
        select: { registrationNumber: true, make: true, model: true },
      }).catch(() => null)
    : null;

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true },
  }).catch(() => null);

  const payload = {
    fleet_driver_id: driver.id,
    company_id: companyId,
    company_name: company?.name || '',
    full_name: driver.externalName || driver.licenceName || driver.operationalName || 'Unknown Driver',
    phone: driver.externalPhone || driver.operationalPhone || '',
    licence_number: driver.licenceNumber || '',
    licence_class: driver.licenceClass || '',
    licence_expiry: driver.licenceExpiry ? driver.licenceExpiry.toISOString().slice(0, 10) : null,
    passport_number: driver.passportNumber || '',
    passport_expiry: driver.passportExpiry ? driver.passportExpiry.toISOString().slice(0, 10) : null,
    vehicle_registration: vehicle?.registrationNumber || '',
    auto_enroll: true,
  };

  const url = `${HR_API_URL}/fleet-integration/enrollment-queue/notify/`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Fleet-Service-Key': HR_SERVICE_KEY,
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 429) {
    // Rate limited — wait 2 seconds and retry once
    await new Promise(r => setTimeout(r, 2000));
    const retry = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Fleet-Service-Key': HR_SERVICE_KEY },
      body: JSON.stringify(payload),
    });
    if (!retry.ok) {
      const text = await retry.text().catch(() => '');
      throw new Error(`HTTP ${retry.status}: ${text.slice(0, 200)}`);
    }
    return retry.json();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

async function main() {
  const drivers = await prisma.driverProfile.findMany({
    where: { deletedAt: null, hrEmployeeCode: null, isActive: true },
    select: {
      id: true, companyId: true, operationalName: true, externalName: true,
      licenceName: true, externalPhone: true, operationalPhone: true,
      licenceNumber: true, licenceClass: true, licenceExpiry: true,
      passportNumber: true, passportExpiry: true, assignedVehicleId: true,
    },
  });

  console.log(`\nFound ${drivers.length} unlinked drivers to sync.\n`);

  let pushed = 0, skipped = 0;
  const errors = [];
  const delay = (ms) => new Promise(r => setTimeout(r, ms));

  for (let i = 0; i < drivers.length; i++) {
    const driver = drivers[i];
    try {
      await pushDriver(driver, driver.companyId);
      pushed++;
    } catch (err) {
      skipped++;
      errors.push({ name: driver.externalName || driver.operationalName, error: err.message });
    }
    if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${drivers.length} pushed...`);
    await delay(1100); // 1 req per 1.1s = ~54/min, under the 60/min throttle
  }

  console.log(`\nDone! pushed=${pushed} skipped=${skipped}`);
  if (errors.length > 0) {
    console.log('\nFirst errors:');
    errors.slice(0, 10).forEach(e => console.log(`  ${e.name}: ${e.error}`));
  }

  await prisma.$disconnect();
}

main().catch(err => {
  console.error(err);
  prisma.$disconnect();
  process.exit(1);
});
