/*
 * New trucks, trailers and drivers, for Compliance.
 *
 * When one is added anywhere in the system (the register, a bulk import, the
 * HR feed…), the Compliance Manager and Compliance Officers get a notification
 * so they can add its documents. And the Compliance pages list what was added
 * in the last 30 days that still has no documents at all.
 *
 * The notice is sent from a Prisma middleware, so every way of adding one is
 * covered. Creates are gathered for a few seconds and sent as one notice per
 * company and kind ("12 new trailers added"), and only once the rows are
 * really saved — a create inside a transaction that rolls back sends nothing.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';

export const COMPLIANCE_ROLES = ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'];
export const NEW_ASSET_DAYS = 30;
// The list starts the day it went live. Everything already in the system then
// (all drivers were loaded by 01:30 EAT on 17 Nov 2026, none with documents
// yet) is the registers' job, not "new" — otherwise the card would open with
// 559 drivers.
export const NEW_ASSET_START = new Date('2026-11-17T02:00:00+03:00');

export const KINDS = {
  VEHICLE: { model: 'vehicle', one: 'truck', many: 'trucks', path: '/compliance/trucks', fk: 'vehicleId' },
  TRAILER: { model: 'trailer', one: 'trailer', many: 'trailers', path: '/compliance/trailers', fk: 'trailerId' },
  DRIVER: { model: 'driverProfile', one: 'driver', many: 'drivers', path: '/compliance/drivers', fk: 'driverId' },
};
const MODEL_TO_TYPE = { Vehicle: 'VEHICLE', Trailer: 'TRAILER', DriverProfile: 'DRIVER' };
const SELECT = {
  VEHICLE: { id: true, companyId: true, registrationNumber: true, createdAt: true, createdById: true },
  TRAILER: { id: true, companyId: true, registrationNumber: true, createdAt: true, createdById: true },
  DRIVER: { id: true, companyId: true, employeeId: true, operationalName: true, externalName: true, licenceNumber: true, createdAt: true, createdById: true },
};

/** Each row with a label people recognise: the plate, or the driver's name. */
async function withLabels(ownerType, rows) {
  if (ownerType !== 'DRIVER') return rows.map((r) => ({ ...r, label: r.registrationNumber || 'Unnamed' }));
  const ids = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
  const people = ids.length
    ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }).catch(() => [])
    : [];
  const byId = new Map(people.map((p) => [p.id, `${p.firstName || ''} ${p.lastName || ''}`.trim()]));
  return rows.map((r) => ({ ...r, label: r.operationalName || byId.get(r.employeeId) || r.externalName || r.licenceNumber || 'Unnamed driver' }));
}

/** The company's Compliance Manager(s) and Officers. */
export async function complianceRecipients(companyId) {
  return prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: COMPLIANCE_ROLES },
      ...(companyId ? { OR: [{ companyId }, { employee: { is: { companyId } } }] } : {}),
    },
    select: { id: true },
  }).catch(() => []);
}

/** Tell Compliance about these new ones (one kind, one company). Returns how many people were told. */
export async function announceNewAssets(ownerType, companyId, items) {
  const kind = KINDS[ownerType];
  if (!kind || !items?.length) return 0;
  const recipients = await complianceRecipients(companyId);
  if (!recipients.length) return 0;
  const one = items.length === 1;
  const names = items.slice(0, 5).map((i) => i.label).join(', ');
  const title = one ? `New ${kind.one} added: ${items[0].label}` : `${items.length} new ${kind.many} added`;
  const message = one
    ? `Add the compliance documents for ${kind.one} ${items[0].label}.`
    : `Add their compliance documents: ${names}${items.length > 5 ? ` and ${items.length - 5} more` : ''}.`;
  const link = one ? `${kind.path}/${items[0].id}` : `${kind.path}?new=1`;
  await Promise.all(recipients.map((u) => notify({ userId: u.id, type: 'FLEET', title, message, link, severity: 'ACTION_REQUIRED' }).catch(() => null)));
  return recipients.length;
}

// ── Gathering creates ──
const FLUSH_MS = 4000;
const MAX_TRIES = 10; // a long import transaction may take a while to commit
const pending = { VEHICLE: new Map(), TRAILER: new Map(), DRIVER: new Map() }; // id → tries
let timer = null;

function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; flushNewAssets().catch((err) => logger.warn({ err }, 'new asset notice failed')); }, FLUSH_MS);
  timer.unref?.();
}

export function queueNewAsset(ownerType, id) {
  if (!pending[ownerType] || !id) return;
  if (!pending[ownerType].has(id)) pending[ownerType].set(id, 0);
  schedule();
}

/** Send what has gathered. Rows not saved yet are tried again later; rolled-back ones are dropped. */
export async function flushNewAssets() {
  for (const ownerType of Object.keys(pending)) {
    const queue = pending[ownerType];
    if (!queue.size) continue;
    const ids = [...queue.keys()];
    const rows = await prisma[KINDS[ownerType].model].findMany({ where: { id: { in: ids }, deletedAt: null }, select: SELECT[ownerType] });
    const found = new Set(rows.map((r) => r.id));
    for (const id of ids) {
      if (found.has(id)) queue.delete(id);
      else if (queue.get(id) + 1 >= MAX_TRIES) queue.delete(id);
      else queue.set(id, queue.get(id) + 1);
    }
    const byCompany = new Map();
    for (const row of await withLabels(ownerType, rows)) {
      if (!byCompany.has(row.companyId)) byCompany.set(row.companyId, []);
      byCompany.get(row.companyId).push(row);
    }
    for (const [companyId, items] of byCompany) await announceNewAssets(ownerType, companyId, items);
  }
  if (Object.values(pending).some((q) => q.size)) schedule();
}

/** Watch every create of a truck, trailer or driver. Called once at start-up. */
export function installNewAssetWatch(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__newAssetWatch) return false;
  client.__newAssetWatch = true;
  client.$use(async (params, next) => {
    const result = await next(params);
    const type = MODEL_TO_TYPE[params.model];
    if (type && params.action === 'create' && result?.id) queueNewAsset(type, result.id);
    return result;
  });
  return true;
}

/**
 * What was added in the last `days` days and still has no compliance
 * documents at all — the list Compliance works through.
 */
export async function newAssetsAwaitingCompliance(companyId, days = NEW_ASSET_DAYS) {
  const since = new Date(Math.max(Date.now() - days * 864e5, NEW_ASSET_START.getTime()));
  const out = {};
  for (const [ownerType, kind] of Object.entries(KINDS)) {
    const rows = await prisma[kind.model].findMany({
      where: { ...(companyId ? { companyId } : {}), deletedAt: null, isActive: true, createdAt: { gte: since } },
      select: SELECT[ownerType],
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const withDocs = rows.length
      ? await prisma.complianceDocument.findMany({ where: { [kind.fk]: { in: rows.map((r) => r.id) } }, select: { [kind.fk]: true }, distinct: [kind.fk] })
      : [];
    const has = new Set(withDocs.map((d) => d[kind.fk]));
    const bare = rows.filter((r) => !has.has(r.id));
    out[ownerType] = (await withLabels(ownerType, bare)).map((r) => ({ id: r.id, label: r.label, createdAt: r.createdAt, path: `${kind.path}/${r.id}` }));
  }
  return {
    days,
    trucks: out.VEHICLE,
    trailers: out.TRAILER,
    drivers: out.DRIVER,
    total: out.VEHICLE.length + out.TRAILER.length + out.DRIVER.length,
  };
}
