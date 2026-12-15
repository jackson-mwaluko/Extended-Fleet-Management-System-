import { Prisma } from '@prisma/client';
import prisma from '../config/prisma.js';
import logger from '../config/logger.js';

/*
 * One run per scheduled tick, across every server that shares the database.
 *
 * Each backend instance (production, a second container, a developer's
 * machine pointed at the same database) registers the same cron jobs. Without
 * a claim they all fire on the same minute and every reminder, sweep and
 * escalation runs once per instance: duplicate notifications and two writers
 * racing over the same rows.
 *
 * Jobs on the same schedule share one statement. Each job keeps its own row,
 * and only the instance that advanced its row receives that job back.
 */

const keyFor = (name) => `job.tick.${name}`;

/** The scheduled minute this run belongs to, as a sortable ISO string. */
export function tickOf(date = new Date()) {
  const d = new Date(date);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

/** Return the jobs owned by this instance for the tick. */
export async function claimTicks(names, tick = tickOf()) {
  const keys = new Map(names.map((name) => [keyFor(name), name]));
  if (!keys.size) return new Set();
  try {
    const rows = await prisma.$queryRaw`
      INSERT INTO "Setting" ("key", "value", "updatedAt")
      SELECT job_key, ${tick}, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      FROM unnest(ARRAY[${Prisma.join([...keys.keys()])}]::text[]) AS jobs(job_key)
      ORDER BY job_key
      ON CONFLICT ("key") DO UPDATE
      SET "value" = EXCLUDED."value", "updatedAt" = EXCLUDED."updatedAt"
      WHERE "Setting"."value" < EXCLUDED."value"
      RETURNING "key"
    `;
    return new Set(rows.map(({ key }) => keys.get(key)));
  } catch (error) {
    // Preserve the fail-open behavior. Jobs still apply their own row guards.
    logger.warn({ jobs: names, err: error?.message }, 'Job claim failed; running anyway');
    return new Set(names);
  }
}
