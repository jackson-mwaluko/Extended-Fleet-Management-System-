import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere } from '../../utils/fleetAccess.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import { logActivity } from '../../utils/activity.js';
import { REPORT_BUILDERS } from '../../services/fleet/cargoReport.service.js';

async function exportContext(req) {
  const companyId = await resolveFleetCompanyId(req, { required: true });
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const companyWhere = scope.companyId ? scope : { companyId };
  const loaded = await loadBrand(companyId);
  return {
    companyId,
    companyWhere,
    companyName: loaded.company?.name,
    brand: loaded.brand,
    addressLines: loaded.addressLines || [],
    logo: await fetchLogo(loaded.company?.logoUrl),
  };
}

export const exportCargoReport = asyncHandler(async (req, res) => {
  const kind = String(req.params.kind || '').toLowerCase();
  const builder = REPORT_BUILDERS[kind];
  if (!builder) throw ApiError.badRequest('Report kind must be loading, offloading, detention or repeat-trucks');

  const ctx = await exportContext(req);
  const data = await builder(ctx.companyWhere, req.query);

  const wb = await buildListWorkbook({
    title: data.title,
    columns: data.columns,
    rows: data.rows,
    companyName: ctx.companyName,
    brand: ctx.brand,
    addressLines: ctx.addressLines,
    logoBuffer: ctx.logo,
  });

  const ws = wb.worksheets[0];
  if (data.summary && ws) {
    const summaryText = Object.entries(data.summary).map(([k, v]) => `${k}: ${v}`).join('  ·  ');
    ws.getCell('A2').value = `${summaryText}  ·  Exported ${new Date().toLocaleString()}`;
  }

  const slug = kind.replace(/[^a-z0-9]+/g, '-');
  await logActivity({
    userId: req.user.id,
    action: 'CARGO_REPORT_EXPORT',
    entity: 'CargoReport',
    entityId: kind,
    metadata: { kind, rows: data.rows.length, ...req.query },
    ipAddress: req.ip,
  });

  return sendWorkbook(res, wb, `cargo-${slug}-${Date.now()}.xlsx`);
});

export const previewCargoReport = asyncHandler(async (req, res) => {
  const kind = String(req.params.kind || '').toLowerCase();
  const builder = REPORT_BUILDERS[kind];
  if (!builder) throw ApiError.badRequest('Report kind must be loading, offloading, detention or repeat-trucks');

  const ctx = await exportContext(req);
  const data = await builder(ctx.companyWhere, req.query);
  res.json({ success: true, data: { title: data.title, summary: data.summary, columns: data.columns, rows: data.rows, total: data.rows.length, clientNames: data.clientNames } });
});
