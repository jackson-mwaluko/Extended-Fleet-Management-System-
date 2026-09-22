import { env } from '../config/env.js';

export const notFound = (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
};

function publicErrorMessage(err, statusCode) {
  const raw = String(err.message || '');
  const code = String(err.code || '');
  if (code === 'P2024' || /connection pool/i.test(raw)) {
    return 'The database is busy. Please retry the import in a moment.';
  }
  if (['P1001', 'P1017'].includes(code) || /Can't reach database|ENOTFOUND|database server.*unreachable|server has closed the connection/i.test(raw)) {
    return 'Cannot reach the database. Check that PostgreSQL is running.';
  }
  if (statusCode >= 500 && env.nodeEnv !== 'development') return 'Internal server error';
  return raw || 'Internal server error';
}

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  const statusCode = err.statusCode || (['P1001', 'P1017', 'P2024'].includes(String(err.code || '')) ? 503 : 500);
  if (statusCode >= 500) {
    // Always retain the real server-side failure. Production responses remain
    // sanitized below, but operators must not be left with a silent 500.
    // eslint-disable-next-line no-console
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }
  const payload = {
    success: false,
    message: publicErrorMessage(err, statusCode),
  };
  if (err.details) payload.details = err.details;
  if (env.nodeEnv === 'development' && statusCode === 500) {
    payload.stack = err.stack;
  }
  res.status(statusCode).json(payload);
};
