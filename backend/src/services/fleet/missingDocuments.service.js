/*
 * "Documents to upload" — a daily digest, so missing paperwork gets uploaded.
 *
 * For every truck, trailer and driver:
 *   • a required compliance document that is missing
 *   • a compliance record with no scan (photo / PDF) uploaded
 *   • the truck / trailer registration card missing, or without a scan
 *   • the driver's licence (and passport, for Transit drivers) without a scan
 *
 * Who hears it:
 *   • the TC of each truck (temporary TC on handover included) and its driver
 *     — one message listing their own trucks / drivers, linking to the page
 *     to upload on
 *   • Compliance — one company summary with the counts
 * A message is sent when its list changes, and again weekly while anything is
 * still missing (Mondays). Expiring / expired documents are reminded by the
 * existing compliance check; this is about what is not on file.
 */
import prisma from '../../config/prisma.js';
import { buildComplianceAssetRows, buildComplianceDriverRows, kindAliases } from './compliance.service.js';
import { fleetAssetAwarenessRecipients } from '../reminder.service.js';
import { complianceRecipients } from './complianceIntake.service.js';
import { notify } from '../notification.service.js';

const OWNER_WORD = { VEHICLE: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver' };
const KEY = (userId) => `fleet.missingDocs.${userId}`;
const plain = (v) => String(v || '').toUpperCase();

/**
 * What one truck, trailer or driver is missing, in words. Pure; exported for the tests.
 * @param asset  a compliance row: { ownerType, registrationNumber | name, items[] }
 * @param extra  { card } for trucks / trailers, { licence, passport, needsPassport } for drivers
 */
export function missingFor(asset, extra = {}) {
  const lines = [];
  const codes = new Set((asset.items || []).map((i) => plain(i.typeCode || i.kind)));
  for (const item of asset.items || []) {
    const doc = item.document && !String(item.document.id || '').includes(':') ? item.document : null;
    if (!doc && item.required && plain(item.status) === 'MISSING') lines.push(`${item.label}: missing`);
    else if (doc && !doc.fileUrl) lines.push(`${item.label}: no scan uploaded`);
  }
  if (asset.ownerType === 'VEHICLE' || asset.ownerType === 'TRAILER') {
    if (!codes.has('REGISTRATION')) {
      if (!extra.card) lines.push('Registration card: missing');
      else if (!extra.card.fileUrl) lines.push('Registration card: no scan uploaded');
    }
  }
  if (asset.ownerType === 'DRIVER') {
    if (!codes.has('DRIVING_LICENCE') && !extra.licence) lines.push('Driving licence: no scan uploaded');
    if (extra.needsPassport && !codes.has('PASSPORT') && !extra.passport) lines.push('Passport: no scan uploaded');
  }
  return lines;
}

/** A short fingerprint of a message, so the same list is not sent every day. */
const fingerprint = (text) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return String(h);
};

