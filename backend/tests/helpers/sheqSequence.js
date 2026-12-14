import { vi } from 'vitest';

/**
 * A stand-in for the "SheqReportNumberSequence" table that nextSheqNumber reserves
 * numbers from (services/sheq/report.service.js): the UPDATE finds no row the first
 * time in a year, then the INSERT seeds it from the highest number already used.
 * Use a fresh one per test: prisma.$queryRaw = sequenceRaw().
 */
export function sequenceRaw() {
  const seq = new Map();
  return vi.fn(async (strings, ...values) => {
    const sql = strings.join('?');
    const key = `${values[0]}:${values[1]}`;
    if (sql.includes('UPDATE "SheqReportNumberSequence"')) {
      if (!seq.has(key)) return [];
      seq.set(key, seq.get(key) + 1);
      return [{ nextValue: BigInt(seq.get(key)) }];
    }
    if (sql.includes('INSERT INTO "SheqReportNumberSequence"')) {
      seq.set(key, seq.has(key) ? seq.get(key) + 1 : Number(values[2]));
      return [{ nextValue: BigInt(seq.get(key)) }];
    }
    return [];
  });
}

export const thisYear = () => new Date().getFullYear();
