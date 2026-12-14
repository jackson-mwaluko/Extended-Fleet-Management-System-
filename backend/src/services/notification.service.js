import prisma from '../config/prisma.js';
import { enqueueEmail } from './queue.js';
import { buildEmail } from './email.service.js';

const escapeHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
import { env } from '../config/env.js';
import { publish } from './eventBus.js';
import { canReceiveNotification } from './notificationVisibility.service.js';
import { sendPush } from './push.service.js';

// The NotificationType values the database accepts. A caller's own label (FUEL_LOSS,
// COMPLIANCE, LOAN, ...) used to be rejected by the database and the notice silently
// lost; it is now stored as the nearest accepted type. Who may see it is still decided
// from the caller's type and link (notificationVisibility.service.js).
export const NOTIFICATION_TYPES = ['TICKET', 'SLA_BREACH', 'ASSET', 'SUBSCRIPTION_RENEWAL', 'MAINTENANCE', 'LOW_STOCK', 'LOW_TONER', 'SYSTEM', 'REMINDER', 'LEAVE', 'TREASURY', 'FLEET', 'SHEQ'];
const FLEET_AREA = /^(FUEL|TRIP|VEHICLE|TRUCK|WORKSHOP|COMPLIANCE|CARGO|DRIVER|ROAD)/;
export function toNotificationType(type) {
  const t = String(type || '').toUpperCase();
  if (NOTIFICATION_TYPES.includes(t)) return t;
  if (FLEET_AREA.test(t)) return 'FLEET';
  return 'SYSTEM'; // personal notices (loans, advances, overtime) and anything else
}

// Creates an in-app notification, pushes it to live SSE clients, and
// (optionally) queues an email — without blocking the request. Respects the
// recipient's own notification preferences: if they've turned off in-app
// alerts, nothing is stored/pushed; if they've turned off email, none is sent
// regardless of what the caller requested.
// `onceSince` (internal, used by the reminder sweeps): skip when this user
// already has a notification of the same type+link since that time.
export async function notify({ userId, type, title, message, link, email = false, severity = 'INFO', requiresAcknowledgement = false, groupKey = null, onceSince = null }) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, notifyInApp: true, notifyEmail: true },
  });
  if (!user) return null; // deleted/unknown user — nothing to do

  // Do not create or email alerts for modules the recipient cannot open.
  // This keeps Treasury/Fleet notifications aligned with sidebar visibility.
  if (!(await canReceiveNotification({ userId, type, link }))) return null;

  const storedType = toNotificationType(type);
  let notification = null;
  if (user.notifyInApp) {
    // V23 exception management: callers may supply a stable groupKey. Instead
    // of creating five unread alerts for one operational situation, update the
    // existing alert and increment its occurrence count.
    const store = async (db) => {
      if (onceSince && await db.notification.findFirst({ where: { userId, type: storedType, link, createdAt: { gte: onceSince } }, select: { id: true } })) return null;
      const existing = groupKey ? await db.notification.findFirst({
        where: { userId, groupKey, isRead: false, acknowledgedAt: null },
        orderBy: { createdAt: 'desc' },
      }) : null;
      if (existing) {
        return db.notification.update({ where: { id: existing.id }, data: {
          title, message, link, severity: String(severity || existing.severity || 'INFO').toUpperCase(),
          requiresAcknowledgement: !!requiresAcknowledgement || existing.requiresAcknowledgement,
          occurrenceCount: { increment: 1 }, lastOccurredAt: new Date(),
        } });
      }
      return db.notification.create({
        data: { userId, type: storedType, title, message, link, severity: String(severity || 'INFO').toUpperCase(), requiresAcknowledgement: !!requiresAcknowledgement, groupKey, lastOccurredAt: new Date() },
      });
    };
    // A dedupe (groupKey / once) is a find-then-write: lock the recipient so
    // two simultaneous alerts can't both miss each other and store two.
    notification = (groupKey || onceSince)
      ? await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
        return store(tx);
      })
      : await store(prisma);
    if (!notification) return null; // already sent (onceSince)
    // Real-time push to any connected stream for this user.
    publish(`notification:${userId}`, notification);
    // And to the user's phones (mobile app), without blocking the caller.
    sendPush(userId, { title, body: message, data: { notificationId: notification.id, type, link, severity: notification.severity } });
  }

  if (email && user.notifyEmail && user.email) {
    enqueueEmail({
      notificationId: notification?.id,
      to: user.email,
      subject: title,
      html: buildEmail({ icon: 'bell', title: title || 'FleetOps notification', body: `<p style="margin:0;">${escapeHtml(message)}</p>`, ctaUrl: link ? (/^https?:/.test(link) ? link : `${env.appUrl}${link}`) : undefined, ctaLabel: 'View in FleetOps', note: 'You get this email because email notifications are on in your FleetOps profile.' }),
      text: message,
    });
  }
  return notification;
}

export default { notify };
