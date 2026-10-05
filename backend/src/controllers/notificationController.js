import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { bus } from '../services/eventBus.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { listVisibleNotifications } from '../services/notificationVisibility.service.js';
import { registerDevice, unregisterDevice } from '../services/push.service.js';

// GET /api/notifications/stream?token=...
// Server-Sent Events stream that pushes new notifications (`notification`)
// and Fleet chat activity (`chat`) in real time.
// EventSource can't send Authorization headers, so the access token is
// passed as a query param and verified here.
export function streamNotifications(req, res) {
  let userId;
  try {
    // The mobile app sends the usual bearer header instead.
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
    const decoded = verifyAccessToken(req.query.token || bearer);
    userId = decoded.sub;
  } catch {
    res.status(401).end();
    return;
  }

  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  // compression() buffers responses; flush so each event leaves immediately.
  const send = (chunk) => { res.write(chunk); res.flush?.(); };
  send(': connected\n\n');

  const onNotify = (n) => send(`event: notification\ndata: ${JSON.stringify(n)}\n\n`);
  const onChat = (e) => send(`event: chat\ndata: ${JSON.stringify(e)}\n\n`);
  bus.on(`notification:${userId}`, onNotify);
  bus.on(`chat:${userId}`, onChat);

  const heartbeat = setInterval(() => send(': ping\n\n'), 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    bus.off(`notification:${userId}`, onNotify);
    bus.off(`chat:${userId}`, onChat);
    res.end();
  });
}

// Returns only alerts for modules the caller can currently open. It also
// removes stale alerts belonging to access that has since been revoked.
export const listNotifications = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 500);
  const rows = await listVisibleNotifications(req.user, { limit });
  res.json({ success: true, data: rows, meta: { total: rows.length, limit } });
});

// A notification can only be changed by its recipient.
export const updateNotification = asyncHandler(async (req, res) => {
  const existing = await prisma.notification.findFirst({ where: { id: req.params.id, userId: req.user.id } });
  if (!existing) throw ApiError.notFound('Notification not found');
  const updated = await prisma.notification.update({
    where: { id: existing.id },
    data: { isRead: req.body.isRead === undefined ? existing.isRead : !!req.body.isRead },
  });
  res.json({ success: true, data: updated });
});

export const acknowledgeNotification = asyncHandler(async (req, res) => {
  const existing = await prisma.notification.findFirst({ where: { id: req.params.id, userId: req.user.id } });
  if (!existing) throw ApiError.notFound('Notification not found');
  const updated = await prisma.notification.update({ where: { id: existing.id }, data: { isRead: true, acknowledgedAt: new Date(), acknowledgedById: req.user.id } });
  res.json({ success: true, data: updated });
});

// POST /api/notifications/clear { mode?: 'read' | 'all' }
// Removes dismissed alerts. Unacknowledged critical alerts are kept until acknowledged.
export const clearNotifications = asyncHandler(async (req, res) => {
  const mode = req.body?.mode === 'all' ? 'all' : 'read';
  if (mode === 'read') {
    await prisma.notification.deleteMany({ where: { userId: req.user.id, isRead: true } });
  } else {
    await prisma.notification.deleteMany({
      where: {
        userId: req.user.id,
        NOT: { AND: [{ requiresAcknowledgement: true }, { acknowledgedAt: null }] },
      },
    });
  }
  const rows = await listVisibleNotifications(req.user, { limit: 100 });
  res.json({ success: true, data: rows, meta: { cleared: true, remaining: rows.length } });
});

export default { streamNotifications, listNotifications, updateNotification, acknowledgeNotification, clearNotifications };

// POST /api/notifications/devices { token, platform? }
// The mobile app registers its Firebase Cloud Messaging token after sign-in.
export const registerDeviceToken = asyncHandler(async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!token || token.length > 4096) throw ApiError.badRequest('A device token is required');
  const platform = typeof req.body?.platform === 'string' ? req.body.platform.slice(0, 32) : null;
  await registerDevice(req.user.id, token, platform);
  res.json({ success: true });
});

// POST /api/notifications/devices/remove { token } — called on sign-out.
export const removeDeviceToken = asyncHandler(async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token) await unregisterDevice(req.user.id, token);
  res.json({ success: true });
});
