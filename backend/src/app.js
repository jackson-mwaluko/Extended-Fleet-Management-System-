import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';

import { env } from './config/env.js';
import logger from './config/logger.js';
import routes from './routes/index.js';
import { actingCompany } from './middleware/actingCompany.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';

const app = express();

// Behind nginx/other proxies this makes req.secure reflect the real client
// protocol, so the refresh cookie gets the right 'secure' flag.
app.set('trust proxy', 1);

app.use(helmet());
app.use(compression());

app.use(cors({
  origin: env.clientUrl,
  credentials: true,
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Acting-Company'
  ]
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use(actingCompany);

// Structured request logging (skips the SSE stream + health to avoid noise).
app.use(pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) =>
      req.url.startsWith('/api/notifications/stream') || req.url === '/api/health'
  },
  customLogLevel: (_req, res, err) =>
    err || res.statusCode >= 500 ? 'error'
      : res.statusCode >= 400 ? 'warn'
      : 'info',
}));

// Rate-limit auth endpoints against brute force.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);

// IMPORTANT:
// Health check must not depend on auth, company middleware,
// Prisma, Supabase, cookies, etc.
app.get('/api/health', (_req, res) => {
  res.status(200).json({
    success: true,
    status: 'ok',
    ts: new Date().toISOString()
  });
});

// Fleet QR codes are frontend pages. Keep this compatibility redirect so an
// old QR or a manually typed backend URL (port 4000) still opens the public UI
// instead of returning the JSON 404 handler.
app.get('/fleet/qr/:token', (req, res) => {
  const base = String(
    process.env.PUBLIC_APP_URL || env.clientUrl || 'http://localhost:5173'
  ).replace(/\/$/, '');
  res.redirect(302, `${base}/fleet/qr/${encodeURIComponent(req.params.token)}`);
});

app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);

export default app;