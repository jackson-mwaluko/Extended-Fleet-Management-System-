/*
 * Operations and HR: the mandatory documents that stop a truck, trailer or
 * driver from being dispatched — expired, about to fall below the validity
 * dispatch needs, missing, rejected, or (when the company requires it) not yet
 * verified — and who each renewal is waiting on.
 *
 *   Operations (Transport / Operations Managers)  trucks, trailers and drivers
 *   HR (HR Managers)                              drivers
 *   Escalation (General, Compliance and Operations Managers)
 *                                                 dispatch blockers expired for
 *                                                 more than `escalateAfterDays`
 *
 * One itemised message per company and audience, sent when the list changes (a
 * new item, or an item moving to a worse state) and again every `repeatDays`
 * while anything is still on it. Both are Compliance settings
 * (Setting `compliance.departmentAlerts.<companyId>`). The dispatch block itself
 * is the compliance gate (compliance.service evaluateTripCompliance) at trip
 * assignment, offer and departure; this only tells people in time.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { buildComplianceAssetRows, buildComplianceDriverRows } from './compliance.service.js';
import { describeRequests } from '../payments/paymentRequest.service.js';

export const DEFAULT_DEPARTMENT_ALERTS = { repeatDays: 7, escalateAfterDays: 3 };
export const AUDIENCES = {
  OPERATIONS: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'],
  HR: ['HR_MANAGER'],
  ESCALATION: ['GENERAL_MANAGER', 'COMPLIANCE_MANAGER', 'OPERATIONS_MANAGER'],
};
const SEVERITY = { EXPIRED: 0, REJECTED: 1, MISSING: 2, HOLD: 3, UNVERIFIED: 4, SOON: 5 };
const MAX_LINES = 12;
const DAY = 864e5;
const settingKey = (companyId) => `compliance.departmentAlerts.${companyId}`;
const stateKey = (companyId, audience) => `compliance.departmentAlerts.sent.${companyId}.${audience}`;
const whole = (v, d, max = 365) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d; };

export async function departmentAlertSettings(companyId) {
  const row = companyId ? await prisma.setting.findUnique({ where: { key: settingKey(companyId) } }).catch(() => null) : null;
  let saved = {};
  try { saved = row ? JSON.parse(row.value) || {} : {}; } catch { saved = {}; }
  return {
    repeatDays: Math.max(1, whole(saved.repeatDays, DEFAULT_DEPARTMENT_ALERTS.repeatDays, 90)),
    escalateAfterDays: whole(saved.escalateAfterDays, DEFAULT_DEPARTMENT_ALERTS.escalateAfterDays),
  };
}

export async function saveDepartmentAlertSettings(companyId, input = {}) {
  const current = await departmentAlertSettings(companyId);
  const value = {
    repeatDays: input.alertRepeatDays === undefined ? current.repeatDays : Math.max(1, whole(input.alertRepeatDays, current.repeatDays, 90)),
    escalateAfterDays: input.escalateAfterDays === undefined ? current.escalateAfterDays : whole(input.escalateAfterDays, current.escalateAfterDays),
  };
  await prisma.setting.upsert({ where: { key: settingKey(companyId) }, create: { key: settingKey(companyId), value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
  return value;
}

/**
 * The state of one mandatory document for dispatch (pure), or null when it is
 * fine. `minDays` is the validity dispatch needs (company or requirement).
 */
export function alertState(item, { minDays = 30, requireVerified = false, soonDays = 30 } = {}) {
  if (!item?.required || !item.blocksTrip) return null;
  if (item.status === 'MISSING') return 'MISSING';
  if (item.status === 'REJECTED') return 'REJECTED';
  const left = item.daysLeft;
  if (left != null && left < 0) return 'EXPIRED';
  if (left != null && left <= minDays) return 'HOLD';
  if (item.status === 'UNVERIFIED' && requireVerified) return 'UNVERIFIED';
  if (left != null && left <= Math.max(minDays, soonDays)) return 'SOON';
  return null;
}

