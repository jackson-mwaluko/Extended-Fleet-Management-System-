import prisma from '../../config/prisma.js';
import { cached, invalidate, TTL } from '../../utils/ttlCache.js';

const DAY = 24 * 60 * 60 * 1000;

// ── One shared read of a company's current truck and trailer documents ──────
// The compliance register, the executive and missing-document dashboards,
// combinations and connected operations all need every current asset
// document of the company. Each used to read all of them (~2,500 rows) on
// every page view, which was most of the database's time. Now the first one
// reads them once and the rest share that copy until a document changes:
// any write to ComplianceDocument clears it (installComplianceDocCache).
// Dispatch and audit checks (evaluateTripCompliance without a context) still
// read live. The copy is shared: callers must not change the documents.
const DOCS_KEY = 'compliance:docs:';

export function invalidateComplianceDocs() { invalidate(DOCS_KEY); }

/** Map "VEHICLE:<id>" / "TRAILER:<id>" → that asset's current documents, newest first. */
export function currentAssetDocs(companyId) {
  return cached(`${DOCS_KEY}${companyId}`, TTL.COMPLIANCE_DOCS, async () => {
    const rows = await prisma.complianceDocument.findMany({
      where: { companyId, isCurrent: true, ownerType: { in: ['VEHICLE', 'TRAILER'] } },
      orderBy: { updatedAt: 'desc' },
    });
    const byAsset = new Map();
    for (const doc of rows) {
      const key = `${doc.ownerType}:${doc.ownerType === 'VEHICLE' ? doc.vehicleId : doc.trailerId}`;
      if (!byAsset.has(key)) byAsset.set(key, []);
      byAsset.get(key).push(doc);
    }
    return byAsset;
  });
}

const DOC_WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/**
 * Clear the shared copy on every ComplianceDocument write. Called once at
 * start-up. It clears again shortly after, so a page that read the old rows
 * while the write's transaction was still open does not keep them.
 */
export function installComplianceDocCache(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__complianceDocCache) return false;
  client.__complianceDocCache = true;
  client.$use(async (params, next) => {
    const result = await next(params);
    if (params.model === 'ComplianceDocument' && DOC_WRITES.has(params.action)) {
      invalidateComplianceDocs();
      setTimeout(invalidateComplianceDocs, 3000).unref?.();
    }
    return result;
  });
  return true;
}

export const COMPLIANCE_LABELS = {
  REGISTRATION: 'Registration',
  INSURANCE: 'Insurance',
  ROAD_LICENCE: 'Road Licence',
  LATRA: 'LATRA',
  INSPECTION: 'Inspection',
  COMESA: 'COMESA / Yellow Card',
  COMESA_YELLOW_CARD: 'COMESA Yellow Card',
  C28: 'C28 Transit Goods Licence',
  C40: 'C40 Customs-Control Licence',
  CARBON_TAX: 'Carbon Tax',
  SAFETY_STICKER: 'Safety Sticker',
  CROSS_BORDER_PERMIT: 'Cross Border Permit',
  TRANSIT_PERMIT: 'Transit Permit',
  CARGO_PERMIT: 'Cargo Permit',
  SPEED_LIMITER: 'Speed Limiter',
  TRACKING_CERT: 'Tracking Certificate',
  SERVICE_CERT: 'Service Certificate',
  OWNERSHIP_DOC: 'Ownership Document',
  DRIVING_LICENCE: 'Driving Licence',
  PASSPORT: 'Passport',
  VISA: 'Visa',
  NIDA: 'NIDA',
  MEDICAL: 'Medical Fitness',
  DEFENSIVE_DRIVING: 'Defensive Driving',
  DANGEROUS_GOODS: 'Dangerous Goods / ADR',
  EMPLOYMENT: 'Employment',
  OTHER: 'Other',
};

export const COMPLIANCE_OPERATION_LABELS = {
  LOCAL: 'Local / Domestic',
  CROSS_BORDER: 'Cross-border',
  TRANSIT: 'Transit goods',
  CUSTOMS_CONTROL: 'Customs control (non-transit)',
};

// Existing FleetOps document kinds remain aliases so older records remain useful.
export const COMPLIANCE_KIND_ALIASES = {
  LATRA: ['LATRA', 'ROAD_LICENCE'],
  COMESA: ['COMESA', 'COMESA_YELLOW_CARD'],
  SAFETY_STICKER: ['SAFETY_STICKER', 'INSPECTION'],
};

