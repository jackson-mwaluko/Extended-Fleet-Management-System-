import prisma from '../config/prisma.js';
import logger from '../config/logger.js';

// Firebase Cloud Messaging for the mobile app. Configure with
// FIREBASE_SERVICE_ACCOUNT (the service-account JSON, raw or base64) or the
// standard GOOGLE_APPLICATION_CREDENTIALS path. Without either, pushes are
// skipped and in-app/email notifications carry on as before.
let messaging; // undefined = not tried yet, null = unavailable

async function getMessaging() {
  if (messaging !== undefined) return messaging;
  messaging = null;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw && !process.env.GOOGLE_APPLICATION_CREDENTIALS) return null;
  try {
    const { initializeApp, cert, applicationDefault } = await import('firebase-admin/app');
    const { getMessaging: fcm } = await import('firebase-admin/messaging');
    const credential = raw
      ? cert(JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')))
      : applicationDefault();
    messaging = fcm(initializeApp({ credential }, 'fleetops-push'));
  } catch (err) {
    logger.error({ err }, 'Firebase push disabled: could not initialise firebase-admin');
  }
  return messaging;
}

// Errors meaning the token will never work again (app uninstalled, token rotated).
const DEAD_TOKEN = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

// Sends one push to every phone the user is signed in on. Never throws.
export async function sendPush(userId, { title, body, data = {} }) {
  try {
    const fcm = await getMessaging();
    if (!fcm) return;
    const rows = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
    if (!rows.length) return;
    const tokens = rows.map((r) => r.token);
    // FCM data values must be strings.
    const stringData = Object.fromEntries(Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
    const res = await fcm.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: stringData,
      android: { priority: 'high', notification: { channelId: 'fleetops_alerts' } },
      apns: { payload: { aps: { sound: 'default' } } },
    });
    const dead = tokens.filter((_, i) => DEAD_TOKEN.has(res.responses[i].error?.code));
    if (dead.length) await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
  } catch (err) {
    logger.warn({ err, userId }, 'Push notification failed');
  }
}

// Links a phone's token to the user; a token seen before moves to this user.
export function registerDevice(userId, token, platform) {
  return prisma.deviceToken.upsert({
    where: { token },
    create: { token, userId, platform },
    update: { userId, platform, lastSeenAt: new Date() },
  });
}

export function unregisterDevice(userId, token) {
  return prisma.deviceToken.deleteMany({ where: { token, userId } });
}

export default { sendPush, registerDevice, unregisterDevice };
