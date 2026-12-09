import prisma from '../config/prisma.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import ApiError from './ApiError.js';
import { cached, invalidate, TTL } from './ttlCache.js';
import { resolveCompanyAccess } from '../services/access/permissions.service.js';

/*
 * Company access model
 * --------------------
 * A user's access is defined by:
 *   - allCompanies = true  → sees everything across the whole group (group-wide).
 *   - otherwise           → the union of their explicit `companies` (M2M access
 *                            set) plus their primary `companyId`.
 *
 * SUPER_ADMIN is always treated as group-wide (belt and braces), so the very
 * top role can never accidentally be locked out of the group.
 *
 * The returned value is either the string 'ALL' (no company filter) or an array
 * of company ids to constrain queries by.
 */
export const USER_ACCESS_KEY = 'useraccess:';

export async function accessibleCompanyIds(user) {
  if (!user) return [];
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user.role)) {
    const access = await resolveCompanyAccess(user.id);
    return access.group ? 'ALL' : access.companyIds;
  }
  if (user.role === 'SUPER_ADMIN' || user.allCompanies) return 'ALL';

  // Load the explicit access set if it wasn't included on the user object.
  let ids = Array.isArray(user.companies) ? user.companies.map((c) => c.id) : null;
  if (ids === null) {
    // Read once per user for 30s; any User write clears it (services/cacheWatch.js).
    const full = await cached(`${USER_ACCESS_KEY}${user.id}`, TTL.PERMISSIONS, () => prisma.user.findUnique({
      where: { id: user.id },
      select: { companyId: true, allCompanies: true, companies: { select: { id: true } } },
    }));
    if (full?.allCompanies) return 'ALL';
    ids = (full?.companies || []).map((c) => c.id);
    if (full?.companyId) ids.push(full.companyId);
  } else if (user.companyId) {
    ids.push(user.companyId);
  }
  return Array.from(new Set(ids.filter(Boolean)));
}

export const activeCompanyWhere = { deletedAt: null, isActive: true };

/**
 * Active company ids — excludes archived/deleted companies.
 *
 * Every group-wide scope build needs this list, and a single dashboard builds
 * dozens of scopes. The company list changes rarely, so it is cached briefly;
 * call invalidateCompanyCache() after creating/archiving a company.
 */
export async function activeCompanyIds() {
  return cached('companies:active', TTL.COMPANY_LIST, async () => {
    const rows = await prisma.company.findMany({ where: activeCompanyWhere, select: { id: true }, orderBy: { name: 'asc' } });
    return rows.map((r) => r.id);
  });
}

/** Drop the cached active-company list (call after create/archive/restore). */
export function invalidateCompanyCache() {
  invalidate('companies:');
}

/**
 * Build a Prisma `where` fragment that limits a query by company.
 *
 * If the request carries an "acting company" (the top-bar switcher), and the
 * user genuinely has access to it, the scope narrows to just that company. This
 * lets a group-wide admin focus on one company without changing permissions —
 * it can only ever narrow what they'd already be allowed to see, never widen it.
 *
 * @param {Object} user
 * @param {string} [field='companyId'] the column on the model to filter
 * @param {string} [actingCompanyId] optional company to focus on
 * @returns {Promise<Object>} e.g. {} for all-access, or { companyId: { in: [...] } }
 */
export async function companyScopeWhere(user, field = 'companyId', actingCompanyId = null, opts = {}) {
  const { includeShared = true } = opts; // records with no company are "published to all"
  const ids = await accessibleCompanyIds(user);
  const shared = { [field]: null };

  // Focus mode: only if they're actually allowed into that company.
  if (actingCompanyId) {
    const allowed = ids === 'ALL' || ids.includes(actingCompanyId);
    if (allowed) {
      return includeShared
        ? { OR: [{ [field]: actingCompanyId }, shared] }
        : { [field]: actingCompanyId };
    }
  }

  if (ids === 'ALL') {
    const active = await activeCompanyIds();
    if (!active.length) return includeShared ? shared : { [field]: { in: ['__none__'] } };
    return includeShared
      ? { OR: [{ [field]: { in: active } }, shared] }
      : { [field]: { in: active } };
  }
  if (!ids.length) return includeShared ? shared : { [field]: { in: ['__none__'] } };
  return includeShared
    ? { OR: [{ [field]: { in: ids } }, shared] }
    : { [field]: { in: ids } };
}

/** True if a user may act on a specific company id. */
export async function canAccessCompany(user, companyId) {
  if (!companyId) return true; // unassigned records aren't company-restricted
  const ids = await accessibleCompanyIds(user);
  if (ids === 'ALL') return true;
  return ids.includes(companyId);
}

/**
 * Company scope for models that have no `companyId` of their own but reach a
 * company through relations (a ticket via its requester or linked asset, an
 * assignment via its asset or employee, and so on).
 *
 * @param {Object} user
 * @param {string[]} paths relation names that lead to something with companyId
 *                        e.g. ['requester', 'asset']
 * @param {string} [actingCompanyId] optional company to focus on
 * @returns {Promise<Object>} {} for unrestricted, else an OR filter
 */
