import logger from '../config/logger.js';
import ApiError from './ApiError.js';

// Prisma/PostgreSQL can surface a stale pooled socket as P1017 after PostgreSQL,
// a VPN, firewall, laptop sleep, or a local dev database resets a connection.
// Retrying READ work is safe and lets Prisma acquire a fresh connection. We do
// not automatically replay writes because the database may have committed a
// write before the socket was interrupted.
const TRANSIENT_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017']);
const TRANSIENT_MESSAGE = /(server has closed the connection|connection.*closed|connection.*reset|forcibly closed|broken pipe|timed out|can't reach database server|cannot reach database server)/i;

export function isTransientDatabaseError(error) {
  return TRANSIENT_CODES.has(error?.code)
    || TRANSIENT_MESSAGE.test(String(error?.message || ''))
    || TRANSIENT_MESSAGE.test(String(error?.cause?.message || ''));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withDatabaseReadRetry(operation, { label = 'database read', attempts = 3, baseDelayMs = 120 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientDatabaseError(error) || attempt >= attempts) break;
      const delayMs = baseDelayMs * attempt;
      logger.warn({ code: error?.code, attempt, attempts, delayMs, label }, 'Transient database connection error; retrying read');
      await sleep(delayMs);
    }
  }

  if (isTransientDatabaseError(lastError)) {
    logger.error({ code: lastError?.code, label }, 'Database connection remained unavailable after read retries');
    throw new ApiError(503, 'The database connection was interrupted. FleetOps retried automatically; please try again in a moment.');
  }
  throw lastError;
}

export default withDatabaseReadRetry;