// These are operating defaults, not hard-coded legal advice. Every company can
// change required/optional, trip-blocking, operation scope, alert days and
// minimum validity from the Compliance Requirements screen.
export const DEFAULT_COMPLIANCE_REQUIREMENTS = {
  VEHICLE: [
    { kind: 'INSURANCE', label: 'Insurance Expiry', required: true, blocksTrip: true, operationScopes: 'ALL' },
    { kind: 'LATRA', label: 'LATRA Expiry', required: true, blocksTrip: true, operationScopes: 'ALL' },
    { kind: 'COMESA', label: 'COMESA Expiry', required: true, blocksTrip: true, operationScopes: 'CROSS_BORDER,TRANSIT' },
    { kind: 'CARBON_TAX', label: 'Carbon Tax', required: true, blocksTrip: true, operationScopes: 'CROSS_BORDER,TRANSIT' },
    { kind: 'SAFETY_STICKER', label: 'Safety Sticker', required: true, blocksTrip: true, operationScopes: 'ALL' },
  ],
  TRAILER: [
    { kind: 'INSURANCE', label: 'Insurance Expiry', required: true, blocksTrip: true, operationScopes: 'ALL' },
    { kind: 'LATRA', label: 'LATRA Expiry', required: true, blocksTrip: true, operationScopes: 'ALL' },
    { kind: 'COMESA', label: 'COMESA Expiry', required: true, blocksTrip: true, operationScopes: 'CROSS_BORDER,TRANSIT' },
    { kind: 'C28', label: 'C28 Expiry', required: true, blocksTrip: true, operationScopes: 'TRANSIT' },
    { kind: 'CARBON_TAX', label: 'Carbon Tax', required: true, blocksTrip: true, operationScopes: 'CROSS_BORDER,TRANSIT' },
    { kind: 'C40', label: 'C40 Expiry', required: true, blocksTrip: true, operationScopes: 'CUSTOMS_CONTROL' },
    { kind: 'SAFETY_STICKER', label: 'Safety Sticker', required: true, blocksTrip: true, operationScopes: 'ALL' },
  ],
  DRIVER: [
    { kind: 'DRIVING_LICENCE', label: 'Driving Licence', required: true, blocksTrip: true, operationScopes: 'ALL' },
    { kind: 'PASSPORT', label: 'Passport', required: true, blocksTrip: true, operationScopes: 'CROSS_BORDER,TRANSIT' },
    { kind: 'MEDICAL', label: 'Medical Fitness', required: false, blocksTrip: false, operationScopes: 'ALL' },
    { kind: 'DEFENSIVE_DRIVING', label: 'Defensive Driving', required: false, blocksTrip: false, operationScopes: 'ALL' },
    { kind: 'DANGEROUS_GOODS', label: 'Dangerous Goods / ADR', required: false, blocksTrip: false, operationScopes: 'ALL' },
  ],
};

export const LEGACY_COMPLIANCE_KINDS = new Set(Object.keys(COMPLIANCE_LABELS));

export const complianceTypeCode = (row) => String(row?.typeCode || row?.kind || 'OTHER').trim().toUpperCase();
export const legacyComplianceKind = (code) => LEGACY_COMPLIANCE_KINDS.has(String(code || '').toUpperCase()) ? String(code).toUpperCase() : 'OTHER';
export const complianceTypeLabel = (rowOrCode) => {
  const code = typeof rowOrCode === 'string' ? String(rowOrCode).toUpperCase() : complianceTypeCode(rowOrCode);
  return rowOrCode?.label || COMPLIANCE_LABELS[code] || code.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

export function kindAliases(kind) {
  return COMPLIANCE_KIND_ALIASES[kind] || [kind];
}

export async function ensureDefaultComplianceTypes(companyId, actorId = null) {
  const merged = new Map();
  for (const ownerType of Object.keys(DEFAULT_COMPLIANCE_REQUIREMENTS)) {
    for (const row of DEFAULT_COMPLIANCE_REQUIREMENTS[ownerType]) {
      const existing = merged.get(row.kind) || { owners: new Set(), row };
      existing.owners.add(ownerType); merged.set(row.kind, existing);
    }
  }
  const existing = await prisma.fleetComplianceType.findMany({ where: { companyId }, select: { code: true } }).catch(() => []);
  const seen = new Set(existing.map((x) => x.code));
  const creates = [];
  let sortOrder = 10;
  for (const [code, info] of merged) {
    if (!seen.has(code)) creates.push({
      companyId, code, label: COMPLIANCE_LABELS[code] || info.row.label || code,
      appliesTo: [...info.owners].join(','), requiresExpiry: true, isSystem: true, isActive: true,
      requiredByDefault: false, blocksTripByDefault: false, operationScopes: 'ALL', sortOrder,
      createdById: actorId, updatedById: actorId,
    });
    sortOrder += 10;
  }
  if (creates.length) await prisma.fleetComplianceType.createMany({ data: creates, skipDuplicates: true });
  return prisma.fleetComplianceType.findMany({ where: { companyId }, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
}

export function parseOperationScopes(value) {
  const items = String(value || 'ALL').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  return items.length ? [...new Set(items)] : ['ALL'];
}

export function requirementAppliesToOperation(requirement, operation = 'LOCAL') {
  const scopes = parseOperationScopes(requirement?.operationScopes);
  return scopes.includes('ALL') || scopes.includes(String(operation || 'LOCAL').toUpperCase());
}

export function docStatus(expiryDate, expiringWithinDays = 30) {
  if (!expiryDate) return { status: 'VALID', daysLeft: null };
  const days = Math.ceil((new Date(expiryDate).getTime() - Date.now()) / DAY);
  if (days < 0) return { status: 'EXPIRED', daysLeft: days };
  if (days <= expiringWithinDays) return { status: 'EXPIRING', daysLeft: days };
  return { status: 'VALID', daysLeft: days };
}

export function parseAlertDays(csv) {
  return String(csv || '90,60,30,14,7,1').split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n) && n >= 0).sort((a, b) => b - a);
}

export function verificationStatusOf(doc) {
  if (!doc) return null;
  if (doc.verificationStatus) return String(doc.verificationStatus).toUpperCase();
  if (doc.verified === true || doc.verifiedById || doc.verifiedAt) return 'VERIFIED';
  return 'PENDING';
}

/**
 * Requirement rows are seeded once per company and then effectively static, but
 * this ran (writes included) three times per company on every compliance read.
 * Cached so a dashboard pays for it at most once per company per TTL; any
 * requirement edit calls invalidateComplianceRequirements().
 */
export async function ensureDefaultRequirements(companyId, actorId = null) {
  return cached(`fleet:reqs:${companyId}`, TTL.COMPLIANCE_REQS, () => seedAndLoadRequirements(companyId, actorId));
}

/** Drop cached requirement rows for a company (or all companies). */
export function invalidateComplianceRequirements(companyId = null) {
  invalidate(companyId ? `fleet:reqs:${companyId}` : 'fleet:reqs:');
}

async function seedAndLoadRequirements(companyId, actorId = null) {
  await ensureDefaultComplianceTypes(companyId, actorId);
  const ownerTypes = ['VEHICLE', 'TRAILER', 'DRIVER'];
  const existing = await prisma.fleetComplianceRequirement.findMany({
    where: { companyId, ownerType: { in: ownerTypes } },
    select: { ownerType: true, kind: true, typeCode: true },
  }).catch(() => []);
  const seen = new Set(existing.map((r) => `${r.ownerType}:${complianceTypeCode(r)}`));
  const creates = [];
  for (const ownerType of ownerTypes) {
    DEFAULT_COMPLIANCE_REQUIREMENTS[ownerType].forEach((r, index) => {
      if (!seen.has(`${ownerType}:${r.kind}`)) creates.push({
        companyId, ownerType, kind: legacyComplianceKind(r.kind), typeCode: r.kind, label: r.label, required: r.required,
        blocksTrip: r.blocksTrip, operationScopes: r.operationScopes || 'ALL', minimumValidityDays: null,
        sortOrder: (index + 1) * 10, createdById: actorId, updatedById: actorId,
      });
    });
  }
  if (creates.length) await prisma.fleetComplianceRequirement.createMany({ data: creates, skipDuplicates: true });
  return prisma.fleetComplianceRequirement.findMany({
    where: { companyId, ownerType: { in: ownerTypes }, isActive: true },
    orderBy: [{ ownerType: 'asc' }, { sortOrder: 'asc' }, { typeCode: 'asc' }],
  });
}

function currentDocForRequirement(docs, requirement) {
  const code = complianceTypeCode(requirement);
  const aliases = new Set(kindAliases(code));
  const matches = docs.filter((d) => d.isCurrent !== false && aliases.has(complianceTypeCode(d)));
  if (!matches.length) return null;
  return matches.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))[0];
}

