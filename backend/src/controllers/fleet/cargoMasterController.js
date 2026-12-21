import prisma from '../../config/prisma.js';
import { RATE_STATUSES, canApproveRates, createRate, decideRate, editRate, rateHistory, retireRate } from '../../services/fleet/rateApproval.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { resolveWriteCompanyId } from '../../utils/companyScope.js';
import { normalizeAlias } from '../../../prisma/seeds/cargoReference.seed.js';
import { normalizeMasterText, masterTextKey } from '../../services/fleet/cargoNormalize.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/importWorkbook.service.js';
import { loadBrand } from '../../utils/companyBrand.js';

const CLIENT_IMPORT_SPEC = [
  { key: 'name', header: 'Client Name', required: true, example: 'INSIGHT FREIGHT', note: 'Required. Saved in uppercase. Duplicates are skipped.' },
  { key: 'code', header: 'Code', example: 'INS', note: 'Optional short code.' },
  { key: 'phone', header: 'Phone', example: '+255712345678', note: 'Optional contact number.' },
  { key: 'email', header: 'Email', example: 'billing@example.com', note: 'Optional email address.' },
];

const LOCATION_IMPORT_SPEC = [
  { key: 'name', header: 'Location Name', required: true, example: 'DAR ES SALAAM PORT', note: 'Required. Saved in uppercase. A name already listed for the same country is skipped.' },
  { key: 'country', header: 'Country', example: 'TANZANIA', note: 'Optional. The same name may exist once per country.' },
  { key: 'type', header: 'Type', example: 'Both', note: 'Loading point, Offloading point or Both. Blank means Both.' },
];

/** "Loading point", "loading", "LOADING_POINT" → LOADING_POINT; blank → BOTH; anything else → null. */
export function locationTypeOf(value) {
  const v = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!v || v === 'BOTH' || v === 'LOADING_AND_OFFLOADING' || v === 'ALL') return 'BOTH';
  if (['LOADING_POINT', 'LOADING', 'LOAD', 'ORIGIN', 'PICKUP'].includes(v)) return 'LOADING_POINT';
  if (['OFFLOADING_POINT', 'OFFLOADING', 'OFFLOAD', 'DESTINATION', 'DELIVERY', 'UNLOADING'].includes(v)) return 'OFFLOADING_POINT';
  return null;
}

async function guardCompany(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

async function findDuplicateClient(companyId, name, excludeId = null, db = prisma) {
  const key = masterTextKey(name);
  const rows = await db.client.findMany({
    where: { companyId, deletedAt: null },
    select: { id: true, name: true },
    take: 500,
  });
  return rows.find((r) => masterTextKey(r.name) === key && r.id !== excludeId) || null;
}

export const listClients = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.client.findMany({
    where: { ...scope, deletedAt: null, isActive: true },
    orderBy: { name: 'asc' },
    take: 500,
    select: { id: true, name: true, code: true, phone: true, email: true },
  });
  res.json({ success: true, data: rows });
});

export const createClient = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  const name = normalizeMasterText(req.body.name);
  if (!name) throw ApiError.badRequest('Client name is required');
  const dup = await findDuplicateClient(companyId, name);
  if (dup) throw ApiError.conflict(`A client named "${dup.name}" already exists`, { existingId: dup.id, existingName: dup.name });

  // Lock the company row and re-check the name, so two saves of the same
  // client at once cannot both create it.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
    const again = await findDuplicateClient(companyId, name, null, tx);
    if (again) throw ApiError.conflict(`A client named "${again.name}" already exists`, { existingId: again.id, existingName: again.name });
    return tx.client.create({
      data: {
        companyId,
        name,
        code: req.body.code ? normalizeMasterText(req.body.code) : null,
        phone: req.body.phone?.trim() || null,
        email: req.body.email?.trim() || null,
        createdById: req.user.id,
      },
    });
  });
  res.status(201).json({ success: true, data: row });
});

export const updateClient = asyncHandler(async (req, res) => {
  const row = await loadClientRow(req.params.id);
  await guardCompany(req, row.companyId);
  const name = req.body.name != null ? normalizeMasterText(req.body.name) : row.name;
  if (!name) throw ApiError.badRequest('Client name is required');
  const dup = await findDuplicateClient(row.companyId, name, row.id);
  if (dup) throw ApiError.conflict(`A client named "${dup.name}" already exists`, { existingId: dup.id, existingName: dup.name });

  const updated = await prisma.client.update({
    where: { id: row.id },
    data: {
      name,
      ...(req.body.code !== undefined && { code: req.body.code ? normalizeMasterText(req.body.code) : null }),
      ...(req.body.phone !== undefined && { phone: req.body.phone?.trim() || null }),
      ...(req.body.email !== undefined && { email: req.body.email?.trim() || null }),
    },
  });
  res.json({ success: true, data: updated });
});

