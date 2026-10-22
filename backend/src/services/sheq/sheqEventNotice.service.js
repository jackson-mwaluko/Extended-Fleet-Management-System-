import prisma from '../../config/prisma.js';
import { notify } from '../notification.service.js';

/*
 * Invitations and day-before reminders for scheduled SHEQ events: training
 * sessions, toolbox talks, safety/governance meetings, emergency drills and audits.
 *
 * People are picked as users, employees or drivers; only the ones with a login
 * can be notified (in-app, live stream and phone push via notify()).
 */

export const EVENT_TZ = 'Africa/Dar_es_Salaam';
const EAT_OFFSET_MS = 3 * 3600 * 1000; // East Africa Time, no daylight saving

/** "Tue 22 Oct, 09:00" in East Africa Time. */
export function eventWhen(date) {
  if (!date) return '';
  return new Date(date).toLocaleString('en-GB', { timeZone: EVENT_TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** [start, end) of tomorrow in East Africa Time, as UTC instants. */
export function tomorrowWindow(now = new Date()) {
  const local = new Date(now.getTime() + EAT_OFFSET_MS);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  return { start: new Date(startLocal - EAT_OFFSET_MS), end: new Date(startLocal - EAT_OFFSET_MS + 864e5) };
}

/** Login user ids behind any mix of users, employees and drivers. */
export async function userIdsFor({ userIds = [], employeeIds = [], driverIds = [] } = {}) {
  const ids = new Set(userIds.filter(Boolean));
  const drivers = driverIds.length
    ? await prisma.driverProfile.findMany({ where: { id: { in: [...new Set(driverIds)] } }, select: { employeeId: true } }).catch(() => [])
    : [];
  const empIds = [...new Set([...employeeIds, ...drivers.map((d) => d.employeeId)].filter(Boolean))];
  const employees = empIds.length
    ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { userId: true } }).catch(() => [])
    : [];
  for (const e of employees) if (e.userId) ids.add(e.userId);
  return [...ids];
}

async function tell(userIds, payload) {
  await Promise.all([...new Set(userIds.filter(Boolean))].map((userId) => notify({ userId, type: 'SHEQ', ...payload }).catch(() => null)));
}

/** Invitation sent when the event is created. */
export async function notifyEventInvitees(people, { title, message, link }) {
  await tell(await userIdsFor(people), { title, message, link });
}

const where = (location) => (location ? ` at ${location}` : '');

/**
 * Daily job: remind everyone involved in an event scheduled for tomorrow.
 * Runs once a day, so each event gets one reminder; the groupKey also merges
 * a repeat run into the same unread notification.
 */
export async function runSheqDayBeforeReminders(now = new Date()) {
  const { start, end } = tomorrowWindow(now);
  const inWindow = { gte: start, lt: end };
  const [training, talks, meetings, drills, audits] = await Promise.all([
    prisma.sheqTrainingRequirement.findMany({
      where: { sessionAt: inWindow, completedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      select: { id: true, employeeId: true, driverId: true, trainerUserIds: true, trainingName: true, sessionAt: true, sessionLocation: true },
    }).catch(() => []),
    prisma.sheqToolboxTalk.findMany({
      where: { scheduledFor: inWindow, status: 'PLANNED' },
      include: { attendance: { select: { employeeId: true, driverId: true } } },
    }).catch(() => []),
    prisma.sheqSafetyMeeting.findMany({
      where: { scheduledFor: inWindow, status: 'PLANNED' },
      include: { attendees: { select: { userId: true, employeeId: true, driverId: true } } },
    }).catch(() => []),
    prisma.emergencyDrill.findMany({
      where: { scheduledFor: inWindow, conductedAt: null },
      select: { id: true, drillType: true, location: true, scheduledFor: true, conductedById: true, createdById: true },
    }).catch(() => []),
    prisma.sheqAudit.findMany({
      where: { scheduledFor: inWindow, status: 'PLANNED', leadAuditorId: { not: null } },
      select: { id: true, auditNumber: true, title: true, scheduledFor: true, leadAuditorId: true },
    }).catch(() => []),
  ]);

  let sent = 0;
  // Training: one reminder per session (same course name and start time).
  const sessions = new Map();
  for (const r of training) {
    const key = `${r.trainingName}|${r.sessionAt.toISOString()}`;
    const s = sessions.get(key) || { r, employeeIds: [], driverIds: [], trainers: new Set() };
    if (r.employeeId) s.employeeIds.push(r.employeeId);
    if (r.driverId) s.driverIds.push(r.driverId);
    for (const t of r.trainerUserIds || []) s.trainers.add(t);
    sessions.set(key, s);
  }
  for (const [key, s] of sessions) {
    const when = `${eventWhen(s.r.sessionAt)}${where(s.r.sessionLocation)}`;
    const trainees = await userIdsFor({ employeeIds: s.employeeIds, driverIds: s.driverIds });
    await tell(trainees, { title: `Reminder: ${s.r.trainingName} tomorrow`, message: `Your training ${s.r.trainingName} is tomorrow, ${when}.`, link: '/sheq/assurance', groupKey: `sheq:training-reminder:${key}` });
    await tell([...s.trainers], { title: `Reminder: you deliver ${s.r.trainingName} tomorrow`, message: `You are the trainer for ${s.r.trainingName} tomorrow, ${when}.`, link: '/sheq/assurance', groupKey: `sheq:training-reminder:${key}` });
    sent += trainees.length + s.trainers.size;
  }
  for (const t of talks) {
    const attendees = await userIdsFor({ employeeIds: t.attendance.map((a) => a.employeeId), driverIds: t.attendance.map((a) => a.driverId) });
    const leaders = [...new Set([...(t.speakerUserIds || []), t.conductedById].filter(Boolean))];
    const when = `${eventWhen(t.scheduledFor)}${where(t.location)}`;
    await tell(attendees.filter((u) => !leaders.includes(u)), { title: `Reminder: toolbox talk tomorrow`, message: `${t.topic} — ${when}. Please attend.`, link: '/sheq/toolbox-talks', groupKey: `sheq:talk-reminder:${t.id}` });
    await tell(leaders, { title: `Reminder: you lead a toolbox talk tomorrow`, message: `${t.topic} — ${when}.`, link: '/sheq/toolbox-talks', groupKey: `sheq:talk-reminder:${t.id}` });
    sent += attendees.length + leaders.length;
  }
  for (const m of meetings) {
    const people = await userIdsFor({
      userIds: [...m.attendees.map((a) => a.userId), m.chairId, m.secretaryId],
      employeeIds: m.attendees.map((a) => a.employeeId),
      driverIds: m.attendees.map((a) => a.driverId),
    });
    await tell(people, { title: `Reminder: ${m.title} tomorrow`, message: `${m.meetingNumber} · ${eventWhen(m.scheduledFor)}${where(m.location)}.`, link: '/sheq/governance', groupKey: `sheq:meeting-reminder:${m.id}` });
    sent += people.length;
  }
  for (const d of drills) {
    const people = [...new Set([d.conductedById, d.createdById].filter(Boolean))];
    await tell(people, { title: `Reminder: emergency drill tomorrow`, message: `${String(d.drillType).replace(/_/g, ' ').toLowerCase()} drill — ${eventWhen(d.scheduledFor)}${where(d.location)}.`, link: '/sheq/governance', groupKey: `sheq:drill-reminder:${d.id}` });
    sent += people.length;
  }
  for (const a of audits) {
    await tell([a.leadAuditorId], { title: `Reminder: audit tomorrow`, message: `${a.auditNumber} · ${a.title} — ${eventWhen(a.scheduledFor)}.`, link: '/sheq/registers', groupKey: `sheq:audit-reminder:${a.id}` });
    sent += 1;
  }
  return { window: { start, end }, trainingSessions: sessions.size, toolboxTalks: talks.length, meetings: meetings.length, drills: drills.length, audits: audits.length, remindersSent: sent };
}

export default { eventWhen, tomorrowWindow, userIdsFor, notifyEventInvitees, runSheqDayBeforeReminders };
