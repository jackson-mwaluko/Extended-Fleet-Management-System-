import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export function normalizeFleetIdentifier(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return normalized || null;
}

function entityLabel(assetType) {
  return assetType === 'TRAILER' ? 'trailer' : 'truck';
}

async function describeConflict(tx, conflict) {
  if (!conflict) return null;
  if (conflict.assetType === 'VEHICLE') {
    const row = await tx.vehicle.findUnique({
      where: { id: conflict.assetId },
      select: { registrationNumber: true, chassisNumber: true },
    }).catch(() => null);
    return row ? `truck ${row.registrationNumber}` : 'an existing truck';
  }
  const row = await tx.trailer.findUnique({
    where: { id: conflict.assetId },
    select: { registrationNumber: true, chassisNumber: true },
  }).catch(() => null);
  return row ? `trailer ${row.registrationNumber}` : 'an existing trailer';
}

export async function assertFleetIdentityAvailable({
  companyId,
  registrationNumber,
  chassisNumber,
  assetType,
  assetId = null,
  tx = prisma,
}) {
  const registrationKey = normalizeFleetIdentifier(registrationNumber);
  const chassisKey = normalizeFleetIdentifier(chassisNumber);
  if (!registrationKey) throw ApiError.badRequest(`${entityLabel(assetType)} registration number is required`);

  const candidates = [
    { identifierKind: 'REGISTRATION', identifierKey: registrationKey },
    ...(chassisKey ? [{ identifierKind: 'CHASSIS', identifierKey: chassisKey }] : []),
  ];

  const conflict = await tx.fleetAssetIdentity.findFirst({
    where: {
      companyId,
      OR: candidates,
      ...(assetId ? { NOT: { assetType, assetId } } : {}),
    },
  });
  if (!conflict) return { registrationKey, chassisKey };

  const existing = await describeConflict(tx, conflict);
  if (conflict.identifierKind === 'REGISTRATION') {
    throw ApiError.conflict(`Registration number already exists: ${registrationNumber} is already registered as ${existing}.`);
  }
  throw ApiError.conflict(`Chassis number already exists: ${chassisNumber} is already registered against ${existing}.`);
}

export async function syncFleetAssetIdentity({
  companyId,
  assetType,
  assetId,
  registrationNumber,
  chassisNumber,
  tx = prisma,
}) {
  const { registrationKey, chassisKey } = await assertFleetIdentityAvailable({
    companyId, registrationNumber, chassisNumber, assetType, assetId, tx,
  });

  await tx.fleetAssetIdentity.upsert({
    where: {
      assetType_assetId_identifierKind: { assetType, assetId, identifierKind: 'REGISTRATION' },
    },
    update: { companyId, identifierKey: registrationKey },
    create: { companyId, assetType, assetId, identifierKind: 'REGISTRATION', identifierKey: registrationKey },
  });

  if (chassisKey) {
    await tx.fleetAssetIdentity.upsert({
      where: {
        assetType_assetId_identifierKind: { assetType, assetId, identifierKind: 'CHASSIS' },
      },
      update: { companyId, identifierKey: chassisKey },
      create: { companyId, assetType, assetId, identifierKind: 'CHASSIS', identifierKey: chassisKey },
    });
  } else {
    await tx.fleetAssetIdentity.deleteMany({ where: { assetType, assetId, identifierKind: 'CHASSIS' } });
  }

  return { registrationKey, chassisKey };
}

export async function removeFleetAssetIdentity({ assetType, assetId, tx = prisma }) {
  return tx.fleetAssetIdentity.deleteMany({ where: { assetType, assetId } });
}

export default { normalizeFleetIdentifier, assertFleetIdentityAvailable, syncFleetAssetIdentity, removeFleetAssetIdentity };
