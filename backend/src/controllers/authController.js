import crypto from 'node:crypto';
import { ROLE_LABELS, baseRoleOf, roleLevel } from '../config/roleLadder.js';
import { withAdvanceReview, withLeaveApproval } from '../services/leaveApprover.service.js';
import { assertMayGrantRole } from '../services/access/userAdmin.js';
import { canChooseCurrencyFrom, currencyRateExpired } from '../utils/displayCurrency.js';
import { getModuleVisibility } from '../services/moduleVisibility.service.js';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { hashPassword, comparePassword } from '../utils/password.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken, signResetToken, verifyResetToken, signInviteToken, verifyInviteToken } from '../utils/jwt.js';
import { logActivity } from '../utils/activity.js';
import { reserveAttempt, lockRemainingMs, clearAttempts } from '../utils/loginGuard.js';
import { sendEmail, buildEmail, expiryText } from '../services/email.service.js';
import { canReceiveEmail, askForPasswordReset } from '../services/passwordHelp.service.js';
import logger from '../config/logger.js';
import { env } from '../config/env.js';
import { appLink } from '../utils/appLink.js';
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
  const { email, password, sendInvitation = true, firstName, lastName, role, departmentId, companyId, companyIds, allCompanies, jobTitle, phone, driverPool } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw ApiError.conflict('A user with that email already exists');

  const effectiveRole = role || 'EMPLOYEE';
  assertMayGrantRole(req.user, effectiveRole);
  assertFleetCompanyScope(effectiveRole, { companyId, companyIds, allCompanies });
  const resolvedDepartmentId = await departmentIdForRole(effectiveRole, departmentId || null);

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(password || `${crypto.randomUUID()}${crypto.randomUUID()}`),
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
  let invitationSent = false;
  let invitationError = null;
  if (sendInvitation && !password) {
    const token = signInviteToken({ sub: user.id });
    const link = `${appLink(req)}/reset-password?token=${token}&mode=invite`;
    try {
      const delivery = await sendEmail({
        to: user.email,
        subject: "You've been invited to FleetOps",
        html: buildEmail({
          icon: 'invite',
          brand: user.company?.brandPrimary,
          company: user.company?.name,
          title: "You're Invited to FleetOps",
          subtitle: `You've been invited to join FleetOps, the fleet management system for ${user.company?.name || 'SSN Group'}.`,
          greeting: `Hello <strong>${user.firstName}</strong>,`,
          body: '<p style="margin:0;">An account has been created for you on FleetOps with the details below:</p>',
          details: [
            { label: 'Your role', value: String(user.role || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), pill: true },
            { label: 'Email', value: user.email },
            { label: 'Organization', value: user.company?.name || 'SSN Group' },
          ],
          ctaUrl: link,
          ctaLabel: 'Accept Invitation & Set Password',
          expires: `This invitation will expire on ${expiryText(72)}.`,
          info: { title: 'What is FleetOps?', text: 'FleetOps is our integrated fleet management platform for operations, maintenance, compliance and performance across our fleet.' },
          note: "If you weren't expecting this, you can safely ignore it.",
        }),
        text: `Your FleetOps account is ready. Set your password within 72 hours: ${link}`,
      });
      invitationSent = !delivery?.skipped;
      if (invitationSent) {
        await prisma.user.update({ where: { id: user.id }, data: { invitationSentAt: new Date() } });
      } else {
        invitationError = 'User created, but email is not configured. Add RESEND_API_KEY and RESEND_FROM to the backend environment.';
      }
    } catch (error) {
      invitationError = 'User created, but the invitation email could not be sent. Check Resend configuration and resend the invitation.';
      logger.error({ err: error, userId: user.id }, 'User invitation email failed');
    }
  }
  res.status(201).json({ success: true, data: publicUser(user), invitationSent, ...(invitationError ? { invitationError } : {}) });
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

  // Counted now (refunded by clearAttempts on success), so parallel guesses
  // can't all slip past the lock while their password checks are running.
  if (!reserveAttempt(identifier)) {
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
  if (!account || !account.isActive) throw ApiError.unauthorized('Invalid credentials');
  if (account.accountExpiresAt && account.accountExpiresAt < new Date()) throw ApiError.unauthorized('This account has expired. Contact your administrator.');

  const ok = await comparePassword(password, account.passwordHash);
  if (!ok) {
    if (lockRemainingMs(identifier) > 0) logger.warn({ identifier }, 'Account locked after repeated failures');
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
    const [stored] = await Promise.all([
      prisma.refreshToken.findUnique({ where: { token }, select: { userId: true } }).catch(() => null),
      prisma.refreshToken.updateMany({ where: { token }, data: { revoked: true } }),
    ]);
    if (stored?.userId) void logActivity({ userId: stored.userId, action: 'LOGOUT', entity: 'Auth' });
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
    const [fleetPermissions, permsSet, companyAccess, authorities, modules, keptStores, hrPermissions] = await Promise.all([
      fleetPermissionsForUser(user),
      resolveUserPermissions(user.id, req.actingCompanyId || user.companyId),
      resolveCompanyAccess(user.id),
      listAuthorities({ userId: user.id }),
      getModuleVisibility(user.companyId || null).catch(() => ({})),
      // Store keepers (of any role) get Stores & Procurement in their menu.
      prisma.storeWarehouse.count({ where: { keeperId: user.id, isActive: true } }).catch(() => 0),
      // Line managers of any role approve their team's leave.
      withLeaveApproval(user, permissionsForRole(user.role)).then((p) => withAdvanceReview(user, p)),
    ]);
    return {
      ...publicUser(user),
      hrPermissions, fleetPermissions,
      // The role ladder: the department role menus and homes follow, and the level.
      baseRole: baseRoleOf(user.role), roleLevel: roleLevel(user.role).level, roleDepartment: roleLevel(user.role).department, roleLabel: ROLE_LABELS[user.role] || null,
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
      storeKeeper: keptStores > 0,
    };
  }, { label: 'GET /api/auth/me' });

  res.json({ success: true, data });
});

