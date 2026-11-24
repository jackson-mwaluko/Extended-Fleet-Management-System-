/*
 * Rewrite the driver names already in the database in Title Case, tidied:
 * "IDDI RASHID  MAHONDI." -> "Iddi Rashid Mahondi".
 *
 * New writes are formatted by the Prisma middleware (src/services/
 * nameFormat.middleware.js); this brings older records in line. Covered:
 * DriverProfile externalName / licenceName / operationalName, and every
 * model's driverName field (bookings and the like), read from the schema.
 *
 * DRY RUN BY DEFAULT.
 *
 *   node scripts/format-driver-names.mjs            # report only
 *   node scripts/format-driver-names.mjs --commit   # write the changes
 */
import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { formatPersonName, isDriverNameField } from '../src/utils/personName.js';

const commit = process.argv.includes('--commit');
const prisma = new PrismaClient();
const lowerFirst = (name) => name[0].toLowerCase() + name.slice(1);

async function main() {
  let total = 0;
  for (const model of Prisma.dmmf.datamodel.models) {
    const fields = model.fields.filter((f) => f.kind === 'scalar' && f.type === 'String' && !f.isList && isDriverNameField(model.name, f.name)).map((f) => f.name);
    const idField = model.fields.find((f) => f.isId)?.name;
    if (!fields.length || !idField) continue;
    const delegate = prisma[lowerFirst(model.name)];
    const rows = await delegate.findMany({
      where: { OR: fields.map((f) => ({ [f]: { not: null } })) },
      select: Object.fromEntries([idField, ...fields].map((f) => [f, true])),
    });
    let changed = 0;
    for (const row of rows) {
      const data = {};
      for (const f of fields) {
        if (typeof row[f] !== 'string') continue;
        const next = formatPersonName(row[f]);
        if (next !== row[f]) data[f] = next;
      }
      if (!Object.keys(data).length) continue;
      changed += 1;
      if (changed <= 5) console.log(`  ${model.name} ${row[idField]}: ${Object.entries(data).map(([f, v]) => `${f} "${row[f]}" -> "${v}"`).join(', ')}`);
      if (commit) await delegate.update({ where: { [idField]: row[idField] }, data });
    }
    if (changed) console.log(`${model.name}: ${changed} record(s) ${commit ? 'updated' : 'would change'} (${fields.join(', ')})`);
    total += changed;
  }
  console.log(`\n${total} record(s) ${commit ? 'updated' : 'would change'}.${commit ? '' : ' Run again with --commit to write them.'}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