export const listCargoTypes = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.cargoType.findMany({
    where: { ...scope, deletedAt: null },
    orderBy: { name: 'asc' },
    take: 500,
  });
  res.json({ success: true, data: rows });
});

export const createCargoType = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  const name = normalizeMasterText(req.body.name);
  if (!name) throw ApiError.badRequest('Cargo type name is required');
  try {
    const row = await prisma.cargoType.create({
      data: {
        ...req.body,
        name,
        code: req.body.code ? normalizeMasterText(req.body.code) : null,
        companyId,
        createdById: req.user.id,
      },
    });
    res.status(201).json({ success: true, data: row });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict(`Cargo type "${name}" already exists`);
    throw e;
  }
});

export const updateCargoType = asyncHandler(async (req, res) => {
  const row = await loadCargoTypeRow(req.params.id);
  await guardCompany(req, row.companyId);
  const name = req.body.name != null ? normalizeMasterText(req.body.name) : row.name;
  if (!name) throw ApiError.badRequest('Cargo type name is required');
  try {
    const updated = await prisma.cargoType.update({
      where: { id: row.id },
      data: {
        name,
        ...(req.body.code !== undefined && { code: req.body.code ? normalizeMasterText(req.body.code) : null }),
        ...(req.body.description !== undefined && { description: req.body.description?.trim() || null }),
      },
    });
    res.json({ success: true, data: updated });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict(`Cargo type "${name}" already exists`);
    throw e;
  }
});

export const listLocations = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.location.findMany({
    where: { ...scope, deletedAt: null },
    orderBy: { name: 'asc' },
    take: 500,
  });
  res.json({ success: true, data: rows });
});

export const createLocation = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  const name = normalizeMasterText(req.body.name);
  if (!name) throw ApiError.badRequest('Location name is required');
  const country = req.body.country ? normalizeMasterText(req.body.country) : null;
  try {
    const row = await prisma.location.create({
      data: {
        ...req.body,
        name,
        country,
        companyId,
        createdById: req.user.id,
      },
    });
    res.status(201).json({ success: true, data: row });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict(`Location "${name}" already exists for this country`);
    throw e;
  }
});

export const updateLocation = asyncHandler(async (req, res) => {
  const row = await loadLocationRow(req.params.id);
  await guardCompany(req, row.companyId);
  const name = req.body.name != null ? normalizeMasterText(req.body.name) : row.name;
  if (!name) throw ApiError.badRequest('Location name is required');
  const country = req.body.country !== undefined
    ? (req.body.country ? normalizeMasterText(req.body.country) : null)
    : row.country;
  try {
    const updated = await prisma.location.update({
      where: { id: row.id },
      data: {
        name,
        ...(req.body.country !== undefined && { country }),
        ...(req.body.type !== undefined && { type: req.body.type }),
      },
    });
    res.json({ success: true, data: updated });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict(`Location "${name}" already exists for this country`);
    throw e;
  }
});

export const listCargoRates = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const rows = await prisma.cargoRate.findMany({
    where: { ...scope, isActive: true, ...(status && RATE_STATUSES.includes(status) ? { status } : {}) },
    orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }],
    take: 500,
    include: {
      client: { select: { id: true, name: true } },
      cargoType: { select: { id: true, name: true } },
      loadingLocation: { select: { id: true, name: true, country: true } },
      destinationLocation: { select: { id: true, name: true, country: true } },
    },
  });
  const now = Date.now();
  res.json({
    success: true,
    data: rows.map((r) => ({
      ...r,
      expiresInDays: r.effectiveTo ? Math.ceil((new Date(r.effectiveTo).getTime() - now) / 864e5) : null,
      canDecide: r.status === 'PENDING_APPROVAL' && canApproveRates(req.user) && (r.createdById !== req.user.id || req.user.role === 'SUPER_ADMIN'),
    })),
    meta: { canApprove: canApproveRates(req.user) },
  });
});

