import { verifyAccessToken } from '../utils/jwt.js';
import { LADDER_ROLES, baseRoleOf, ladderRefusal } from '../config/roleLadder.js';
import ApiError from '../utils/ApiError.js';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { cached, invalidate } from '../utils/ttlCache.js';
import {
  getMaintenanceStatus, maintenanceBlocks, activeCompanyMaintenance, requestCompanyIds, scopedMaintenanceError,
} from '../services/maintenance.service.js';

// Every authenticated request re-fetches the same user row. On a remote database
// that is a full round trip before any real work starts, and a single page load
// makes a dozen such requests. A short TTL removes that fixed cost.
//
// Security note: every write to a User row through Prisma drops that user's
// cached copy (services/cacheWatch.js), and the API also calls
// invalidateAuthUser() below, so a deactivation or role change applies on the
// next request. The TTL only bounds changes made outside this server (another
// instance, or directly in the database).
const AUTH_TTL_MS = 60_000;

/** Drop the cached identity for a user (or all users). */
export function invalidateAuthUser(userId = null) {
  invalidate(userId ? `auth:user:${userId}` : 'auth:user:');
}

/** The signed-in user's identity row, shared with every other request for 60s. */
export function cachedAuthUser(userId) {
  return cached(`auth:user:${userId}`, AUTH_TTL_MS, () => prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, email: true, firstName: true, lastName: true,
      role: true, isActive: true, departmentId: true, companyId: true,
    },
  }));
}

// Verifies the Bearer access token and attaches the user to req.user.
export const authenticate = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw ApiError.unauthorized('Missing access token');

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }

  const user = await cachedAuthUser(payload.sub);
  if (!user || !user.isActive) throw ApiError.unauthorized('Account not found or inactive');

  req.user = { ...user };
  // Assistants, Interns and the other ladder roles act as their department's
  // existing role; what they may not do (decisions, or anything but notes for
  // Interns) is refused here, once, for every route.
  if (LADDER_ROLES[user.role]) {
    req.user.actualRole = user.role;
    req.user.role = baseRoleOf(user.role);
    const refusal = ladderRefusal(user.role, req.method, req.originalUrl || req.url);
    if (refusal) throw ApiError.forbidden(refusal);
  }

  // Maintenance mode: only Super Admin keeps working; everyone else gets the
  // maintenance screen (clients recognise details.code === 'MAINTENANCE').
  if (maintenanceBlocks(req)) {
    const maintenance = await getMaintenanceStatus();
    if (maintenance.active) {
      const error = new ApiError(503, maintenance.message, { code: 'MAINTENANCE', maintenance });
      error.expose = true;
      throw error;
    }
    // Maintenance for this company only (every module): same full screen.
    const companyDown = await activeCompanyMaintenance(requestCompanyIds(req));
    if (companyDown) {
      const error = new ApiError(503, companyDown.message, scopedMaintenanceError(companyDown));
      error.expose = true;
      throw error;
    }
  }
  next();
});

export default authenticate;