export async function relationScopeWhere(user, paths, actingCompanyId = null) {
  const ids = await accessibleCompanyIds(user);

  // Focus mode — narrow to a single company they can access.
  if (actingCompanyId) {
    const allowed = ids === 'ALL' || ids.includes(actingCompanyId);
    if (allowed) {
      return { OR: paths.map((p) => ({ [p]: { companyId: actingCompanyId } })) };
    }
  }

  if (ids === 'ALL') {
    const active = await activeCompanyIds();
    return active.length ? { OR: paths.map((p) => ({ [p]: { companyId: { in: active } } })) } : { id: '__none__' };
  }
  if (!ids.length) return { id: '__none__' };
  return { OR: paths.map((p) => ({ [p]: { companyId: { in: ids } } })) };
}

/** Convenience wrappers for the common shapes used around the app. */
export const ticketScopeWhere = (user, acting) => relationScopeWhere(user, ['requester', 'asset'], acting);
export const assignmentScopeWhere = (user, acting) => relationScopeWhere(user, ['asset', 'employee'], acting);
export const requestScopeWhere = (user, acting) => relationScopeWhere(user, ['requester', 'asset'], acting);
export const viaAssetScopeWhere = (user, acting) => relationScopeWhere(user, ['asset'], acting);

/**
 * Company scope for models that carry BOTH a `companyId` and an `allCompanies`
 * flag ("publish to every company"). Records marked allCompanies are visible to
 * everyone; the rest are limited to the companies you can access.
 *
 * Records with no company at all are treated as shared, so nothing silently
 * disappears when scoping is switched on for an existing dataset.
 */
export async function publishableScopeWhere(user, actingCompanyId = null) {
  const ids = await accessibleCompanyIds(user);
  const shared = [{ allCompanies: true }, { companyId: null }];

  if (actingCompanyId) {
    const allowed = ids === 'ALL' || ids.includes(actingCompanyId);
    if (allowed) return { OR: [...shared, { companyId: actingCompanyId }] };
  }

  if (ids === 'ALL') {
    const active = await activeCompanyIds();
    if (!active.length) return { OR: shared };
    return { OR: [...shared, { companyId: { in: active } }] };
  }
  if (!ids.length) return { OR: shared };
  return { OR: [...shared, { companyId: { in: ids } }] };
}

/** Staff shortcut used widely in controllers. */
export const isStaff = (user) => !!user && ROLE_RANK[user.role] >= ROLE_RANK.ICT_TECHNICIAN;

/**
 * Resolve the company id to write a NEW record under, defensively.
 *
 * The bug this guards against: the top-bar "acting company" is persisted in the
 * browser (localStorage → X-Acting-Company header). If the database is reseeded
 * or that company is deleted, the stale id keeps getting sent and every create
 * blows up with a raw Prisma foreign-key error (Branch_companyId_fkey, etc.)
 * because canAccessCompany() returns true for group-wide admins even for an id
 * that no longer exists.
 *
 * Rules:
 *  - An explicit company in the request body must exist AND be accessible,
 *    otherwise we throw a clear, actionable error (not a Prisma crash).
 *  - The acting-company focus hint is used only if it still exists and is
 *    accessible; a stale hint is silently ignored (it's only a filter anyway).
 *  - Falls back to the caller's own primary company when it's valid.
 *  - Returns null when nothing valid is available, so company-optional records
 *    are still created as "shared".
 *
 * @param {Object} user            authenticated user
 * @param {Object} opts
 * @param {string} [opts.bodyCompanyId]    company explicitly chosen in the form
 * @param {string} [opts.actingCompanyId]  req.actingCompanyId (focus hint)
 * @param {boolean} [opts.required=false]  throw if no valid company can be found
 * @returns {Promise<string|null>}
 */
export async function resolveWriteCompanyId(user, { bodyCompanyId, actingCompanyId, required = false } = {}) {
  const exists = async (id) => {
    if (!id) return false;
    const row = await prisma.company.findFirst({ where: { id, deletedAt: null, isActive: true }, select: { id: true } });
    return !!row;
  };

  // 1) Explicit choice from the form — must be real and accessible.
  if (bodyCompanyId) {
    if (!(await exists(bodyCompanyId))) throw ApiError.badRequest('The selected company no longer exists. Please choose a company again.');
    if (!(await canAccessCompany(user, bodyCompanyId))) throw ApiError.forbidden('You do not have access to that company');
    return bodyCompanyId;
  }

  // 2) Acting-company focus hint — use only if still valid; ignore if stale.
  if (actingCompanyId && (await exists(actingCompanyId)) && (await canAccessCompany(user, actingCompanyId))) {
    return actingCompanyId;
  }

  // 3) Fall back to the caller's own primary company when it's valid.
  if (user?.companyId && (await exists(user.companyId))) {
    return user.companyId;
  }

  if (required) throw ApiError.badRequest('No valid company is selected. Pick a company from the top bar and try again.');
  return null;
}
