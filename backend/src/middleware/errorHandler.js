import { env } from '../config/env.js';
import logger from '../config/logger.js';

const SENSITIVE_KEY = /password|token|secret|authorization|cookie|nationalid|passport|bank|account|salary|document|attachment|photo|file|buffer/i;
const SAFE_VALUE_KEY = /^(id|companyId|vehicleId|driverId|trailerId|tripId|shipmentNumber|status|action|type|kind|scope|page|limit|dateFrom|dateTo)$/i;

function safeObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) { result[key] = '[redacted]'; continue; }
    if (SAFE_VALUE_KEY.test(key) && ['string', 'number', 'boolean'].includes(typeof item)) result[key] = String(item).slice(0, 200);
  }
  return result;
}

function operationName(err, req) {
  if (err.operation) return String(err.operation);
  if (err.code && String(err.code).startsWith('P')) return `database:${err.meta?.modelName || err.code}`;
  const stack = String(err.stack || '');
  if (/storage\.service|supabase|s3|upload/i.test(stack) || req.file) return 'storage/upload';
  return `${req.method} ${req.route?.path || req.path || req.originalUrl}`;
}

function safePrismaMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const allowed = ['modelName', 'target', 'field_name', 'column_name', 'table'];
  return Object.fromEntries(allowed.filter((key) => meta[key] != null).map((key) => [key, meta[key]]));
}

export const notFound = (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}`, requestId: req.id || null });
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
  if (statusCode >= 500 && env.nodeEnv !== 'development' && !err.expose) return 'Internal server error';
  return raw || 'Internal server error';
}

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  const statusCode = err.statusCode || (['P1001', 'P1017', 'P2024'].includes(String(err.code || '')) ? 503 : 500);
  const requestId = req.id || req.headers?.['x-request-id'] || null;
  const log = req.log || logger;
  const logContext = {
    err,
    requestId,
    statusCode,
    method: req.method,
    endpoint: req.originalUrl,
    route: req.route?.path || null,
    operation: operationName(err, req),
    userId: req.user?.id || null,
    userRole: req.user?.role || null,
    companyId: req.actingCompanyId || req.body?.companyId || req.user?.companyId || null,
    prismaCode: err.code || null,
    prismaMeta: safePrismaMeta(err.meta),
    safeRequest: {
      params: safeObject(req.params),
      query: safeObject(req.query),
      body: safeObject(req.body),
      upload: req.file ? { field: req.file.fieldname, mimeType: req.file.mimetype, size: req.file.size } : null,
    },
  };
  if (statusCode >= 500 && !err.expose) log.error(logContext, 'API request failed');
  else log.warn(logContext, 'API request rejected');
  const payload = {
    success: false,
    message: publicErrorMessage(err, statusCode),
    requestId,
  };
  if (err.details) payload.details = err.details;
  if (env.nodeEnv === 'development' && statusCode === 500) {
    payload.stack = err.stack;
  }
  res.status(statusCode).json(payload);
};
