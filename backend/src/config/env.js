import dotenv from 'dotenv';
dotenv.config();

const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
for (const key of required) {
  if (!process.env[key]) {
    // eslint-disable-next-line no-console
    console.warn(`[env] Warning: ${key} is not set. Check your .env file.`);
  }
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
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
