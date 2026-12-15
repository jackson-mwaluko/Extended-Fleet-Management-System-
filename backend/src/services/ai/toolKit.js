/*
 * Shared pieces for the AI assistant's read-only tools.
 */
import ApiError from '../../utils/ApiError.js';

/**
 * Run an Express handler in-process as the asking user and return its JSON
 * body. Any error the handler raises (403, 404, 400) comes back as thrown.
 */
export function callHandler(handler, req, { query = {}, params = {}, body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const sub = Object.create(req);
    sub.query = query; sub.params = params; sub.body = body;
    let status = 200;
    const res = {
      status(c) { status = c; return res; },
      setHeader() { return res; },
      json(out) { if (status >= 400) reject(new ApiError(status, out?.message || 'Request failed')); else resolve(out); return res; },
      send() { reject(new ApiError(500, 'Unexpected response')); return res; },
      end() { reject(new ApiError(500, 'Unexpected response')); return res; },
    };
    Promise.resolve(handler(sub, res, (err) => (err ? reject(err) : reject(new ApiError(500, 'No response'))))).catch(reject);
  });
}

/** Pass the request through route middleware (module, role, permission checks). Resolves true or false. */
export async function passesGuards(guards, req) {
  for (const g of guards || []) {
    // eslint-disable-next-line no-await-in-loop
    const ok = await new Promise((resolve) => {
      Promise.resolve(g(Object.create(req), {}, (err) => resolve(!err))).catch(() => resolve(false));
    });
    if (!ok) return false;
  }
  return true;
}

/**
 * A route guard run as the GET request it protects. The assistant's own
 * request is a POST to /ai/assistant/ask, and some guards look at the method
 * and path (executiveModuleAccess picks the permission by path and refuses
 * executives anything but reads), so they see the page's route instead.
 */
export function asGet(guard, { path = '/', baseUrl = '', query = {} } = {}) {
  return (req, res, next) => {
    const view = Object.create(req);
    Object.defineProperty(view, 'method', { value: 'GET' });
    Object.defineProperty(view, 'path', { value: path });
    Object.defineProperty(view, 'baseUrl', { value: baseUrl });
    Object.defineProperty(view, 'query', { value: query });
    return guard(view, res, next);
  };
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
export function period(input) {
  const from = String(input?.from || ''); const to = String(input?.to || '');
  if (!dateRe.test(from) || !dateRe.test(to)) throw ApiError.badRequest('from and to must be dates (YYYY-MM-DD)');
  if (from > to) throw ApiError.badRequest('from must be on or before to');
  return { from, to };
}
const nonEmpty = (o) => o && Object.values(o).some((v) => Number(v) > 0);
export const unconvertedCaveat = (u, where) => (nonEmpty(u) ? [`${where}: amounts in ${Object.entries(u).filter(([, v]) => Number(v) > 0).map(([c, v]) => `${c} ${Math.round(v).toLocaleString('en')}`).join(', ')} have no exchange rate and are left out`] : []);
export const skippedCaveat = (n) => (n > 0 ? [`${n} document${n === 1 ? '' : 's'} could not be posted and are not in these figures`] : []);
export const top = (rows, n, key) => [...(rows || [])].sort((a, b) => Math.abs(Number(b[key]) || 0) - Math.abs(Number(a[key]) || 0)).slice(0, n);
export const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
/** A date (Date or string) as YYYY-MM-DD; '' when missing (pure). */
export const day = (v) => { if (!v) return ''; const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10); };
export const num = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);

/** Stable stand-ins for people's names inside one result: "Driver 1", "Driver 2"... (pure). */
export function pseudonyms(prefix = 'Driver') {
  const map = new Map();
  return (key) => {
    if (!key) return null;
    if (!map.has(key)) map.set(key, `${prefix} ${map.size + 1}`);
    return map.get(key);
  };
}

export const PERIOD_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['from', 'to'],
  properties: { from: { type: 'string', description: 'First day, YYYY-MM-DD' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD' } },
};
export const NONE_SCHEMA = { type: 'object', additionalProperties: false, properties: {} };
