import prisma from '../../config/prisma.js';

// Report number: SR-YYYY-NNNNNN, sequential per year across the group.
export async function nextReportNumber() {
  const year = new Date().getFullYear();
  const like = `SR-${year}-`;
  const last = await prisma.serviceReport.findFirst({ where: { reportNumber: { startsWith: like } }, orderBy: { reportNumber: 'desc' }, select: { reportNumber: true } });
  const n = last?.reportNumber ? (parseInt(last.reportNumber.split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(6, '0')}`;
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