function complianceItem(requirement, doc, defaultAlertDays, { requireVerifiedDocuments = false } = {}) {
  const typeCode = complianceTypeCode(requirement);
  // The requirement policy is the single source of truth for dispatch holds.
  // Per-document flags can be stale after Compliance changes a requirement.
  const base = {
    kind: typeCode,
    typeCode,
    label: requirement.label || COMPLIANCE_LABELS[typeCode] || complianceTypeLabel(typeCode),
    required: requirement.required,
    blocksTrip: requirement.blocksTrip,
    operationScopes: parseOperationScopes(requirement.operationScopes),
    minimumValidityDays: requirement.minimumValidityDays ?? null,
  };
  if (!doc) return {
    ...base,
    status: requirement.required ? 'MISSING' : 'NOT_RECORDED',
    reason: requirement.required ? 'DOCUMENT_MISSING' : null,
    daysLeft: null,
    verificationStatus: null,
    document: null,
  };
  const verificationStatus = verificationStatusOf(doc);
  if (verificationStatus === 'REJECTED') return {
    ...base,
    blocksTrip: !!requirement.blocksTrip,
    status: 'REJECTED', reason: 'DOCUMENT_REJECTED', daysLeft: doc.expiryDate ? docStatus(doc.expiryDate).daysLeft : null,
    verificationStatus, document: doc,
  };
  if (requirement.required && !doc.expiryDate) return {
    ...base,
    blocksTrip: !!requirement.blocksTrip,
    status: 'MISSING', reason: 'EXPIRY_DATE_MISSING', daysLeft: null,
    verificationStatus, document: doc,
  };
  const thresholds = parseAlertDays(requirement.alertDays || defaultAlertDays);
  const expiringWindow = thresholds.includes(30) ? 30 : (thresholds.find((n) => n <= 30) ?? 30);
  const expiry = docStatus(doc.expiryDate, expiringWindow);
  if (verificationStatus !== 'VERIFIED') return {
    ...base,
    blocksTrip: !!requirement.blocksTrip,
    ...expiry,
    status: 'UNVERIFIED',
    reason: requireVerifiedDocuments ? 'DOCUMENT_UNVERIFIED' : 'VERIFICATION_PENDING',
    verificationStatus,
    document: doc,
  };
  return {
    ...base,
    blocksTrip: !!requirement.blocksTrip,
    ...expiry,
    verificationStatus,
    document: doc,
  };
}

