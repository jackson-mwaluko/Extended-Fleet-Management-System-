import PDFDocument from 'pdfkit';
import { driverDocAccess } from '../../services/fleet/driverDocuments.service.js';
import { cardAccess } from '../../services/fleet/assetCard.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { fleetScopeWhere, canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import { newAssetsAwaitingCompliance } from '../../services/fleet/complianceIntake.service.js';
import { buildComplianceReport, COMPLIANCE_REPORTS } from '../../services/fleet/complianceReports.service.js';
import { reportContext, sendBrandedReport } from './reportController.js';
import { cached, TTL, DASHBOARD_CACHE } from '../../utils/ttlCache.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { buildWordReport } from '../../utils/wordReport.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/importWorkbook.service.js';
import { normalizeFleetIdentifier, syncFleetAssetIdentity } from '../../services/fleet/assetIdentity.service.js';
import {
  docStatus, verificationStatusOf, ensureDefaultRequirements, ensureDefaultComplianceTypes, buildComplianceAssetRows, buildComplianceDriverRows,
  summarizeAssetCompliance, summarizeOperationReadiness, COMPLIANCE_LABELS, kindAliases, evaluateTripCompliance,
  complianceTypeCode, complianceTypeLabel, legacyComplianceKind, invalidateComplianceRequirements,
} from '../../services/fleet/compliance.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { onRenewalVerified, recordRenewal } from '../../services/payments/paymentRequest.service.js';
import { buildComplianceCombinations } from '../../services/fleet/complianceCombinations.service.js';
import { activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator } from '../../services/fleet/responsibility.service.js';
import { DEFAULT_DEPARTMENT_ALERTS, departmentAlertSettings, saveDepartmentAlertSettings } from '../../services/fleet/documentAlerts.service.js';

async function optionalCompanyId(req) {
  return resolveFleetCompanyId(req, { required: false });
}

const pretty = (value) => String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-GB') : '—';
const userLabel = (u) => u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username || u.email || 'User' : '—';

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

async function assetFor(ownerType, id) {
  if (ownerType === 'VEHICLE') return prisma.vehicle.findFirst({ where: { id, deletedAt: null } });
  if (ownerType === 'TRAILER') return prisma.trailer.findFirst({ where: { id, deletedAt: null } });
  if (ownerType === 'DRIVER') return prisma.driverProfile.findFirst({ where: { id, deletedAt: null } });
  return null;
}

const ownerIdField = (ownerType) => ({ VEHICLE: 'vehicleId', TRAILER: 'trailerId', DRIVER: 'driverId' }[ownerType]);

