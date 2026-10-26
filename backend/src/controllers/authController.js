import { canChooseCurrencyFrom, currencyRateExpired } from '../utils/displayCurrency.js';
import { getModuleVisibility } from '../services/moduleVisibility.service.js';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { hashPassword, comparePassword } from '../utils/password.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken, signResetToken, verifyResetToken } from '../utils/jwt.js';
import { logActivity } from '../utils/activity.js';
import { isLocked, lockRemainingMs, recordFailure, clearAttempts } from '../utils/loginGuard.js';
import { sendEmail } from '../services/email.service.js';
import logger from '../config/logger.js';
import { env } from '../config/env.js';
import { permissionsForRole } from '../config/permissions.js';
import { fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { resolveUserPermissions, resolveCompanyAccess } from '../services/access/permissions.service.js';
import { listAuthorities } from '../services/access/authority.service.js';
import { effectiveLanguage } from '../config/i18n.js';
import { withDatabaseReadRetry } from '../utils/databaseRetry.js';
import { ensureCoordinatorEmployeeForUser, ensureDriverProfileForUser, departmentIdForRole, findDriverAccountByTruckNumber, assertFleetCompanyScope, grantFleetRoleBundleForCompanies } from '../services/fleet/driverIdentity.service.js';

// One source of truth for the refresh cookie, so set and clear always match.
// (A mismatched clearCookie silently leaves a stale cookie behind.)
//
// `secure` is decided PER REQUEST rather than from NODE_ENV. A secure cookie is
// silently dropped by the browser over plain HTTP — which used to log people out
// on every refresh in production deployments without TLS. Now we mark it secure
// only when the connection genuinely is HTTPS (directly, or via a proxy that
// sets x-forwarded-proto). COOKIE_SECURE can still force it either way.
function refreshCookieOptions(req) {
  const isHttps = !!req && (req.secure || req.get?.('x-forwarded-proto') === 'https');
  const secure = env.cookieSecureForced === null ? isHttps : env.cookieSecureForced;
  return {
    httpOnly: true,
    secure,
    // SameSite=None requires Secure; fall back to Lax when not on HTTPS.
    sameSite: env.cookieSameSite === 'none' && !secure ? 'lax' : env.cookieSameSite,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000, // match the refresh token lifetime
  };
}

const publicUser = (u) => ({
  id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName,
  role: u.role, jobTitle: u.jobTitle, phone: u.phone, avatarUrl: u.avatarUrl,
  departmentId: u.departmentId, department: u.department ? { id: u.department.id, name: u.department.name } : null,
  companyId: u.companyId,
  company: u.company ? {
    id: u.company.id, name: u.company.name, shortName: u.company.shortName,
    brandPrimary: u.company.brandPrimary || null,
    brandSecondary: u.company.brandSecondary || null,
    brandAccent: u.company.brandAccent || null,
    logoUrl: u.company.logoUrl || null,
  } : null,
  allCompanies: !!u.allCompanies,
  companies: Array.isArray(u.companies) ? u.companies.map((c) => ({
    id: c.id, name: c.name, shortName: c.shortName,
    brandPrimary: c.brandPrimary || null,
    brandSecondary: c.brandSecondary || null,
    brandAccent: c.brandAccent || null,
    logoUrl: c.logoUrl || null,
  })) : [],
});

const issueTokens = async (user) => {
  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  const refreshToken = signRefreshToken({ sub: user.id });
  const decoded = verifyRefreshToken(refreshToken);
  await prisma.refreshToken.create({
    data: { token: refreshToken, userId: user.id, expiresAt: new Date(decoded.exp * 1000) },
  });
  return { accessToken, refreshToken };
};

// POST /api/auth/register  (SUPER_ADMIN / ICT_ADMIN provision new users)
export const register = asyncHandler(async (req, res) => {
  const { email, password, firstName, lastName, role, departmentId, companyId, companyIds, allCompanies, jobTitle, phone, driverPool } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw ApiError.conflict('A user with that email already exists');

  const effectiveRole = role || 'EMPLOYEE';
  assertFleetCompanyScope(effectiveRole, { companyId, companyIds, allCompanies });
  const resolvedDepartmentId = await departmentIdForRole(effectiveRole, departmentId || null);

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(password),
      firstName,
      lastName,
      role: effectiveRole,
      departmentId: resolvedDepartmentId,
      companyId: companyId || null,
      allCompanies: !!allCompanies,
      ...(Array.isArray(companyIds) && companyIds.length
        ? { companies: { connect: companyIds.map((id) => ({ id })) } }
        : {}),
      jobTitle: jobTitle || null,
      phone: phone || null,
    },
    include: {
      department: { select: { id: true, name: true } },
      company: { select: { id: true, name: true, shortName: true, brandPrimary: true, brandSecondary: true, brandAccent: true, logoUrl: true } },
      companies: { select: { id: true, name: true, shortName: true, brandPrimary: true, brandSecondary: true, brandAccent: true, logoUrl: true } },
    },
  });

  if (effectiveRole === 'DRIVER') {
    await ensureDriverProfileForUser(user, { driverPool, companyId: user.companyId }, req.user);
  } else if (effectiveRole === 'TRANSPORT_COORDINATOR') {
    await ensureCoordinatorEmployeeForUser(user, { companyId: user.companyId }, req.user);
    await grantFleetRoleBundleForCompanies(user.id, effectiveRole, { companyId: user.companyId, companyIds, allCompanies }, req.user?.id);
  } else {
    await grantFleetRoleBundleForCompanies(user.id, effectiveRole, { companyId: user.companyId, companyIds, allCompanies }, req.user?.id);
  }

  await logActivity({ userId: req.user?.id, action: 'CREATE', entity: 'User', entityId: user.id });
  res.status(201).json({ success: true, data: publicUser(user) });
});