export function summarizeAssetCompliance({ requirements, docs, defaultAlertDays, requireVerifiedDocuments = false }) {
  const items = requirements.map((r) => complianceItem(r, currentDocForRequirement(docs, r), defaultAlertDays, { requireVerifiedDocuments }));
  const required = items.filter((x) => x.required);
  const missing = required.filter((x) => x.status === 'MISSING');
  const rejected = required.filter((x) => x.status === 'REJECTED');
  const expired = required.filter((x) => x.status === 'EXPIRED');
  const unverified = required.filter((x) => x.status === 'UNVERIFIED');
  const expiring = required.filter((x) => x.status === 'EXPIRING');
  const complete = required.filter((x) => ['VALID', 'EXPIRING'].includes(x.status)).length;
  const overallStatus = missing.length ? 'MISSING' : rejected.length ? 'REJECTED' : expired.length ? 'EXPIRED' : unverified.length ? 'UNVERIFIED' : expiring.length ? 'EXPIRING' : 'COMPLIANT';
  const dated = items.filter((x) => x.document?.expiryDate).sort((a, b) => new Date(a.document.expiryDate) - new Date(b.document.expiryDate));
  const blockingItems = items.filter((x) => x.blocksTrip);
  const hardStates = ['MISSING', 'EXPIRED', 'REJECTED', ...(requireVerifiedDocuments ? ['UNVERIFIED'] : [])];
  const hardBlocking = blockingItems.filter((x) => hardStates.includes(x.status));
  const renewalHold30 = blockingItems.filter((x) => ['MISSING', 'EXPIRED', 'EXPIRING', 'REJECTED', ...(requireVerifiedDocuments ? ['UNVERIFIED'] : [])].includes(x.status));
  return {
    overallStatus,
    compliancePercent: required.length ? Math.round((complete / required.length) * 100) : 100,
    verificationPercent: required.length ? Math.round((required.filter((x) => x.verificationStatus === 'VERIFIED').length / required.length) * 100) : 100,
    missingCount: missing.length,
    expiredCount: expired.length,
    expiringCount: expiring.length,
    unverifiedCount: unverified.length,
    rejectedCount: rejected.length,
    blockingCount: hardBlocking.length,
    renewalHold30Count: renewalHold30.length,
    potentialDispatchHold30: renewalHold30.length > 0,
    nextExpiryDate: dated[0]?.document?.expiryDate || null,
    nextExpiryDays: dated[0]?.daysLeft ?? null,
    items,
  };
}

export function summarizeOperationReadiness(rows, operation, { requireVerifiedDocuments = false } = {}) {
  const op = String(operation || 'LOCAL').toUpperCase();
  const blockingStates = ['MISSING', 'EXPIRED', 'REJECTED', 'EXPIRING', ...(requireVerifiedDocuments ? ['UNVERIFIED'] : [])];
  let ready = 0;
  const held = [];
  for (const row of rows) {
    const blockers = (row.items || []).filter((item) => item.required && item.blocksTrip && requirementAppliesToOperation(item, op) && blockingStates.includes(item.status));
    if (blockers.length) held.push({ ownerType: row.ownerType, id: row.id, label: row.registrationNumber || row.name, blockers });
    else ready += 1;
  }
  const total = rows.length;
  return { operation: op, label: COMPLIANCE_OPERATION_LABELS[op] || op, total, ready, held: held.length, readyPercent: total ? Math.round((ready / total) * 100) : 100, examples: held.slice(0, 5) };
}

/*
 * `ids` narrows the scan to particular assets. A page about one truck used
 * to build every truck's and every trailer's compliance row and throw all but
 * one away — on a fleet of ~600 that pushed the truck page past the client's
 * read timeout.
 */