/** POST /fleet/cargo/rates — a new rate, waiting for Finance's approval. */
export const createCargoRate = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  const row = await createRate(companyId, req.body, req.user);
  res.status(201).json({ success: true, data: row, message: 'Rate sent to Finance for approval. It prices trips once approved.' });
});

/** PATCH /fleet/cargo/rates/:id — an approved rate gets a new version waiting for approval. */
export const updateCargoRate = asyncHandler(async (req, res) => {
  const row = await loadCargoRateRow(req.params.id);
  await guardCompany(req, row.companyId);
  const result = await editRate(row, req.body, req.user);
  res.json({
    success: true, data: result,
    message: result.id !== row.id ? 'New version sent for approval. The current rate keeps pricing trips until it is approved.' : 'Rate updated and waiting for approval.',
  });
});

/** POST /fleet/cargo/rates/:id/decide { approve, note } — Finance Manager, Group CFO or Super Admin. */
export const decideCargoRate = asyncHandler(async (req, res) => {
  const row = await loadCargoRateRow(req.params.id);
  await guardCompany(req, row.companyId);
  const { rate, priced } = await decideRate(row.id, { approve: req.body.approve === true, note: req.body.note }, req.user);
  res.json({ success: true, data: { rate, priced } });
});

/** GET /fleet/cargo/rates/:id/history — every change, with earlier versions. */
export const cargoRateHistory = asyncHandler(async (req, res) => {
  const row = await loadCargoRateRow(req.params.id);
  await guardCompany(req, row.companyId);
  res.json({ success: true, data: await rateHistory(row.id) });
});

export const listClientAliases = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.clientAlias.findMany({
    where: scope,
    orderBy: { alias: 'asc' },
    take: 500,
    include: { client: { select: { id: true, name: true } } },
  });
  res.json({ success: true, data: rows });
});

export const createClientAlias = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  const alias = normalizeAlias(req.body.alias);
  const row = await prisma.clientAlias.create({
    data: {
      companyId,
      clientId: req.body.clientId,
      alias,
      sourceValue: req.body.sourceValue || req.body.alias,
      createdById: req.user.id,
    },
  });
  res.status(201).json({ success: true, data: row });
});

export const updateClientAlias = asyncHandler(async (req, res) => {
  const row = await prisma.clientAlias.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Alias not found');
  await guardCompany(req, row.companyId);
  try {
    const updated = await prisma.clientAlias.update({
      where: { id: row.id },
      data: {
        ...(req.body.clientId !== undefined && { clientId: req.body.clientId }),
        ...(req.body.alias !== undefined && { alias: normalizeAlias(req.body.alias) }),
        ...(req.body.sourceValue !== undefined && { sourceValue: req.body.sourceValue || req.body.alias || row.alias }),
      },
    });
    res.json({ success: true, data: updated });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict('That alias already exists for this company');
    throw e;
  }
});

export const deleteClientAlias = asyncHandler(async (req, res) => {
  const row = await prisma.clientAlias.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Alias not found');
  await guardCompany(req, row.companyId);
  await prisma.clientAlias.delete({ where: { id: row.id } });
  res.json({ success: true, data: { id: row.id } });
});

async function loadClientRow(id) {
  const row = await prisma.client.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw ApiError.notFound('Client not found');
  return row;
}

async function loadCargoTypeRow(id) {
  const row = await prisma.cargoType.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw ApiError.notFound('Cargo type not found');
  return row;
}

async function loadLocationRow(id) {
  const row = await prisma.location.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw ApiError.notFound('Location not found');
  return row;
}

async function loadCargoRateRow(id) {
  const row = await prisma.cargoRate.findUnique({ where: { id } });
  if (!row) throw ApiError.notFound('Cargo rate not found');
  return row;
}

export const getClientUsage = asyncHandler(async (req, res) => {
  const row = await loadClientRow(req.params.id);
  await guardCompany(req, row.companyId);
  const [shipments, rates, aliases] = await Promise.all([
    prisma.trip.count({ where: { clientId: row.id, deletedAt: null } }),
    prisma.cargoRate.count({ where: { clientId: row.id, isActive: true } }),
    prisma.clientAlias.count({ where: { clientId: row.id } }),
  ]);
  res.json({ success: true, data: { shipments, rates, aliases } });
});

