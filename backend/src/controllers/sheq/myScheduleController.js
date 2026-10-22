import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';

/*
 * GET /sheq/my-schedule — "My SHEQ" for any signed-in user: training I attend
 * or deliver, toolbox talks and meetings I'm invited to, and controlled
 * documents I still have to acknowledge. Read-only; every list is optional.
 */

const DAY = 864e5;

/** Upcoming sessions first (soonest), then undated, then past (newest first). */
export function sortTraining(rows, now = new Date()) {
  const rank = (r) => (r.sessionAt && new Date(r.sessionAt) >= now ? 0 : r.sessionAt ? 2 : 1);
  return [...rows].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    const ta = a.sessionAt ? new Date(a.sessionAt).getTime() : 0;
    const tb = b.sessionAt ? new Date(b.sessionAt).getTime() : 0;
    return rank(a) === 0 ? ta - tb : tb - ta;
  });
}

/** My part in a toolbox talk. */
export function talkRole(talk, { userId, employeeId, driverId }) {
  if ((talk.speakerUserIds || []).includes(userId) || talk.conductedById === userId) return 'SPEAKER';
  const mine = (talk.attendance || []).filter((a) => (employeeId && a.employeeId === employeeId) || (driverId && a.driverId === driverId));
  return mine.some((a) => a.confirmedAt) ? 'ATTENDED' : 'INVITED';
}

/** My part in a meeting. */
export function meetingRole(meeting, userId) {
  if (meeting.chairId === userId) return 'CHAIR';
  if (meeting.secretaryId === userId) return 'SECRETARY';
  return 'ATTENDEE';
}

export const mySchedule = asyncHandler(async (req, res) => {
  const user = req.user;
  const ids = await accessibleCompanyIds(user).catch(() => []);
  const companyWhere = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const employee = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } }).catch(() => null);
  const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null }, select: { id: true } }).catch(() => null) : null;
  const me = { userId: user.id, employeeId: employee?.id || null, driverId: driver?.id || null };
  const now = new Date();
  const since = new Date(now.getTime() - 60 * DAY);

  const personOr = [
    ...(me.employeeId ? [{ employeeId: me.employeeId }] : []),
    ...(me.driverId ? [{ driverId: me.driverId }] : []),
  ];

  const [trainingRows, talks, meetings, documents] = await Promise.all([
    prisma.sheqTrainingRequirement.findMany({
      where: { ...companyWhere, OR: [...personOr, { trainerUserIds: { has: user.id } }] },
      select: {
        id: true, trainingName: true, status: true, sessionAt: true, sessionLocation: true, trainerName: true,
        trainerUserIds: true, completedAt: true, expiryDate: true, required: true, employeeId: true, driverId: true,
      },
      take: 300,
    }).catch(() => []),
    prisma.sheqToolboxTalk.findMany({
      where: {
        ...companyWhere,
        OR: [{ scheduledFor: { gte: since } }, { scheduledFor: null, createdAt: { gte: since } }],
        AND: [{ OR: [
          { speakerUserIds: { has: user.id } },
          { conductedById: user.id },
          ...(personOr.length ? [{ attendance: { some: { OR: personOr } } }] : []),
        ] }],
      },
      include: { attendance: { select: { employeeId: true, driverId: true, confirmedAt: true } } },
      orderBy: { scheduledFor: 'asc' },
      take: 100,
    }).catch(() => []),
    prisma.sheqSafetyMeeting.findMany({
      where: {
        ...companyWhere,
        OR: [{ scheduledFor: { gte: since } }, { scheduledFor: null, createdAt: { gte: since } }],
        AND: [{ OR: [
          { chairId: user.id },
          { secretaryId: user.id },
          { attendees: { some: { OR: [{ userId: user.id }, ...personOr] } } },
        ] }],
      },
      select: { id: true, meetingNumber: true, title: true, type: true, location: true, scheduledFor: true, status: true, chairId: true, secretaryId: true },
      orderBy: { scheduledFor: 'asc' },
      take: 100,
    }).catch(() => []),
    prisma.controlledDocument.findMany({
      where: { ...companyWhere, status: 'ACTIVE', acknowledgementRequired: true },
      select: {
        id: true, documentNumber: true, title: true, category: true, version: true, fileKey: true, effectiveDate: true,
        revisions: {
          where: { status: 'ACTIVE' }, orderBy: { version: 'desc' }, take: 1,
          select: { id: true, version: true, fileKey: true, approvedAt: true, acknowledgements: { where: { userId: user.id }, select: { acknowledgedAt: true } } },
        },
      },
      take: 200,
    }).catch(() => []),
  ]);

  const training = sortTraining(trainingRows.map((r) => {
    const trainee = (me.employeeId && r.employeeId === me.employeeId) || (me.driverId && r.driverId === me.driverId);
    return {
      id: r.id, trainingName: r.trainingName, status: r.status, sessionAt: r.sessionAt, sessionLocation: r.sessionLocation,
      trainerName: r.trainerName, completedAt: r.completedAt, expiryDate: r.expiryDate, required: r.required,
      role: trainee ? 'TRAINEE' : 'TRAINER',
    };
  }), now);

  const toolboxTalks = talks.map((t) => ({
    id: t.id, talkNumber: t.talkNumber, topic: t.topic, category: t.category, location: t.location,
    scheduledFor: t.scheduledFor, status: t.status, speakerName: t.speakerName, myRole: talkRole(t, me),
  }));

  const meetingRows = meetings.map((m) => ({
    id: m.id, meetingNumber: m.meetingNumber, title: m.title, type: m.type, location: m.location,
    scheduledFor: m.scheduledFor, status: m.status, myRole: meetingRole(m, user.id),
  }));

  // Only documents with an approved (ACTIVE) revision can be acknowledged.
  const docs = documents.filter((d) => d.revisions[0]).map((d) => {
    const rev = d.revisions[0];
    return {
      id: d.id, documentNumber: d.documentNumber, title: d.title, category: d.category, version: rev.version,
      revisionId: rev.id, fileKey: rev.fileKey || d.fileKey || null, effectiveDate: d.effectiveDate,
      acknowledgedAt: rev.acknowledgements[0]?.acknowledgedAt || null,
    };
  });
  const toAcknowledge = docs.filter((d) => !d.acknowledgedAt);
  const acknowledged = docs.filter((d) => d.acknowledgedAt)
    .sort((a, b) => new Date(b.acknowledgedAt) - new Date(a.acknowledgedAt)).slice(0, 10);

  const upcomingTraining = training.filter((t) => t.sessionAt && new Date(t.sessionAt) >= now && !t.completedAt).length;
  const upcoming = (d) => d && new Date(d) >= now;
  const invitations = toolboxTalks.filter((t) => t.status === 'PLANNED' && upcoming(t.scheduledFor)).length
    + meetingRows.filter((m) => m.status === 'PLANNED' && upcoming(m.scheduledFor)).length;

  res.json({
    success: true,
    data: {
      me: { hasEmployee: !!me.employeeId, hasDriver: !!me.driverId },
      training,
      toolboxTalks,
      meetings: meetingRows,
      documents: [...toAcknowledge, ...acknowledged],
      counts: { upcomingTraining, invitations, documentsToAcknowledge: toAcknowledge.length },
    },
  });
});

export default { mySchedule, sortTraining, talkRole, meetingRole };