export async function buildComplianceAssetRows({ companyId, ownerType, search = '', status = null, ids: onlyIds = null }) {
  if (!['VEHICLE', 'TRAILER'].includes(ownerType)) return [];
  const q = String(search || '').trim();
  const model = ownerType === 'VEHICLE' ? prisma.vehicle : prisma.trailer;
  /*
   * One wave, not three. The assets do not depend on the requirements, and
   * without a search the documents do not depend on the assets either: they
   * are only ever read back by asset id below, so a document belonging to a
   * deleted asset is simply never looked up. Against a remote database each
   * wave is a full round trip, so this is most of the dashboard's load time.
   */
  const docsQuery = (where) => prisma.complianceDocument.findMany({
    where: { companyId, ownerType, isCurrent: true, ...where },
    orderBy: { updatedAt: 'desc' },
  });
  const [requirements, setting, company, assets, allDocs] = await Promise.all([
    ensureDefaultRequirements(companyId),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } }),
    model.findMany({
      where: {
        companyId, deletedAt: null,
        ...(onlyIds ? { id: { in: onlyIds } } : {}),
        ...(q ? { OR: [
          { registrationNumber: { contains: q, mode: 'insensitive' } },
          { chassisNumber: { contains: q, mode: 'insensitive' } },
          { make: { contains: q, mode: 'insensitive' } },
          { ownerName: { contains: q, mode: 'insensitive' } },
        ] } : {}),
      },
      orderBy: { registrationNumber: 'asc' },
      take: 2000,
    }),
    // The whole fleet: the shared copy. A search or an id list: just those assets, live.
    q || onlyIds ? null : currentAssetDocs(companyId),
  ]);
  const reqs = requirements.filter((r) => r.ownerType === ownerType && r.isActive);
  const ids = assets.map((a) => a.id);
  // A search or an id list narrows the assets, so their documents are fetched for those only.
  /*
   * For trucks, who drives them and which transport coordinator looks after
   * them — the register is read by people asking "whose truck is this".
   * One batch each, alongside the documents when those still need fetching.
   */
  /*
   * A trailer has no driver or coordinator of its own: it has the truck it is
   * hooked to, and that truck's driver and coordinator. The open hook-up wins;
   * the trailer's own assignedVehicleId is the fallback.
   */
  const truckByTrailer = new Map();
  let hookedTrucks = new Map();
  if (ownerType === 'TRAILER' && ids.length) {
    const hooks = await prisma.vehicleTrailerAssignment.findMany({
      where: { trailerId: { in: ids }, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true, vehicleId: true },
    }).catch(() => []);
    for (const h of hooks) if (!truckByTrailer.has(h.trailerId)) truckByTrailer.set(h.trailerId, h.vehicleId);
    for (const a of assets) if (!truckByTrailer.has(a.id) && a.assignedVehicleId) truckByTrailer.set(a.id, a.assignedVehicleId);
    const truckIds = [...new Set(truckByTrailer.values())];
    const trucks = truckIds.length ? await prisma.vehicle.findMany({
      where: { id: { in: truckIds } }, select: { id: true, registrationNumber: true, assignedDriverId: true, assignedCoordinatorId: true },
    }).catch(() => []) : [];
    hookedTrucks = new Map(trucks.map((t) => [t.id, t]));
  }
  const peopleFrom = ownerType === 'VEHICLE' ? assets : [...hookedTrucks.values()];
  const driverIds = [...new Set(peopleFrom.map((a) => a.assignedDriverId).filter(Boolean))];
  const coordinatorIds = [...new Set(peopleFrom.map((a) => a.assignedCoordinatorId).filter(Boolean))];
  const [fetchedDocs, drivers, coordinators] = await Promise.all([
    allDocs ? null : ids.length ? docsQuery(ownerType === 'VEHICLE' ? { vehicleId: { in: ids } } : { trailerId: { in: ids } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true, licenceName: true } }).catch(() => []) : [],
    coordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []) : [],
  ]);
  const driverName = new Map(drivers.map((d) => [d.id, d.operationalName || d.externalName || d.licenceName || null]));
  const coordinatorName = new Map(coordinators.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ') || null]));
  const docsBy = new Map();
  if (allDocs) {
    for (const asset of assets) docsBy.set(asset.id, allDocs.get(`${ownerType}:${asset.id}`) || []);
  } else {
    for (const d of fetchedDocs || []) {
      const id = ownerType === 'VEHICLE' ? d.vehicleId : d.trailerId;
      if (!docsBy.has(id)) docsBy.set(id, []);
      docsBy.get(id).push(d);
    }
  }
  const rows = assets.map((asset) => {
    const hooked = ownerType === 'TRAILER' ? hookedTrucks.get(truckByTrailer.get(asset.id)) || null : null;
    const people = ownerType === 'VEHICLE' ? asset : hooked;
    return {
    id: asset.id,
    ownerType,
    registrationNumber: asset.registrationNumber,
    make: asset.make,
    model: asset.model,
    firstRegistrationDate: asset.firstRegistrationDate,
    chassisNumber: asset.chassisNumber,
    remarks: asset.complianceRemarks,
    operationalStatus: asset.status,
    ownerName: asset.ownerName,
    assignedVehicleId: asset.assignedVehicleId || null,
    companyId,
    companyName: asset.ownerName || company?.name || '',
    trailerType: ownerType === 'TRAILER' ? asset.trailerType || null : undefined,
    hookedTruckId: ownerType === 'TRAILER' ? hooked?.id || null : undefined,
    hookedTruckNumber: ownerType === 'TRAILER' ? hooked?.registrationNumber || null : undefined,
    driverName: people ? driverName.get(people.assignedDriverId) || null : null,
    coordinatorName: people ? coordinatorName.get(people.assignedCoordinatorId) || null : null,
    ...summarizeAssetCompliance({ requirements: reqs, docs: docsBy.get(asset.id) || [], defaultAlertDays: setting?.complianceAlertDays, requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
    };
  });
  return status ? rows.filter((r) => r.overallStatus === status) : rows;
}

function syntheticDriverDoc(driver, kind, driverDoc = null) {
  if (driverDoc) return {
    id: `driverdoc:${driverDoc.id}`, companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, kind: legacyComplianceKind(kind), typeCode: kind,
    number: driverDoc.number || null, issueDate: driverDoc.issueDate || null, expiryDate: driverDoc.expiryDate || null,
    fileKey: driverDoc.fileKey || null, fileUrl: driverDoc.fileUrl || null, isCurrent: true, blocksTrip: true,
    verificationStatus: driverDoc.verified ? 'VERIFIED' : 'PENDING', verified: !!driverDoc.verified,
    source: 'DRIVER_DOCUMENT', createdAt: driverDoc.createdAt,
  };
  if (kind === 'DRIVING_LICENCE' && (driver.licenceNumber || driver.licenceExpiry)) return {
    id: `profile:${driver.id}:DRIVING_LICENCE`, companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, kind: legacyComplianceKind(kind), typeCode: kind,
    number: driver.licenceNumber || null, issueDate: driver.licenceIssue || null, expiryDate: driver.licenceExpiry || null,
    isCurrent: true, blocksTrip: true, verificationStatus: 'PENDING', source: 'DRIVER_PROFILE', createdAt: driver.createdAt,
  };
  if (kind === 'PASSPORT' && (driver.passportNumber || driver.passportExpiry)) return {
    id: `profile:${driver.id}:PASSPORT`, companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, kind: legacyComplianceKind(kind), typeCode: kind,
    number: driver.passportNumber || null, expiryDate: driver.passportExpiry || null,
    isCurrent: true, blocksTrip: true, verificationStatus: 'PENDING', source: 'DRIVER_PROFILE', createdAt: driver.createdAt,
  };
  return null;
}

async function driverComplianceDocs({ companyId, drivers }) {
  const ids = drivers.map((d) => d.id);
  if (!ids.length) return new Map();
  const [complianceDocs, legacyDocs] = await Promise.all([
    prisma.complianceDocument.findMany({ where: { companyId, ownerType: 'DRIVER', driverId: { in: ids }, isCurrent: true }, orderBy: { updatedAt: 'desc' } }).catch(() => []),
    prisma.driverDocument.findMany({ where: { companyId, driverId: { in: ids } }, orderBy: { createdAt: 'desc' } }).catch(() => []),
  ]);
  const by = new Map(ids.map((id) => [id, []]));
  for (const d of complianceDocs) by.get(d.driverId)?.push(d);
  const legacyBy = new Map();
  const legacyKind = (type) => ({ MEDICAL_CERTIFICATE: 'MEDICAL' }[type] || type);
  for (const d of legacyDocs) {
    const key = `${d.driverId}:${legacyKind(d.type)}`;
    if (!legacyBy.has(key)) legacyBy.set(key, d);
  }
  for (const driver of drivers) {
    const docs = by.get(driver.id) || [];
    for (const kind of ['DRIVING_LICENCE', 'PASSPORT', 'MEDICAL', 'DEFENSIVE_DRIVING', 'DANGEROUS_GOODS']) {
      if (docs.some((d) => kindAliases(kind).includes(complianceTypeCode(d)))) continue;
      const legacy = legacyBy.get(`${driver.id}:${kind}`) || null;
      const synth = syntheticDriverDoc(driver, kind, legacy);
      if (synth) docs.push(synth);
    }
  }
  return by;
}

export async function buildComplianceDriverRows({ companyId, search = '', status = null, ids = null }) {
  const [requirements, setting, company, drivers] = await Promise.all([
    ensureDefaultRequirements(companyId),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } }),
    prisma.driverProfile.findMany({ where: { companyId, deletedAt: null, isActive: true, ...(ids ? { id: { in: ids } } : {}) }, orderBy: { createdAt: 'asc' }, take: 2000 }),
  ]);
  const employeeIds = [...new Set(drivers.map((d) => d.employeeId).filter(Boolean))];
  const coordinatorIds = [...new Set(drivers.map((d) => d.assignedCoordinatorId).filter(Boolean))];
  const vehicleIds = [...new Set(drivers.map((d) => d.assignedVehicleId).filter(Boolean))];
  const [employees, coordinators, vehicles, docsBy] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true, personalPhone: true, employeeNo: true } }).catch(() => []) : [],
    coordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }).catch(() => []) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds }, deletedAt: null }, select: { id: true, registrationNumber: true, status: true } }).catch(() => []) : [],
    driverComplianceDocs({ companyId, drivers }),
  ]);
  const emp = new Map(employees.map((e) => [e.id, e]));
  const coord = new Map(coordinators.map((e) => [e.id, e]));
  const veh = new Map(vehicles.map((v) => [v.id, v]));
  const reqs = requirements.filter((r) => r.ownerType === 'DRIVER' && r.isActive);
  const q = String(search || '').trim().toLowerCase();
  let rows = drivers.map((driver) => {
    const e = emp.get(driver.employeeId);
    const c = coord.get(driver.assignedCoordinatorId);
    const v = veh.get(driver.assignedVehicleId);
    const name = driver.operationalName || [e?.firstName, e?.lastName].filter(Boolean).join(' ') || driver.externalName || 'Driver';
    return {
      id: driver.id, ownerType: 'DRIVER', companyId, companyName: company?.name || '', name,
      employeeNumber: e?.employeeNo || null, phone: driver.operationalPhone || e?.personalPhone || driver.externalPhone || null,
      licenceNumber: driver.licenceNumber || null, passportNumber: driver.passportNumber || null,
      operationalStatus: driver.opStatus, registrationNumber: v?.registrationNumber || null, vehicleId: v?.id || null,
      coordinatorName: c ? [c.firstName, c.lastName].filter(Boolean).join(' ') : null,
      assignedCoordinatorId: driver.assignedCoordinatorId || null,
      ...summarizeAssetCompliance({ requirements: reqs, docs: docsBy.get(driver.id) || [], defaultAlertDays: setting?.complianceAlertDays, requireVerifiedDocuments: !!setting?.complianceRequireVerifiedDocuments }),
    };
  });
  if (q) rows = rows.filter((r) => [r.name, r.employeeNumber, r.phone, r.licenceNumber, r.passportNumber, r.registrationNumber, r.coordinatorName].some((x) => String(x || '').toLowerCase().includes(q)));
  if (status) rows = rows.filter((r) => r.overallStatus === status);
  return rows;
}

