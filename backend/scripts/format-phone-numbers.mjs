/*
 * Rewrite the phone numbers already in the database as +255 XXX XXX XXX.
 *
 * New writes are formatted by the Prisma middleware (src/services/
 * phoneFormat.middleware.js). This brings the records saved before it in
 * line: 0712345678, 255712345678 and +255712345678 all become
 * "+255 712 345 678". A number that is not Tanzanian, or not a phone number
 * at all, is left exactly as it is.
 *
 * Every model with a text field named phone / ...Phone / telephone / mobile
 * is covered, read from the Prisma schema rather than listed by hand.
 *
 * DRY RUN BY DEFAULT.
 *
 *   node scripts/format-phone-numbers.mjs            # report only
 *   node scripts/format-phone-numbers.mjs --commit   # write the changes
 */
import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { formatPhone, isPhoneField } from '../src/utils/phone.js';

const commit = process.argv.includes('--commit');
const prisma = new PrismaClient();

const lowerFirst = (name) => name[0].toLowerCase() + name.slice(1);

async function main() {
  let total = 0;
  for (const model of Prisma.dmmf.datamodel.models) {
    const fields = model.fields.filter((f) => f.kind === 'scalar' && f.type === 'String' && !f.isList && isPhoneField(f.name)).map((f) => f.name);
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
        const next = formatPhone(row[f]);
        if (next !== row[f]) data[f] = next;
      }
      if (!Object.keys(data).length) continue;
      changed += 1;
      if (changed <= 3) console.log(`  ${model.name} ${row[idField]}: ${Object.entries(data).map(([f, v]) => `${f} "${row[f]}" -> "${v}"`).join(', ')}`);
      if (commit) {
        try {
          await delegate.update({ where: { [idField]: row[idField] }, data });
        } catch (e) {
          // A unique phone that already exists in the new format: leave this one for a person.
          console.warn(`  ! ${model.name} ${row[idField]} not changed: ${e.message.split('\n').pop()}`);
          changed -= 1;
        }
      }
    }
    if (changed) console.log(`${model.name}: ${changed} record(s) ${commit ? 'updated' : 'would change'} (${fields.join(', ')})`);
    total += changed;
  }
  console.log(`\n${total} record(s) ${commit ? 'updated' : 'would change'}.${commit ? '' : ' Run again with --commit to write them.'}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
