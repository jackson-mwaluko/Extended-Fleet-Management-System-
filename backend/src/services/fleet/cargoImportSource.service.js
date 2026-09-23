import prisma from '../../config/prisma.js';
import { normalizeFleetIdentifier } from './assetIdentity.service.js';

const textKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
const timestamp = (value) => value ? new Date(value).getTime() : NaN;

// Old loading imports generated shipment numbers but did not save the tripId
// back on their source rows. Match the complete movement, never a truck alone.
export function matchesLegacyLoadingSource(trip, registration, row) {
  const source = row.sourceData || {};
  if (row.tripId || row.errors?.length || row.batch?.companyId !== trip.companyId) return false;
  if (source.shipmentNumber) return source.shipmentNumber === trip.shipmentNumber;
  const created = timestamp(trip.createdAt);
  if (!(created >= timestamp(row.batch?.createdAt) && created <= timestamp(row.batch?.committedAt))) return false;
  const loading = trip.loadingRecords?.[0];
  return !!registration
    && normalizeFleetIdentifier(source.truckRegistration) === normalizeFleetIdentifier(registration)
    && timestamp(source.loadingDate) === timestamp(loading?.loadedAt)
    && !!textKey(source.loadingPoint) && textKey(source.loadingPoint) === textKey(trip.loadingPoint || loading?.location)
    && !!textKey(source.destination) && textKey(source.destination) === textKey(trip.offloadingPoint)
    && (!source.direction || textKey(source.direction) === trip.direction)
    && (source.actualTonnage == null || source.actualTonnage === ''
      || Number(source.actualTonnage) === Number(loading?.actualTonnage ?? trip.loadedTonnes));
}

export function findLoadingSource(trip, registration, rows) {
  const candidates = rows.filter((row) => row.batch?.companyId === trip.companyId && !row.errors?.length);
  const linked = candidates.find((row) => row.tripId === trip.id);
  if (linked) return linked.sourceData || {};
  const legacy = candidates.filter((row) => matchesLegacyLoadingSource(trip, registration, row));
  // Do not guess when multiple uploaded rows could describe this movement.
  return legacy.length === 1 ? legacy[0].sourceData || {} : {};
}

export async function loadCargoImportSources(trips) {
  if (!trips.length) return [];
  return prisma.cargoImportBatchRow.findMany({
    where: {
      batch: { companyId: { in: [...new Set(trips.map((t) => t.companyId))] }, kind: 'LOADING', status: { in: ['COMMITTED', 'PENDING'] } },
      OR: [{ tripId: { in: trips.map((t) => t.id) } }, { tripId: null }],
    },
    include: { batch: { select: { companyId: true, createdAt: true, committedAt: true } } },
    orderBy: { createdAt: 'desc' },
  });
}