export async function resolveComplianceOperation({ tripId = null, routeId = null, operation = null } = {}) {
  if (operation && COMPLIANCE_OPERATION_LABELS[String(operation).toUpperCase()]) return String(operation).toUpperCase();
  if (tripId) {
    const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { complianceOperation: true, routeId: true } }).catch(() => null);
    if (trip?.complianceOperation) return trip.complianceOperation;
    routeId = routeId || trip?.routeId || null;
  }
  if (routeId) {
    const route = await prisma.route.findUnique({ where: { id: routeId }, select: { complianceOperation: true, isCrossBorder: true } }).catch(() => null);
    if (route?.complianceOperation) return route.complianceOperation;
    if (route?.isCrossBorder) return 'CROSS_BORDER';
  }
  return 'LOCAL';
}

function expectedTripDays(expectedArrival) {
  if (!expectedArrival) return 0;
  return Math.max(0, Math.ceil((new Date(expectedArrival).getTime() - Date.now()) / DAY));
}

function requiredValidityDays(setting, requirement, expectedArrival) {
  const companyMin = Math.max(0, Number(setting?.complianceDispatchMinValidityDays ?? 30));
  const reqMin = requirement?.minimumValidityDays == null ? companyMin : Math.max(0, Number(requirement.minimumValidityDays));
  return Math.max(reqMin, expectedTripDays(expectedArrival));
}

