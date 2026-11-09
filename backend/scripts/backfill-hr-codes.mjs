/**
 * Backfill hrEmployeeCode on Fleet DriverProfiles from a JSON mapping file.
 *
 * Usage:
 *   1. python scripts/export-hr-codes.py > scripts/hr-codes.json
 *   2. node scripts/backfill-hr-codes.mjs
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const mapPath = path.resolve(process.cwd(), 'scripts', 'hr-codes.json');

let mapping;
try {
  mapping = JSON.parse(readFileSync(mapPath, 'utf8').replace(/^﻿/, ''));
} catch {
  console.error(`Cannot read ${mapPath}. Run: python scripts/export-hr-codes.py > scripts/hr-codes.json`);
  process.exit(1);
}

console.log(`Loaded ${mapping.length} HR enrollment records.`);

const prisma = new PrismaClient();
let updated = 0, skipped = 0, errors = 0;

for (const { fleet_driver_id, employee_id } of mapping) {
  try {
    const existing = await prisma.driverProfile.findUnique({
      where: { id: fleet_driver_id },
      select: { id: true, hrEmployeeCode: true },
    });
    if (!existing) { skipped++; continue; }
    if (existing.hrEmployeeCode === employee_id) { skipped++; continue; }
    await prisma.driverProfile.update({
      where: { id: fleet_driver_id },
      data: { hrEmployeeCode: employee_id },
    });
    updated++;
  } catch (err) {
    errors++;
    console.error(`  Error for ${fleet_driver_id}: ${err.message}`);
  }
}

console.log(`Done. updated=${updated} skipped=${skipped} errors=${errors}`);
await prisma.$disconnect();
