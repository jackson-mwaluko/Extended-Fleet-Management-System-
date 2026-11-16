/*
 * Which columns a person has chosen to hide on a table (the compliance
 * registers: trucks, trailers, drivers), saved per person so the choice
 * follows them to any browser or device.
 *
 * Stored in the key/value Setting table — `prefs:<userId>:columns:<table>` →
 * JSON array of hidden column keys — so no schema change is needed. Hidden,
 * not visible: a column added later (a new document the company starts
 * requiring) then shows up by default instead of silently staying out.
 */
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';

const TABLE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const MAX_COLUMNS = 80;
export const columnsKey = (userId, table) => `prefs:${userId}:columns:${table}`;

function tableOf(req) {
  const table = String(req.params.table || '').toLowerCase();
  if (!TABLE.test(table)) throw ApiError.badRequest('Unknown table');
  return table;
}

/** A clean list of column keys: strings, trimmed, unique, bounded. */
export function cleanHidden(value) {
  if (!Array.isArray(value)) throw ApiError.badRequest('hidden must be a list of column keys');
  return [...new Set(value.map((v) => String(v ?? '').trim()).filter((v) => v && v.length <= 80))].slice(0, MAX_COLUMNS);
}

export const getTableColumns = asyncHandler(async (req, res) => {
  const table = tableOf(req);
  const row = await prisma.setting.findUnique({ where: { key: columnsKey(req.user.id, table) } }).catch(() => null);
  let hidden = [];
  try { hidden = row ? cleanHidden(JSON.parse(row.value)) : []; } catch { hidden = []; }
  res.json({ success: true, data: { table, hidden, saved: !!row } });
});

export const setTableColumns = asyncHandler(async (req, res) => {
  const table = tableOf(req);
  const hidden = cleanHidden(req.body?.hidden);
  const key = columnsKey(req.user.id, table);
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(hidden) }, update: { value: JSON.stringify(hidden) } });
  res.json({ success: true, data: { table, hidden, saved: true } });
});
