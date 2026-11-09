import prisma from '../../config/prisma.js';
import { notify } from '../notification.service.js';

const OPEN_STATUSES = [
  'SUBMITTED', 'ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL',
  'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'REOPENED',
];
const SHEQ_SCOPE = { OR: [{ serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'] } }, { sheqLinked: true }] };

const ACK_REMINDER_MINUTES = { CRITICAL: 1, SERIOUS: 6, MODERATE: 24, MINOR: 48 };
const RESOLVE_REMINDER_MINUTES = { CRITICAL: 60, SERIOUS: 120, MODERATE: 360, MINOR: 720 };

async function claimEvent(report, stage, now, reminder = false) {
  const isAcknowledgement = stage === 'ACKNOWLEDGEMENT';
  const marker = isAcknowledgement
    ? (reminder ? 'slaAckRemindedAt' : 'slaAckEscalatedAt')
    : (reminder ? 'slaResolveRemindedAt' : 'slaResolveEscalatedAt');
  const dueField = isAcknowledgement ? 'slaAckBy' : 'slaResolveBy';
  const expectedStatus = isAcknowledgement ? { status: 'SUBMITTED', acknowledgedAt: null } : { status: { in: OPEN_STATUSES } };
  const dueCondition = reminder ? { gt: now } : { lte: now };
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.serviceReport.updateMany({
      where: { id: report.id, [marker]: null, [dueField]: dueCondition, ...expectedStatus, ...SHEQ_SCOPE },
      data: { [marker]: now, ...(!reminder ? { escalationLevel: { increment: 1 } } : {}) },
    });
    if (claimed.count !== 1) return false;
    const deadline = report[dueField] ? new Date(report[dueField]).toISOString() : 'unknown';
    const body = reminder
      ? `${isAcknowledgement ? 'Acknowledgement' : 'Resolution'} SLA is approaching. Target is ${deadline}.`
      : isAcknowledgement
        ? `Acknowledgement SLA breached at ${now.toISOString()}. Target was ${deadline}; case remains unacknowledged.`
        : `Resolution SLA breached at ${now.toISOString()}. Target was ${deadline}; case remains unresolved.`;
    await tx.sheqCaseResponse.create({
      data: { reportId: report.id, type: 'ESCALATION', audience: 'MANAGEMENT', body, statusAfter: report.status },
    });
    return true;
  });
}

async function notifyEvent(report, stage, reminder = false) {
  const roles = ['SHEQ_OFFICER', 'SHEQ_MANAGER'];
  if (report.severity === 'CRITICAL') roles.push('GENERAL_MANAGER', 'GCEO');
  const [roleUsers, assigned] = await Promise.all([
    prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: roles },
        OR: [{ companyId: report.companyId }, { allCompanies: true }, { role: 'SUPER_ADMIN' }],
      },
      select: { id: true },
    }).catch(() => []),
    report.assignedToId ? prisma.user.findUnique({ where: { id: report.assignedToId }, select: { id: true } }).catch(() => null) : null,
  ]);
  const recipients = [...new Set([...roleUsers.map((user) => user.id), assigned?.id].filter(Boolean))];
  const acknowledgement = stage === 'ACKNOWLEDGEMENT';
  const title = acknowledgement
    ? `SHEQ acknowledgement ${reminder ? 'due soon' : 'overdue'} · ${report.reportNumber}`
    : `SHEQ resolution ${reminder ? 'due soon' : 'overdue'} · ${report.reportNumber}`;
  const message = acknowledgement
    ? reminder ? `The ${report.severity.toLowerCase()} case is approaching its acknowledgement target.` : `The ${report.severity.toLowerCase()} case has passed its acknowledgement target and is still submitted.`
    : reminder ? `The ${report.severity.toLowerCase()} case is approaching its resolution target.` : `The ${report.severity.toLowerCase()} case has passed its resolution target and remains open.`;
  await Promise.all(recipients.map((userId) => notify({
    userId,
    type: 'SHEQ',
    title,
    message,
    link: `/sheq/cases/${report.id}`,
    severity: report.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED',
    requiresAcknowledgement: !reminder,
    email: report.severity === 'CRITICAL' && !reminder,
    groupKey: `sheq:sla:${stage.toLowerCase()}${reminder ? ':reminder' : ''}:${report.id}`,
  }).catch(() => null)));
}

export async function runSheqSlaEscalations(now = new Date()) {
  const [acknowledgementDueSoon, resolutionDueSoon, acknowledgementDue, resolutionDue] = await Promise.all([
    prisma.serviceReport.findMany({
      where: { ...SHEQ_SCOPE, status: 'SUBMITTED', acknowledgedAt: null, slaAckBy: { gt: now, lte: new Date(now.getTime() + 60 * 60000) }, slaAckRemindedAt: null },
      orderBy: { slaAckBy: 'asc' }, take: 500,
    }),
    prisma.serviceReport.findMany({
      where: { ...SHEQ_SCOPE, status: { in: OPEN_STATUSES }, slaResolveBy: { gt: now, lte: new Date(now.getTime() + 12 * 3600000) }, slaResolveRemindedAt: null },
      orderBy: { slaResolveBy: 'asc' }, take: 500,
    }),
    prisma.serviceReport.findMany({
      where: { ...SHEQ_SCOPE, status: 'SUBMITTED', acknowledgedAt: null, slaAckBy: { lte: now }, slaAckEscalatedAt: null },
      orderBy: { slaAckBy: 'asc' }, take: 500,
    }),
    prisma.serviceReport.findMany({
      where: { ...SHEQ_SCOPE, status: { in: OPEN_STATUSES }, slaResolveBy: { lte: now }, slaResolveEscalatedAt: null },
      orderBy: { slaResolveBy: 'asc' }, take: 500,
    }),
  ]);
  let acknowledgementReminded = 0;
  let resolutionReminded = 0;
  let acknowledgementEscalated = 0;
  let resolutionEscalated = 0;
  for (const report of acknowledgementDueSoon) {
    const remainingMinutes = (new Date(report.slaAckBy) - now) / 60000;
    if (remainingMinutes > (ACK_REMINDER_MINUTES[report.severity] || 6)) continue;
    if (await claimEvent(report, 'ACKNOWLEDGEMENT', now, true)) {
      acknowledgementReminded++;
      await notifyEvent(report, 'ACKNOWLEDGEMENT', true);
    }
  }
  for (const report of resolutionDueSoon) {
    const remainingMinutes = (new Date(report.slaResolveBy) - now) / 60000;
    if (remainingMinutes > (RESOLVE_REMINDER_MINUTES[report.severity] || 120)) continue;
    if (await claimEvent(report, 'RESOLUTION', now, true)) {
      resolutionReminded++;
      await notifyEvent(report, 'RESOLUTION', true);
    }
  }
  for (const report of acknowledgementDue) {
    if (await claimEvent(report, 'ACKNOWLEDGEMENT', now)) {
      acknowledgementEscalated++;
      await notifyEvent(report, 'ACKNOWLEDGEMENT');
    }
  }
  for (const report of resolutionDue) {
    if (await claimEvent(report, 'RESOLUTION', now)) {
      resolutionEscalated++;
      await notifyEvent(report, 'RESOLUTION');
    }
  }
  return { acknowledgementReminded, resolutionReminded, acknowledgementEscalated, resolutionEscalated, ranAt: now.toISOString() };
}

export default { runSheqSlaEscalations };