// Row-lock the document's owner inside a transaction, so two saves of the same
// document type cannot each leave a current record behind.
async function lockComplianceOwner(tx, ownerType, ownerId) {
  if (!ownerId) return;
  if (ownerType === 'VEHICLE') await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${ownerId} FOR UPDATE`;
  else if (ownerType === 'TRAILER') await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${ownerId} FOR UPDATE`;
  else if (ownerType === 'DRIVER') await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${ownerId} FOR UPDATE`;
}


// Spreadsheet layout mirrors the operational truck/trailer control sheets used
// by the transport team. Aliases make the importer tolerant of the historical
// spellings (including "SEFTY STICKER") while the generated template uses the
// clearer headings below.
const TRUCK_COMPLIANCE_IMPORT_SPEC = [
  { key: 'sn', header: 'S/N', example: 1, note: 'Optional serial number; ignored by FleetOps.' },
  { key: 'registrationNumber', header: 'TRUCKS NO', required: true, example: 'T123ABC', aliases: ['TRUCK NO', 'TRUCK NUMBER', 'REGISTRATION', 'REGISTRATION NUMBER'], note: 'Matched to the selected operating company. If the truck is not yet in the Fleet Register, it is created there.' },
  { key: 'insuranceExpiry', header: 'INSURANCE EXP', example: '2027-08-31', aliases: ['INSURANCE', 'INSURANCE EXPIRY'], note: 'Expiry date. Blank leaves the existing compliance record unchanged.' },
  { key: 'latraExpiry', header: 'LATRA EXP', example: '2027-04-30', aliases: ['LATRA', 'LATRA EXPIRY'], note: 'LATRA expiry date.' },
  { key: 'comesaExpiry', header: 'COMESA', example: '2027-02-28', aliases: ['COMESA EXP', 'COMESA EXPIRY'], note: 'COMESA expiry date.' },
  { key: 'carbonTaxExpiry', header: 'CARBON TAX', example: '2027-01-31', aliases: ['CARBON TAX EXP', 'CARBON TAX EXPIRY'], note: 'Carbon tax expiry date.' },
  { key: 'safetyStickerExpiry', header: 'SAFETY STICKER', example: '2027-05-31', aliases: ['SEFTY STICKER', 'SAFETY STICKER EXP', 'SEFTY STICKER EXP'], note: 'Safety inspection/sticker expiry date.' },
  { key: 'remarks', header: 'REMARKS', example: 'All documents verified', note: 'Compliance remarks stored on the truck profile.' },
  { key: 'status', header: 'STATUS', example: 'COMPLIANT', note: 'Ignored on import. FleetOps calculates status automatically from required records and expiry dates.' },
  { key: 'companyName', header: 'COMPANY NAME', example: 'ABC LOGISTICS LTD', aliases: ['COMPANY'], note: 'Purchasing or legal owner. Optional. Does not have to match the selected operating company — trucks still import into the company currently selected in FleetOps.' },
  { key: 'chassisNumber', header: 'CHASSIS NO', example: 'LZZ1CLSD0MA123456', aliases: ['CHASSIS NUMBER', 'VIN'], note: 'Optional. If supplied, duplicate chassis protection across trucks and trailers is enforced.' },
];

const TRAILER_COMPLIANCE_IMPORT_SPEC = [
  { key: 'sn', header: 'S/N', example: 1, note: 'Optional serial number; ignored by FleetOps.' },
  { key: 'registrationNumber', header: 'TRAILER NO', required: true, example: 'TRL101AA', aliases: ['TRAILER NUMBER', 'REGISTRATION', 'REGISTRATION NUMBER'], note: 'Matched to the selected operating company. If the trailer is not yet in the Fleet Register, it is created there.' },
  { key: 'insuranceExpiry', header: 'INSURANCE EXP', example: '2027-08-31', aliases: ['INSURANCE', 'INSURANCE EXPIRY'], note: 'Insurance expiry date.' },
  { key: 'make', header: 'MAKE', example: 'Afrit', note: 'Optional trailer make. Updates the Fleet trailer record when supplied.' },
  { key: 'firstRegistrationDate', header: 'FIRST REGISTRATION', example: '2021-04-10', aliases: ['FIRST REGISTRATION DATE'], note: 'Optional first registration date.' },
  { key: 'latraExpiry', header: 'LATRA EXP', example: '2027-04-30', aliases: ['LATRA', 'LATRA EXPIRY'], note: 'LATRA expiry date.' },
  { key: 'comesaExpiry', header: 'COMESA EXP', example: '2027-02-28', aliases: ['COMESA', 'COMESA EXPIRY'], note: 'COMESA expiry date.' },
  { key: 'c28Expiry', header: 'C28 EXP', example: '2027-06-30', aliases: ['C28', 'C28 EXPIRY'], note: 'C28 expiry date.' },
  { key: 'carbonTaxExpiry', header: 'CARBON TAX', example: '2027-01-31', aliases: ['CARBON TAX EXP', 'CARBON TAX EXPIRY'], note: 'Carbon tax expiry date.' },
  { key: 'c40Expiry', header: 'C40 EXP', example: '2027-07-31', aliases: ['C40', 'C40 EXPIRY'], note: 'C40 expiry date.' },
  { key: 'safetyStickerExpiry', header: 'SAFETY STICKER', example: '2027-05-31', aliases: ['SEFTY STICKER', 'SAFETY STICKER EXP', 'SEFTY STICKER EXP'], note: 'Safety inspection/sticker expiry date.' },
  { key: 'chassisNumber', header: 'CHASSIS NO', example: 'TRLCHASSIS123456', aliases: ['CHASSIS NUMBER', 'VIN'], note: 'Optional. Duplicate chassis protection across trucks and trailers is enforced.' },
  { key: 'remarks', header: 'REMARKS', example: 'Cross-border trailer', note: 'Compliance remarks stored on the trailer profile.' },
  { key: 'status', header: 'STATUS', example: 'COMPLIANT', note: 'Ignored on import. FleetOps calculates status automatically.' },
  { key: 'companyName', header: 'COMPANY NAME', example: 'SIX FREIGHT COMPANY LTD', aliases: ['COMPANY'], note: 'Purchasing or legal owner. Optional. Does not have to match the selected operating company — trailers still import into the company currently selected in FleetOps.' },
];

const IMPORT_KIND_FIELDS = {
  insuranceExpiry: 'INSURANCE',
  latraExpiry: 'LATRA',
  comesaExpiry: 'COMESA',
  c28Expiry: 'C28',
  carbonTaxExpiry: 'CARBON_TAX',
  c40Expiry: 'C40',
  safetyStickerExpiry: 'SAFETY_STICKER',
};

function isPlaceholderDate(value) {
  const token = String(value || '').trim().toLowerCase();
  if (!token) return true;
  return /^(n\/?a|n\.a\.|nil|none|null|empty|-|—|–|not\s*paid|unpaid|pending|tbd|due|awaiting|not\s*available)$/i.test(token);
}

function dateValue(value, label = 'date') {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value).trim();
  if (isPlaceholderDate(raw)) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 80000) {
      const excel = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(excel.getTime())) return excel;
    }
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed;
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    const local = new Date(year, month - 1, day);
    if (!Number.isNaN(local.getTime())) return local;
  }
  return null;
}

async function chassisKeyIfAvailable({ companyId, chassisNumber, assetType, assetId = null, tx = prisma }) {
  const chassisKey = normalizeFleetIdentifier(chassisNumber);
  if (!chassisKey) return { chassisKey: null, conflictLabel: null };
  const conflict = await tx.fleetAssetIdentity.findFirst({
    where: {
      companyId,
      identifierKind: 'CHASSIS',
      identifierKey: chassisKey,
      ...(assetId ? { NOT: { assetType, assetId } } : {}),
    },
  });
  if (!conflict) return { chassisKey, conflictLabel: null };
  const existing = conflict.assetType === 'TRAILER'
    ? await tx.trailer.findUnique({ where: { id: conflict.assetId }, select: { registrationNumber: true } }).catch(() => null)
    : await tx.vehicle.findUnique({ where: { id: conflict.assetId }, select: { registrationNumber: true } }).catch(() => null);
  const kind = conflict.assetType === 'TRAILER' ? 'trailer' : 'truck';
  return { chassisKey: null, conflictLabel: existing?.registrationNumber ? `${kind} ${existing.registrationNumber}` : `another ${kind}` };
}

const sameCalendarDate = (a, b) => {
  if (!a || !b) return false;
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
};

async function requirementFor(companyId, ownerType, typeCode) {
  await ensureDefaultRequirements(companyId);
  const code = String(typeCode || 'OTHER').trim().toUpperCase();
  return prisma.fleetComplianceRequirement.findFirst({
    where: { companyId, ownerType, typeCode: code, isActive: true },
  });
}

const ownerScopes = (value) => {
  const items = String(value || 'ALL').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  return items.includes('ALL') ? ['VEHICLE','TRAILER','DRIVER'] : [...new Set(items.filter((x) => ['VEHICLE','TRAILER','DRIVER'].includes(x)))];
};
const normalizeTypeCode = (value) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');

// ── Backwards-compatible document register ───────────────────────────────────
export const listDocuments = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, isCurrent: req.query.history === 'true' ? undefined : true };
  if (req.query.ownerType) where.ownerType = req.query.ownerType;
  if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  if (req.query.trailerId) where.trailerId = req.query.trailerId;
  if (req.query.driverId) where.driverId = req.query.driverId;
  const rows = await prisma.complianceDocument.findMany({ where, orderBy: [{ expiryDate: 'asc' }, { updatedAt: 'desc' }], take: 2000 });
  const decorated = rows.map((d) => ({ ...d, typeCode: complianceTypeCode(d), displayLabel: complianceTypeLabel(d), ...docStatus(d.expiryDate), verificationStatus: verificationStatusOf(d) }));
  const filtered = req.query.status ? decorated.filter((d) => d.status === req.query.status) : decorated;
  res.json({ success: true, data: filtered });
});

export const documentHistory = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.complianceDocument.findMany({
    where: { ...scope, isCurrent: false },
    orderBy: { updatedAt: 'desc' },
    take: Math.min(500, Math.max(1, Number(req.query.take || 200))),
  });
  const ids = rows.map((r) => r.id);
  const userIds = new Set(rows.map((r) => r.createdById).filter(Boolean));
  const [logs, renewLogs] = await Promise.all([
    ids.length ? prisma.activityLog.findMany({
      where: { entity: 'ComplianceDocument', entityId: { in: ids }, action: { in: ['ARCHIVE', 'RENEW', 'CREATE'] } },
      orderBy: { createdAt: 'desc' },
      take: 3000,
    }) : [],
    prisma.activityLog.findMany({
      where: { entity: 'ComplianceDocument', action: 'RENEW' },
      orderBy: { createdAt: 'desc' },
      take: 3000,
    }).catch(() => []),
  ]);
  for (const log of [...logs, ...renewLogs]) if (log.userId) userIds.add(log.userId);
  const users = userIds.size
    ? await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, firstName: true, lastName: true, username: true, email: true } })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));
  const archiveByDoc = new Map(logs.filter((l) => l.action === 'ARCHIVE').map((l) => [l.entityId, l]));
  const renewByPrev = new Map();
  for (const log of renewLogs) {
    const prev = log.metadata?.previousDocumentId;
    if (prev && ids.includes(prev) && !renewByPrev.has(prev)) renewByPrev.set(prev, log);
  }
  const data = rows.map((row) => {
    const archiveLog = archiveByDoc.get(row.id);
    const renewLog = renewByPrev.get(row.id);
    const actorLog = archiveLog || renewLog;
    return {
      ...row,
      typeCode: complianceTypeCode(row),
      displayLabel: complianceTypeLabel(row),
      ...docStatus(row.expiryDate),
      verificationStatus: verificationStatusOf(row),
      createdByName: userLabel(userMap.get(row.createdById)),
      removedBy: actorLog ? userLabel(userMap.get(actorLog.userId)) : '—',
      removedById: actorLog?.userId || null,
      removedAt: actorLog?.createdAt || row.updatedAt,
      removalAction: archiveLog ? 'ARCHIVED' : renewLog ? 'SUPERSEDED' : 'REPLACED',
      removalReason: archiveLog?.metadata?.reason || null,
    };
  });
  res.json({ success: true, data });
});

// Per register (trucks / trailers / drivers): how many are compliant, how many
// are not, and how many of those are blocked from dispatch.
function ownerBreakdown(rows) {
  const compliant = rows.filter((x) => x.overallStatus === 'COMPLIANT').length;
  return {
    total: rows.length,
    compliant,
    notCompliant: rows.length - compliant,
    blocked: rows.filter((x) => (x.blockingCount || 0) > 0).length,
    compliantPercent: rows.length ? Math.round((compliant / rows.length) * 100) : 100,
  };
}

export const expirySummary = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req, { required: false });
  if (!companyId) {
    return res.json({
      success: true,
      data: { totalAssets: 0, compliant: 0, expiring: 0, expired: 0, missing: 0, blocking: 0, needsCompany: true },
    });
  }
  const [trucks, trailers, drivers] = await Promise.all([
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }),
    buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }),
    buildComplianceDriverRows({ companyId }),
  ]);
  const assets = [...trucks, ...trailers, ...drivers];
  res.json({ success: true, data: {
    totalAssets: assets.length,
    compliant: assets.filter((r) => r.overallStatus === 'COMPLIANT').length,
    expiring: assets.filter((r) => r.overallStatus === 'EXPIRING').length,
    expired: assets.filter((r) => r.overallStatus === 'EXPIRED').length,
    missing: assets.filter((r) => r.overallStatus === 'MISSING').length,
    blocking: assets.filter((r) => r.blockingCount > 0).length,
  } });
});

// ── Compliance Control Centre ────────────────────────────────────────────────
// The company access check (resolveFleetCompanyId) runs on every request; only
// the full-fleet compliance scan below is cached, keyed on the viewer and the
// resolved company. `?fresh=1` (the Refresh button) bypasses the cache.
export const dashboard = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req, { required: false });
  if (!companyId) {
    return res.json({
      success: true,
      data: {
        trucks: [], trailers: [], drivers: [],
        policy: { minimumValidityDays: 30, requireVerifiedDocuments: false, alertDays: '90,60,30,14,7,1' },
        summary: {
          trucks: 0, trailers: 0, drivers: 0, assets: 0,
          compliant: 0, expiring: 0, expired: 0, missing: 0, unverified: 0, rejected: 0, blocked: 0, renewalHold30: 0,
          compliantPercent: 100, expiringPercent: 0, expiredPercent: 0, missingPercent: 0, unverifiedPercent: 0, blockedPercent: 0, renewalHold30Percent: 0,
          due7: 0, due14: 0, due30: 0, due60: 0, due90: 0, overdueDocuments: 0, missingDocuments: 0, unverifiedDocuments: 0, rejectedDocuments: 0,
        },
        upcoming: [], missing: [], unverified: [], rejected: [], operationReadiness: [], topRiskKinds: [],
        needsCompany: true,
      },
    });
  }
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const data = fresh
    ? await buildComplianceDashboard(companyId)
    : await cached(`compliance:dash:${companyId}`, TTL.DASHBOARD,
      () => buildComplianceDashboard(companyId), DASHBOARD_CACHE);
  res.json({ success: true, data });
});

/*
 * Full compliance: each truck with its trailer and driver as one combination,
 * and whether it could go local or transit today. Cached like the dashboard;
 * ?fresh=1 rebuilds it.
 */
export const combinations = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req, { required: false });
  if (!companyId) return res.json({ success: true, data: { rows: [], summary: null, needsCompany: true } });
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const data = fresh
    ? await buildComplianceCombinations(companyId)
    : await cached(`compliance:combos:${companyId}`, TTL.DASHBOARD, () => buildComplianceCombinations(companyId), DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function buildComplianceDashboard(companyId) {
  const [trucks, trailers, drivers, setting] = await Promise.all([
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }),
    buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }),
    buildComplianceDriverRows({ companyId }),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
  ]);
  const assets = [...trucks, ...trailers, ...drivers];
  const expiries = assets.flatMap((asset) => (asset.items || [])
    .filter((item) => item.document?.expiryDate)
    .map((item) => ({
      ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name,
      make: asset.make, kind: item.kind, typeCode: complianceTypeCode(item), label: item.label, expiryDate: item.document.expiryDate,
      daysLeft: item.daysLeft, status: item.status, verificationStatus: item.verificationStatus, blocksTrip: item.blocksTrip,
    }))).sort((a, b) => (a.daysLeft ?? 999999) - (b.daysLeft ?? 999999));
  const missingItems = assets.flatMap((asset) => (asset.items || []).filter((item) => item.status === 'MISSING').map((item) => ({
    ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name,
    kind: item.kind, typeCode: complianceTypeCode(item), label: item.label, blocksTrip: item.blocksTrip,
  })));
  const unverifiedItems = assets.flatMap((asset) => (asset.items || []).filter((item) => item.status === 'UNVERIFIED').map((item) => ({
    ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name, kind: item.kind, typeCode: complianceTypeCode(item), label: item.label, documentId: item.document?.id || null, expiryDate: item.document?.expiryDate || null,
  })));
  const rejectedItems = assets.flatMap((asset) => (asset.items || []).filter((item) => item.status === 'REJECTED').map((item) => ({
    ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name, kind: item.kind, typeCode: complianceTypeCode(item), label: item.label, documentId: item.document?.id || null,
  })));
  const bucket = (from, to) => expiries.filter((x) => x.daysLeft != null && x.daysLeft >= from && x.daysLeft <= to).length;
  const total = assets.length || 1;
  const compliant = assets.filter((r) => r.overallStatus === 'COMPLIANT').length;
  const expiring = assets.filter((r) => r.overallStatus === 'EXPIRING').length;
  const expired = assets.filter((r) => r.overallStatus === 'EXPIRED').length;
  const missing = assets.filter((r) => r.overallStatus === 'MISSING').length;
  const unverified = assets.filter((r) => r.overallStatus === 'UNVERIFIED').length;
  const rejected = assets.filter((r) => r.overallStatus === 'REJECTED').length;
  const blocked = assets.filter((r) => r.blockingCount > 0).length;
  const renewalHold30 = assets.filter((r) => (r.items || []).some((x) => x.required && x.blocksTrip && ['MISSING','EXPIRED','EXPIRING','REJECTED', ...(setting?.complianceRequireVerifiedDocuments ? ['UNVERIFIED'] : [])].includes(x.status))).length;
  const operationReadiness = ['LOCAL','CROSS_BORDER','TRANSIT','CUSTOMS_CONTROL'].map((operation) => ({
    operation,
    trucks: summarizeOperationReadiness(trucks, operation, { requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
    trailers: summarizeOperationReadiness(trailers, operation, { requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
    drivers: summarizeOperationReadiness(drivers, operation, { requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
  }));
  const topRiskKinds = {};
  for (const a of assets) for (const item of (a.items || [])) if (['MISSING','EXPIRED','EXPIRING','UNVERIFIED','REJECTED'].includes(item.status)) topRiskKinds[complianceTypeCode(item)] = (topRiskKinds[complianceTypeCode(item)] || 0) + 1;
  return {
    // The register views (trucks/trailers/drivers tabs) used to re-request these
    // via /fleet/compliance/assets on every load, which re-ran the exact same
    // full-fleet compliance scan this handler had just done — doubling the
    // heaviest query on the page. They are the same builder output, so hand
    // them back here instead of making the caller pay for the scan twice.
    trucks, trailers, drivers,
    policy: { minimumValidityDays: setting?.complianceDispatchMinValidityDays ?? 30, requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments, alertDays: setting?.complianceAlertDays || '90,60,30,14,7,1' },
    summary: {
      trucks: trucks.length, trailers: trailers.length, drivers: drivers.length, assets: assets.length,
      byOwner: { trucks: ownerBreakdown(trucks), trailers: ownerBreakdown(trailers), drivers: ownerBreakdown(drivers) },
      compliant, expiring, expired, missing, unverified, rejected, blocked, renewalHold30,
      compliantPercent: assets.length ? Math.round(compliant / total * 100) : 100,
      expiringPercent: assets.length ? Math.round(expiring / total * 100) : 0,
      expiredPercent: assets.length ? Math.round(expired / total * 100) : 0,
      missingPercent: assets.length ? Math.round(missing / total * 100) : 0,
      unverifiedPercent: assets.length ? Math.round(unverified / total * 100) : 0,
      blockedPercent: assets.length ? Math.round(blocked / total * 100) : 0,
      renewalHold30Percent: assets.length ? Math.round(renewalHold30 / total * 100) : 0,
      due7: bucket(0, 7), due14: bucket(8, 14), due30: bucket(15, 30), due60: bucket(31, 60), due90: bucket(61, 90),
      overdueDocuments: expiries.filter((x) => x.daysLeft != null && x.daysLeft < 0).length,
      missingDocuments: missingItems.length, unverifiedDocuments: unverifiedItems.length, rejectedDocuments: rejectedItems.length,
    },
    upcoming: expiries.filter((x) => x.daysLeft == null || x.daysLeft <= 90).slice(0, 50),
    missing: missingItems.slice(0, 50),
    unverified: unverifiedItems.slice(0, 50),
    rejected: rejectedItems.slice(0, 50),
    operationReadiness,
    topRiskKinds: Object.entries(topRiskKinds).sort((a,b) => b[1]-a[1]).slice(0,10).map(([kind,count]) => ({ kind, typeCode: kind, label: complianceTypeLabel(kind), count })),
  };
}

// ── Role-scoped Fleet compliance awareness ──────────────────────────────────
// Drivers see only their current truck + hooked trailer. TCs see their permanent
// trucks plus accepted incoming handovers. TM/OM and company-wide Compliance
// users see the whole company. This endpoint intentionally differs from the
// Compliance Control Centre so a TC/Driver never gains broad document access.
export const awareness = asyncHandler(async (req, res) => {
  let companyId = req.actingCompanyId || req.user.companyId || null;
  let allowedVehicleIds = null;
  const role = String(req.user.role || '').toUpperCase();

  if (role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    if (!driverId) return res.json({ success: true, data: { scope: 'DRIVER', summary: { assets: 0, compliantPercent: 100, expiringPercent: 0, dispatchHold30Percent: 0 }, assets: [] } });
    const driver = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { companyId: true, assignedVehicleId: true } });
    companyId = driver?.companyId || companyId;
    allowedVehicleIds = new Set(driver?.assignedVehicleId ? [driver.assignedVehicleId] : []);
  } else if (role === 'TRANSPORT_COORDINATOR') {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
    if (!employee) throw ApiError.forbidden('Transport Coordinator employee record is not linked to this login');
    companyId = employee.companyId || companyId;
    const [permanent, incoming] = await Promise.all([
      prisma.vehicle.findMany({ where: { companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true }, select: { id: true } }),
      activeTemporaryAssignmentsForCoordinator({ companyId, coordinatorId: employee.id }),
    ]);
    allowedVehicleIds = new Set([...permanent.map((x) => x.id), ...incoming.map((x) => x.vehicleId)]);
  }

  if (!companyId) throw ApiError.badRequest('No company is available for Fleet compliance awareness');
  await guard(req, companyId);

  const [truckRows, trailerRows, driverRows] = await Promise.all([
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }),
    buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }),
    buildComplianceDriverRows({ companyId }),
  ]);

  let trucks = truckRows;
  let trailers = trailerRows;
  let drivers = driverRows;
  if (allowedVehicleIds) {
    trucks = truckRows.filter((x) => allowedVehicleIds.has(x.id));
    const trailerLinks = allowedVehicleIds.size ? await prisma.trailer.findMany({ where: { companyId, deletedAt: null, assignedVehicleId: { in: [...allowedVehicleIds] } }, select: { id: true, assignedVehicleId: true } }) : [];
    const trailerIds = new Set(trailerLinks.map((x) => x.id));
    trailers = trailerRows.filter((x) => trailerIds.has(x.id));
    drivers = driverRows.filter((x) => x.vehicleId && allowedVehicleIds.has(x.vehicleId));
    if (role === 'DRIVER') {
      const myDriverId = await resolveDriverProfileId(req.user.id);
      drivers = driverRows.filter((x) => x.id === myDriverId);
    }
  }

  const assets = [...trucks, ...trailers, ...drivers];
  const total = assets.length || 1;
  const compliant = assets.filter((x) => x.overallStatus === 'COMPLIANT').length;
  const expiring = assets.filter((x) => x.overallStatus === 'EXPIRING').length;
  const expired = assets.filter((x) => x.overallStatus === 'EXPIRED').length;
  const missing = assets.filter((x) => x.overallStatus === 'MISSING').length;
  const dispatchHold30 = assets.filter((x) => (x.renewalHold30Count || 0) > 0).length;

  res.json({ success: true, data: {
    scope: role === 'DRIVER' ? 'DRIVER' : role === 'TRANSPORT_COORDINATOR' ? 'TC' : 'COMPANY',
    companyId,
    summary: {
      assets: assets.length, trucks: trucks.length, trailers: trailers.length, drivers: drivers.length,
      byOwner: { trucks: ownerBreakdown(trucks), trailers: ownerBreakdown(trailers), drivers: ownerBreakdown(drivers) },
      compliant, expiring, expired, missing, dispatchHold30,
      compliantPercent: assets.length ? Math.round(compliant / total * 100) : 100,
      expiringPercent: assets.length ? Math.round(expiring / total * 100) : 0,
      expiredPercent: assets.length ? Math.round(expired / total * 100) : 0,
      missingPercent: assets.length ? Math.round(missing / total * 100) : 0,
      dispatchHold30Percent: assets.length ? Math.round(dispatchHold30 / total * 100) : 0,
    },
    assets,
  } });
});

// Preview the exact route-aware compliance gate before a trip is assigned.
// This lets the UI explain WHY a truck/trailer is on dispatch hold instead of
// waiting for the final create/offer call to fail.
/** The trailer hooked to the truck and the driver assigned to it, unless given. Exported for the tests. */
export async function withTruck(companyId, { vehicleId = null, trailerId = null, driverId = null } = {}) {
  let trailer = trailerId || null;
  let driver = driverId || null;
  if (vehicleId && !trailer) {
    trailer = (await prisma.trailer.findFirst({ where: { companyId, assignedVehicleId: vehicleId, deletedAt: null }, select: { id: true } }))?.id || null;
  }
  if (vehicleId && !driver) {
    const truck = await prisma.vehicle.findFirst({ where: { id: vehicleId, companyId }, select: { assignedDriverId: true } });
    driver = truck?.assignedDriverId || null;
    // The driver record points at the truck even if the truck has not been told.
    if (!driver) driver = (await prisma.driverProfile.findFirst({ where: { companyId, assignedVehicleId: vehicleId, deletedAt: null, isActive: true }, select: { id: true } }))?.id || null;
  }
  return { trailerId: trailer, driverId: driver };
}

/** Plate / name of what was checked, for the result screen. */
async function checkedAssets({ vehicleId, trailerId, driverId }) {
  const [truck, trailer, driver] = await Promise.all([
    vehicleId ? prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true, registrationNumber: true } }) : null,
    trailerId ? prisma.trailer.findUnique({ where: { id: trailerId }, select: { id: true, registrationNumber: true } }) : null,
    driverId ? prisma.driverProfile.findUnique({ where: { id: driverId }, select: { id: true, operationalName: true, externalName: true, employeeId: true } }) : null,
  ]);
  let driverName = driver?.operationalName || driver?.externalName || null;
  if (driver && !driverName && driver.employeeId) {
    const e = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { firstName: true, lastName: true } });
    driverName = [e?.firstName, e?.lastName].filter(Boolean).join(' ') || 'Driver';
  }
  return {
    truck: truck ? { id: truck.id, registrationNumber: truck.registrationNumber } : null,
    trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber } : null,
    driver: driver ? { id: driver.id, name: driverName || 'Driver' } : null,
  };
}

export const tripGatePreview = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || await resolveFleetCompanyId(req);
  await guard(req, companyId);
  // The trailer and driver go with the truck, as at real dispatch: when they are
  // not given, take the trailer hooked to it and the driver assigned to it.
  const { trailerId, driverId } = await withTruck(companyId, req.body);
  const result = await evaluateTripCompliance({
    companyId,
    tripId: req.body.tripId || null,
    routeId: req.body.routeId || null,
    operation: req.body.operation || null,
    vehicleId: req.body.vehicleId || null,
    trailerId,
    driverId,
    expectedArrival: req.body.expectedArrival || null,
    gate: 'PREVIEW', actorId: req.user.id, writeAudit: false,
  });
  res.json({ success: true, data: { ...result, assets: await checkedAssets({ vehicleId: req.body.vehicleId, trailerId, driverId }) } });
});

export const gateEvents = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) return res.json({ success: true, data: [] });
  const rows = await prisma.fleetComplianceGateEvent.findMany({
    where: { companyId, ...(req.query.decision ? { decision: String(req.query.decision).toUpperCase() } : {}) },
    orderBy: { createdAt: 'desc' }, take: Math.min(500, Math.max(1, Number(req.query.take || 100))),
  });
  res.json({ success: true, data: rows });
});

export const listAssets = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) return res.json({ success: true, data: [] });
  const ownerType = String(req.query.ownerType || 'VEHICLE').toUpperCase();
  if (!['VEHICLE', 'TRAILER', 'DRIVER'].includes(ownerType)) throw ApiError.badRequest('ownerType must be VEHICLE, TRAILER or DRIVER');
  const rows = ownerType === 'DRIVER'
    ? await buildComplianceDriverRows({ companyId, search: req.query.search, status: req.query.status || null })
    : await buildComplianceAssetRows({ companyId, ownerType, search: req.query.search, status: req.query.status || null });
  res.json({ success: true, data: rows });
});

export const getAssetCompliance = asyncHandler(async (req, res) => {
  const ownerType = String(req.params.ownerType || '').toUpperCase();
  if (!['VEHICLE', 'TRAILER', 'DRIVER'].includes(ownerType)) throw ApiError.badRequest('Invalid compliance owner type');
  const asset = await assetFor(ownerType, req.params.id);
  if (!asset) throw ApiError.notFound(`${pretty(ownerType)} not found`);
  await guard(req, asset.companyId);
  // Compliance sees every record. Others (a TC, a manager, the driver) see the
  // compliance documents of what is theirs — the same rule as the licence and
  // passport (drivers) and the registration card (trucks, trailers).
  if (!(await hasFleetPermission(req.user, 'fleet.compliance.view', asset.companyId))) {
    const access = ownerType === 'DRIVER' ? await driverDocAccess(req.user, asset) : await cardAccess(req.user, ownerType, asset);
    if (!access?.view) throw ApiError.forbidden(`You can see the compliance documents of your own ${ownerType === 'DRIVER' ? 'drivers' : 'trucks and trailers'} only`);
  }
  const [requirements, setting, company, history] = await Promise.all([
    ensureDefaultRequirements(asset.companyId, req.user.id),
    prisma.fleetSetting.findUnique({ where: { companyId: asset.companyId } }).catch(() => null),
    prisma.company.findUnique({ where: { id: asset.companyId }, select: { id: true, name: true } }),
    prisma.complianceDocument.findMany({
      where: { companyId: asset.companyId, ownerType, [ownerIdField(ownerType)]: asset.id },
      orderBy: [{ typeCode: 'asc' }, { updatedAt: 'desc' }], take: 500,
    }),
  ]);
  let current = history.filter((d) => d.isCurrent);
  let publicAsset = { ...asset, ownerType, companyName: asset.ownerName || company?.name || '' };
  if (ownerType === 'DRIVER') {
    // Reuse the same driver-compliance builder used by dispatch eligibility so
    // the detail page and the journey gate always agree.
    // Only this driver's row — building all of them to keep one was the slow part.
    const [driverRows, about] = await Promise.all([
      buildComplianceDriverRows({ companyId: asset.companyId, ids: [asset.id] }),
      driverLinks(asset),
    ]);
    const computed = driverRows.find((x) => x.id === asset.id);
    publicAsset = { ...publicAsset, ...(computed || {}) };
    // The whole trip: this driver, their truck and the trailer on it.
    const readiness = await rigReadiness(asset.companyId, { vehicleId: about.links.truck?.id || null, trailerId: about.links.trailer?.id || null, driverId: asset.id });
    return res.json({ success: true, data: { asset: publicAsset, ...(computed || {}), history, profile: about.profile, links: about.links, readiness } });
  }
  const reqs = requirements.filter((r) => r.ownerType === ownerType && r.isActive);
  const links = ownerType === 'VEHICLE' ? await truckLinks(asset) : ownerType === 'TRAILER' ? await trailerLinks(asset) : null;
  const readiness = await rigReadiness(asset.companyId, {
    vehicleId: ownerType === 'VEHICLE' ? asset.id : links?.truck?.id || null,
    trailerId: ownerType === 'TRAILER' ? asset.id : links?.trailer?.id || null,
  });
  res.json({ success: true, data: {
    links,
    readiness,
    asset: { ...publicAsset, complianceRemarks: asset.complianceRemarks || null, firstRegistrationDate: asset.firstRegistrationDate || null },
    ...summarizeAssetCompliance({ requirements: reqs, docs: current, defaultAlertDays: setting?.complianceAlertDays, requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
    history,
  } });
});

/*
 * Who and what goes with a truck, for its compliance page: the trailer hooked
 * to it now (whose compliance has its own tab), its driver and its transport
 * coordinator. Best-effort — the page still opens if any of these cannot be read.
 */
/*
 * Could the truck and its trailer, together, be dispatched today — on a local
 * job, and on a transit job? The same gate dispatch applies (blocking
 * documents for that operation, the company's minimum validity, verification
 * when required), previewed without writing a gate event. Drivers are left
 * out: this is about the rig's papers. Best-effort — the page opens without it.
 */
export const RIG_OPERATIONS = ['LOCAL', 'TRANSIT'];
async function rigReadiness(companyId, { vehicleId, trailerId, driverId = null }) {
  if (!vehicleId && !trailerId && !driverId) return null;
  try {
    return await Promise.all(RIG_OPERATIONS.map(async (operation) => {
      const r = await evaluateTripCompliance({ companyId, operation, vehicleId, trailerId, driverId, gate: 'PREVIEW', writeAudit: false });
      const slim = (x) => ({ ownerType: x.ownerType, typeCode: x.typeCode, label: COMPLIANCE_LABELS[x.typeCode] || complianceTypeLabel(x.typeCode), reason: x.reason, daysLeft: x.daysLeft, expiryDate: x.expiryDate, documentId: x.documentId, message: x.message || null });
      return {
        operation, label: r.operationLabel, eligible: r.eligible, minimumValidityDays: r.minimumValidityDays,
        requireVerifiedDocuments: r.requireVerifiedDocuments,
        blockers: r.blockers.map(slim),
        checked: r.checked.map((x) => ({ ...slim(x), status: x.status, blocksTrip: x.blocksTrip, minimumValidityDays: x.minimumValidityDays })),
        hasTruck: !!vehicleId, hasTrailer: !!trailerId, hasDriver: !!driverId,
      };
    }));
  } catch {
    return null;
  }
}

/*
 * A driver's page: who they are (from their HR record where they have one),
 * the truck they are assigned, the trailer hooked to it, and their transport
 * coordinator. Best-effort — the page still opens if any of these cannot be read.
 */
async function driverLinks(driver) {
  const [employee, coordinator, truck] = await Promise.all([
    driver.employeeId ? prisma.employee.findUnique({
      where: { id: driver.employeeId },
      select: { firstName: true, lastName: true, employeeNo: true, personalPhone: true, companyEmail: true, personalEmail: true, dateOfBirth: true, nationality: true, nationalId: true, employmentStartDate: true, contractStartDate: true, profilePhotoUrl: true },
    }).catch(() => null) : null,
    driver.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { id: true, firstName: true, lastName: true } }).catch(() => null) : null,
    driver.assignedVehicleId ? prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { id: true, registrationNumber: true, make: true, model: true, status: true, deletedAt: true } }).catch(() => null) : null,
  ]);
  const liveTruck = truck && !truck.deletedAt ? truck : null;
  const hook = liveTruck ? await prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId: liveTruck.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true } }).catch(() => null) : null;
  const trailer = hook?.trailerId ? await prisma.trailer.findUnique({ where: { id: hook.trailerId }, select: { id: true, registrationNumber: true, trailerType: true } }).catch(() => null) : null;
  return {
    profile: {
      name: driver.operationalName || [employee?.firstName, employee?.lastName].filter(Boolean).join(' ') || driver.externalName || 'Driver',
      employeeNumber: employee?.employeeNo || driver.hrEmployeeCode || null,
      phone: driver.operationalPhone || employee?.personalPhone || driver.externalPhone || null,
      email: employee?.companyEmail || employee?.personalEmail || null,
      photoUrl: driver.profilePhotoUrl || employee?.profilePhotoUrl || null,
      category: driver.category || null,
      status: driver.opStatus || null,
      joinedAt: employee?.employmentStartDate || employee?.contractStartDate || null,
      nationality: driver.nationality || employee?.nationality || null,
      dateOfBirth: employee?.dateOfBirth || null,
      nationalId: employee?.nationalId || null,
      licenceNumber: driver.licenceNumber || null,
      licenceClass: driver.licenceClass || null,
      licenceIssue: driver.licenceIssue || null,
      passportNumber: driver.passportNumber || null,
      external: !driver.employeeId,
    },
    links: {
      truck: liveTruck ? { id: liveTruck.id, registrationNumber: liveTruck.registrationNumber, make: liveTruck.make, model: liveTruck.model, status: liveTruck.status } : null,
      trailer,
      coordinator: coordinator ? { id: coordinator.id, name: [coordinator.firstName, coordinator.lastName].filter(Boolean).join(' ') || null } : null,
    },
  };
}

async function truckPeople(vehicle) {
  const [driver, coordinator] = await Promise.all([
    vehicle?.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId }, select: { id: true, operationalName: true, externalName: true, licenceName: true } }).catch(() => null) : null,
    vehicle?.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: vehicle.assignedCoordinatorId }, select: { id: true, firstName: true, lastName: true } }).catch(() => null) : null,
  ]);
  return {
    driver: driver ? { id: driver.id, name: driver.operationalName || driver.externalName || driver.licenceName || null } : null,
    coordinator: coordinator ? { id: coordinator.id, name: [coordinator.firstName, coordinator.lastName].filter(Boolean).join(' ') || null } : null,
  };
}

async function truckLinks(vehicle) {
  const [assignment, people] = await Promise.all([
    prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId: vehicle.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true } }).catch(() => null),
    truckPeople(vehicle),
  ]);
  const trailer = assignment?.trailerId
    ? await prisma.trailer.findUnique({ where: { id: assignment.trailerId }, select: { id: true, registrationNumber: true, trailerType: true } }).catch(() => null)
    : null;
  return { trailer, ...people };
}

/*
 * The same for a trailer, the other way round: the truck it is hooked to now
 * (whose compliance has its own tab), and that truck's driver and coordinator.
 * The open hook-up wins; the trailer's own assignedVehicleId is the fallback.
 */
async function trailerLinks(trailer) {
  const assignment = await prisma.vehicleTrailerAssignment.findFirst({ where: { trailerId: trailer.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { vehicleId: true } }).catch(() => null);
  const truckId = assignment?.vehicleId || trailer.assignedVehicleId || null;
  const truck = truckId
    ? await prisma.vehicle.findUnique({ where: { id: truckId }, select: { id: true, registrationNumber: true, make: true, model: true, status: true, assignedDriverId: true, assignedCoordinatorId: true } }).catch(() => null)
    : null;
  const people = await truckPeople(truck);
  return {
    truck: truck ? { id: truck.id, registrationNumber: truck.registrationNumber, make: truck.make, model: truck.model, status: truck.status } : null,
    ...people,
  };
}

export const updateAssetProfile = asyncHandler(async (req, res) => {
  const ownerType = String(req.params.ownerType || '').toUpperCase();
  if (!['VEHICLE', 'TRAILER'].includes(ownerType)) throw ApiError.badRequest('Invalid compliance asset type');
  const asset = await assetFor(ownerType, req.params.id);
  if (!asset) throw ApiError.notFound(`${pretty(ownerType)} not found`);
  await guard(req, asset.companyId);
  const data = { updatedById: req.user.id };
  if ('firstRegistrationDate' in req.body) data.firstRegistrationDate = req.body.firstRegistrationDate ? new Date(req.body.firstRegistrationDate) : null;
  if ('remarks' in req.body || 'complianceRemarks' in req.body) data.complianceRemarks = String(req.body.remarks ?? req.body.complianceRemarks ?? '').trim() || null;
  const updated = ownerType === 'VEHICLE'
    ? await prisma.vehicle.update({ where: { id: asset.id }, data })
    : await prisma.trailer.update({ where: { id: asset.id }, data });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: `${ownerType}_COMPLIANCE_PROFILE`, entityId: asset.id, metadata: { firstRegistrationDate: updated.firstRegistrationDate, complianceRemarks: updated.complianceRemarks }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const getComplianceSettings = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) {
    return res.json({
      success: true,
      data: {
        companyId: null, alertDays: '90,60,30,14,7,1',
        dispatchMinValidityDays: 30, requireVerifiedDocuments: false, needsCompany: true,
        alertRepeatDays: DEFAULT_DEPARTMENT_ALERTS.repeatDays, escalateAfterDays: DEFAULT_DEPARTMENT_ALERTS.escalateAfterDays,
      },
    });
  }
  const [setting, departments] = await Promise.all([
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    departmentAlertSettings(companyId),
  ]);
  res.json({ success: true, data: {
    companyId, alertDays: setting?.complianceAlertDays || '90,60,30,14,7,1',
    dispatchMinValidityDays: setting?.complianceDispatchMinValidityDays ?? 30,
    requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments,
    // Operations / HR document alerts (fleet/documentAlerts.service.js).
    alertRepeatDays: departments.repeatDays, escalateAfterDays: departments.escalateAfterDays,
  } });
});

export const saveComplianceSettings = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const data = {
    complianceAlertDays: String(req.body.alertDays || '90,60,30,14,7,1'),
    complianceDispatchMinValidityDays: Math.max(0, Number(req.body.dispatchMinValidityDays ?? 30)),
    complianceRequireVerifiedDocuments: !!req.body.requireVerifiedDocuments,
  };
  const row = await prisma.fleetSetting.upsert({ where: { companyId }, update: data, create: { companyId, ...data } });
  const departments = await saveDepartmentAlertSettings(companyId, req.body);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetCompliancePolicy', entityId: companyId, metadata: { ...data, departmentAlerts: departments }, ipAddress: req.ip });
  res.json({ success: true, data: { ...row, alertRepeatDays: departments.repeatDays, escalateAfterDays: departments.escalateAfterDays } });
});

export const renewalDesk = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) return res.json({ success: true, data: [] });
  const rows = await prisma.operationalActionRequest.findMany({
    where: { companyId, targetModule: 'COMPLIANCE', actionCode: { in: ['COMPLIANCE_RENEWAL', 'COMPLIANCE_VERIFICATION'] }, status: { notIn: ['VERIFIED','CANCELLED'] } },
    orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }], take: 500,
  }).catch(() => []);
  const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  rows.sort((a, b) => (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9) || new Date(a.dueAt || 8640000000000000) - new Date(b.dueAt || 8640000000000000));
  // Say what each task is about: the truck, trailer or driver, and the document. One batch each.
  const ids = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))];
  const docIds = [...new Set(rows.filter((r) => r.sourceType === 'ComplianceDocument' && r.sourceId).map((r) => r.sourceId))];
  const [vehicles, trailers, drivers, docs] = await Promise.all([
    ids('vehicleId').length ? prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true } }).catch(() => []) : [],
    ids('trailerId').length ? prisma.trailer.findMany({ where: { id: { in: ids('trailerId') } }, select: { id: true, registrationNumber: true } }).catch(() => []) : [],
    ids('driverId').length ? prisma.driverProfile.findMany({ where: { id: { in: ids('driverId') } }, select: { id: true, operationalName: true, externalName: true, licenceName: true } }).catch(() => []) : [],
    docIds.length ? prisma.complianceDocument.findMany({ where: { id: { in: docIds } }, select: { id: true, typeCode: true, kind: true, expiryDate: true, number: true } }).catch(() => []) : [],
  ]);
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const [v, t, d, doc] = [byId(vehicles), byId(trailers), byId(drivers), byId(docs)];
  // A task on a booked truck (or its trailer or driver): say for whom and when it loads.
  const bookingRows = rows.length ? await prisma.truckBooking.findMany({
    where: { companyId, status: { in: ['BOOKED', 'CONFIRMED', 'ALLOCATED'] }, OR: [{ vehicleId: { in: ids('vehicleId') } }, { trailerId: { in: ids('trailerId') } }, { driverId: { in: ids('driverId') } }] },
    select: { id: true, number: true, clientName: true, eta: true, status: true, tripId: true, tripNumber: true, vehicleId: true, trailerId: true, driverId: true, horseReg: true },
    orderBy: { eta: 'asc' },
  }).catch(() => []) : [];
  const bookingFor = (r) => {
    const b = bookingRows.find((x) => (r.vehicleId && x.vehicleId === r.vehicleId) || (r.trailerId && x.trailerId === r.trailerId) || (r.driverId && x.driverId === r.driverId));
    return b ? { id: b.id, number: b.number, clientName: b.clientName, eta: b.eta, status: b.status, tripId: b.tripId, tripNumber: b.tripNumber, truck: b.horseReg } : null;
  };
  const data = rows.map((r) => {
    const asset = r.vehicleId && v.get(r.vehicleId) ? { ownerType: 'VEHICLE', id: r.vehicleId, label: v.get(r.vehicleId).registrationNumber }
      : r.trailerId && t.get(r.trailerId) ? { ownerType: 'TRAILER', id: r.trailerId, label: t.get(r.trailerId).registrationNumber }
        : r.driverId && d.get(r.driverId) ? { ownerType: 'DRIVER', id: r.driverId, label: d.get(r.driverId).operationalName || d.get(r.driverId).externalName || d.get(r.driverId).licenceName || 'Driver' }
          : null;
    const document = r.sourceType === 'ComplianceDocument' ? doc.get(r.sourceId) : null;
    const code = document ? complianceTypeCode(document) : null;
    return {
      ...r,
      asset,
      document: document ? { id: document.id, typeCode: code, label: COMPLIANCE_LABELS[code] || complianceTypeLabel(code), expiryDate: document.expiryDate, number: document.number } : null,
      booking: bookingFor(r),
    };
  });
  // Within a priority, booked trucks first — the soonest loading day first.
  data.sort((a, b) => (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9)
    || (a.booking ? 0 : 1) - (b.booking ? 0 : 1)
    || (a.booking && b.booking ? new Date(a.booking.eta || 0) - new Date(b.booking.eta || 0) : 0));
  res.json({ success: true, data });
});

export const listRequirements = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) return res.json({ success: true, data: [] });
  let rows = await ensureDefaultRequirements(companyId, req.user.id);
  // ?all=1 — the policy page: switched-off requirements too, so they can be switched back on.
  if (req.query.all === '1') {
    rows = await prisma.fleetComplianceRequirement.findMany({
      where: { companyId, ownerType: { in: ['VEHICLE', 'TRAILER', 'DRIVER'] } },
      orderBy: [{ ownerType: 'asc' }, { isActive: 'desc' }, { sortOrder: 'asc' }, { typeCode: 'asc' }],
    });
  }
  res.json({ success: true, data: rows.map((r) => ({ ...r, typeCode: complianceTypeCode(r), displayLabel: r.label || COMPLIANCE_LABELS[complianceTypeCode(r)] || complianceTypeLabel(r) })) });
});

export const listComplianceTypes = asyncHandler(async (req, res) => {
  const companyId = await optionalCompanyId(req);
  if (!companyId) return res.json({ success: true, data: [] });
  await ensureDefaultComplianceTypes(companyId, req.user.id);
  const rows = await prisma.fleetComplianceType.findMany({ where: { companyId }, orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }, { label: 'asc' }] });
  res.json({ success: true, data: rows.map((r) => ({ ...r, owners: ownerScopes(r.appliesTo) })) });
});

export const saveComplianceType = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const b = req.body || {};
  const code = normalizeTypeCode(b.code || b.label);
  if (!code) throw ApiError.badRequest('Compliance type code or name is required');
  if (!String(b.label || '').trim()) throw ApiError.badRequest('Compliance type name is required');
  const owners = ownerScopes(b.appliesTo || 'ALL');
  if (!owners.length) throw ApiError.badRequest('Select at least one owner: Truck, Trailer or Driver');
  const data = {
    label: String(b.label).trim(), description: String(b.description || '').trim() || null,
    appliesTo: owners.length === 3 ? 'ALL' : owners.join(','), requiresExpiry: b.requiresExpiry !== false,
    requiredByDefault: !!b.requiredByDefault, blocksTripByDefault: !!b.blocksTripByDefault,
    operationScopes: b.operationScopes || 'ALL', minimumValidityDays: b.minimumValidityDays === '' || b.minimumValidityDays == null ? null : Math.max(0, Number(b.minimumValidityDays)),
    alertDays: String(b.alertDays || '').trim() || null, isActive: b.isActive !== false,
    sortOrder: Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 100, updatedById: req.user.id,
  };
  const row = await prisma.fleetComplianceType.upsert({
    where: { companyId_code: { companyId, code } }, update: data,
    create: { companyId, code, ...data, isSystem: false, createdById: req.user.id },
  });
  // Requirements follow the type's applicability. Removed owner scopes are deactivated,
  // while newly-added owner scopes become immediately available in registers/templates.
  await prisma.$transaction(['VEHICLE','TRAILER','DRIVER'].map((ownerType, index) => prisma.fleetComplianceRequirement.upsert({
    where: { companyId_ownerType_typeCode: { companyId, ownerType, typeCode: code } },
    update: { isActive: owners.includes(ownerType) && data.isActive, label: data.label, required: data.requiredByDefault, blocksTrip: data.blocksTripByDefault, operationScopes: data.operationScopes, minimumValidityDays: data.minimumValidityDays, alertDays: data.alertDays, sortOrder: data.sortOrder + index, updatedById: req.user.id },
    create: { companyId, ownerType, kind: legacyComplianceKind(code), typeCode: code, label: data.label, required: data.requiredByDefault, blocksTrip: data.blocksTripByDefault, operationScopes: data.operationScopes, minimumValidityDays: data.minimumValidityDays, alertDays: data.alertDays, sortOrder: data.sortOrder + index, isActive: owners.includes(ownerType) && data.isActive, createdById: req.user.id, updatedById: req.user.id },
  })));
  invalidateComplianceRequirements(companyId);
  await logActivity({ userId: req.user.id, action: 'UPSERT', entity: 'FleetComplianceType', entityId: row.id, metadata: { code, owners }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

export const deactivateComplianceType = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const row = await prisma.fleetComplianceType.findFirst({ where: { id: req.params.id, companyId } });
  if (!row) throw ApiError.notFound('Compliance type not found');
  const updated = await prisma.fleetComplianceType.update({ where: { id: row.id }, data: { isActive: false, updatedById: req.user.id } });
  await prisma.fleetComplianceRequirement.updateMany({ where: { companyId, typeCode: row.code }, data: { isActive: false, updatedById: req.user.id } });
  invalidateComplianceRequirements(companyId);
  await logActivity({ userId: req.user.id, action: 'DEACTIVATE', entity: 'FleetComplianceType', entityId: row.id, metadata: { code: row.code }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const saveRequirements = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  await ensureDefaultRequirements(companyId, req.user.id);
  const rows = Array.isArray(req.body.requirements) ? req.body.requirements : [];
  if (!rows.length) throw ApiError.badRequest('requirements[] is required');
  await prisma.$transaction(rows.map((row, index) => {
    const typeCode = complianceTypeCode(row);
    return prisma.fleetComplianceRequirement.upsert({
      where: { companyId_ownerType_typeCode: { companyId, ownerType: row.ownerType, typeCode } },
      update: {
        kind: legacyComplianceKind(typeCode), label: row.label || null, required: row.required !== false, blocksTrip: !!row.blocksTrip,
        alertDays: row.alertDays || null, operationScopes: row.operationScopes || 'ALL',
        minimumValidityDays: row.minimumValidityDays === '' || row.minimumValidityDays == null ? null : Math.max(0, Number(row.minimumValidityDays)),
        sortOrder: row.sortOrder ?? ((index + 1) * 10), isActive: row.isActive !== false, updatedById: req.user.id,
      },
      create: {
        companyId, ownerType: row.ownerType, kind: legacyComplianceKind(typeCode), typeCode, label: row.label || null,
        required: row.required !== false, blocksTrip: !!row.blocksTrip, alertDays: row.alertDays || null, operationScopes: row.operationScopes || 'ALL',
        minimumValidityDays: row.minimumValidityDays === '' || row.minimumValidityDays == null ? null : Math.max(0, Number(row.minimumValidityDays)),
        sortOrder: row.sortOrder ?? ((index + 1) * 10), isActive: row.isActive !== false,
        createdById: req.user.id, updatedById: req.user.id,
      },
    });
  }));
  invalidateComplianceRequirements(companyId);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetComplianceRequirement', entityId: companyId, metadata: { count: rows.length }, ipAddress: req.ip });
  const updated = await ensureDefaultRequirements(companyId, req.user.id);
  res.json({ success: true, data: updated.map((r) => ({ ...r, typeCode: complianceTypeCode(r), displayLabel: r.label || complianceTypeLabel(r) })) });
});


// ── Compliance spreadsheet import ───────────────────────────────────────────
function importExpiryColumnHeader(requirement) {
  const raw = String(requirement.label || complianceTypeLabel(requirement) || complianceTypeCode(requirement)).trim();
  return raw.replace(/\s+(expiry|exp)\.?$/i, '').trim() || complianceTypeCode(requirement);
}

function importExpiryAliases(requirement) {
  const code = complianceTypeCode(requirement);
  const label = String(requirement.label || complianceTypeLabel(requirement) || '').trim();
  const header = importExpiryColumnHeader(requirement);
  return [
    code, label, header,
    `${header} EXP`, `${header} EXPIRY`, `${header} Exp`,
    label ? `${label} EXP` : '', label ? `${label} EXPIRY` : '',
    `${code} EXP`, `${code} EXPIRY`,
  ].filter(Boolean);
}

async function forEachConcurrent(items, limit, callback) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await callback(items[index]);
    }
  });
  await Promise.all(workers);
}

// Prepare the complete set of assets and indexed identities once per import.
// The row loop may handle hundreds of records; doing a database lookup for
// every registration made the import scale linearly in network round trips.
async function complianceImportAssetLookup(companyId, ownerType, rows) {
  const identifiers = [...new Set(rows
    .map((row) => normalizeFleetIdentifier(row.registrationNumber))
    .filter(Boolean))];
  if (!identifiers.length) return () => null;

  const model = ownerType === 'TRAILER' ? prisma.trailer : prisma.vehicle;
  const [candidates, identities] = await Promise.all([
    model.findMany({ where: { companyId, deletedAt: null }, select: { id: true, registrationNumber: true } }),
    prisma.fleetAssetIdentity.findMany({
      where: { companyId, identifierKind: 'REGISTRATION', identifierKey: { in: identifiers } },
    }),
  ]);
  const candidateByRegistration = new Map();
  for (const candidate of candidates) {
    const key = normalizeFleetIdentifier(candidate.registrationNumber);
    if (key && !candidateByRegistration.has(key)) candidateByRegistration.set(key, candidate.id);
  }
  const identityByRegistration = new Map(identities.map((identity) => [identity.identifierKey, identity]));
  const expectedType = ownerType === 'TRAILER' ? 'TRAILER' : 'VEHICLE';
  const assetIds = new Set();
  for (const [key, identity] of identityByRegistration) {
    if (identity.assetType === expectedType) assetIds.add(identity.assetId);
    const candidateId = candidateByRegistration.get(key);
    if (candidateId) assetIds.add(candidateId);
  }
  for (const key of identifiers) {
    const candidateId = candidateByRegistration.get(key);
    if (candidateId) assetIds.add(candidateId);
  }
  const assets = assetIds.size
    ? await model.findMany({ where: { companyId, deletedAt: null, id: { in: [...assetIds] } } })
    : [];
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));

  return (registrationNumber) => {
    const key = normalizeFleetIdentifier(registrationNumber);
    if (!key) return null;
    const identity = identityByRegistration.get(key);
    if (identity) {
      if (identity.assetType !== expectedType) {
        throw ApiError.conflict(`${registrationNumber} is registered as a ${identity.assetType === 'TRAILER' ? 'trailer' : 'truck'}, not a ${ownerType === 'TRAILER' ? 'trailer' : 'truck'}.`);
      }
      const indexed = assetById.get(identity.assetId);
      if (indexed) return indexed;
    }
    const candidateId = candidateByRegistration.get(key);
    return candidateId ? assetById.get(candidateId) || null : null;
  };
}

async function complianceImportSpec(companyId, ownerType, actorId = null) {
  const requirements = (await ensureDefaultRequirements(companyId, actorId)).filter((r) => r.ownerType === ownerType && r.isActive);
  const base = ownerType === 'DRIVER' ? [
    { key: 'sn', header: 'S/N', width: 6, example: 1 },
    { key: 'driverRef', header: 'Driver', required: true, width: 14, example: 'SSN-DRV-001', aliases: ['DRIVER', 'EMPLOYEE NO', 'EMPLOYEE NUMBER', 'DRIVER NAME', 'PHONE', 'TRUCK'] },
  ] : ownerType === 'TRAILER' ? [
    { key: 'sn', header: 'S/N', width: 6, example: 1 },
    { key: 'registrationNumber', header: 'Trailer No', required: true, width: 12, example: 'TRL101AA', aliases: ['TRAILER NO', 'TRAILER NUMBER', 'REGISTRATION', 'REGISTRATION NUMBER'] },
    { key: 'make', header: 'Make', width: 10, example: 'Afrit' },
    { key: 'firstRegistrationDate', header: 'First Reg', width: 11, example: '2021-04-10', aliases: ['FIRST REGISTRATION', 'FIRST REGISTRATION DATE'] },
  ] : [
    { key: 'sn', header: 'S/N', width: 6, example: 1 },
    { key: 'registrationNumber', header: 'Truck No', required: true, width: 12, example: 'T123ABC', aliases: ['TRUCKS NO', 'TRUCK NO', 'TRUCK NUMBER', 'REGISTRATION', 'REGISTRATION NUMBER'] },
  ];
  const dynamic = requirements.map((r) => ({
    key: `doc_${complianceTypeCode(r)}`,
    header: importExpiryColumnHeader(r),
    width: 11,
    example: '2027-08-31',
    aliases: importExpiryAliases(r),
  }));
  const tail = ownerType === 'DRIVER' ? [
    { key: 'remarks', header: 'Remarks', width: 14, example: 'Checked' },
    { key: 'companyName', header: 'Company', width: 18, example: 'ABC LOGISTICS LTD', aliases: ['COMPANY NAME', 'COMPANY'], note: 'Purchasing or legal owner. Does not have to match the selected operating company.' },
  ] : [
    { key: 'chassisNumber', header: 'Chassis', width: 14, example: 'LZZ1CLSD0MA123456', aliases: ['CHASSIS NO', 'CHASSIS NUMBER', 'VIN'] },
    { key: 'remarks', header: 'Remarks', width: 14, example: 'Checked' },
    { key: 'status', header: 'Status', width: 10, example: 'COMPLIANT', aliases: ['STATUS'] },
    { key: 'companyName', header: 'Company', width: 18, example: 'ABC LOGISTICS LTD', aliases: ['COMPANY NAME', 'COMPANY'], note: 'Purchasing or legal owner. Does not have to match the selected operating company.' },
  ];
  return { spec: [...base, ...dynamic, ...tail], requirements };
}

export const importTemplate = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const ownerType = String(req.query.ownerType || 'VEHICLE').toUpperCase();
  if (!['VEHICLE', 'TRAILER', 'DRIVER'].includes(ownerType)) throw ApiError.badRequest('ownerType must be VEHICLE, TRAILER or DRIVER');
  const { company, brand } = await loadBrand(companyId);
  const { spec, requirements } = await complianceImportSpec(companyId, ownerType, req.user.id);
  const wb = await buildTemplateWorkbook({
    title: `${ownerType === 'TRAILER' ? 'Trailer' : ownerType === 'DRIVER' ? 'Driver' : 'Truck'} Compliance Register`,
    spec, brand, companyName: company?.name,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${ownerType.toLowerCase()}-compliance-live-template.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

export const importRegister = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req);
  const ownerType = String(req.query.ownerType || req.body?.ownerType || 'VEHICLE').toUpperCase();
  if (!['VEHICLE', 'TRAILER', 'DRIVER'].includes(ownerType)) throw ApiError.badRequest('ownerType must be VEHICLE, TRAILER or DRIVER');
  if (!req.file?.buffer) throw ApiError.badRequest('Upload an .xlsx, .xls or .csv compliance spreadsheet');

  const { spec, requirements } = await complianceImportSpec(companyId, ownerType, req.user.id);
  const { rows, errors } = await parseSheetRows(req.file.buffer, spec, { filename: req.file.originalname });
  if (!rows.length && !errors.length) throw ApiError.badRequest('The compliance spreadsheet has no data rows');
  const fleetManagers = ownerType === 'DRIVER' ? [] : await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] },
      OR: [
        { companyId },
        { allCompanies: true },
        { companies: { some: { id: companyId } } },
      ],
    },
    select: { id: true },
  });
  const results = { updated: 0, documents: 0, unchanged: 0, skipped: 0, errors: [...errors], warnings: [] };
  const notifiedMissingAssets = new Set();
  const findAsset = ownerType === 'DRIVER' ? null : await complianceImportAssetLookup(companyId, ownerType, rows);
  let driverByReference = null;
  if (ownerType === 'DRIVER') {
    // Resolve the Fleet Register once, instead of rebuilding its driver list
    // (and issuing several queries) for every spreadsheet row.
    const driverRows = await buildComplianceDriverRows({ companyId });
    const profiles = driverRows.length
      ? await prisma.driverProfile.findMany({ where: { id: { in: driverRows.map((driver) => driver.id) } } })
      : [];
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    driverByReference = new Map();
    for (const driver of driverRows) {
      const profile = profileById.get(driver.id);
      if (!profile) continue;
      for (const value of [driver.employeeNumber, driver.name, driver.phone, driver.registrationNumber]) {
        const key = String(value || '').trim().toLowerCase();
        if (key && !driverByReference.has(key)) driverByReference.set(key, profile);
      }
    }
  }
  // Process separate assets concurrently while keeping duplicate rows for the
  // same asset in spreadsheet order. This improves throughput without racing
  // updates to the same compliance records.
  const groupsByAsset = new Map();
  for (const row of rows) {
    let key;
    if (ownerType === 'DRIVER') {
      const ref = String(row.driverRef || '').trim().toLowerCase();
      key = `DRIVER:${driverByReference.get(ref)?.id || ref || row.__row}`;
    } else {
      const registration = normalizeFleetIdentifier(row.registrationNumber);
      try { key = `ASSET:${findAsset(registration)?.id || registration || row.__row}`; }
      catch { key = `REGISTRATION:${registration || row.__row}`; }
    }
    if (!groupsByAsset.has(key)) groupsByAsset.set(key, []);
    groupsByAsset.get(key).push(row);
  }
  const rowGroups = [...groupsByAsset.values()];
  const streamProgress = String(req.get('accept') || '').includes('application/x-ndjson');
  const send = (event) => {
    try {
      res.write(`${JSON.stringify(event)}\n`);
      res.flush?.();
    } catch { /* client closed; continue saving the import */ }
  };
  if (streamProgress) {
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    send({ type: 'start', total: rows.length });
  }
  let processed = 0;
  const tickProgress = () => {
    processed += 1;
    if (streamProgress && (processed === rows.length || processed % 5 === 0)) {
      send({ type: 'progress', processed, total: rows.length });
    }
  };

  await forEachConcurrent(rowGroups, 6, async (group) => {
  for (const row of group) {
    const registrationNumber = ownerType === 'DRIVER' ? '' : normalizeFleetIdentifier(row.registrationNumber);
    if (ownerType !== 'DRIVER' && !registrationNumber) { results.skipped += 1; results.errors.push(`Row ${row.__row}: missing registration number`); tickProgress(); continue; }
    if (ownerType === 'DRIVER' && !String(row.driverRef || '').trim()) { results.skipped += 1; results.errors.push(`Row ${row.__row}: missing driver reference`); tickProgress(); continue; }
    const buyingCompany = String(row.companyName || '').trim();

    try {
      let asset;
      if (ownerType === 'DRIVER') {
        const ref = String(row.driverRef || '').trim().toLowerCase();
        asset = driverByReference.get(ref);
        if (!asset) throw ApiError.notFound(`Driver ${row.driverRef || ''} is not in the Fleet Register`);
      } else {
        asset = findAsset(registrationNumber);
        if (!asset) {
          const assetLabel = ownerType === 'TRAILER' ? 'Trailer' : 'Truck';
          const managerNotice = fleetManagers.length
            ? 'Transport/Operations Managers were notified to add it in Fleet before this row is re-imported.'
            : 'No Transport/Operations Manager account was found for this company; contact a manager to add it in Fleet before re-importing this row.';
          const message = `Row ${row.__row}: ${assetLabel} ${registrationNumber} is not in the Fleet Register. Compliance details were skipped. ${managerNotice}`;
          results.skipped += 1;
          results.warnings.push(message);
          const missingKey = `${ownerType}:${normalizeFleetIdentifier(registrationNumber)}`;
          if (!notifiedMissingAssets.has(missingKey)) {
            notifiedMissingAssets.add(missingKey);
            // Persist so TM/OM can see the full list in one place, not just notification pings.
            await prisma.fleetUnregisteredAsset.upsert({
              where: { companyId_ownerType_registrationNumber: { companyId, ownerType, registrationNumber } },
              update: { lastSeenAt: new Date(), occurrences: { increment: 1 }, resolvedAt: null, resolvedById: null },
              create: { companyId, ownerType, registrationNumber },
            }).catch(() => {});
            await Promise.allSettled(fleetManagers.map(({ id }) => notify({
              userId: id,
              type: 'FLEET',
              title: `Missing ${assetLabel.toLowerCase()} in compliance import`,
              message: `${assetLabel} ${registrationNumber} is not registered in Fleet. Add it so compliance details can be applied.`,
              link: ownerType === 'TRAILER' ? '/fleet/trailers' : '/fleet/vehicles',
              email: false,
              severity: 'ACTION_REQUIRED',
              groupKey: `compliance-import-missing:${companyId}:${missingKey}`,
            })));
          }
          tickProgress();
          continue;
        }
      }

      const outcome = await prisma.$transaction(async (tx) => {
        const profileData = { updatedById: req.user.id };
        let profileChanged = false;
        if (ownerType !== 'DRIVER' && row.remarks) { profileData.complianceRemarks = String(row.remarks).trim(); profileChanged = profileData.complianceRemarks !== (asset.complianceRemarks || ''); }
        if (ownerType === 'TRAILER' && row.make) { profileData.make = String(row.make).trim(); profileChanged = profileChanged || profileData.make !== (asset.make || ''); }
        if (ownerType === 'TRAILER' && row.firstRegistrationDate) {
          const firstReg = dateValue(row.firstRegistrationDate, 'first registration date');
          if (firstReg) {
            profileData.firstRegistrationDate = firstReg;
            profileChanged = profileChanged || !sameCalendarDate(firstReg, asset.firstRegistrationDate);
          }
        }
        if (ownerType !== 'DRIVER' && buyingCompany) {
          profileData.ownerName = buyingCompany;
          profileChanged = profileChanged || buyingCompany !== (asset.ownerName || '');
        }
        if (ownerType !== 'DRIVER' && row.chassisNumber) {
          const { chassisKey, conflictLabel } = await chassisKeyIfAvailable({
            companyId, chassisNumber: row.chassisNumber, assetType: ownerType === 'TRAILER' ? 'TRAILER' : 'VEHICLE', assetId: asset.id, tx,
          });
          if (conflictLabel) {
            results.warnings.push(`Row ${row.__row}: chassis ${row.chassisNumber} already belongs to ${conflictLabel} — compliance imported without changing chassis`);
          } else if (chassisKey) {
            profileData.chassisNumber = chassisKey;
            profileChanged = profileChanged || chassisKey !== normalizeFleetIdentifier(asset.chassisNumber);
          }
        }

        let updatedAsset = asset;
        if (profileChanged) {
          updatedAsset = ownerType === 'TRAILER'
            ? await tx.trailer.update({ where: { id: asset.id }, data: profileData })
            : await tx.vehicle.update({ where: { id: asset.id }, data: profileData });
          if (row.chassisNumber && profileData.chassisNumber) {
            await syncFleetAssetIdentity({
              companyId, assetType: ownerType, assetId: asset.id,
              registrationNumber: updatedAsset.registrationNumber, chassisNumber: updatedAsset.chassisNumber, tx,
            });
          }
        }

        let documentChanges = 0;
        let documentUnchanged = 0;
        for (const requirement of requirements) {
          const typeCode = complianceTypeCode(requirement);
          const raw = row[`doc_${typeCode}`];
          if (!raw) continue;
          const expiryDate = dateValue(raw, `${requirement.label || complianceTypeLabel(requirement)} expiry`);
          if (!expiryDate) {
            if (!isPlaceholderDate(raw)) {
              results.warnings.push(`Row ${row.__row}: ignored ${requirement.label || typeCode} value "${raw}" — use YYYY-MM-DD`);
            }
            continue;
          }
          const aliases = kindAliases(typeCode);
          const current = await tx.complianceDocument.findFirst({
            where: { companyId, ownerType, [ownerIdField(ownerType)]: asset.id, typeCode: { in: aliases }, isCurrent: true },
            orderBy: { updatedAt: 'desc' },
          });
          if (current && sameCalendarDate(current.expiryDate, expiryDate)) { documentUnchanged += 1; continue; }
          await tx.complianceDocument.updateMany({
            where: { companyId, ownerType, [ownerIdField(ownerType)]: asset.id, typeCode: { in: aliases }, isCurrent: true }, data: { isCurrent: false },
          });
          await tx.complianceDocument.create({ data: {
            companyId, ownerType, [ownerIdField(ownerType)]: asset.id, kind: legacyComplianceKind(typeCode), typeCode,
            expiryDate, blocksTrip: !!requirement.blocksTrip, isCurrent: true, verificationStatus: 'PENDING',
            remarks: 'Imported from dynamic compliance register', createdById: req.user.id,
          } });
          documentChanges += 1;
        }
        return { profileChanged, documentChanges, documentUnchanged };
      });

      if (outcome.profileChanged || outcome.documentChanges > 0) results.updated += 1;
      else results.unchanged += 1;
      results.documents += outcome.documentChanges;
      await logActivity({
        userId: req.user.id, action: 'IMPORT', entity: `${ownerType}_COMPLIANCE`, entityId: asset.id,
        metadata: { registrationNumber: ownerType === 'DRIVER' ? row.driverRef : registrationNumber, documentsUpdated: outcome.documentChanges, profileChanged: outcome.profileChanged }, ipAddress: req.ip,
      });
    } catch (error) {
      results.skipped += 1;
      results.errors.push(`Row ${row.__row}: ${error.message || 'could not import compliance data'}`);
    }
    tickProgress();
  }
  });

  if (streamProgress) {
    send({ type: 'done', data: results });
    return res.end();
  }
  res.json({ success: true, data: results });
});

// ── Documents / renewals ─────────────────────────────────────────────────────
export const createDocument = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId || await resolveFleetCompanyId(req);
  await guard(req, companyId);
  const b = req.body;
  if (b.verified && !['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only a Compliance Manager can verify compliance documents');
  }
  const ownerType = String(b.ownerType || '').toUpperCase();
  if (!ownerType || !b.kind) throw ApiError.badRequest('ownerType and kind are required');
  const idField = ownerIdField(ownerType);
  const ownerId = b[idField];
  if (!idField || !ownerId) throw ApiError.badRequest(`${idField || 'owner id'} is required for ${ownerType}`);
  const asset = await assetFor(ownerType, ownerId);
  if (!asset || asset.companyId !== companyId) throw ApiError.badRequest('The selected compliance owner is invalid for this company');
  const typeCode = normalizeTypeCode(b.typeCode || b.kind);
  const requirement = await requirementFor(companyId, ownerType, typeCode);
  if (requirement?.required && !b.expiryDate) {
    throw ApiError.badRequest('Expiry date is required for this required compliance item');
  }
  const aliases = kindAliases(typeCode);
  const result = await prisma.$transaction(async (tx) => {
    await lockComplianceOwner(tx, ownerType, ownerId);
    await tx.complianceDocument.updateMany({
      where: { companyId, ownerType, [idField]: ownerId, typeCode: { in: aliases }, isCurrent: true },
      data: { isCurrent: false },
    });
    return tx.complianceDocument.create({ data: {
      companyId, ownerType, [idField]: ownerId, kind: legacyComplianceKind(typeCode), typeCode,
      number: b.number || null, issueDate: b.issueDate ? new Date(b.issueDate) : null, expiryDate: b.expiryDate ? new Date(b.expiryDate) : null,
      blocksTrip: b.blocksTrip == null ? !!requirement?.blocksTrip : !!b.blocksTrip,
      remarks: String(b.remarks || '').trim() || null,
      fileKey: b.fileKey || null, fileUrl: b.fileUrl || null, fileName: b.fileName || null, mimeType: b.mimeType || null,
      isCurrent: true, verificationStatus: b.verified ? 'VERIFIED' : 'PENDING', verificationComment: b.verificationComment || null,
      verifiedById: b.verified ? req.user.id : null, verifiedAt: b.verified ? new Date() : null, createdById: req.user.id,
    } });
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'ComplianceDocument', entityId: result.id, metadata: { ownerType, ownerId, typeCode }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...result, ...docStatus(result.expiryDate) } });
});

export const updateDocument = asyncHandler(async (req, res) => {
  const row = await prisma.complianceDocument.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Compliance record not found');
  await guard(req, row.companyId);
  const b = req.body; const data = {};
  if ('verified' in b && !['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only a Compliance Manager can change document verification status');
  }
  for (const k of ['number', 'blocksTrip', 'remarks', 'fileKey', 'fileUrl', 'fileName', 'mimeType']) if (k in b) data[k] = b[k] || (['blocksTrip'].includes(k) ? false : null);
  for (const k of ['issueDate', 'expiryDate']) if (k in b) data[k] = b[k] ? new Date(b[k]) : null;
  if ('verified' in b) { data.verificationStatus = b.verified ? 'VERIFIED' : 'PENDING'; data.verifiedById = b.verified ? req.user.id : null; data.verifiedAt = b.verified ? new Date() : null; data.rejectedById = null; data.rejectedAt = null; }
  const updated = await prisma.complianceDocument.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'ComplianceDocument', entityId: row.id, ipAddress: req.ip });
  res.json({ success: true, data: { ...updated, ...docStatus(updated.expiryDate) } });
});

/**
 * The document a renewal starts from. Besides real compliance records, the
 * driver pages show a licence or passport that so far exists only on the
 * driver's profile ("profile:<driverId>:<TYPE>") or as an older driver
 * document upload ("driverdoc:<id>"). Renewing one of those records the
 * driver's first compliance document of that type.
 */
async function documentToRenew(id) {
  const raw = String(id || '');
  if (raw.startsWith('profile:')) {
    const [, driverId, type] = raw.split(':');
    const driver = driverId ? await prisma.driverProfile.findUnique({ where: { id: driverId } }) : null;
    if (!driver || !['DRIVING_LICENCE', 'PASSPORT'].includes(type)) return null;
    return {
      id: null, from: raw, companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, typeCode: type, kind: legacyComplianceKind(type),
      number: (type === 'PASSPORT' ? driver.passportNumber : driver.licenceNumber) || null, blocksTrip: true, remarks: null,
    };
  }
  if (raw.startsWith('driverdoc:')) {
    const doc = await prisma.driverDocument.findUnique({ where: { id: raw.slice('driverdoc:'.length) } });
    if (!doc) return null;
    const driver = await prisma.driverProfile.findUnique({ where: { id: doc.driverId } });
    if (!driver) return null;
    const type = normalizeTypeCode({ MEDICAL_CERTIFICATE: 'MEDICAL' }[doc.type] || doc.type);
    return {
      id: null, from: raw, companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, typeCode: type, kind: legacyComplianceKind(type),
      number: doc.number || null, blocksTrip: true, remarks: null,
    };
  }
  return prisma.complianceDocument.findUnique({ where: { id: raw } });
}

export const renewDocument = asyncHandler(async (req, res) => {
  const old = await documentToRenew(req.params.id);
  if (!old) throw ApiError.notFound('Compliance record not found');
  await guard(req, old.companyId);
  const idField = ownerIdField(old.ownerType);
  const ownerId = old[idField];
  const b = req.body;
  if (b.verified && !['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only a Compliance Manager can verify compliance documents');
  }
  const renewalTypeCode = normalizeTypeCode(b.typeCode || b.kind || old.typeCode || old.kind);
  const renewalRequirement = await requirementFor(old.companyId, old.ownerType, renewalTypeCode);
  if (renewalRequirement?.required && !b.expiryDate) throw ApiError.badRequest('New expiry date is required when renewing a required compliance item');
  const renewed = await prisma.$transaction(async (tx) => {
    await lockComplianceOwner(tx, old.ownerType, ownerId);
    const active = { companyId: old.companyId, ownerType: old.ownerType, [idField]: ownerId, typeCode: { in: kindAliases(complianceTypeCode(old)) }, isCurrent: true };
    const retired = await tx.complianceDocument.updateMany({ where: old.id ? { ...active, id: old.id } : active, data: { isCurrent: false } });
    if (old.id && !retired.count) throw ApiError.conflict('This compliance document already has a newer version. Refresh the asset before renewing it.');
    return tx.complianceDocument.create({ data: {
      companyId: old.companyId, ownerType: old.ownerType, [idField]: ownerId, kind: legacyComplianceKind(renewalTypeCode), typeCode: renewalTypeCode,
      number: b.number ?? old.number, issueDate: b.issueDate ? new Date(b.issueDate) : new Date(),
      expiryDate: b.expiryDate ? new Date(b.expiryDate) : null, blocksTrip: b.blocksTrip == null ? old.blocksTrip : !!b.blocksTrip,
      remarks: String(b.remarks ?? old.remarks ?? '').trim() || null,
      fileKey: b.fileKey || null, fileUrl: b.fileUrl || null, fileName: b.fileName || null, mimeType: b.mimeType || null,
      isCurrent: true, verificationStatus: b.verified ? 'VERIFIED' : 'PENDING', verificationComment: b.verificationComment || null,
      verifiedById: b.verified ? req.user.id : null, verifiedAt: b.verified ? new Date() : null, createdById: req.user.id,
    } });
  });
  // The driver profile shows the same licence and passport: keep it in step.
  if (old.ownerType === 'DRIVER' && ownerId && ['DRIVING_LICENCE', 'PASSPORT'].includes(renewalTypeCode)) {
    const licence = renewalTypeCode === 'DRIVING_LICENCE';
    const profile = {
      ...(renewed.number ? { [licence ? 'licenceNumber' : 'passportNumber']: renewed.number } : {}),
      ...(renewed.expiryDate ? { [licence ? 'licenceExpiry' : 'passportExpiry']: renewed.expiryDate } : {}),
      ...(licence && b.issueDate ? { licenceIssue: renewed.issueDate } : {}),
    };
    if (Object.keys(profile).length) {
      await prisma.driverProfile.update({ where: { id: ownerId }, data: { ...profile, updatedById: req.user.id } }).catch(() => null);
    }
  }
  await logActivity({ userId: req.user.id, action: 'RENEW', entity: 'ComplianceDocument', entityId: renewed.id, metadata: { previousDocumentId: old.id || old.from }, ipAddress: req.ip });
  // A renewal paid through a payment request: the request now points at the renewed document (renewal stage → pending verification).
  if (old.id) await recordRenewal('COMPLIANCE_DOCUMENT', old.id, renewed.id, req.user).catch(() => 0);
  res.status(201).json({ success: true, data: { ...renewed, ...docStatus(renewed.expiryDate) } });
});

export const verifyDocument = asyncHandler(async (req, res) => {
  if (!['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only a Compliance Manager can verify or reject compliance documents');
  }
  const row = await prisma.complianceDocument.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Compliance record not found');
  await guard(req, row.companyId);
  const decision = String(req.body.decision || '').toUpperCase();
  if (!['VERIFIED','REJECTED'].includes(decision)) throw ApiError.badRequest('decision must be VERIFIED or REJECTED');
  const comment = String(req.body.comment || req.body.reason || '').trim() || null;
  if (decision === 'REJECTED' && !comment) throw ApiError.badRequest('A rejection reason is required');
  const now = new Date();
  const updated = await prisma.complianceDocument.update({ where: { id: row.id }, data: decision === 'VERIFIED' ? {
    verificationStatus: 'VERIFIED', verificationComment: comment, verifiedById: req.user.id, verifiedAt: now, rejectedById: null, rejectedAt: null,
  } : {
    verificationStatus: 'REJECTED', verificationComment: comment, rejectedById: req.user.id, rejectedAt: now, verifiedById: null, verifiedAt: null,
  } });
  await logActivity({ userId: req.user.id, action: decision === 'VERIFIED' ? 'VERIFY' : 'REJECT', entity: 'ComplianceDocument', entityId: row.id, metadata: { comment }, ipAddress: req.ip });
  await onRenewalVerified(row.id, decision, req.user).catch(() => 0);
  res.json({ success: true, data: { ...updated, ...docStatus(updated.expiryDate), verificationStatus: verificationStatusOf(updated) } });
});

export const verifyDocumentsBulk = asyncHandler(async (req, res) => {
  if (!['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only a Compliance Manager can verify compliance documents');
  }
  const companyId = await resolveFleetCompanyId(req);
  await guard(req, companyId);
  const documentIds = [...new Set((Array.isArray(req.body?.documentIds) ? req.body.documentIds : [])
    .map((id) => String(id || '').trim()).filter(Boolean))];
  if (!documentIds.length) throw ApiError.badRequest('Select at least one pending compliance document');
  if (documentIds.length > 10000) throw ApiError.badRequest('Verify at most 10,000 compliance documents at a time');

  const pending = await prisma.complianceDocument.findMany({
    where: { companyId, id: { in: documentIds }, isCurrent: true, verificationStatus: 'PENDING' },
    select: { id: true, ownerType: true, vehicleId: true, trailerId: true, driverId: true },
  });
  if (!pending.length) return res.json({ success: true, data: { verified: 0, skipped: documentIds.length } });
  const verifiedAt = new Date();
  const result = await prisma.complianceDocument.updateMany({
    where: { companyId, id: { in: pending.map((row) => row.id) }, isCurrent: true, verificationStatus: 'PENDING' },
    data: {
      verificationStatus: 'VERIFIED', verificationComment: 'Bulk verified by Compliance Manager',
      verifiedById: req.user.id, verifiedAt, rejectedById: null, rejectedAt: null,
    },
  });
  await logActivity({
    userId: req.user.id, action: 'VERIFY', entity: 'ComplianceDocumentBulkVerification',
    metadata: {
      verified: result.count,
      skipped: documentIds.length - result.count,
      documentIds: pending.map((row) => row.id),
      owners: [...new Set(pending.map((row) => `${row.ownerType}:${row.vehicleId || row.trailerId || row.driverId}`))],
    }, ipAddress: req.ip,
  });
  res.json({ success: true, data: { verified: result.count, skipped: documentIds.length - result.count } });
});

export const archiveDocument = asyncHandler(async (req, res) => {
  const row = await prisma.complianceDocument.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Compliance record not found');
  await guard(req, row.companyId);
  const reason = String(req.body.reason || req.body.comment || '').trim();
  if (!reason) throw ApiError.badRequest('Removal reason is required');
  const updated = await prisma.complianceDocument.update({ where: { id: row.id }, data: { isCurrent: false } });
  await logActivity({
    userId: req.user.id, action: 'ARCHIVE', entity: 'ComplianceDocument', entityId: row.id,
    metadata: { reason, ownerType: row.ownerType, typeCode: row.typeCode, number: row.number || null },
    ipAddress: req.ip,
  });
  res.json({ success: true, data: updated });
});

// ── Branded exports matching the operational truck/trailer compliance sheets ─
function exportColumns(ownerType, requirements) {
  const reqCols = requirements.map((r) => ({ header: r.label || COMPLIANCE_LABELS[complianceTypeCode(r)] || complianceTypeLabel(r), key: `doc_${complianceTypeCode(r)}`, width: 16 }));
  if (ownerType === 'DRIVER') return [
    { header: 'S/N', key: 'sn', width: 8 }, { header: 'DRIVER', key: 'name', width: 24 }, { header: 'EMPLOYEE NO', key: 'employeeNumber', width: 16 },
    { header: 'PHONE', key: 'phone', width: 18 }, { header: 'TRUCK', key: 'registrationNumber', width: 16 }, { header: 'TC', key: 'coordinatorName', width: 22 },
    ...reqCols, { header: 'STATUS', key: 'status', width: 14 }, { header: 'VERIFIED %', key: 'verificationPercent', width: 12 }, { header: 'COMPANY NAME', key: 'companyName', width: 22 },
  ];
  const base = ownerType === 'TRAILER'
    ? [{ header: 'S/N', key: 'sn', width: 8 }, { header: 'TRAILER NO', key: 'registrationNumber', width: 18 }]
    : [{ header: 'S/N', key: 'sn', width: 8 }, { header: 'TRUCKS NO', key: 'registrationNumber', width: 18 }];
  if (ownerType === 'TRAILER') return [...base, ...reqCols.slice(0, 1), { header: 'MAKE', key: 'make', width: 16 }, { header: 'FIRST REGISTRATION', key: 'firstRegistration', width: 18 }, ...reqCols.slice(1), { header: 'CHASSIS NO', key: 'chassisNumber', width: 24 }, { header: 'REMARKS', key: 'remarks', width: 28 }, { header: 'STATUS', key: 'status', width: 14 }, { header: 'COMPANY NAME', key: 'companyName', width: 22 }];
  return [...base, ...reqCols, { header: 'REMARKS', key: 'remarks', width: 28 }, { header: 'STATUS', key: 'status', width: 14 }, { header: 'COMPANY NAME', key: 'companyName', width: 22 }, { header: 'CHASSIS NO', key: 'chassisNumber', width: 24 }];
}

function exportRows(rows, requirements) {
  return rows.map((r, index) => {
    const out = { sn: index + 1, name: r.name || '—', employeeNumber: r.employeeNumber || '—', phone: r.phone || '—', registrationNumber: r.registrationNumber || '—', coordinatorName: r.coordinatorName || '—', verificationPercent: `${r.verificationPercent ?? 0}%`, make: r.make || '—', firstRegistration: formatDate(r.firstRegistrationDate), chassisNumber: r.chassisNumber || '—', remarks: r.remarks || '—', status: pretty(r.overallStatus), companyName: r.companyName || '—' };
    requirements.forEach((req) => {
      const item = r.items.find((x) => x.kind === complianceTypeCode(req));
      out[`doc_${complianceTypeCode(req)}`] = item?.document?.expiryDate ? formatDate(item.document.expiryDate) : (item?.status === 'MISSING' ? 'MISSING' : '—');
    });
    return out;
  });
}

async function complianceExportData(req, ownerTypeOverride = null) {
  const companyId = await resolveFleetCompanyId(req);
  const ownerType = String(ownerTypeOverride || req.query.ownerType || 'VEHICLE').toUpperCase();
  if (!['VEHICLE', 'TRAILER', 'DRIVER'].includes(ownerType)) throw ApiError.badRequest('ownerType must be VEHICLE, TRAILER or DRIVER');
  const requirements = (await ensureDefaultRequirements(companyId, req.user.id)).filter((r) => r.ownerType === ownerType && r.isActive);
  let assets = ownerType === 'DRIVER'
    ? await buildComplianceDriverRows({ companyId, search: req.query.search || '', status: req.query.status || null })
    : await buildComplianceAssetRows({ companyId, ownerType, search: req.query.search || '', status: req.query.status || null });

  // Standard report exports are role-scoped too. A TC receives the same branded
  // templates as Fleet management, but only for trucks currently under their
  // operational responsibility (permanent + accepted incoming handovers - handed out).
  if (String(req.user?.role || '').toUpperCase() === 'TRANSPORT_COORDINATOR') {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, companyId, deletedAt: null, isActive: true }, select: { id: true } });
    if (!employee) throw ApiError.forbidden('Transport Coordinator employee record is not linked to this Fleet company');
    const [permanent, incoming, outgoing] = await Promise.all([
      prisma.vehicle.findMany({ where: { companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true }, select: { id: true } }),
      activeTemporaryAssignmentsForCoordinator({ companyId, coordinatorId: employee.id }),
      activeOutgoingAssignmentsForCoordinator({ companyId, coordinatorId: employee.id }),
    ]);
    const handedOut = new Set(outgoing.map((x) => x.vehicleId));
    const allowedVehicleIds = new Set([
      ...permanent.map((x) => x.id).filter((id) => !handedOut.has(id)),
      ...incoming.map((x) => x.vehicleId),
    ]);
    if (ownerType === 'VEHICLE') assets = assets.filter((x) => allowedVehicleIds.has(x.id));
    if (ownerType === 'DRIVER') assets = assets.filter((x) => x.vehicleId && allowedVehicleIds.has(x.vehicleId));
    if (ownerType === 'TRAILER') {
      const trailerLinks = allowedVehicleIds.size ? await prisma.trailer.findMany({ where: { companyId, deletedAt: null, assignedVehicleId: { in: [...allowedVehicleIds] } }, select: { id: true } }) : [];
      const allowedTrailerIds = new Set(trailerLinks.map((x) => x.id));
      assets = assets.filter((x) => allowedTrailerIds.has(x.id));
    }
  }
  const columns = exportColumns(ownerType, requirements);
  const rows = exportRows(assets, requirements);
  const title = ownerType === 'TRAILER' ? 'Trailer Compliance Register' : ownerType === 'DRIVER' ? 'Driver Compliance Register' : 'Truck Compliance Register';
  return { companyId, ownerType, requirements, assets, columns, rows, title };
}

// ── Unregistered asset list ───────────────────────────────────────────────────
// Trucks/trailers seen in compliance imports that aren't yet in the Fleet Register.

export const listUnregistered = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req, { required: false });
  if (!companyId) return res.json({ success: true, data: [] });
  await guard(req, companyId);
  const rows = await prisma.fleetUnregisteredAsset.findMany({
    where: { companyId, resolvedAt: null },
    orderBy: [{ ownerType: 'asc' }, { lastSeenAt: 'desc' }],
  });
  res.json({ success: true, data: rows });
});

export const resolveUnregistered = asyncHandler(async (req, res) => {
  const row = await prisma.fleetUnregisteredAsset.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Unregistered asset record not found');
  await guard(req, row.companyId);
  const updated = await prisma.fleetUnregisteredAsset.update({
    where: { id: row.id },
    data: { resolvedAt: new Date(), resolvedById: req.user.id },
  });
  res.json({ success: true, data: updated });
});

export const exportExcel = asyncHandler(async (req, res) => {
  const data = await complianceExportData(req);
  const { company, brand, addressLines } = await loadBrand(data.companyId);
  const logo = await fetchLogo(company?.logoUrl);
  const wb = await buildListWorkbook({ title: data.title, columns: data.columns, rows: data.rows, companyName: company?.name, brand, addressLines, logoBuffer: logo });
  await sendWorkbook(res, wb, `${data.ownerType.toLowerCase()}-compliance-register.xlsx`);
});

export const exportWord = asyncHandler(async (req, res) => {
  const data = await complianceExportData(req);
  const buffer = await buildWordReport({
    companyId: data.companyId, title: data.title, columns: data.columns, rows: data.rows,
    reportPeriod: `Compliance position as at ${new Date().toLocaleDateString('en-GB')}`,
    preparedBy: req.user.name || req.user.username || req.user.email || req.user.role,
    summary: {
      'Assets': data.assets.length,
      'Compliant': data.assets.filter((r) => r.overallStatus === 'COMPLIANT').length,
      'Expiring': data.assets.filter((r) => r.overallStatus === 'EXPIRING').length,
      'Expired': data.assets.filter((r) => r.overallStatus === 'EXPIRED').length,
      'Missing required documents': data.assets.filter((r) => r.overallStatus === 'MISSING').length,
    },
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="${data.ownerType.toLowerCase()}-compliance-register.docx"`);
  res.end(buffer);
});

