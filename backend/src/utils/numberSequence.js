import prisma from '../config/prisma.js';

/**
 * Reserve the next value of a named counter with one atomic UPDATE … RETURNING,
 * so two requests can never receive the same number (count()+1 and max+1
 * both hand out duplicates under concurrency).
 *
 * Counters live in "SheqReportNumberSequence" (prefix, year) — despite the
 * name it is a generic keyed counter. `key` must not collide with another
 * sequence's key. Use year 0 for counters that never reset.
 *
 * The first reservation for a key/year seeds from `seed()` — the highest
 * number already in use — so existing data keeps counting upward. Two
 * simultaneous first reservations are safe: the loser of the INSERT race
 * falls into ON CONFLICT and increments the winner's row.
 */
export async function reserveSequenceValue({ key, year = 0, seed = async () => 0, db = prisma }) {
  if (!/^[A-Za-z0-9_:-]{1,120}$/.test(key)) throw new Error('Invalid sequence key');
  let rows = await db.$queryRaw`
    UPDATE "SheqReportNumberSequence"
    SET "nextValue" = "nextValue" + 1
    WHERE "prefix" = ${key} AND "year" = ${year}
    RETURNING "nextValue"
  `;
  if (!rows.length) {
    const start = Number(await seed()) || 0;
    if (!Number.isSafeInteger(start) || start < 0) throw new Error(`Invalid seed for ${key} sequence`);
    rows = await db.$queryRaw`
      INSERT INTO "SheqReportNumberSequence" ("prefix", "year", "nextValue")
      VALUES (${key}, ${year}, ${BigInt(start + 1)})
      ON CONFLICT ("prefix", "year") DO UPDATE
        SET "nextValue" = "SheqReportNumberSequence"."nextValue" + 1
      RETURNING "nextValue"
    `;
  }
  const n = Number(rows[0]?.nextValue);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Could not reserve a ${key} number`);
  return n;
}

/** Highest numeric suffix after `numberPrefix` among existing values of model.field. */
export async function maxNumericSuffix(model, field, numberPrefix, { where = {}, db = prisma } = {}) {
  const existing = await db[model].findMany({
    where: { ...where, [field]: { startsWith: numberPrefix } },
    select: { [field]: true },
  });
  let max = 0;
  for (const row of existing) {
    const tail = String(row[field]).slice(numberPrefix.length);
    if (!/^\d+$/.test(tail)) continue;
    const value = Number(tail);
    if (Number.isSafeInteger(value)) max = Math.max(max, value);
  }
  return max;
}

/** Next asset handover document number, e.g. HND-00042. */
export async function nextHandoverNo(db = prisma) {
  const n = await reserveSequenceValue({ key: 'HANDOVER_DOC', db, seed: () => maxNumericSuffix('handover', 'documentNo', 'HND-', { db }) });
  return `HND-${String(n).padStart(5, '0')}`;
}

export default { reserveSequenceValue, maxNumericSuffix, nextHandoverNo };