const ownerWord = { VEHICLE: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver' };
function describe(it) {
  const what = `${ownerWord[it.ownerType]} ${it.name} · ${it.label}`;
  const state = {
    EXPIRED: `expired ${Math.abs(it.daysLeft)} day(s) ago`,
    HOLD: `${it.daysLeft} day(s) left — on dispatch hold (needs ${it.minDays})`,
    SOON: `${it.daysLeft} day(s) left`,
    MISSING: 'missing',
    REJECTED: 'rejected by Compliance',
    UNVERIFIED: 'awaiting Compliance verification',
  }[it.state];
  const owner = it.renewal?.pendingOwner;
  const renewal = it.renewal ? ` · renewal ${it.renewal.number}${owner ? `: ${owner.who} to ${owner.action}` : ` ${String(it.renewal.status).toLowerCase()}`}` : '';
  return `${what}: ${state}${renewal}`;
}

/** Every mandatory document of a company that needs attention, with its live renewal request. */
export async function companyDocumentIssues(companyId) {
  const [trucks, trailers, drivers, setting] = await Promise.all([
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }).catch(() => []),
    buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }).catch(() => []),
    buildComplianceDriverRows({ companyId }).catch(() => []),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
  ]);
  const companyMin = Math.max(0, Number(setting?.complianceDispatchMinValidityDays ?? 30));
  const requireVerified = !!setting?.complianceRequireVerifiedDocuments;
  const issues = [];
  for (const asset of [...trucks, ...trailers, ...drivers]) {
    for (const item of asset.items || []) {
      const minDays = item.minimumValidityDays == null ? companyMin : Math.max(0, Number(item.minimumValidityDays));
      const state = alertState(item, { minDays, requireVerified });
      if (!state) continue;
      issues.push({
        ownerType: asset.ownerType, assetId: asset.id, name: asset.ownerType === 'DRIVER' ? asset.name : asset.registrationNumber,
        kind: item.kind, label: item.label, state, daysLeft: item.daysLeft, minDays,
        documentId: item.document?.id && !String(item.document.id).includes(':') ? item.document.id : null,
      });
    }
  }
  // The renewal payment request raised on each document, and who it waits on.
  const docIds = issues.map((i) => i.documentId).filter(Boolean);
  if (docIds.length) {
    const requests = await prisma.paymentRequest.findMany({
      where: { sourceRecordType: 'COMPLIANCE_DOCUMENT', sourceRecordId: { in: docIds }, deletedAt: null, status: { notIn: ['REJECTED', 'CANCELLED'] } },
      orderBy: { createdAt: 'desc' },
    }).catch(() => []);
    const latest = new Map();
    for (const r of requests) if (!latest.has(r.sourceRecordId)) latest.set(r.sourceRecordId, r);
    const described = await describeRequests([...latest.values()]).catch(() => []);
    const byDoc = new Map(described.map((d) => [d.source?.id, d]));
    for (const i of issues) if (i.documentId && byDoc.has(i.documentId)) i.renewal = byDoc.get(i.documentId);
  }
  return issues.sort((a, b) => SEVERITY[a.state] - SEVERITY[b.state] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || String(a.name).localeCompare(String(b.name)));
}

/** A list's identity for "has it changed": each document and how bad it is. */
export const fingerprint = (items) => items.map((i) => `${i.ownerType}:${i.assetId}:${i.kind}:${i.state}`).sort().join('|');

/** Send unless the same list went out less than `repeatDays` ago (pure decision). */
export function shouldSend(previous, fp, now, repeatDays) {
  if (!fp) return false;
  if (!previous || previous.fp !== fp) {
    // Only items leaving the list (renewed) is not news.
    if (previous?.fp && fp.split('|').every((k) => previous.fp.split('|').includes(k))) return now - new Date(previous.sentAt) >= repeatDays * DAY;
    return true;
  }
  return now - new Date(previous.sentAt) >= repeatDays * DAY;
}

async function readState(companyId, audience) {
  const row = await prisma.setting.findUnique({ where: { key: stateKey(companyId, audience) } }).catch(() => null);
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}
async function writeState(companyId, audience, value) {
  const key = stateKey(companyId, audience);
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } }).catch(() => null);
}