async function sentBefore(userId) {
  const row = await prisma.setting.findUnique({ where: { key: KEY(userId) } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}
async function remember(userId, hash) {
  const value = JSON.stringify({ hash, at: new Date().toISOString() });
  await prisma.setting.upsert({ where: { key: KEY(userId) }, update: { value }, create: { key: KEY(userId), value } }).catch(() => null);
}

/** Send when the list changed, or weekly (Monday) while it is not empty. Exported for the tests. */
export function shouldSend(previous, hash, now = new Date()) {
  if (!previous) return true;
  if (previous.hash !== hash) return true;
  const last = previous.at ? new Date(previous.at) : null;
  return now.getUTCDay() === 1 && (!last || now - last > 3 * 86400000);
}

/** Registration cards, licence and passport scans, read once per company. */
async function paperworkOnFile(companyId) {
  const cardCodes = kindAliases('REGISTRATION');
  const licenceCodes = kindAliases('DRIVING_LICENCE');
  const passportCodes = kindAliases('PASSPORT');
  const [cards, driverDocs, registerDocs] = await Promise.all([
    prisma.complianceDocument.findMany({ where: { companyId, ownerType: { in: ['VEHICLE', 'TRAILER'] }, isCurrent: true, typeCode: { in: cardCodes } }, select: { vehicleId: true, trailerId: true, fileUrl: true } }).catch(() => []),
    prisma.driverDocument.findMany({ where: { driver: { companyId }, type: { in: ['DRIVING_LICENCE', 'PASSPORT'] }, fileUrl: { not: null } }, select: { driverId: true, type: true } }).catch(() => []),
    prisma.complianceDocument.findMany({ where: { companyId, ownerType: 'DRIVER', isCurrent: true, typeCode: { in: [...licenceCodes, ...passportCodes] }, fileUrl: { not: null } }, select: { driverId: true, typeCode: true } }).catch(() => []),
  ]);
  const card = new Map();
  for (const c of cards) card.set(c.vehicleId || c.trailerId, c);
  const scans = new Map();
  const mark = (driverId, kind) => { if (!driverId) return; const s = scans.get(driverId) || {}; s[kind] = true; scans.set(driverId, s); };
  for (const d of driverDocs) mark(d.driverId, d.type === 'PASSPORT' ? 'passport' : 'licence');
  for (const d of registerDocs) mark(d.driverId, passportCodes.includes(d.typeCode) ? 'passport' : 'licence');
  return { card, scans };
}

/** The daily run. Returns what it did. */
export async function runMissingDocumentsSweep(now = new Date()) {
  const companies = await prisma.vehicle.findMany({ where: { deletedAt: null }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []);
  const totals = { companies: 0, assets: 0, people: 0, sent: 0 };
  for (const { companyId } of companies) {
    if (!companyId) continue;
    const [trucks, trailers, drivers, paperwork, driverInfo] = await Promise.all([
      buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }).catch(() => []),
      buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }).catch(() => []),
      buildComplianceDriverRows({ companyId }).catch(() => []),
      paperworkOnFile(companyId),
      prisma.driverProfile.findMany({ where: { companyId, deletedAt: null }, select: { id: true, category: true, passportNumber: true } }).catch(() => []),
    ]);
    const needsPassport = new Map(driverInfo.map((d) => [d.id, d.category === 'CROSS_BORDER' || Boolean(String(d.passportNumber || '').trim())]));
    const flagged = [];
    for (const a of [...trucks.map((x) => ({ ...x, ownerType: 'VEHICLE' })), ...trailers.map((x) => ({ ...x, ownerType: 'TRAILER' })), ...drivers.map((x) => ({ ...x, ownerType: 'DRIVER' }))]) {
      const scan = paperwork.scans.get(a.id) || {};
      const lines = missingFor(a, a.ownerType === 'DRIVER'
        ? { licence: scan.licence, passport: scan.passport, needsPassport: needsPassport.get(a.id) }
        : { card: paperwork.card.get(a.id) });
      if (lines.length) flagged.push({ ownerType: a.ownerType, id: a.id, label: a.registrationNumber || a.name || OWNER_WORD[a.ownerType], lines });
    }
    if (!flagged.length) continue;
    totals.companies++; totals.assets += flagged.length;

    // Each TC and driver: their own trucks, trailers and drivers.
    const perUser = new Map();
    for (const f of flagged) {
      const users = await fleetAssetAwarenessRecipients(companyId, f.ownerType, f.id).catch(() => []);
      for (const u of users) {
        if (!perUser.has(u.id)) perUser.set(u.id, { role: u.role, items: [] });
        perUser.get(u.id).items.push(f);
      }
    }
    for (const [userId, { role, items }] of perUser) {
      totals.people++;
      const text = items.map((f) => `${OWNER_WORD[f.ownerType]} ${f.label}: ${f.lines.join('; ')}`).join(' · ');
      const hash = fingerprint(text);
      if (!shouldSend(await sentBefore(userId), hash, now)) continue;
      const one = items.length === 1 ? items[0] : null;
      const link = role === 'DRIVER' ? '/fleet/driver'
        : one ? (one.ownerType === 'DRIVER' ? `/fleet/drivers/${one.id}/360` : one.ownerType === 'TRAILER' ? `/fleet/trailers/${one.id}` : `/fleet/vehicles/${one.id}/360`)
          : '/fleet/my-fleet';
      const count = items.reduce((n, f) => n + f.lines.length, 0);
      await notify({
        userId, type: 'FLEET', severity: 'ACTION_REQUIRED',
        title: `Documents to upload: ${count} on ${items.length === 1 ? items[0].label : `${items.length} trucks, trailers or drivers`}`,
        message: `${text}. Upload them in FleetOps if you have them, or send them to Compliance.`.slice(0, 1800),
        link,
      }).catch(() => null);
      await remember(userId, hash);
      totals.sent++;
    }

    // Compliance: one summary for the company.
    const missing = flagged.reduce((n, f) => n + f.lines.filter((l) => l.endsWith(': missing')).length, 0);
    const noScan = flagged.reduce((n, f) => n + f.lines.filter((l) => l.endsWith('no scan uploaded')).length, 0);
    const summary = `${flagged.length} truck/trailer/driver record(s) need documents: ${missing} missing, ${noScan} without a scan.`;
    const hash = fingerprint(summary);
    for (const u of await complianceRecipients(companyId)) {
      if (!shouldSend(await sentBefore(u.id), hash, now)) continue;
      await notify({ userId: u.id, type: 'FLEET', severity: 'WARNING', title: 'Documents to upload across the fleet', message: `${summary} Their TCs and drivers have been asked to upload what they have.`, link: '/compliance' }).catch(() => null);
      await remember(u.id, hash);
      totals.sent++;
    }
  }
  return totals;
}