/**
 * A reset link carries a fingerprint of the password it is meant to replace, so
 * it works once: after the password changes, the old link no longer matches.
 */
export const passwordFingerprint = (passwordHash) =>
  crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);

// POST /api/auth/forgot-password — emails a reset link.
// Always answers the same way, so it never reveals whether an email has an account.
export const forgotPassword = asyncHandler(async (req, res) => {
  // Email, username or truck number — the same as signing in.
  const raw = String(req.body.identifier || req.body.email || '').trim();
  const isEmail = raw.includes('@');
  const key = isEmail ? raw.toLowerCase() : raw.replace(/\s+/g, '').toUpperCase();
  const withCompany = { company: { select: { name: true, brandPrimary: true } } };
  let user = raw ? await prisma.user.findFirst({
    where: { isActive: true, ...(isEmail ? { email: { equals: key, mode: 'insensitive' } } : { username: { equals: key, mode: 'insensitive' } }) },
    include: withCompany,
  }) : null;
  if (!user && raw && !isEmail) {
    const driver = await findDriverAccountByTruckNumber(key).catch(() => null);
    if (driver?.id && driver.isActive !== false) user = await prisma.user.findUnique({ where: { id: driver.id }, include: withCompany });
  }
  // The same answer whether or not the account exists, so nobody can probe for accounts.
  const reply = { success: true, message: 'If that account exists, a reset link is on its way to its email. Accounts without an email (such as drivers): your coordinator or administrator has been asked to reset it.' };

  // No real mailbox (drivers' stand-in addresses): ask the people who can reset it.
  if (user && !canReceiveEmail(user.email)) {
    await askForPasswordReset(user).catch((err) => logger.error({ userId: user.id, err: err.message }, 'Password help request failed'));
    await logActivity({ userId: user.id, action: 'FORGOT_PASSWORD', entity: 'Auth', entityId: user.id, metadata: { channel: 'HELPERS' } }).catch(() => {});
    return res.json(reply);
  }

  if (user) {
    const token = signResetToken({ sub: user.id, pwv: passwordFingerprint(user.passwordHash) });
    const link = `${appLink(req)}/reset-password?token=${encodeURIComponent(token)}`;
    try {
      const sent = await sendEmail({
        to: user.email,
        subject: 'Reset your FleetOps password',
        html: buildEmail({
          icon: 'key',
          brand: user.company?.brandPrimary,
          company: user.company?.name,
          title: 'Reset Your Password',
          subtitle: 'We received a request to reset the password for your FleetOps account.',
          greeting: `Hello <strong>${user.firstName || 'there'}</strong>,`,
          body: '<p style="margin:0;">Use the button below to choose a new password. The link works <strong>once</strong>.</p>',
          details: [{ label: 'Account', value: user.email }],
          ctaUrl: link,
          ctaLabel: 'Reset My Password',
          expires: `This link will expire on ${expiryText(0.5)}.`,
          note: "If you didn't ask to reset your password, you can safely ignore this email. Your password won't change.",
        }),
        text: `Reset your FleetOps password (valid 30 min, works once): ${link}`,
      });
      logger.info({ userId: user.id, skipped: Boolean(sent?.skipped) }, 'Password reset requested');
      // No mail provider on a developer machine: hand the link back so the flow can be finished.
      if (sent?.skipped && env.nodeEnv !== 'production') reply.devLink = link;
    } catch (err) {
      logger.error({ userId: user.id, err: err.message }, 'Password reset email failed');
      if (env.nodeEnv !== 'production') reply.devLink = link;
    }
    await logActivity({ userId: user.id, action: 'FORGOT_PASSWORD', entity: 'Auth', entityId: user.id }).catch(() => {});
  }

  res.json(reply);
});

