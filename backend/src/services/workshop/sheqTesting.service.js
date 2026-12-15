import prisma from '../../config/prisma.js';
import { Prisma } from '@prisma/client';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { sheqDecisionCheck, AWAITING_SHEQ_STATUSES } from './job.service.js';
import { completionCheck, jobCardSettings } from './jobCard.service.js';
import { releaseVehicleFromCaseHold, reapplyVehicleHoldStatus, activeHoldsFor } from '../sheq/dispatchHold.service.js';
import { decideOperationalApproval, notifyOperationalApprovers, operationalLevels, startOperationalApproval } from '../approvals/operational.service.js';

// After Workshop completes a job the truck goes to SHEQ for testing. SHEQ
// either releases it to Fleet (job closed) or sends the same job card back to
// Workshop with the reason. Workshop never releases a truck itself.

export const SHEQ_DECISION_ROLES = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'];

const jobLink = (job) => `/workshop/issues?job=${job.id}`;

async function usersInRoles(companyId, roles) {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: roles }, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] },
    select: { id: true },
  }).catch(() => []);
}

async function tell(userIds, payload) {
  await Promise.all([...new Set(userIds.filter(Boolean))].map((userId) => notify({ userId, ...payload }).catch(() => {})));
}

async function noteOnCase(job, body, authorId) {
  if (!job.sourceReportId) return;
  await prisma.serviceReportComment.create({ data: { reportId: job.sourceReportId, authorId: authorId || null, body, isInternal: true } }).catch(() => {});
}

async function vehicleLabel(job) {
  const v = await prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { registrationNumber: true } }).catch(() => null);
  return v?.registrationNumber || 'truck';
}

export async function prepareSheqRelease(tx, companyId, actor) {
  const levels = await operationalLevels(tx, companyId, 'workshopRelease');
  return { sentToSheqAt: new Date(), completedById: actor.id, testPassed: false, releaseApproval: startOperationalApproval(levels, 'workshopRelease') ?? Prisma.DbNull };
}

const tellReleaseLevel = (job) => notifyOperationalApprovers(job.releaseApproval, job.companyId, job.completedById, {
  title: `Workshop release ${job.jobNumber} awaiting approval`, link: '/sheq/workshop-releases', type: 'SHEQ',
}).catch(() => null);

/** Workshop marked the job Completed: notify the first SHEQ reviewer. */
export async function sendJobToSheq(job, actor) {
  const reg = await vehicleLabel(job);
  if (job.releaseApproval) await tellReleaseLevel(job);
  else await tell((await usersInRoles(job.companyId, ['SHEQ_MANAGER', 'SHEQ_OFFICER'])).map((u) => u.id), {
    type: 'SHEQ', severity: 'ACTION_REQUIRED', link: '/sheq/workshop-releases',
    title: `Test & release ${reg} · ${job.jobNumber}`,
    message: `Workshop completed ${job.jobNumber}${job.reworkCount ? ` (rework ${job.reworkCount})` : ''}. Test the truck, then release it to Fleet or send it back to Workshop.`,
  });
  await noteOnCase(job, `Workshop completed ${job.jobNumber} — truck ${reg} is waiting for SHEQ testing.`, actor?.id);
  return job;
}

/** Vehicle status once a job is released: inspection and other open jobs still own the truck. */
async function nextVehicleStatus(job, db = prisma) {
  const [pendingInspection, otherOpenJobs] = await Promise.all([
    db.postTripInspection.count({ where: { vehicleId: job.vehicleId, status: { in: ['PENDING', 'SUBMITTED', 'REVIEWING', 'REPAIR_REQUIRED'] } } }),
    db.workshopJob.count({ where: { vehicleId: job.vehicleId, id: { not: job.id }, status: { not: 'RELEASED' } } }),
  ]);
  return pendingInspection ? 'INSPECTION_PENDING' : otherOpenJobs ? 'UNDER_MAINTENANCE' : 'AVAILABLE';
}

/**
 * Lock the job card, confirm it is still waiting for SHEQ, then apply the
 * decision. Two SHEQ users deciding at once: the second one gets a 409
 * before any hold, link or truck side effect runs twice.
 */