export const exportPdf = asyncHandler(async (req, res) => {
  const data = await complianceExportData(req);
  const brandData = await loadBrand(data.companyId);
  const context = { ...brandData, logo: await fetchLogo(brandData.company?.logoUrl) };
  // Compliance registers are deliberately wide like the original control sheets.
  // A3 landscape keeps every requested field visible instead of silently dropping columns.
  const pageSize = 'A3';
  const doc = new PDFDocument({ size: pageSize, layout: 'landscape', margin: 30, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${data.ownerType.toLowerCase()}-compliance-register.pdf"`);
  doc.pipe(res);
  let { bodyY, margin, contentWidth, primary } = drawPdfLetterhead(doc, context, { title: data.title, reportPeriod: `As at ${new Date().toLocaleDateString('en-GB')}`, preparedBy: req.user.username || req.user.email || req.user.role, margin: 30 });
  const usable = data.columns;
  const colWidth = contentWidth / usable.length;
  const drawHeader = () => {
    doc.fillColor(`#${primary.replace('#','')}`).rect(margin, bodyY, contentWidth, 20).fill();
    usable.forEach((c, i) => doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(5.6).text(c.header, margin + i * colWidth + 2, bodyY + 6, { width: colWidth - 4, height: 14 }));
    bodyY += 20;
  };
  drawHeader();
  for (const row of data.rows) {
    if (bodyY > doc.page.height - 80) { doc.addPage({ size: pageSize, layout: 'landscape', margin: 30 }); ({ bodyY, margin, contentWidth, primary } = drawPdfLetterhead(doc, context, { title: data.title, reportPeriod: `As at ${new Date().toLocaleDateString('en-GB')}`, generatedAt: false, margin: 30 })); drawHeader(); }
    usable.forEach((c, i) => doc.fillColor('#0F1729').font('Helvetica').fontSize(5.8).text(String(row[c.key] ?? ''), margin + i * colWidth + 2, bodyY + 5, { width: colWidth - 4, height: 18, ellipsis: true }));
    doc.strokeColor('#E2E8F0').moveTo(margin, bodyY + 20).lineTo(margin + contentWidth, bodyY + 20).stroke();
    bodyY += 20;
  }
  stampPdfFooters(doc, context, { reportTitle: data.title, margin: 30 });
  doc.end();
});

// New trucks, trailers and drivers (last 30 days) that have no compliance documents yet.
export const newAssets = asyncHandler(async (req, res) => {
  const companyId = await resolveFleetCompanyId(req, { required: false });
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
  res.json({ success: true, data: await newAssetsAwaitingCompliance(companyId, days) });
});

// GET /fleet/compliance/reports/export?report=complete|noncompliant|expiry|new&format=pdf|docx|xlsx&days=30
// The Compliance reports, branded like the Fleet reports (letterhead, logo, brand colour).
export const exportComplianceReport = asyncHandler(async (req, res) => {
  const report = String(req.query.report || '').toLowerCase();
  if (!COMPLIANCE_REPORTS.includes(report)) throw ApiError.badRequest(`report must be one of ${COMPLIANCE_REPORTS.join(', ')}`);
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const ctx = await reportContext(req);
  const registers = {};
  if (report !== 'new') {
    for (const owner of ['VEHICLE', 'TRAILER', 'DRIVER']) {
      // eslint-disable-next-line no-await-in-loop
      registers[owner] = (await complianceExportData(req, owner)).assets;
    }
  }
  const fresh = report === 'new' ? await newAssetsAwaitingCompliance(ctx.companyId) : null;
  const data = buildComplianceReport(report, registers, { days, fresh });
  await logActivity({ userId: req.user.id, action: 'EXPORT', entity: 'ComplianceReport', entityId: report, metadata: { report, format: req.query.format, days }, ipAddress: req.ip }).catch(() => {});
  return sendBrandedReport(req, res, data, ctx);
});

/** POST /compliance/missing-documents/run — send the "documents to upload" messages now. */
export const runMissingDocumentsNow = asyncHandler(async (req, res) => {
  const { runMissingDocumentsSweep } = await import('../../services/fleet/missingDocuments.service.js');
  const result = await runMissingDocumentsSweep();
  await logActivity({ userId: req.user.id, action: 'COMPLIANCE_MISSING_DOCS_RUN', entity: 'ComplianceDocument', metadata: result, ipAddress: req.ip });
  res.json({ success: true, data: result });
});
