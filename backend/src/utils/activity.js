import prisma from '../config/prisma.js';
import { currentClient } from '../middleware/clientContext.js';

/**
 * The metadata to store: the caller's, plus which app did it (web or mobile,
 * and for mobile the phone). Only a plain-object metadata is extended; other
 * shapes are kept as they are. Exported for the tests.
 */
export function withClient(metadata, client = currentClient()) {
  if (!client) return metadata;
  if (metadata != null && (typeof metadata !== 'object' || Array.isArray(metadata))) return metadata;
  const { ip: _ip, ...info } = client;
  const compact = Object.fromEntries(Object.entries(info).filter(([, v]) => v != null));
  return { ...(metadata || {}), client: compact };
}

// Central audit-trail helper. Call from any controller after a write.
export const logActivity = async ({ userId, action, entity, entityId, metadata, ipAddress }) => {
  try {
    const client = currentClient();
    await prisma.activityLog.create({
      data: { userId, action, entity, entityId, metadata: withClient(metadata, client), ipAddress: ipAddress || client?.ip || null },
    });
  } catch (e) {
    // Never let audit logging break the request.
    // eslint-disable-next-line no-console
    console.error('[activity] failed to log', e.message);
  }
};

export default logActivity;