// POST /api/auth/login
export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  // Accept either a username or an email in the same field (backward compatible).
  const rawIdentifier = (req.body.identifier || req.body.username || email || '').trim();
  const isEmail = rawIdentifier.includes('@');
  // Truck registrations are stored without spaces. Username lookup is
  // case-insensitive so T123ABC, t123abc and "T 123 ABC" all resolve safely.
  const identifier = isEmail ? rawIdentifier.toLowerCase() : rawIdentifier.replace(/\s+/g, '').toUpperCase();

  if (isLocked(identifier)) {
    const mins = Math.ceil(lockRemainingMs(identifier) / 60000);
    throw new ApiError(429, `Account temporarily locked. Try again in ${mins} minute(s).`);
  }

  // Only what is needed to judge the credentials. Prisma issues an extra query
  // per included relation, and against a remote database those were three
  // round trips spent before the password had even been checked — they shape
  // the response, not the decision, so they are fetched later and in parallel.
  let account = await prisma.user.findFirst({
    where: isEmail
      ? { email: { equals: identifier, mode: 'insensitive' } }
      : { username: { equals: identifier, mode: 'insensitive' } },
    select: { id: true, isActive: true, accountExpiresAt: true, passwordHash: true, role: true },
  });
  // Drivers sign in with the truck registration. If the username was not
  // synced, fall back to the vehicle assigned to their driver profile.
  if (!account && !isEmail) {
    account = await findDriverAccountByTruckNumber(identifier);
  }
  if (!account || !account.isActive) { recordFailure(identifier); throw ApiError.unauthorized('Invalid credentials'); }
  if (account.accountExpiresAt && account.accountExpiresAt < new Date()) throw ApiError.unauthorized('This account has expired. Contact your administrator.');

  const ok = await comparePassword(password, account.passwordHash);
  if (!ok) {
    const rec = recordFailure(identifier);
    if (rec.lockedUntil) logger.warn({ identifier }, 'Account locked after repeated failures');
    throw ApiError.unauthorized('Invalid credentials');
  }

  clearAttempts(identifier);
  // The profile relations and the refresh-token row have nothing to do with
  // each other, so they share one wait rather than taking one each.
  const [profile, tokens] = await Promise.all([
    prisma.user.findUnique({ where: { id: account.id }, include: { department: true, company: true, companies: true } }),
    issueTokens(account),
  ]);
  const user = profile || account;
  const { accessToken, refreshToken } = tokens;
  // Neither audit write changes the credentials response. Run them together so
  // the login request does not pay two sequential database write round trips.
  const loginWrites = Promise.all([
    prisma.user.update({ where: { id: account.id }, data: { lastLoginAt: new Date() } }),
    logActivity({ userId: account.id, action: 'LOGIN', entity: 'Auth', ipAddress: req.ip }),
  ]).catch((error) => logger.warn({ err: error, userId: account.id }, 'Could not persist all login audit updates'));

  res.cookie('refreshToken', refreshToken, {
    ...refreshCookieOptions(req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  // Audit metadata is eventual and never authorises the session. Do not hold
  // the sign-in response open for it; the promise already handles its own
  // failure so this cannot create an unhandled rejection.
  void loginWrites;
  res.json({ success: true, data: { user: publicUser(user), accessToken, refreshToken } });
});

// POST /api/auth/refresh
export const refresh = asyncHandler(async (req, res) => {
  const token = req.cookies?.refreshToken || req.body?.refreshToken;
  if (!token) throw ApiError.unauthorized('Missing refresh token');

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw ApiError.unauthorized('Invalid refresh token');
  }

  // Refresh is also part of session restoration. A single stale PostgreSQL
  // socket must not turn into a false logout, so retry only these idempotent
  // reads and let Prisma acquire a fresh pooled connection.
  const { stored, user } = await withDatabaseReadRetry(async () => {
    const storedToken = await prisma.refreshToken.findUnique({ where: { token } });
    if (!storedToken || storedToken.revoked || storedToken.expiresAt < new Date()) {
      throw ApiError.unauthorized('Refresh token expired or revoked');
    }
    const sessionUser = await prisma.user.findUnique({ where: { id: payload.sub } });
    return { stored: storedToken, user: sessionUser };
  }, { label: 'POST /api/auth/refresh' });

  if (!stored || !user || !user.isActive) throw ApiError.unauthorized();

  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  // Also return the refresh token. The httpOnly cookie remains the primary
  // mechanism; this is a fallback for deployments where the cookie can't be
  // relied on (API on a different origin, SameSite restrictions, some
  // in-app browsers). The client only persists it when the cookie fails.
  res.json({ success: true, data: { accessToken, refreshToken: token } });
});