const BAD_LINK = 'This reset link is invalid, already used or has expired. Request a new one from the sign-in page.';

// POST /api/auth/reset-password — consumes the token and sets a new password
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  let payload;
  try { payload = verifyResetToken(token); }
  catch { throw ApiError.badRequest(BAD_LINK); }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive) throw ApiError.badRequest(BAD_LINK);
  // Already used: the password it was issued for has changed since.
  if (payload.pwv && payload.pwv !== passwordFingerprint(user.passwordHash)) throw ApiError.badRequest(BAD_LINK);
  if (await comparePassword(password, user.passwordHash).catch(() => false)) {
    throw ApiError.badRequest('Choose a password different from your current one.');
  }

  // Write only if the password is still the one the link was checked
  // against: two submissions of the same link can't both succeed.
  const changed = await prisma.user.updateMany({
    where: { id: user.id, passwordHash: user.passwordHash, isActive: true },
    data: { passwordHash: await hashPassword(password), mustChangePassword: false },
  });
  if (changed.count !== 1) throw ApiError.badRequest(BAD_LINK);
  // Sign out every device that used the old password.
  await prisma.refreshToken.updateMany({ where: { userId: user.id }, data: { revoked: true } });
  clearAttempts(user.email);
  await logActivity({ userId: user.id, action: 'RESET_PASSWORD', entity: 'Auth', entityId: user.id });

  res.json({ success: true, message: 'Password updated. You can now sign in.' });
});

export const acceptInvite = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  let payload;
  try { payload = verifyInviteToken(token); }
  catch { throw ApiError.badRequest('This invitation is invalid or has expired. Ask your administrator to send a new one.'); }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive) throw ApiError.badRequest('This invitation is invalid or has expired. Ask your administrator to send a new one.');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password), mustChangePassword: false, invitationAcceptedAt: new Date() } });
  await logActivity({ userId: user.id, action: 'ACCEPT_INVITATION', entity: 'Auth', entityId: user.id });
  res.json({ success: true, message: 'Password set. You can now sign in.' });
});

// POST /api/auth/track-invite-click  (public — silently marks the first time the link is opened)
export const trackInviteClick = asyncHandler(async (req, res) => {
  const { token } = req.body;
  if (token) {
    try {
      const payload = verifyInviteToken(token);
      await prisma.user.updateMany({
        where: { id: payload.sub, invitationClickedAt: null },
        data: { invitationClickedAt: new Date() },
      });
    } catch {
      // Silently ignore invalid / expired tokens — this is best-effort tracking.
    }
  }
  res.json({ success: true });
});

// POST /api/auth/resend-invitation  (SUPER_ADMIN / ICT_ADMIN)
export const resendInvitation = asyncHandler(async (req, res) => {
  const { userId } = req.body;
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { company: { select: { name: true, brandPrimary: true } } } });
  if (!user || !user.isActive) throw ApiError.notFound('User not found');
  if (user.invitationAcceptedAt) throw ApiError.badRequest('This user has already accepted their invitation and set a password.');

  const token = signInviteToken({ sub: user.id });
  const link = `${appLink(req)}/reset-password?token=${token}&mode=invite`;
  const delivery = await sendEmail({
    to: user.email,
    subject: 'Reminder: your FleetOps invitation is waiting',
    html: buildEmail({
      icon: 'invite',
      brand: user.company?.brandPrimary,
      company: user.company?.name,
      title: 'Your Invitation Is Waiting',
      subtitle: `Your FleetOps account for ${user.company?.name || 'SSN Group'} is set up and ready for you.`,
      greeting: `Hello <strong>${user.firstName}</strong>,`,
      body: '<p style="margin:0;">Just a reminder: set your password to start using FleetOps. If you need help, reach out to your administrator.</p>',
      details: [
        { label: 'Your role', value: String(user.role || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), pill: true },
        { label: 'Email', value: user.email },
        { label: 'Organization', value: user.company?.name || 'SSN Group' },
      ],
      ctaUrl: link,
      ctaLabel: 'Accept Invitation & Set Password',
      expires: `This invitation will expire on ${expiryText(72)}.`,
      info: { title: 'What is FleetOps?', text: 'FleetOps is our integrated fleet management platform for operations, maintenance, compliance and performance across our fleet.' },
      note: "If you weren't expecting this, you can safely ignore it.",
    }),
    text: `Reminder: your FleetOps account is ready. Set your password within 72 hours: ${link}`,
  });
  if (delivery?.skipped) throw ApiError.badRequest('Email delivery is not configured. Add RESEND_API_KEY and RESEND_FROM to the backend environment.');

  await prisma.user.update({
    where: { id: user.id },
    data: { invitationSentAt: new Date(), invitationClickedAt: null },
  });
  await logActivity({ userId: req.user?.id, action: 'RESEND_INVITATION', entity: 'User', entityId: user.id });
  res.json({ success: true, message: 'Invitation resent' });
});