export const deleteClient = asyncHandler(async (req, res) => {
  const row = await loadClientRow(req.params.id);
  await guardCompany(req, row.companyId);
  const usage = {
    shipments: await prisma.trip.count({ where: { clientId: row.id, deletedAt: null } }),
    rates: await prisma.cargoRate.count({ where: { clientId: row.id, isActive: true } }),
    aliases: await prisma.clientAlias.count({ where: { clientId: row.id } }),
  };
  await prisma.clientAlias.deleteMany({ where: { clientId: row.id } });
  await prisma.cargoRate.updateMany({ where: { clientId: row.id }, data: { isActive: false } });
  await prisma.client.update({
    where: { id: row.id },
    data: { isActive: false, deletedAt: new Date() },
  });
  res.json({ success: true, data: { id: row.id, usage } });
});

export const getCargoTypeUsage = asyncHandler(async (req, res) => {
  const row = await loadCargoTypeRow(req.params.id);
  await guardCompany(req, row.companyId);
  const [shipments, rates] = await Promise.all([
    prisma.trip.count({ where: { cargoTypeId: row.id, deletedAt: null } }),
    prisma.cargoRate.count({ where: { cargoTypeId: row.id, isActive: true } }),
  ]);
  res.json({ success: true, data: { shipments, rates } });
});

export const deleteCargoType = asyncHandler(async (req, res) => {
  const row = await loadCargoTypeRow(req.params.id);
  await guardCompany(req, row.companyId);
  const usage = {
    shipments: await prisma.trip.count({ where: { cargoTypeId: row.id, deletedAt: null } }),
    rates: await prisma.cargoRate.count({ where: { cargoTypeId: row.id, isActive: true } }),
  };
  await prisma.cargoRate.updateMany({ where: { cargoTypeId: row.id }, data: { isActive: false } });
  await prisma.cargoType.update({
    where: { id: row.id },
    data: { isActive: false, deletedAt: new Date() },
  });
  res.json({ success: true, data: { id: row.id, usage } });
});

export const getLocationUsage = asyncHandler(async (req, res) => {
  const row = await loadLocationRow(req.params.id);
  await guardCompany(req, row.companyId);
  const [shipmentsLoading, shipmentsDestination, ratesLoading, ratesDestination] = await Promise.all([
    prisma.trip.count({ where: { loadingLocationId: row.id, deletedAt: null } }),
    prisma.trip.count({ where: { destinationLocationId: row.id, deletedAt: null } }),
    prisma.cargoRate.count({ where: { loadingLocationId: row.id, isActive: true } }),
    prisma.cargoRate.count({ where: { destinationLocationId: row.id, isActive: true } }),
  ]);
  res.json({
    success: true,
    data: {
      shipments: shipmentsLoading + shipmentsDestination,
      rates: ratesLoading + ratesDestination,
    },
  });
});

export const deleteLocation = asyncHandler(async (req, res) => {
  const row = await loadLocationRow(req.params.id);
  await guardCompany(req, row.companyId);
  const usage = {
    shipments: await prisma.trip.count({
      where: {
        deletedAt: null,
        OR: [{ loadingLocationId: row.id }, { destinationLocationId: row.id }],
      },
    }),
    rates: await prisma.cargoRate.count({
      where: {
        isActive: true,
        OR: [{ loadingLocationId: row.id }, { destinationLocationId: row.id }],
      },
    }),
  };
  await prisma.cargoRate.updateMany({
    where: { OR: [{ loadingLocationId: row.id }, { destinationLocationId: row.id }] },
    data: { isActive: false },
  });
  await prisma.location.update({
    where: { id: row.id },
    data: { isActive: false, deletedAt: new Date() },
  });
  res.json({ success: true, data: { id: row.id, usage } });
});

export const getCargoRateUsage = asyncHandler(async (req, res) => {
  const row = await loadCargoRateRow(req.params.id);
  await guardCompany(req, row.companyId);
  const shipments = await prisma.trip.count({ where: { cargoRateId: row.id, deletedAt: null } });
  res.json({ success: true, data: { shipments } });
});

export const deleteCargoRate = asyncHandler(async (req, res) => {
  const row = await loadCargoRateRow(req.params.id);
  await guardCompany(req, row.companyId);
  const shipments = await prisma.trip.count({ where: { cargoRateId: row.id, deletedAt: null } });
  await retireRate(row, req.user);
  res.json({ success: true, data: { id: row.id, usage: { shipments } } });
});

