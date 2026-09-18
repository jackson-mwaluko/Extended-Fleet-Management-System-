import { env } from '../config/env.js';

export const notFound = (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
};

function publicErrorMessage(err, statusCode) {
  const raw = String(err.message || '');
  if (/prisma\.|Can't reach database|ENOTFOUND|tenant\/user|database server|P1001|P1017/i.test(raw)) {
    return 'Cannot reach the database. Check that PostgreSQL is running.';
  }
  if (statusCode >= 500 && env.nodeEnv !== 'development') return 'Internal server error';
  return raw || 'Internal server error';
}

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  const statusCode = err.statusCode || 500;
  const payload = {
    success: false,
    message: publicErrorMessage(err, statusCode),
  };
  if (err.details) payload.details = err.details;
  if (env.nodeEnv === 'development' && statusCode === 500) {
    payload.stack = err.stack;
    // eslint-disable-next-line no-console
    console.error(err);
  }
  res.status(statusCode).json(payload);
};