async function claimSheqDecision(job, change) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${job.id} FOR UPDATE`;
    const current = await tx.workshopJob.findUnique({ where: { id: job.id } });
    if (!current || !AWAITING_SHEQ_STATUSES.includes(current.status)) {
      throw ApiError.conflict('Another SHEQ user has just decided this job card. Refresh to see the result.');
    }
    return tx.workshopJob.update({ where: { id: job.id }, data: change(current) });
  });
}

/**
 * SHEQ decision after testing.
 *  RELEASE   → job RELEASED, truck back to Fleet, optional lift of the source case's truck hold.
 *  SEND_BACK → same job card back to UNDER_REPAIR with the reason, rework count +1.
 */
export async function sheqDecideJob(jobId, { decision, comment, releaseCaseHold = true }, actor) {
  if (!SHEQ_DECISION_ROLES.includes(actor?.role)) throw ApiError.forbidden('Only SHEQ can test and release a repaired truck');
  const job = await prisma.workshopJob.findUnique({ where: { id: jobId } });
  if (!job) throw ApiError.notFound('Job card not found');
  const d = String(decision || '').toUpperCase();
  const check = sheqDecisionCheck(job, d, comment);
  if (!check.ok) {
    throw ApiError.badRequest({
      'not-awaiting-sheq': 'Workshop must complete the job before SHEQ can test and release it',
      'bad-decision': 'Choose release or send back',
      'reason-required': 'Say what SHEQ found so Workshop knows what to repair',
    }[check.reason]);
  }
  if (d === 'RELEASE' && job.sheqReturnedAt) {
    const inspection = completionCheck(job, await jobCardSettings(job.companyId));
    if (!inspection.ok) throw ApiError.badRequest(inspection.reason);
  }
  const note = String(comment || '').trim();
  const reg = await vehicleLabel(job);
  const workshopUsers = (await usersInRoles(job.companyId, ['DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER'])).map((u) => u.id);
  if (job.assignedToId) workshopUsers.push(job.assignedToId);

  if (d === 'SEND_BACK') {
    const updated = await claimSheqDecision(job, () => ({
      status: 'UNDER_REPAIR', testPassed: false, reworkCount: { increment: 1 },
      sheqReturnReason: note, sheqReturnedAt: new Date(), sheqReturnedById: actor.id,
    }));
    await prisma.workshopJobStatusHistory.create({ data: {
      jobId: job.id, fromStatus: job.status, toStatus: 'UNDER_REPAIR', byUserId: actor.id, reason: `Sent back by SHEQ: ${note}`,
    } }).catch(() => {});
    await tell(workshopUsers, {
      type: 'FLEET', severity: 'ACTION_REQUIRED', link: jobLink(job),
      title: `Sent back by SHEQ · ${job.jobNumber}`, message: `${reg} failed SHEQ testing: ${note.slice(0, 200)}`,
    });
    await noteOnCase(job, `SHEQ sent ${job.jobNumber} back to Workshop: ${note}`, actor.id);
    return updated;
  }

  const updated = await claimSheqDecision(job, (current) => {
    const approval = decideOperationalApproval(current.releaseApproval, actor, current.completedById, { note });
    if (!approval.final) return { releaseApproval: approval.progress };
    return {
      status: 'RELEASED', testPassed: true, sheqReleasedById: actor.id, sheqReleasedAt: new Date(),
      releasedById: actor.id, releasedAt: new Date(), releaseNotes: note || current.releaseNotes || null,
      ...(approval.progress && { releaseApproval: approval.progress }),
    };
  });
  if (updated.status !== 'RELEASED') {
    await tellReleaseLevel(updated);
    return updated;
  }
  await prisma.workshopJobStatusHistory.create({ data: {
    jobId: job.id, fromStatus: job.status, toStatus: 'RELEASED', byUserId: actor.id,
    reason: `SHEQ tested and released to Fleet${note ? `: ${note}` : ''}`,
  } }).catch(() => {});
  await prisma.operationalHold.updateMany({ where: { sourceModule: 'WORKSHOP', sourceId: job.id, status: 'ACTIVE' }, data: { status: 'RELEASED', closedById: actor.id, closedAt: new Date(), closureNote: note || 'SHEQ released after testing' } }).catch(() => {});
  await prisma.workshopLink.updateMany({ where: { jobCardRef: job.jobNumber }, data: { status: 'CLOSED' } }).catch(() => {});
  if (job.sourceReportId && releaseCaseHold) {
    await releaseVehicleFromCaseHold(job.sourceReportId, { reason: `${job.jobNumber} passed SHEQ testing`, actorId: actor.id }).catch(() => null);
  }
  if (job.source === 'POST_TRIP_CHECKLIST' && job.sourceRef) {
    await prisma.postTripInspection.updateMany({ where: { id: job.sourceRef, status: 'REPAIR_REQUIRED' }, data: {
      status: 'CLEARED', reviewedById: actor.id, reviewedAt: new Date(),
      reviewNotes: note || `Passed SHEQ test after Workshop completed ${job.jobNumber}.`,
    } }).catch(() => {});
  }
  // Lock the truck before counting what still owns it, so a job opened or
  // released at the same moment can't leave a stale status behind.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${job.vehicleId} FOR UPDATE`;
    await tx.vehicle.update({ where: { id: job.vehicleId }, data: { status: await nextVehicleStatus(job, tx) } });
  }).catch(() => {});
  // Another open SHEQ case may still hold the truck: keep that visible.
  await reapplyVehicleHoldStatus(job.vehicleId);
  const stillHeld = await activeHoldsFor({ vehicleId: job.vehicleId });

  const fleet = (await usersInRoles(job.companyId, ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'])).map((u) => u.id);
  await tell([...fleet, ...workshopUsers], {
    type: 'FLEET', severity: 'INFO', link: `/fleet/vehicles/${job.vehicleId}`,
    title: `${reg} released to Fleet · ${job.jobNumber}`,
    message: (stillHeld.length
      ? `${job.jobNumber} passed SHEQ testing, but ${stillHeld[0].reportNumber} still holds the truck.`
      : `${job.jobNumber} passed SHEQ testing. The truck can be allocated to trips again.`) + ` In the workshop ${Math.max(0, Math.round((Date.now() - new Date(job.createdAt)) / 864e5 * 10) / 10)} days.`,
  });
  await noteOnCase(job, `SHEQ tested ${reg} and released ${job.jobNumber} to Fleet${note ? `: ${note}` : ''}.`, actor.id);
  // Compliance (re-inspection, certificates) and insurance (final repair cost) follow-ups.
  await import('./integrations.service.js').then((m) => m.onJobReleased({ ...job, ...updated })).catch(() => null);
  return { ...updated, stillHeldBy: stillHeld.map((h) => h.reportNumber) };
}

export default { sendJobToSheq, sheqDecideJob, SHEQ_DECISION_ROLES };