function blockingReason({ doc, requirement, minimumValidityDays, expectedArrival, requireVerifiedDocuments = false }) {
  if (!doc) return { reason: 'MISSING', daysLeft: null };
  const verification = verificationStatusOf(doc);
  if (verification === 'REJECTED') return { reason: 'REJECTED', daysLeft: doc.expiryDate ? docStatus(doc.expiryDate, minimumValidityDays).daysLeft : null };
  if (requireVerifiedDocuments && verification !== 'VERIFIED') return { reason: 'UNVERIFIED', daysLeft: doc.expiryDate ? docStatus(doc.expiryDate, minimumValidityDays).daysLeft : null };
  if (!doc.expiryDate) return { reason: 'EXPIRY_DATE_MISSING', daysLeft: null };
  const { daysLeft } = docStatus(doc.expiryDate, minimumValidityDays);
  if (daysLeft < 0) return { reason: 'EXPIRED', daysLeft };
  const tripDays = expectedTripDays(expectedArrival);
  if (tripDays > 0 && daysLeft < tripDays) return { reason: 'EXPIRES_BEFORE_TRIP_END', daysLeft };
  if (daysLeft <= minimumValidityDays) return { reason: 'LESS_THAN_MINIMUM_VALIDITY', daysLeft };
  return null;
}

export function describeComplianceIssue(issue) {
  const label = COMPLIANCE_LABELS[issue.typeCode || issue.kind] || complianceTypeLabel(issue.typeCode || issue.kind);
  if (issue.reason === 'MISSING') return `${issue.ownerType} ${label} is missing`;
  if (issue.reason === 'EXPIRY_DATE_MISSING') return `${issue.ownerType} ${label} has no expiry date`;
  if (issue.reason === 'REJECTED') return `${issue.ownerType} ${label} was rejected during Compliance verification`;
  if (issue.reason === 'UNVERIFIED') return `${issue.ownerType} ${label} is awaiting Compliance verification`;
  if (issue.reason === 'EXPIRED') return `${issue.ownerType} ${label} expired ${Math.abs(issue.daysLeft || 0)} day(s) ago`;
  if (issue.reason === 'EXPIRES_BEFORE_TRIP_END') return `${issue.ownerType} ${label} expires before the expected trip end (${issue.daysLeft} day(s) left)`;
  if (issue.reason === 'LESS_THAN_MINIMUM_VALIDITY') return `${issue.ownerType} ${label} has only ${issue.daysLeft} day(s) validity; minimum is ${issue.minimumValidityDays} day(s)`;
  return `${issue.ownerType} ${label} is not compliant`;
}

// Request-local snapshot; dispatch/audit callers continue using live reads.
export async function loadComplianceReadinessContext({ companyId, vehicleIds, trailerIds, drivers, setting }) {
  const [requirements, allDocs, driverDocs] = await Promise.all([
    ensureDefaultRequirements(companyId),
    // The shared copy, cut down to the assets asked for (callers pass the whole fleet).
    currentAssetDocs(companyId),
    driverComplianceDocs({ companyId, drivers }),
  ]);
  const assetDocs = new Map();
  for (const id of vehicleIds || []) { const docs = allDocs.get(`VEHICLE:${id}`); if (docs) assetDocs.set(`VEHICLE:${id}`, docs); }
  for (const id of trailerIds || []) { const docs = allDocs.get(`TRAILER:${id}`); if (docs) assetDocs.set(`TRAILER:${id}`, docs); }
  return { companyId, setting, requirements, assetDocs, driverDocs, drivers: new Map(drivers.map(d => [d.id, d])) };
}

