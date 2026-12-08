import prisma from '../config/prisma.js';
import { formatPhone, isPhoneField, phoneVariants } from '../utils/phone.js';

/*
 * Every phone number written to the database goes in as +255 XXX XXX XXX,
 * whichever screen, import or app sent it — one rule in one place instead of
 * one per form.
 *
 * Lookups by phone ("where: { phone: '0712345678' }") are widened to every
 * way that number may already be stored, so records saved before this format
 * existed are still found.
 */

const WRITE_ACTIONS = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert']);
// Only plain objects ({...} literals) are walked. A Prisma Decimal, Date, Buffer
// or any other class instance is a value: copying its fields into a new object
// would turn it into something Prisma cannot write.
const isPlain = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Format phone values in a create/update payload (nested writes too). */
export function formatPhonesInData(data) {
  if (Array.isArray(data)) return data.map(formatPhonesInData);
  if (!isPlain(data)) return data;
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (isPhoneField(key) && typeof value === 'string') out[key] = formatPhone(value);
    else if (isPhoneField(key) && isPlain(value) && typeof value.set === 'string') out[key] = { ...value, set: formatPhone(value.set) };
    else if (isPlain(value) || Array.isArray(value)) out[key] = formatPhonesInData(value);
    else out[key] = value;
  }
  return out;
}

/** Widen phone equality in a where clause to the number's stored variants. */
export function widenPhonesInWhere(where) {
  if (Array.isArray(where)) return where.map(widenPhonesInWhere);
  if (!isPlain(where)) return where;
  const out = {};
  for (const [key, value] of Object.entries(where)) {
    if (isPhoneField(key) && typeof value === 'string' && value.trim()) out[key] = { in: phoneVariants(value) };
    else if (isPhoneField(key) && isPlain(value) && typeof value.equals === 'string' && value.equals.trim() && !value.mode) {
      const { equals, ...rest } = value;
      out[key] = { ...rest, in: phoneVariants(equals) };
    } else if (isPlain(value) || Array.isArray(value)) out[key] = widenPhonesInWhere(value);
    else out[key] = value;
  }
  return out;
}

export function phoneMiddleware(params, next) {
  const args = params.args;
  if (isPlain(args)) {
    if (WRITE_ACTIONS.has(params.action)) {
      if (args.data) args.data = formatPhonesInData(args.data);
      if (params.action === 'upsert') {
        if (args.create) args.create = formatPhonesInData(args.create);
        if (args.update) args.update = formatPhonesInData(args.update);
      }
    }
    // A unique lookup (findUnique / update / upsert / delete) must keep its exact shape.
    const uniqueWhere = /^(findUnique|findUniqueOrThrow|update|upsert|delete)$/.test(params.action);
    if (args.where && !uniqueWhere) args.where = widenPhonesInWhere(args.where);
  }
  return next(params);
}

/** Called once at start-up. */
export function installPhoneFormat(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__phoneFormat) return false;
  client.__phoneFormat = true;
  client.$use(phoneMiddleware);
  return true;
}
