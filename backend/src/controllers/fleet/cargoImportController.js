import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { buildTemplateWorkbook } from '../../services/importWorkbook.service.js';
import { loadBrand } from '../../utils/companyBrand.js';
import { runCargoImport, cargoImportSpec } from '../../services/fleet/cargoImport.service.js';
import prisma from '../../config/prisma.js';

async function requireCompany(req) {
  const companyId = req.body?.companyId || req.actingCompanyId;
  if (!companyId || companyId === 'ALL') throw ApiError.badRequest('Select a company in the switcher before importing');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  return companyId;
}

function parseKind(param) {
  const kind = String(param || '').toLowerCase();
  if (!['loading', 'offloading'].includes(kind)) throw ApiError.badRequest('Import kind must be loading or offloading');
  return kind;
}

function parseExcludeRows(req) {
  const raw = req.body?.excludeRows;
  if (raw == null || raw === '') return new Set();
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return new Set((Array.isArray(arr) ? arr : []).map(Number));
  } catch {
    return new Set();
  }
}

function wantsProgressStream(req) {
  return String(req.get('Accept') || '').includes('application/x-ndjson');
}

function startProgressStream(res) {
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (event) => {
    try { res.write(`${JSON.stringify(event)}\n`); } catch { /* client disconnected; import continues */ }
  };
}

async function executeImport(req, res, dryRun) {
  const kind = parseKind(req.params.kind);
  const companyId = await requireCompany(req);
  if (!req.file?.buffer) throw ApiError.badRequest('Upload an Excel file (.xlsx)');

  if (!wantsProgressStream(req)) {
    return runCargoImport({
      buffer: req.file.buffer,
      kind,
      companyId,
      actor: req.user,
      dryRun,
      excludeRows: dryRun ? new Set() : parseExcludeRows(req),
      fileName: req.file.originalname,
    });
  }

  const send = startProgressStream(res);
  send({ type: 'start', phase: 'uploading', processed: 0, total: 0 });
  try {
    const data = await runCargoImport({
      buffer: req.file.buffer,
      kind,
      companyId,
      actor: req.user,
      dryRun,
      excludeRows: dryRun ? new Set() : parseExcludeRows(req),
      fileName: req.file.originalname,
      onProgress: (event) => send({ type: 'progress', ...event }),
    });
    if (!dryRun) {
      await logActivity({
        userId: req.user.id,
        action: 'CARGO_IMPORT',
        entity: 'CargoImportBatch',
        entityId: data.batchId,
        metadata: { kind, ...data },
        ipAddress: req.ip,
      });
    }
    send({ type: 'done', data });
    res.end();
    return null;
  } catch (error) {
    // Headers have already been sent, so return the failure as the final NDJSON
    // event. Also retain the real stack in backend logs.
    // eslint-disable-next-line no-console
    console.error(`[${req.method} ${req.originalUrl}]`, error);
    send({ type: 'error', message: error.message || 'Import failed' });
    res.end();
    return null;
  }
}

export const importTemplate = asyncHandler(async (req, res) => {
  const kind = parseKind(req.params.kind);
  const spec = cargoImportSpec(kind);
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildTemplateWorkbook({
    title: `Historical Cargo ${kind[0].toUpperCase()}${kind.slice(1)} Import`,
    spec,
    brand,
    companyName: company?.name,
    includeNotesSheet: false,
    instructions: [],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="cargo-${kind}-import-template.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

export const previewImport = asyncHandler(async (req, res) => {
  const data = await executeImport(req, res, true);
  if (data) res.json({ success: true, data });
});

export const commitImport = asyncHandler(async (req, res) => {
  const data = await executeImport(req, res, false);
  if (!data) return;

  await logActivity({
    userId: req.user.id,
    action: 'CARGO_IMPORT',
    entity: 'CargoImportBatch',
    entityId: data.batchId,
    metadata: { kind, ...data },
    ipAddress: req.ip,
  });

  res.json({ success: true, data });
});

export const listBatches = asyncHandler(async (req, res) => {
  const scope = fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.cargoImportBatch.findMany({
    where: scope,
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: { rows: { take: 0 } },
  });
  res.json({ success: true, data: rows });
});

export const getBatch = asyncHandler(async (req, res) => {
  const scope = fleetScopeWhere(req.user, req.actingCompanyId);
  const batch = await prisma.cargoImportBatch.findFirst({
    where: { id: req.params.id, ...scope },
    include: { rows: { orderBy: { rowNumber: 'asc' } } },
  });
  if (!batch) throw ApiError.notFound('Import batch not found');
  res.json({ success: true, data: batch });
});