export async function evaluateTripCompliance({
  companyId = null, tripId = null, routeId = null, operation = null,
  driverId = null, vehicleId = null, trailerId = null, expectedArrival = null,
  gate = 'PREVIEW', actorId = null, note = null, writeAudit = false, context = null,
} = {}) {
  const resolvedOperation = await resolveComplianceOperation({ tripId, routeId, operation });
  if (!companyId) {
    if (tripId) companyId = (await prisma.trip.findUnique({ where: { id: tripId }, select: { companyId: true } }).catch(() => null))?.companyId || null;
    if (!companyId && vehicleId) companyId = (await prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { companyId: true } }).catch(() => null))?.companyId || null;
    if (!companyId && trailerId) companyId = (await prisma.trailer.findUnique({ where: { id: trailerId }, select: { companyId: true } }).catch(() => null))?.companyId || null;
    if (!companyId && driverId) companyId = (await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { companyId: true } }).catch(() => null))?.companyId || null;
  }
  if (context && (context.companyId !== companyId || writeAudit)) throw new Error('Invalid readiness snapshot');
  const setting = context ? context.setting : companyId ? await prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null) : null;
  const companyMinimum = Math.max(0, Number(setting?.complianceDispatchMinValidityDays ?? 30));
  const requireVerifiedDocuments = !!setting?.complianceRequireVerifiedDocuments;
  const blockers = [];
  const checked = [];

  if (companyId) {
    const requirements = context ? context.requirements : await ensureDefaultRequirements(companyId, actorId).catch(() => []);
    const ownerPairs = [['VEHICLE', vehicleId], ['TRAILER', trailerId]];
    for (const [ownerType, assetId] of ownerPairs) {
      if (!assetId) continue;
      const reqs = requirements.filter((r) => r.ownerType === ownerType && r.isActive && r.required && requirementAppliesToOperation(r, resolvedOperation));
      const docs = context ? (context.assetDocs.get(ownerType + ':' + assetId) || []) : await prisma.complianceDocument.findMany({
        where: { companyId, ownerType, isCurrent: true, ...(ownerType === 'VEHICLE' ? { vehicleId: assetId } : { trailerId: assetId }) },
        orderBy: { updatedAt: 'desc' },
      });
      for (const req of reqs) {
        const doc = currentDocForRequirement(docs, req);
        const minimumValidityDays = requiredValidityDays(setting, req, expectedArrival);
        const result = blockingReason({ doc, requirement: req, minimumValidityDays, expectedArrival, requireVerifiedDocuments });
        const row = {
          id: doc?.id || null, companyId, ownerType, assetId, kind: complianceTypeCode(req), typeCode: complianceTypeCode(req),
          documentId: doc?.id || null, expiryDate: doc?.expiryDate || null,
          verificationStatus: verificationStatusOf(doc), minimumValidityDays, operation: resolvedOperation,
          blocksTrip: !!req.blocksTrip,
          daysLeft: result?.daysLeft ?? (doc?.expiryDate ? docStatus(doc.expiryDate, minimumValidityDays).daysLeft : null),
          status: result ? 'NOT_DISPATCHABLE' : 'OK', reason: result?.reason || null,
        };
        checked.push(row);
        if (row.blocksTrip && result) blockers.push(row);
      }
    }

    if (driverId) {
      const driver = context ? context.drivers.get(driverId) : await prisma.driverProfile.findFirst({ where: { id: driverId, companyId, deletedAt: null } }).catch(() => null);
      if (driver) {
        const docsBy = context ? context.driverDocs : await driverComplianceDocs({ companyId, drivers: [driver] });
        const docs = docsBy.get(driver.id) || [];
        const reqs = requirements.filter((r) => r.ownerType === 'DRIVER' && r.isActive && r.required && requirementAppliesToOperation(r, resolvedOperation));
        for (const req of reqs) {
          const doc = currentDocForRequirement(docs, req);
          const minimumValidityDays = requiredValidityDays(setting, req, expectedArrival);
          const result = blockingReason({ doc, requirement: req, minimumValidityDays, expectedArrival, requireVerifiedDocuments });
          const row = {
            id: doc?.id || null, companyId, ownerType: 'DRIVER', assetId: driver.id, kind: complianceTypeCode(req), typeCode: complianceTypeCode(req),
            documentId: doc?.id || null, expiryDate: doc?.expiryDate || null, verificationStatus: verificationStatusOf(doc),
            minimumValidityDays, operation: resolvedOperation, blocksTrip: !!req.blocksTrip,
            daysLeft: result?.daysLeft ?? (doc?.expiryDate ? docStatus(doc.expiryDate, minimumValidityDays).daysLeft : null),
            status: result ? 'NOT_DISPATCHABLE' : 'OK', reason: result?.reason || null, source: doc?.source || 'COMPLIANCE_DOCUMENT',
          };
          checked.push(row);
          if (row.blocksTrip && result) blockers.push(row);
        }
      }
    }
  }

  const result = {
    operation: resolvedOperation,
    operationLabel: COMPLIANCE_OPERATION_LABELS[resolvedOperation] || resolvedOperation,
    minimumValidityDays: companyMinimum,
    requireVerifiedDocuments,
    eligible: blockers.length === 0,
    decision: blockers.length ? 'BLOCKED' : 'PASSED',
    blockers: blockers.map((x) => ({ ...x, message: describeComplianceIssue(x) })),
    checked,
  };

  if (writeAudit && companyId) {
    await prisma.fleetComplianceGateEvent.create({ data: {
      companyId, tripId: tripId || null, routeId: routeId || null, vehicleId: vehicleId || null,
      trailerId: trailerId || null, driverId: driverId || null, operation: resolvedOperation,
      gate, decision: result.decision, minimumValidityDays: companyMinimum,
      expectedArrival: expectedArrival ? new Date(expectedArrival) : null,
      blockers: result.blockers, checked: result.checked, note: note || null, checkedById: actorId || null,
    } }).catch(() => {});
  }
  return result;
}

export async function blockingComplianceIssues(args = {}) {
  const result = await evaluateTripCompliance(args);
  return result.blockers;
}

export const blockingExpiredDocs = blockingComplianceIssues;

export default {
  docStatus, verificationStatusOf, blockingExpiredDocs, blockingComplianceIssues, evaluateTripCompliance, resolveComplianceOperation,
  parseAlertDays, parseOperationScopes, requirementAppliesToOperation, describeComplianceIssue,
  ensureDefaultRequirements, buildComplianceAssetRows, buildComplianceDriverRows, summarizeAssetCompliance, summarizeOperationReadiness,
  DEFAULT_COMPLIANCE_REQUIREMENTS, COMPLIANCE_LABELS, COMPLIANCE_KIND_ALIASES, COMPLIANCE_OPERATION_LABELS,
  ensureDefaultComplianceTypes, complianceTypeCode, complianceTypeLabel, legacyComplianceKind,
};
