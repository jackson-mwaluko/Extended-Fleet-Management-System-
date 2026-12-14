import { PrismaClient } from '@prisma/client';
import logger from './logger.js';

const globalForPrisma = globalThis;

// Without an explicit `connection_limit`, Prisma sizes the pool from the
// container's detected CPU count (`2 * cpus + 1`) — on a small/1-vCPU
// container (e.g. a modest ECS Fargate task) that's a pool of just 3
// connections for the WHOLE app, shared by every concurrent request. Under
// any real traffic (plus something DB-heavy like a bulk fleet import, which
// is many sequential queries) that pool is exhausted in seconds and every
// other endpoint starts failing with "Timed out fetching a new connection
// from the connection pool". Force a sane floor here, overridable via env
// for operators who know their actual Postgres plan's connection ceiling.
function withPoolTuning(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', process.env.DATABASE_CONNECTION_LIMIT || '10');
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', process.env.DATABASE_POOL_TIMEOUT || '20');
    }
    // Prisma closes a pooled connection after 5 idle minutes by default. Through
    // the Supabase pooler every reopen costs a login lookup (pgbouncer.get_auth)
    // and a server reset (DISCARD ALL) — together the largest share of database
    // time in the query stats. Keep idle connections for 30 minutes instead.
    if (!parsed.searchParams.has('max_idle_connection_lifetime')) {
      parsed.searchParams.set('max_idle_connection_lifetime', process.env.DATABASE_IDLE_LIFETIME || '1800');
    }
    return parsed.toString();
  } catch {
    return url; // Not a standard URL (e.g. a test double) — leave it untouched.
  }
}

// DB_SLOW_QUERY_MS=500 logs every query slower than that, twice over: "Slow
// database query" is what the caller waited (connection pool + network +
// database), "Slow at the database" the database's own time. Many of the first
// and few of the second means requests are queueing for a connection.
const SLOW_MS = Number(process.env.DB_SLOW_QUERY_MS || 0);

function createClient() {
  const client = new PrismaClient({
    log: [
      ...(process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error']),
      ...(SLOW_MS > 0 ? [{ emit: 'event', level: 'query' }] : []),
    ],
    ...(process.env.DATABASE_URL ? { datasources: { db: { url: withPoolTuning(process.env.DATABASE_URL) } } } : {}),
  });
  if (SLOW_MS > 0) {
    // The database's own time (network round trip + execution), without the pool wait.
    client.$on('query', (e) => {
      const dbMs = Number(e.duration);
      if (dbMs >= SLOW_MS) logger.warn({ dbMs, sql: String(e.query).slice(0, 140) }, 'Slow at the database');
    });
    // What the caller waited, pool wait included.
    client.$use(async (params, next) => {
      const start = Date.now();
      try { return await next(params); } finally {
        const totalMs = Date.now() - start;
        if (totalMs >= SLOW_MS) logger.warn({ query: `${params.model || 'raw'}.${params.action}`, totalMs }, 'Slow database query');
      }
    });
  }
  return client;
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export default prisma;
