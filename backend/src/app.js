import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { randomUUID } from 'node:crypto';

import { env } from './config/env.js';
import logger from './config/logger.js';
import routes from './routes/index.js';
import { ASK_BODY_LIMIT } from './services/ai/attachments.js';
import { actingCompany } from './middleware/actingCompany.js';
import { clientContext } from './middleware/clientContext.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';

const app = express();

// Behind AWS load balancer / proxy.
// Makes req.secure reflect the original HTTPS request.
app.set('trust proxy', 1);

// ─────────────────────────────────────────────
// Security / compression
// ─────────────────────────────────────────────

app.use(helmet());
app.use(compression());

// ─────────────────────────────────────────────
// CORS
// Supports multiple frontend URLs:
// - fleetops.africa
// - Amplify URL
// - localhost during development
// ─────────────────────────────────────────────

const allowedOrigins = String(
  process.env.CLIENT_URLS ||
  process.env.CLIENT_URL ||
  env.clientUrl ||
  'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

// Add local network frontend
allowedOrigins.push('http://192.168.3.229:5173');

// The site answers at both https://www.fleetops.africa and https://fleetops.africa:
// allowing one allows its twin, so either address works whichever one is listed.
for (const origin of [...allowedOrigins]) {
  const twin = wwwTwin(origin);
  if (twin && !allowedOrigins.includes(twin)) allowedOrigins.push(twin);
}

/** https://www.x.com ⇄ https://x.com (real https domains only; never localhost or an IP). */
export function wwwTwin(origin) {
  const m = /^https:\/\/(www\.)?([a-z0-9-]+(\.[a-z0-9-]+)+)(:\d+)?$/i.exec(String(origin || ''));
  if (!m || /^\d+(\.\d+){3}$/.test(m[2])) return null;
  return `https://${m[1] ? '' : 'www.'}${m[2]}${m[4] || ''}`;
}

const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function isAllowedOrigin(origin) {
  const normalizedOrigin = origin.replace(/\/$/, '');
  if (allowedOrigins.includes(normalizedOrigin)) return true;
  // Vite may pick 5174+ when 5173 is busy — allow any localhost port in dev.
  if (env.nodeEnv !== 'production' && LOCAL_DEV_ORIGIN.test(normalizedOrigin)) return true;
  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests without Origin header:
      // health checks, Postman, server-to-server, etc.
      if (!origin) {
        return callback(null, true);
      }

      if (isAllowedOrigin(origin)) {
        return callback(null, true);
      }

      logger.warn(
        {
          origin,
          allowedOrigins,
        },
        'CORS blocked origin'
      );

      return callback(new Error('Origin not allowed by CORS'));
    },

    credentials: true,

    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Acting-Company',
      'X-Request-ID',
      'X-Geo',
      'X-Geo-Status',
      'X-Salary-Reveal',
      'Cache-Control', // an explicit refresh asks server-side caches for a rebuild
    ],

    exposedHeaders: ['X-Request-ID'],

    methods: [
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ],
  })
);

// ─────────────────────────────────────────────
// Request parsers
// ─────────────────────────────────────────────

// An AI question can carry a few files (base64): a larger limit on that route
// only. It parses first, and the general parser then leaves the body alone.
app.use('/api/ai/assistant/ask', express.json({ limit: ASK_BODY_LIMIT }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ─────────────────────────────────────────────
// Health check
//
// Keep this BEFORE actingCompany and other
// middleware that may depend on Prisma/database.
// ─────────────────────────────────────────────

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'fleet-management-api',
    ts: new Date().toISOString(),
  });
});

// Optional root route so opening the ECS URL directly
// shows something useful instead of a 404.
app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    service: 'Fleet Management System API',
    status: 'running',
  });
});

// ─────────────────────────────────────────────
// Request logging
// ─────────────────────────────────────────────

app.use(
  pinoHttp({
    logger,

    genReqId: (req, res) => {
      const supplied = String(req.headers['x-request-id'] || '').trim();
      const requestId = supplied && /^[a-zA-Z0-9._:-]{8,128}$/.test(supplied) ? supplied : randomUUID();
      res.setHeader('X-Request-ID', requestId);
      return requestId;
    },

    autoLogging: {
      ignore: (req) =>
        req.url.startsWith('/api/notifications/stream') ||
        req.url === '/api/health',
    },

    customLogLevel: (_req, res, err) =>
      err || res.statusCode >= 500
        ? 'error'
        : res.statusCode >= 400
          ? 'warn'
          : 'info',
  })
);

// ─────────────────────────────────────────────
// Acting company middleware
// ─────────────────────────────────────────────

app.use(actingCompany);
// Web or mobile app (and which phone), for the activity log.
app.use(clientContext);

// ─────────────────────────────────────────────
// Authentication rate limiting
// ─────────────────────────────────────────────

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);

// ─────────────────────────────────────────────
// Fleet QR compatibility redirect
// ─────────────────────────────────────────────

app.get('/fleet/qr/:token', (req, res) => {
  // One address (CLIENT_URL may list several): the same one emails use.
  const base = String(process.env.PUBLIC_APP_URL || env.appUrl).split(',')[0].trim().replace(/\/$/, '');

  res.redirect(
    302,
    `${base}/fleet/qr/${encodeURIComponent(req.params.token)}`
  );
});

// ─────────────────────────────────────────────
// API routes
// ─────────────────────────────────────────────

app.use('/api', routes);

// ─────────────────────────────────────────────
// 404 + global error handler
// ─────────────────────────────────────────────

app.use(notFound);
app.use(errorHandler);

export default app;
