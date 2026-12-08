import prisma from '../config/prisma.js';
import { formatPersonName, isDriverNameField } from '../utils/personName.js';

/*
 * Every driver name written to the database goes in Title Case with single
 * spaces and no stray dots, whichever screen, import or app sent it.
 * Lookups are left alone: name matching across the app is already
 * case-insensitive.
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

export function formatNamesInData(model, data) {
  if (Array.isArray(data)) return data.map((row) => formatNamesInData(model, row));
  if (!isPlain(data)) return data;
  const out = { ...data };
  for (const [key, value] of Object.entries(data)) {
    if (!isDriverNameField(model, key)) continue;
    if (typeof value === 'string') out[key] = formatPersonName(value);
    else if (isPlain(value) && typeof value.set === 'string') out[key] = { ...value, set: formatPersonName(value.set) };
  }
  return out;
}

export function nameMiddleware(params, next) {
  const args = params.args;
  if (isPlain(args) && WRITE_ACTIONS.has(params.action)) {
    if (args.data) args.data = formatNamesInData(params.model, args.data);
    if (params.action === 'upsert') {
      if (args.create) args.create = formatNamesInData(params.model, args.create);
      if (args.update) args.update = formatNamesInData(params.model, args.update);
    }
  }
  return next(params);
}

/** Called once at start-up. */
export function installNameFormat(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__nameFormat) return false;
  client.__nameFormat = true;
  client.$use(nameMiddleware);
  return true;
}