// POST /api/auth/logout
export const logout = asyncHandler(async (req, res) => {
  const token = req.cookies?.refreshToken || req.body?.refreshToken;
  if (token) {
    await prisma.refreshToken.updateMany({ where: { token }, data: { revoked: true } });
  }
  res.clearCookie('refreshToken', refreshCookieOptions(req));
  res.json({ success: true, message: 'Logged out' });
});

// GET /api/auth/me
export const me = asyncHandler(async (req, res) => {
  // This endpoint is hit at login/session restore and before many profile-aware
  // screens. Treat transient PostgreSQL disconnects as recoverable READ errors
  // rather than logging the user out or returning a raw Prisma P1017.
  const data = await withDatabaseReadRetry(async () => {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { department: true, company: true, companies: true },
    });
    if (!user || !user.isActive) throw ApiError.unauthorized('User account is unavailable');

    // Every one of these five is an independent read of this user's access, and
    // the database is remote (~145ms per round trip), so running any of them in
    // sequence is directly felt at sign-in. One wave, not three.
    // Dynamic RBAC (Phase 1): unified permission set, company access, authorities.
    const [fleetPermissions, permsSet, companyAccess, authorities, modules] = await Promise.all([
      fleetPermissionsForUser(user),
      resolveUserPermissions(user.id, req.actingCompanyId || user.companyId),
      resolveCompanyAccess(user.id),
      listAuthorities({ userId: user.id }),
      getModuleVisibility(user.companyId || null).catch(() => ({})),
    ]);
    return {
      ...publicUser(user),
      hrPermissions: permissionsForRole(user.role), fleetPermissions,
      permissions: [...permsSet],
      companyAccess,
      authorities: authorities.map((a) => ({ companyId: a.companyId, authorityType: a.authorityType, status: a.assignmentStatus, effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo })),
      username: user.username, mustChangePassword: user.mustChangePassword,
      preferredLanguage: user.preferredLanguage || null,
      language: effectiveLanguage(user),
      displayCurrency: user.displayCurrency || null,
      usdTzsRate: user.usdTzsRate != null ? Number(user.usdTzsRate) : null,
      usdTzsRateUpdatedAt: user.usdTzsRateUpdatedAt || null,
      currencyRateExpired: currencyRateExpired(user),
      canChooseCurrency: modules.fx !== false && canChooseCurrencyFrom(user, fleetPermissions),
      // Company module subscription, so the mobile app can hide switched-off modules.
      modules,
    };
  }, { label: 'GET /api/auth/me' });

  res.json({ success: true, data });
});

// POST /api/auth/forgot-password — emails a reset link (always 200 to avoid user enumeration)
export const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });

  if (user && user.isActive) {
    const token = signResetToken({ sub: user.id });
    const link = `${env.clientUrl || 'http://localhost:5173'}/reset-password?token=${token}`;
    await sendEmail({
      to: user.email,
      subject: 'FleetOps password reset',
      html: `<p>We received a request to reset your password.</p><p><a href="${link}">Reset your password</a> (valid for 30 minutes).</p><p>If you didn't request this, you can ignore this email.</p>`,
      text: `Reset your password (valid 30 min): ${link}`,
    });
    logger.info({ userId: user.id }, 'Password reset requested');
  }

  res.json({ success: true, message: 'If that email exists, a reset link has been sent.' });
});

// POST /api/auth/reset-password — consumes the token and sets a new password
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  let payload;
  try { payload = verifyResetToken(token); }
  catch { throw ApiError.badRequest('This reset link is invalid or has expired.'); }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) throw ApiError.badRequest('This reset link is invalid or has expired.');

  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
  // Revoke existing sessions for safety.
  await prisma.refreshToken.updateMany({ where: { userId: user.id }, data: { revoked: true } });
  clearAttempts(user.email);
  await logActivity({ userId: user.id, action: 'RESET_PASSWORD', entity: 'Auth', entityId: user.id });

  res.json({ success: true, message: 'Password updated. You can now sign in.' });
});
