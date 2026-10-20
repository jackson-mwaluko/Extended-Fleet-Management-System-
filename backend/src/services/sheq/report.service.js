import prisma from '../../config/prisma.js';

// Report numbers are reserved atomically per prefix and year. The database
// counter prevents concurrent web requests/imports from receiving the same ID.
export async function nextReportNumber(prefix = 'SR') {
  if (!/^[A-Z0-9]+$/.test(prefix)) throw new Error('Invalid report number prefix');
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-%`;
  const pattern = `^${prefix}-${year}-[0-9]+$`;
  let rows = await prisma.$queryRaw`
    UPDATE "SheqReportNumberSequence"
    SET "nextValue" = "nextValue" + 1
    WHERE "prefix" = ${prefix} AND "year" = ${year}
    RETURNING "nextValue"
  `;
  if (!rows.length) rows = await prisma.$queryRaw`
    INSERT INTO "SheqReportNumberSequence" ("prefix", "year", "nextValue")
    VALUES (
      ${prefix}, ${year},
      COALESCE((
        SELECT MAX(regexp_replace("reportNumber", '^.*-', '')::BIGINT) + 1
        FROM "ServiceReport"
        WHERE "reportNumber" LIKE ${like} AND "reportNumber" ~ ${pattern}
      ), 1)
    )
    ON CONFLICT ("prefix", "year") DO UPDATE
      SET "nextValue" = "SheqReportNumberSequence"."nextValue" + 1
    RETURNING "nextValue"
  `;
  const n = Number(rows[0]?.nextValue);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Could not reserve a report number');
  return `${prefix}-${year}-${String(n).padStart(6, '0')}`;
}

// SLA windows (minutes) by severity → ack / resolve targets. Configurable later.
const SLA = {
  CRITICAL: { ack: 5, resolve: 24 * 60 },
  SERIOUS: { ack: 30, resolve: 48 * 60 },
  MODERATE: { ack: 120, resolve: 5 * 24 * 60 },
  MINOR: { ack: 240, resolve: 7 * 24 * 60 },
};
export function slaTargets(severity, from = new Date()) {
  const s = SLA[severity] || SLA.MINOR;
  return { slaAckBy: new Date(from.getTime() + s.ack * 60000), slaResolveBy: new Date(from.getTime() + s.resolve * 60000) };
}

// Allowed status transitions (workflow-configurable; kept minimal + safe).
const NEXT = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['ACKNOWLEDGED', 'ASSIGNED', 'REJECTED', 'TRANSFERRED', 'CANCELLED'],
  ACKNOWLEDGED: ['ASSIGNED', 'IN_PROGRESS', 'TRANSFERRED'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'UNDER_INVESTIGATION'],
  IN_PROGRESS: ['WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  WAITING_REPORTER: ['IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
  WAITING_EXTERNAL: ['IN_PROGRESS', 'RESOLVED'],
  CONTAINED: ['UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'RESOLVED'],
  UNDER_INVESTIGATION: ['CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  CORRECTIVE_ACTION_REQUIRED: ['PENDING_VERIFICATION', 'RESOLVED'],
  PENDING_VERIFICATION: ['RESOLVED', 'CORRECTIVE_ACTION_REQUIRED'],
  RESOLVED: ['CLOSED', 'REOPENED'],
  CLOSED: ['REOPENED'],
  REOPENED: ['ASSIGNED', 'IN_PROGRESS'],
  REJECTED: ['REOPENED'],
  TRANSFERRED: [],
  CANCELLED: [],
};
export function canTransition(from, to) {
  return (NEXT[from] || []).includes(to);
}

export default { nextReportNumber, slaTargets, canTransition };
