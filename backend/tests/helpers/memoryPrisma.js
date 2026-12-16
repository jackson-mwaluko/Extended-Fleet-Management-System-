/*
 * A small in-memory stand-in for Prisma, enough for service tests that need
 * real reads after writes: where filters (equals, in, not, lt/lte/gt/gte,
 * contains, startsWith, OR/AND, relation some/is), include of has-many
 * relations, orderBy on one field, create/update/upsert/delete/count, and
 * $transaction / $executeRaw. Declare relations as
 *   { correspondence: { routes: ['correspondenceRoute', 'correspondenceId'] } }
 * and back-references as
 *   { correspondenceRoute: { correspondence: ['correspondence', 'correspondenceId', 'one'] } }.
 */
import { vi } from 'vitest';

export function memoryPrisma({ relations = {}, defaults = {} } = {}) {
  const tables = {};
  let seq = 0;
  const rows = (name) => (tables[name] ||= []);

  const cmp = (a, b) => (a instanceof Date ? a.getTime() : a) - (b instanceof Date ? b.getTime() : b);
  function matches(name, row, where = {}) {
    return Object.entries(where || {}).every(([k, v]) => {
      if (k === 'OR') return v.some((w) => matches(name, row, w));
      if (k === 'AND') return (Array.isArray(v) ? v : [v]).every((w) => matches(name, row, w));
      if (k === 'NOT') return !matches(name, row, v);
      const rel = relations[name]?.[k];
      if (rel) {
        const [other, fk, one] = rel;
        if (one) {
          const target = rows(other).find((r) => r.id === row[fk]);
          return target ? matches(other, target, v.is || v) : false;
        }
        const children = rows(other).filter((r) => r[fk] === row.id);
        if (v.some) return children.some((c) => matches(other, c, v.some));
        if (v.none) return !children.some((c) => matches(other, c, v.none));
        if (v.every) return children.every((c) => matches(other, c, v.every));
        return true;
      }
      const val = row[k] ?? null;
      if (v === null) return val === null;
      if (v instanceof Date) return val instanceof Date && val.getTime() === v.getTime();
      if (typeof v === 'object') {
        if ('in' in v && !v.in.includes(val)) return false;
        if ('notIn' in v && v.notIn.includes(val)) return false;
        if ('not' in v && (v.not === null ? val === null : val === v.not)) return false;
        if ('lt' in v && !(val != null && cmp(val, v.lt) < 0)) return false;
        if ('lte' in v && !(val != null && cmp(val, v.lte) <= 0)) return false;
        if ('gt' in v && !(val != null && cmp(val, v.gt) > 0)) return false;
        if ('gte' in v && !(val != null && cmp(val, v.gte) >= 0)) return false;
        if ('contains' in v && !String(val ?? '').toLowerCase().includes(String(v.contains).toLowerCase())) return false;
        if ('startsWith' in v && !String(val ?? '').startsWith(v.startsWith)) return false;
        if ('equals' in v && val !== v.equals) return false;
        // Scalar lists (String[]): has.
        if ('has' in v && !(Array.isArray(val) && val.includes(v.has))) return false;
        return true;
      }
      return val === v;
    });
  }

  function withInclude(name, row, include) {
    if (!row || !include) return row ? { ...row } : row;
    const out = { ...row };
    for (const [k, spec] of Object.entries(include)) {
      const rel = relations[name]?.[k];
      if (!rel) continue;
      const [other, fk, one] = rel;
      const nested = spec && typeof spec === 'object' ? spec.include : undefined;
      if (one) { out[k] = withInclude(other, rows(other).find((r) => r.id === row[fk]) || null, nested); continue; }
      let kids = rows(other).filter((r) => r[fk] === row.id);
      if (spec?.where) kids = kids.filter((r) => matches(other, r, spec.where));
      if (spec?.orderBy) kids = order(kids, spec.orderBy);
      out[k] = kids.map((r) => withInclude(other, r, nested));
    }
    return out;
  }

  // Ids carry a sequence number, so ties on a time sort in insertion order, as cuids do.
  const idNo = (id) => Number(String(id).split('-').pop()) || 0;
  const order = (list, orderBy) => {
    const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).map((o) => Object.entries(o)[0]);
    if (!keys.length) return list;
    return [...list].sort((a, b) => {
      for (const [field, dir] of keys) {
        const x = a[field]; const y = b[field];
        let c = x == null && y == null ? 0 : x == null ? -1 : y == null ? 1
          : field === 'id' ? idNo(x) - idNo(y) : typeof x === 'string' ? x.localeCompare(y) : cmp(x, y);
        if (dir === 'desc') c = -c;
        if (c) return c;
      }
      return 0;
    });
  };

  const uniqueWhere = (where) => {
    const out = {};
    for (const [k, v] of Object.entries(where)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !('in' in v)) Object.assign(out, v); else out[k] = v;
    }
    return out;
  };

  const apply = (row, data) => {
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      row[k] = v && typeof v === 'object' && 'increment' in v ? (row[k] || 0) + v.increment : v;
    }
    row.updatedAt = new Date();
    return row;
  };

  const model = (name) => ({
    findUnique: vi.fn(async ({ where, include, select } = {}) => withInclude(name, rows(name).find((r) => matches(name, r, uniqueWhere(where))), include || select)),
    findFirst: vi.fn(async ({ where, orderBy, include, select } = {}) => withInclude(name, order(rows(name).filter((r) => matches(name, r, where)), orderBy)[0], include || select)),
    findMany: vi.fn(async ({ where, orderBy, include, select, take, skip = 0 } = {}) => order(rows(name).filter((r) => matches(name, r, where)), orderBy).slice(skip, take ? skip + take : undefined).map((r) => withInclude(name, r, include || select))),
    count: vi.fn(async ({ where } = {}) => rows(name).filter((r) => matches(name, r, where)).length),
    aggregate: vi.fn(async ({ where, _sum = {} } = {}) => {
      const list = rows(name).filter((r) => matches(name, r, where));
      return { _sum: Object.fromEntries(Object.keys(_sum).map((f) => [f, list.length ? list.reduce((t, r) => t + Number(r[f] || 0), 0) : null])) };
    }),
    groupBy: vi.fn(async ({ by, where, _sum = {}, _count = null } = {}) => {
      const groups = new Map();
      for (const r of rows(name).filter((x) => matches(name, x, where))) {
        const key = JSON.stringify(by.map((f) => r[f]));
        if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(by.map((f) => [f, r[f]])), _sum: Object.fromEntries(Object.keys(_sum).map((f) => [f, 0])), ...(_count ? { _count: { _all: 0 } } : {}) });
        const g = groups.get(key);
        for (const f of Object.keys(_sum)) g._sum[f] += Number(r[f] || 0);
        if (_count) g._count._all += 1; // as Prisma: _count: { _all: n }
      }
      return [...groups.values()];
    }),
    create: vi.fn(async ({ data }) => {
      // Nested children: { items: { create: [...] } } for a has-many relation.
      const nested = [];
      const own = {};
      for (const [k, v] of Object.entries(data)) {
        const rel = relations[name]?.[k];
        if (rel && !rel[2] && v && typeof v === 'object' && 'create' in v) nested.push([rel, Array.isArray(v.create) ? v.create : [v.create]]);
        else own[k] = v;
      }
      const row = { id: `${name}-${++seq}`, createdAt: new Date(), updatedAt: new Date(), ...(defaults[name] || {}), ...own };
      rows(name).push(row);
      for (const [[other, fk], list] of nested) {
        for (const child of list) rows(other).push({ id: `${other}-${++seq}`, createdAt: new Date(), ...(defaults[other] || {}), ...child, [fk]: row.id });
      }
      return { ...row };
    }),
    createMany: vi.fn(async ({ data }) => { for (const d of data) rows(name).push({ id: `${name}-${++seq}`, ...(defaults[name] || {}), ...d }); return { count: data.length }; }),
    update: vi.fn(async ({ where, data }) => {
      const row = rows(name).find((r) => matches(name, r, uniqueWhere(where)));
      if (!row) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      return { ...apply(row, data) };
    }),
    updateMany: vi.fn(async ({ where, data }) => { const list = rows(name).filter((r) => matches(name, r, where)); list.forEach((r) => apply(r, data)); return { count: list.length }; }),
    upsert: vi.fn(async ({ where, update, create }) => {
      const row = rows(name).find((r) => matches(name, r, uniqueWhere(where)));
      if (row) return { ...apply(row, update) };
      const fresh = { id: `${name}-${++seq}`, createdAt: new Date(), ...(defaults[name] || {}), ...create };
      rows(name).push(fresh);
      return { ...fresh };
    }),
    delete: vi.fn(async ({ where }) => {
      const i = rows(name).findIndex((r) => matches(name, r, uniqueWhere(where)));
      if (i < 0) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      return rows(name).splice(i, 1)[0];
    }),
    deleteMany: vi.fn(async ({ where } = {}) => { const keep = rows(name).filter((r) => !matches(name, r, where)); const n = rows(name).length - keep.length; tables[name] = keep; return { count: n }; }),
  });

  const client = new Proxy({ tables }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === '$transaction') return (target.$transaction = vi.fn(async (fn) => (Array.isArray(fn) ? Promise.all(fn) : fn(client))));
      if (prop === '$executeRaw') return (target.$executeRaw = vi.fn(async () => 1));
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      target[prop] = model(prop);
      return target[prop];
    },
  });
  return client;
}