export const clientImportTemplate = asyncHandler(async (req, res) => {
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildTemplateWorkbook({
    title: 'Cargo Clients',
    spec: CLIENT_IMPORT_SPEC,
    brand,
    companyName: company?.name,
    includeNotesSheet: true,
    instructions: ['One row per client.', 'Existing client names are skipped.', 'Names are normalized to uppercase.'],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="cargo-clients-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

export const importClients = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body?.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  if (!req.file?.buffer) throw ApiError.badRequest('Upload an Excel file (.xlsx)');

  const { rows, errors: parseErrors } = await parseSheetRows(req.file.buffer, CLIENT_IMPORT_SPEC, { filename: req.file.originalname });
  const errors = [...(parseErrors || [])];
  const created = [];
  let skippedCount = 0;

  const existing = await prisma.client.findMany({
    where: { companyId, deletedAt: null },
    select: { id: true, name: true },
    take: 2000,
  });
  const existingKeys = new Set(existing.map((r) => masterTextKey(r.name)));
  const fileKeys = new Set();

  for (const row of rows) {
    const name = normalizeMasterText(row.name);
    if (!name) {
      errors.push(`Row ${row.__row}: client name is required`);
      skippedCount++;
      continue;
    }
    const key = masterTextKey(name);
    if (existingKeys.has(key) || fileKeys.has(key)) {
      skippedCount++;
      continue;
    }
    fileKeys.add(key);
    try {
      const client = await prisma.client.create({
        data: {
          companyId,
          name,
          code: row.code ? normalizeMasterText(row.code) : null,
          phone: row.phone?.trim() || null,
          email: row.email?.trim() || null,
          createdById: req.user.id,
        },
      });
      existingKeys.add(key);
      created.push(client);
    } catch (e) {
      skippedCount++;
      errors.push(`Row ${row.__row}: ${e.code === 'P2002' ? 'duplicate client' : (e.message || 'could not save')}`);
    }
  }

  res.json({
    success: true,
    data: {
      created,
      createdCount: created.length,
      skippedCount,
      errors,
    },
  });
});

export const locationImportTemplate = asyncHandler(async (req, res) => {
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildTemplateWorkbook({
    title: 'Cargo Locations',
    spec: LOCATION_IMPORT_SPEC,
    brand,
    companyName: company?.name,
    includeNotesSheet: true,
    instructions: ['One row per location.', 'A name already listed for the same country is skipped.', 'Type is Loading point, Offloading point or Both (blank means Both).'],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="cargo-locations-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

export const importLocations = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body?.companyId, actingCompanyId: req.actingCompanyId, required: true });
  await guardCompany(req, companyId);
  if (!req.file?.buffer) throw ApiError.badRequest('Upload an Excel file (.xlsx)');

  const { rows, errors: parseErrors } = await parseSheetRows(req.file.buffer, LOCATION_IMPORT_SPEC, { filename: req.file.originalname });
  const errors = [...(parseErrors || [])];
  const created = [];
  let skippedCount = 0;

  const existing = await prisma.location.findMany({
    where: { companyId, deletedAt: null },
    select: { name: true, country: true },
    take: 5000,
  });
  const keyOf = (name, country) => `${masterTextKey(name)}|${masterTextKey(country || '')}`;
  const known = new Set(existing.map((r) => keyOf(r.name, r.country)));

  // The template's sample row, left in by mistake, is not a location of yours.
  const isSample = (row) => LOCATION_IMPORT_SPEC.every((c) => String(row[c.key] ?? '').trim().toUpperCase() === String(c.example).toUpperCase());

  for (const row of rows) {
    if (isSample(row)) continue;
    const name = normalizeMasterText(row.name);
    if (!name) {
      errors.push(`Row ${row.__row}: location name is required`);
      skippedCount++;
      continue;
    }
    const type = locationTypeOf(row.type);
    if (!type) {
      errors.push(`Row ${row.__row}: type "${row.type}" is not Loading point, Offloading point or Both`);
      skippedCount++;
      continue;
    }
    const country = row.country ? normalizeMasterText(row.country) : null;
    const key = keyOf(name, country);
    if (known.has(key)) {
      skippedCount++;
      continue;
    }
    known.add(key);
    try {
      created.push(await prisma.location.create({ data: { companyId, name, country, type, createdById: req.user.id } }));
    } catch (e) {
      skippedCount++;
      errors.push(`Row ${row.__row}: ${e.code === 'P2002' ? 'duplicate location' : (e.message || 'could not save')}`);
    }
  }

  res.json({ success: true, data: { created, createdCount: created.length, skippedCount, errors } });
});
