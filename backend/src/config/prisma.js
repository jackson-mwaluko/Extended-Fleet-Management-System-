import { PrismaClient } from '@prisma/client';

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

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    ...(process.env.DATABASE_URL ? { datasources: { db: { url: withPoolTuning(process.env.DATABASE_URL) } } } : {}),
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export default prisma;