function message(items) {
  const counts = Object.entries(items.reduce((m, i) => ({ ...m, [i.state]: (m[i.state] || 0) + 1 }), {}))
    .sort(([a], [b]) => SEVERITY[a] - SEVERITY[b])
    .map(([s, n]) => `${n} ${{ EXPIRED: 'expired', HOLD: 'on dispatch hold', SOON: 'expiring', MISSING: 'missing', REJECTED: 'rejected', UNVERIFIED: 'awaiting verification' }[s]}`);
  const lines = items.slice(0, MAX_LINES).map((i) => `• ${describe(i)}`);
  if (items.length > MAX_LINES) lines.push(`• …and ${items.length - MAX_LINES} more`);
  return `${counts.join(', ')}.\n${lines.join('\n')}`;
}

async function sendTo(companyId, audience, items, { title, link, severity, repeatDays, now, except = new Set() }) {
  const fp = fingerprint(items);
  const previous = await readState(companyId, audience);
  if (!items.length) {
    if (previous?.fp) await writeState(companyId, audience, { fp: '', sentAt: previous.sentAt });
    return { sent: 0 };
  }
  if (!shouldSend(previous, fp, now, repeatDays)) return { sent: 0 };
  const people = (await companyUsers(companyId, AUDIENCES[audience]).catch(() => [])).filter((u) => !except.has(u.id));
  let sent = 0;
  const body = message(items);
  for (const u of people) {
    await notify({ userId: u.id, type: 'FLEET', severity, title, message: body, link }).then(() => { sent += 1; }).catch(() => null);
  }
  if (people.length) await writeState(companyId, audience, { fp, sentAt: now.toISOString() });
  return { sent, people: people.map((u) => u.id) };
}

/** Daily: tell Operations and HR, and escalate long-expired dispatch blockers. */
export async function runDocumentAlerts({ now = new Date(), companyIds = null } = {}) {
  const ids = companyIds || [...new Set((await Promise.all([
    prisma.vehicle.findMany({ where: { deletedAt: null }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []),
    prisma.driverProfile.findMany({ where: { deletedAt: null, isActive: true }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []),
  ])).flat().map((x) => x.companyId).filter(Boolean))];
  const out = { companies: ids.length, operations: 0, hr: 0, escalated: 0 };
  for (const companyId of ids) {
    try {
      const [issues, cfg] = await Promise.all([companyDocumentIssues(companyId), departmentAlertSettings(companyId)]);
      const ops = await sendTo(companyId, 'OPERATIONS', issues, {
        title: 'Documents blocking dispatch', link: '/compliance/dispatch', severity: issues.some((i) => ['EXPIRED', 'HOLD', 'MISSING', 'REJECTED'].includes(i.state)) ? 'WARNING' : 'INFO', repeatDays: cfg.repeatDays, now,
      });
      const driverIssues = issues.filter((i) => i.ownerType === 'DRIVER');
      // An Operations Manager who is also HR gets the Operations list only.
      const hr = await sendTo(companyId, 'HR', driverIssues, {
        title: 'Driver documents expiring or invalid', link: '/compliance/drivers', severity: driverIssues.some((i) => ['EXPIRED', 'HOLD', 'MISSING', 'REJECTED'].includes(i.state)) ? 'WARNING' : 'INFO', repeatDays: cfg.repeatDays, now, except: new Set(ops.people || []),
      });
      const overdue = cfg.escalateAfterDays > 0 ? issues.filter((i) => i.state === 'EXPIRED' && Math.abs(i.daysLeft) >= cfg.escalateAfterDays) : [];
      const esc = await sendTo(companyId, 'ESCALATION', overdue, {
        title: `Escalation: documents expired over ${cfg.escalateAfterDays} day(s)`, link: '/compliance/dispatch', severity: 'ACTION_REQUIRED', repeatDays: cfg.repeatDays, now,
      });
      out.operations += ops.sent;
      out.hr += hr.sent;
      out.escalated += esc.sent;
    } catch (err) {
      logger.warn({ err: err.message, companyId }, 'Document alerts failed for a company');
    }
  }
  return out;
}
