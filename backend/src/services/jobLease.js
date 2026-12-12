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
 * The claim is one conditional write on a Setting row: "set the last tick to
 * this minute, if it is still older". Postgres applies it to the row
 * atomically, so exactly one instance sees count === 1 and runs the job; the
 * rest skip. Setting writes do not mark dashboards stale (cacheWatch.js).
 */

const keyFor = (name) => `job.tick.${name}`;

/** The scheduled minute this run belongs to, as a sortable ISO string. */
export function tickOf(date = new Date()) {
  const d = new Date(date);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

/**
 * True when this instance owns `tick` of job `name` and should run it.
 * A database error fails open (returns true): the jobs keep their own
 * per-row guards, and a silent stop would be worse than a rare double run.
 */
export async function claimTick(name, tick = tickOf()) {
  const key = keyFor(name);
  try {
    const moved = await prisma.setting.updateMany({ where: { key, value: { lt: tick } }, data: { value: tick } });
    if (moved.count === 1) return true;
    const existing = await prisma.setting.findUnique({ where: { key }, select: { key: true } });
    if (existing) return false; // another instance already has this tick
    try {
      await prisma.setting.create({ data: { key, value: tick } });
      return true;
    } catch (error) {
      if (error?.code === 'P2002') return false; // created by another instance just now
      throw error;
    }
  } catch (error) {
    logger.warn({ job: name, err: error?.message }, 'Job claim failed; running anyway');
    return true;
  }
}

export default { claimTick, tickOf };
