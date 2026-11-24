import prisma from '../../config/prisma.js';
import { normalizeFleetIdentifier } from './assetIdentity.service.js';

/** One query batch for truck/trailer registration lookups (OPS preview + import). */
export async function loadFleetRegistrationIndex(companyId, { details = false } = {}) {
  const [vehicles, trailers, identities] = await Promise.all([
    prisma.vehicle.findMany({
      where: { companyId, deletedAt: null },
      select: {
        id: true,
        registrationNumber: true,
        chassisNumber: true,
        ownerName: true,
        assignedCoordinatorId: true,
        assignedDriverId: true,
        ...(details ? {
          make: true,
          model: true,
          year: true,
          ownershipType: true,
          engineNumber: true,
          fuelType: true,
          tankCapacity: true,
          kmPerLitre: true,
          payloadCapacity: true,
          notes: true,
        } : {}),
      },
    }),
    prisma.trailer.findMany({
      where: { companyId, deletedAt: null },
      select: {
        id: true,
        registrationNumber: true,
        chassisNumber: true,
        ownerName: true,
        assignedVehicleId: true,
        ...(details ? {
          trailerType: true,
          make: true,
          model: true,
          year: true,
          ownershipType: true,
          axles: true,
          payloadCapacity: true,
        } : {}),
      },
    }),
    prisma.fleetAssetIdentity.findMany({
      where: { companyId, identifierKind: 'REGISTRATION' },
      select: { assetType: true, assetId: true, identifierKey: true },
    }),
  ]);

  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const trailerById = new Map(trailers.map((t) => [t.id, t]));
  const vehicleByReg = new Map();
  const trailerByReg = new Map();

  for (const v of vehicles) {
    const key = normalizeFleetIdentifier(v.registrationNumber);
    if (key) vehicleByReg.set(key, v);
  }
  for (const t of trailers) {
    const key = normalizeFleetIdentifier(t.registrationNumber);
    if (key) trailerByReg.set(key, t);
  }
  for (const row of identities) {
    if (row.assetType === 'VEHICLE') {
      const v = vehicleById.get(row.assetId);
      if (v) vehicleByReg.set(row.identifierKey, v);
    } else {
      const t = trailerById.get(row.assetId);
      if (t) trailerByReg.set(row.identifierKey, t);
    }
  }

  return {
    vehicleById,
    trailerById,
    vehicleByReg,
    trailerByReg,
    getVehicle(registration) {
      const key = normalizeFleetIdentifier(registration);
      return key ? vehicleByReg.get(key) || null : null;
    },
    getTrailer(registration) {
      const key = normalizeFleetIdentifier(registration);
      return key ? trailerByReg.get(key) || null : null;
    },
    findAssetByRegistration(registration) {
      const key = normalizeFleetIdentifier(registration);
      if (!key) return null;
      const vehicle = vehicleByReg.get(key);
      if (vehicle) return { assetType: 'VEHICLE', record: vehicle };
      const trailer = trailerByReg.get(key);
      if (trailer) return { assetType: 'TRAILER', record: trailer };
      return null;
    },
    setVehicle(vehicle) {
      vehicleById.set(vehicle.id, vehicle);
      const key = normalizeFleetIdentifier(vehicle.registrationNumber);
      if (key) vehicleByReg.set(key, vehicle);
    },
    setTrailer(trailer) {
      trailerById.set(trailer.id, trailer);
      const key = normalizeFleetIdentifier(trailer.registrationNumber);
      if (key) trailerByReg.set(key, trailer);
    },
  };
}

export function evaluateOpsPreviewRow(r, index, seen) {
  const truckRegistration = r.truckRegistration ? normalizeFleetIdentifier(r.truckRegistration) : '';
  let status = 'ready';
  let message = 'Ready to import';
  let include = true;

  if (!truckRegistration) {
    status = 'invalid';
    message = 'Missing Truck — registration is required';
    include = false;
  } else if (seen.has(truckRegistration)) {
    status = 'duplicate';
    message = `Duplicate truck in file (first seen on row ${seen.get(truckRegistration)})`;
    include = false;
  } else {
    seen.set(truckRegistration, r.__row);
    const truck = index.getVehicle(truckRegistration);
    if (!truck) {
      status = 'truck_not_found';
      message = `Truck "${r.truckRegistration}" was not found — add it to the registry first`;
      include = false;
    } else {
      const trailerReg = r.trailerRegistration ? normalizeFleetIdentifier(r.trailerRegistration) : '';
      if (trailerReg && !index.getTrailer(trailerReg)) {
        status = 'trailer_not_found';
        message = `Trailer "${r.trailerRegistration}" was not found — import trailers first or leave blank to unhook`;
        include = false;
      }
    }
  }

  return {
    row: r.__row,
    truckRegistration: r.truckRegistration || '',
    trailerRegistration: r.trailerRegistration || '',
    driverName: r.driverName || '',
    driverPhone: r.driverPhone || '',
    licenceNumber: r.licenceNumber || '',
    passportNumber: r.passportNumber || '',
    ownerName: r.ownerName || '',
    chassisNumber: r.chassisNumber || '',
    coordinatorName: r.coordinatorName || '',
    status,
    message,
    include,
  };
}

export async function buildOpsPreview(companyId, rows, parseErrors = [], onProgress) {
  const index = await loadFleetRegistrationIndex(companyId);
  const seen = new Map();
  const preview = [];
  let processed = 0;
  const total = rows.length;

  for (const r of rows) {
    preview.push(evaluateOpsPreviewRow(r, index, seen));
    processed += 1;
    onProgress?.({ phase: 'validating', processed, total });
  }

  return {
    preview,
    parseErrors,
    summary: {
      total: rows.length,
      ready: preview.filter((p) => p.include).length,
      excluded: preview.filter((p) => !p.include).length,
    },
  };
}
