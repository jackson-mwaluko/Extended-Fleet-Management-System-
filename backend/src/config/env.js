import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve the backend's own .env regardless of the directory used to launch
// the server (for example, from the repository root or backend/).
dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../.env') });

const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
for (const key of required) {
  if (!process.env[key]) {
    // eslint-disable-next-line no-console
    console.warn(`[env] Warning: ${key} is not set. Check your .env file.`);
  }
}

/*
 * Links in emails need one website address: APP_URL, when it is a real one. Else
 * CLIENT_URL (which may list several origins for CORS, often localhost first)
 * and PUBLIC_APP_URL are searched for a real, non-local address, so a live
 * server never mails out a localhost link; localhost is used only when it is
 * the only address there is (local development).
 */
// The live website, used when a deployed server has no real address configured.
export const LIVE_SITE = 'https://fleetops.africa';

/** True on a deployed server (production, or a host such as Render that says so). */
export const isDeployed = (e = process.env) => e.NODE_ENV === 'production' || !!e.RENDER || !!e.RENDER_EXTERNAL_URL;

export function emailAppUrl(e = process.env) {
  const clean = (u) => String(u || '').trim().replace(/\/+$/, '');
  const local = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u);
  const candidates = [e.APP_URL, ...String(e.CLIENT_URLS || '').split(','), ...String(e.CLIENT_URL || '').split(','), e.PUBLIC_APP_URL].map(clean).filter(Boolean);
  const real = candidates.find((u) => !local(u));
  if (real) return real;
  // A deployed server never mails a localhost link, whatever was configured.
  if (isDeployed(e)) return LIVE_SITE;
  return candidates[0] || 'http://localhost:5173';
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  // The website address put in emails (invitations, password resets). See emailAppUrl.
  appUrl: emailAppUrl(process.env),
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_refresh_secret',
    accessExpires: process.env.JWT_ACCESS_EXPIRES || '15m',
    refreshExpires: process.env.JWT_REFRESH_EXPIRES || '7d',
  },
  smtp: {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || 'FleetOps <no-reply@fleetops.local>',
  },
  resend: {
    apiKey: process.env.RESEND_API_KEY || '',
    from: process.env.RESEND_FROM || process.env.SMTP_FROM || 'FleetOps <no-reply@fleetops.local>',
    replyTo: process.env.RESEND_REPLY_TO || '',
  },
  notificationEmails: {
    security: (process.env.SECURITY_ALERT_EMAILS || '').split(',').map((value) => value.trim()).filter(Boolean),
    criticalIncidents: (process.env.CRITICAL_INCIDENT_EMAILS || '').split(',').map((value) => value.trim()).filter(Boolean),
  },
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  // Refresh-cookie behaviour. `secure` cookies are ONLY sent over HTTPS — if you
  // deploy over plain HTTP, leaving this on silently breaks "stay logged in".
  // Set COOKIE_SECURE=false in that case. sameSite 'lax' is right for same-site
  // deployments; use 'none' (with secure=true) only for cross-site setups.
  // null = auto-detect per request (secure only on real HTTPS). Set
  // COOKIE_SECURE=true/false only if you need to force it.
  cookieSecureForced: process.env.COOKIE_SECURE === undefined || process.env.COOKIE_SECURE === ''
    ? null
    : process.env.COOKIE_SECURE === 'true',
  cookieSameSite: process.env.COOKIE_SAMESITE || 'lax',
  supabase: {
    url: process.env.SUPABASE_URL || '',
    serviceKey: process.env.SUPABASE_SERVICE_KEY || '',
  },
};

export default env;
