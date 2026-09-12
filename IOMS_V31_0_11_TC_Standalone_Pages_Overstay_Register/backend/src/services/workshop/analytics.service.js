// Pure Workshop analytics helpers (spec §27–28). Unit-tested.
import { Decimal } from 'decimal.js';

const HOUR = 36e5;

// How long a job has taken (released) or been open so far (open), in hours.
export function jobDurationHours(job, now = new Date()) {
  const start = new Date(job.createdAt).getTime();
  const end = job.releasedAt ? new Date(job.releasedAt).getTime() : now.getTime();
  return Math.max(0, (end - start) / HOUR);
}

export function mean(nums) {
  const xs = nums.filter((n) => typeof n === 'number' && !Number.isNaN(n));
  if (!xs.length) return null;
  return Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
}

// Mean time to repair (hours) across RELEASED jobs only.
export function mttrHours(jobs, now = new Date()) {
  return mean(jobs.filter((j) => j.releasedAt).map((j) => jobDurationHours(j, now)));
}

// Roll up cost + downtime + counts per vehicle.
export function rollupByVehicle(jobs, now = new Date()) {
  const map = {};
  for (const j of jobs) {
    const k = j.vehicleId || 'unknown';
    if (!map[k]) map[k] = { vehicleId: k, jobs: 0, cost: new Decimal(0), downtimeHours: 0 };
    map[k].jobs++;
    map[k].cost = map[k].cost.plus(new Decimal(j.totalCost ?? 0));
    map[k].downtimeHours += jobDurationHours(j, now);
  }
  return Object.values(map).map((v) => ({ vehicleId: v.vehicleId, jobs: v.jobs, cost: v.cost.toNumber(), downtimeDays: Math.round((v.downtimeHours / 24) * 10) / 10 }));
}

export function totalCost(jobs) {
  return jobs.reduce((acc, j) => acc.plus(new Decimal(j.totalCost ?? 0)), new Decimal(0)).toNumber();
}

export default { jobDurationHours, mean, mttrHours, rollupByVehicle, totalCost };
