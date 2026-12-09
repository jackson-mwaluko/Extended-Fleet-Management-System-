/*
 * One bulk import at a time, per company.
 *
 * Why this exists: a bulk import streams progress while it writes, but it
 * loads ALL of its matching data (trucks, trailers, drivers, assignments)
 * once, up front. Every "does this driver already exist?" decision is then
 * answered from that snapshot.
 *
 * So when a second import starts while the first is still writing, the second
 * one's snapshot was taken before those rows existed. It finds no match for
 * any of them and creates a whole second set of records. That is exactly how
 * 572 drivers became 1,089 on 10 Nov 2026: the browser reported a network
 * error, the operator uploaded the same OPS sheet again, and the first run was
 * still going — the stream had dropped, but the import had not.
 *
 * Dropping the connection deliberately does NOT stop the import (see the
 * `send` helper in importExportController), because a half-written fleet is
 * worse than a finished one the operator could not watch. The cost of that
 * choice is that a retry must be refused rather than merely discouraged.
 */

import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import { ApiError } from '../../utils/ApiError.js';

/** companyId -> { kind, startedAt, userId } */
const active = new Map();

/**
 * A stuck entry must never lock a company out forever. Nothing should hold the
 * lock this long: the 595-truck OPS import above ran in about four minutes.
 */
const STALE_AFTER_MS = 30 * 60 * 1000;

function describeAge(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * Take the import lock for a company.
 *
 * @returns {() => void} release — safe to call more than once; call it in a
 *   `finally` so a thrown row or a dead client still frees the company.
 * @throws {ApiError} 409 when an import is already running for that company.
 */
export function acquireImportLock(companyId, kind, userId) {
  const held = active.get(companyId);
  if (held && Date.now() - held.startedAt < STALE_AFTER_MS) {
    const age = describeAge(Date.now() - held.startedAt);
    const same = held.userId && held.userId === userId;
    throw new ApiError(409, same
      ? `Your ${held.kind} import is still running — it started ${age} ago and is still writing, even if this page stopped showing progress. Wait for it to finish, then refresh and check the result before uploading again. Uploading now would create a duplicate of every row.`
      : `Another ${held.kind} import for this company is still running (started ${age} ago). Wait for it to finish before starting yours, or the two runs will create duplicate records.`);
  }
  const token = { kind, startedAt: Date.now(), userId };
  active.set(companyId, token);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (active.get(companyId) === token) active.delete(companyId);
  };
}

/** For diagnostics/tests. */
export function activeImport(companyId) {
  const held = active.get(companyId);
  if (!held || Date.now() - held.startedAt >= STALE_AFTER_MS) return null;
  return { ...held };
}

/*
 * The Map above only sees imports in this Node process. The same lock is also
 * kept as a database row ("Setting" key importLock:<companyId>) claimed with
 * one conditional UPDATE, so a second backend process or a restarted one
 * refuses too. The row is free when its value is empty or it was last
 * claimed longer ago than STALE_AFTER_MS.
 */
const dbLockKey = (companyId) => `importLock:${companyId}`;

/** Claim the company's import lock row. Returns release(), or throws 409. */
export async function acquireImportLockDb(companyId, kind, userId) {
  const key = dbLockKey(companyId);
  const value = JSON.stringify({ kind, userId: userId || null, startedAt: Date.now(), token: crypto.randomUUID() });
  await prisma.setting.upsert({ where: { key }, update: {}, create: { key, value: '' } });
  const claimed = await prisma.setting.updateMany({
    where: { key, OR: [{ value: '' }, { updatedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } }] },
    data: { value },
  });
  if (claimed.count !== 1) {
    const row = await prisma.setting.findUnique({ where: { key } }).catch(() => null);
    let held = {};
    try { held = JSON.parse(row?.value || '{}'); } catch { /* unreadable: generic message */ }
    const age = describeAge(Date.now() - (Number(held.startedAt) || Date.now()));
    const same = held.userId && held.userId === userId;
    throw new ApiError(409, same
      ? `Your ${held.kind || 'previous'} import is still running — it started ${age} ago and is still writing, even if this page stopped showing progress. Wait for it to finish, then refresh and check the result before uploading again. Uploading now would create a duplicate of every row.`
      : `Another ${held.kind || ''} import for this company is still running (started ${age} ago). Wait for it to finish before starting yours, or the two runs will create duplicate records.`.replace('  ', ' '));
  }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    // Only clear our own claim (a stale-expired one may have been taken over).
    await prisma.setting.updateMany({ where: { key, value }, data: { value: '' } }).catch(() => {});
  };
}
