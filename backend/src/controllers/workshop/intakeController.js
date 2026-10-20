import multer from 'multer';
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { createWorkshopJob, normalizeBulkCell } from '../../services/workshop/intake.service.js';
import {
  coordinatorEmployeeForUser,
  activeTemporaryAssignmentsForCoordinator,
  activeOutgoingAssignmentsForCoordinator,
  canCoordinatorOperateVehicle,
} from '../../services/fleet/responsibility.service.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
export const jobImportUpload = upload.single('file');

const bool = (v) => ['TRUE', 'YES', 'Y', '1'].includes(String(v ?? '').trim().toUpperCase());
const impactForSeverity = (severity, safetyCritical) => safetyCritical || severity === 'CRITICAL' ? 'GROUNDED' : severity === 'HIGH' ? 'TRIP_BLOCKER' : 'MONITOR';

// A Transport Coordinator may only raise job cards for trucks currently under
// their operational responsibility (permanent assignment or an accepted
// incoming handover) — never the whole company's fleet.
async function coordinatorVehicleScope(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await coordinatorEmployeeForUser(req.user.id);
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
  const [incoming, outgoing] = await Promise.all([
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  return { employee, incoming, outgoing };
}

export const listVehicles = asyncHandler(async (req, res) => {
  const tc = await coordinatorVehicleScope(req);
  let where;
  if (tc) {
    const incomingIds = tc.incoming.map((x) => x.vehicleId);
    where = {
      companyId: tc.employee.companyId, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    };
  } else {
    const ids = await accessibleCompanyIds(req.user);
    where = { deletedAt: null, isActive: true, ...(ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } }) };
  }
  let rows = await prisma.vehicle.findMany({
    where,
    select: { id: true, companyId: true, registrationNumber: true, make: true, model: true, status: true },
    orderBy: { registrationNumber: 'asc' },
    take: 2000,
  });
  if (tc) {
    const handedOut = new Set(tc.outgoing.map((x) => x.vehicleId));
    rows = rows.filter((v) => !handedOut.has(v.id));
  }
  res.json({ success: true, data: rows });
});

export const createJob = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const vehicle = await prisma.vehicle.findUnique({ where: { id: b.vehicleId } });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  if (!(await canAccessCompany(req.user, vehicle.companyId))) throw ApiError.forbidden('No access to this company');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await coordinatorEmployeeForUser(req.user.id);
    if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
    const allowed = await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: employee.id });
    if (!allowed) throw ApiError.forbidden('This truck is not currently under your operational responsibility');
  }
  const sourceByRole = {
    TRANSPORT_MANAGER: 'TRANSPORT_MANAGER', OPERATIONS_MANAGER: 'OPERATIONS_MANAGER', TRANSPORT_COORDINATOR: 'TRANSPORT_COORDINATOR',
    SHEQ_MANAGER: 'SHEQ', SHEQ_OFFICER: 'SHEQ', DEPARTMENT_MANAGER: 'WORKSHOP', WORKSHOP_MANAGER: 'WORKSHOP',
  };
  const result = await createWorkshopJob({
    companyId: vehicle.companyId,
    vehicleId: vehicle.id,
    description: b.description,
    category: b.category,
    defect: b.defect,
    severity: b.severity || 'MEDIUM',
    operationalImpact: b.operationalImpact || 'MONITOR',
    safetyCritical: !!b.safetyCritical,
    sheqReleaseRequired: b.sheqReleaseRequired,
    source: sourceByRole[req.user.role] || 'WORKSHOP',
    sourceTripId: b.tripId || null,
    sourceDriverId: b.driverId || null,
    createdById: req.user.id,
    createdByRole: req.user.role,
  });
  await logActivity({ userId: req.user.id, action: 'CREATE_JOB_CARD', entity: 'WorkshopJob', entityId: result.job.id, metadata: { source: result.job.source, vehicleId: vehicle.id }, ipAddress: req.ip });
  res.status(result.created ? 201 : 200).json({ success: true, data: result.job, created: result.created });
});

export const importTemplate = asyncHandler(async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Job Cards');
  ws.columns = [
    { header: 'Truck Registration', key: 'registration', width: 22 },
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Defect', key: 'defect', width: 30 },
    { header: 'Description', key: 'description', width: 50 },
    { header: 'Severity', key: 'severity', width: 15 },
    { header: 'Operational Impact', key: 'impact', width: 22 },
    { header: 'Safety Critical', key: 'safety', width: 16 },
  ];
  ws.addRow({ registration: 'T123ABC', category: 'BRAKES', defect: 'Poor brake response', description: 'Brake response is weak and requires inspection', severity: 'CRITICAL', impact: 'GROUNDED', safety: 'YES' });
  ws.addRow({ registration: 'T456DEF', category: 'TYRES', defect: 'Front-right tyre wear', description: 'Abnormal tyre wear reported', severity: 'HIGH', impact: 'TRIP_BLOCKER', safety: 'YES' });
  ws.getRow(1).font = { bold: true };
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="workshop-job-card-import-template.xlsx"');
  await wb.xlsx.write(res); res.end();
});

async function rowsFromUpload(file) {
  if (!file?.buffer) throw ApiError.badRequest('Upload an .xlsx or .csv file');
  if (/\.csv$/i.test(file.originalname)) {
    const lines = file.buffer.toString('utf8').split(/\r?\n/).filter((x) => x.trim());
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map((x) => x.trim().replace(/^"|"$/g, ''));
    return lines.slice(1).map((line) => {
      const cells = line.split(',').map((x) => x.trim().replace(/^"|"$/g, ''));
      return Object.fromEntries(headers.map((h, i) => [h, cells[i] || '']));
    });
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const headers = [];
  ws.getRow(1).eachCell((cell, col) => { headers[col] = normalizeBulkCell(cell.value); });
  const rows = [];
  ws.eachRow((row, idx) => {
    if (idx === 1) return;
    const obj = {};
    headers.forEach((h, col) => { if (h) obj[h] = normalizeBulkCell(row.getCell(col).value); });
    if (Object.values(obj).some(Boolean)) rows.push(obj);
  });
  return rows;
}

// Shared by the real import and the preview: validates every row identically
// (truck exists, accessible, and — for a TC — under their operational
// responsibility) and only skips the actual `createWorkshopJob` write when
// `dryRun` is true, so the two paths can never silently disagree.
async function runBulkJobImport(req, dryRun) {
  const rows = await rowsFromUpload(req.file);
  if (!rows.length) throw ApiError.badRequest('No job card rows found in the uploaded file');
  if (rows.length > 500) throw ApiError.badRequest('A single upload can contain at most 500 job cards');
  const tcEmployee = req.user.role === 'TRANSPORT_COORDINATOR' ? await coordinatorEmployeeForUser(req.user.id) : null;
  if (req.user.role === 'TRANSPORT_COORDINATOR' && !tcEmployee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
  const excludeRows = dryRun ? new Set() : (() => {
    try { return new Set((JSON.parse(req.body?.excludeRows || '[]')).map(Number)); } catch { return new Set(); }
  })();

  const batchRef = `WJB-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const results = [];
  const preview = [];
  for (let i = 0; i < rows.length; i += 1) {
    const rowNo = i + 2;
    const row = rows[i];
    const registration = normalizeBulkCell(row['Truck Registration'] || row.registration || row.Registration).toUpperCase();
    const defect = normalizeBulkCell(row.Defect || row.defect);
    if (!registration) {
      if (dryRun) preview.push({ row: rowNo, registration: '', defect, status: 'invalid', message: 'Truck Registration is required', include: false });
      else results.push({ row: rowNo, ok: false, error: 'Truck Registration is required' });
      continue; // eslint-disable-line no-continue
    }
    const vehicle = await prisma.vehicle.findFirst({ where: { registrationNumber: { equals: registration, mode: 'insensitive' }, deletedAt: null, isActive: true } });
    if (!vehicle || !(await canAccessCompany(req.user, vehicle.companyId))) {
      const message = 'Truck not found or outside your company access';
      if (dryRun) preview.push({ row: rowNo, registration, defect, status: 'not_found', message, include: false });
      else results.push({ row: rowNo, ok: false, registration, error: message });
      continue; // eslint-disable-line no-continue
    }
    if (tcEmployee) {
      const allowed = await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: tcEmployee.id });
      if (!allowed) {
        const message = 'Truck is not currently under your operational responsibility';
        if (dryRun) preview.push({ row: rowNo, registration, defect, status: 'invalid', message, include: false });
        else results.push({ row: rowNo, ok: false, registration, error: message });
        continue; // eslint-disable-line no-continue
      }
    }
    const severity = normalizeBulkCell(row.Severity || row.severity || 'MEDIUM').toUpperCase() || 'MEDIUM';
    const safetyCritical = bool(row['Safety Critical'] ?? row.safetyCritical);
    const impact = normalizeBulkCell(row['Operational Impact'] || row.operationalImpact).toUpperCase() || impactForSeverity(severity, safetyCritical);

    if (dryRun) {
      preview.push({ row: rowNo, registration, defect, severity, status: 'ready', message: `Will create a ${severity.toLowerCase()} job card`, include: true });
      continue; // eslint-disable-line no-continue
    }
    if (excludeRows.has(rowNo)) continue; // eslint-disable-line no-continue

    try {
      const created = await createWorkshopJob({
        companyId: vehicle.companyId, vehicleId: vehicle.id,
        category: normalizeBulkCell(row.Category || row.category) || null,
        defect: defect || null,
        description: normalizeBulkCell(row.Description || row.description) || defect,
        severity, operationalImpact: impact, safetyCritical,
        source: 'BULK_IMPORT', sourceRef: `${batchRef}:${rowNo}`, bulkImportRef: batchRef,
        createdById: req.user.id, createdByRole: req.user.role,
      });
      results.push({ row: rowNo, ok: true, registration, jobNumber: created.job.jobNumber });
    } catch (e) { results.push({ row: rowNo, ok: false, registration, error: e.message || 'Could not create job card' }); }
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: [] };
  }
  return { batchRef, total: rows.length, results };
}

export const bulkCreate = asyncHandler(async (req, res) => {
  const { batchRef, total, results } = await runBulkJobImport(req, false);
  const createdCount = results.filter((x) => x.ok).length;
  await logActivity({ userId: req.user.id, action: 'BULK_CREATE_JOB_CARDS', entity: 'WorkshopJob', entityId: batchRef, metadata: { rows: total, created: createdCount }, ipAddress: req.ip });
  res.status(createdCount ? 201 : 400).json({ success: createdCount > 0, data: { batchRef, total, created: createdCount, failed: total - createdCount, results } });
});

// POST /workshop/jobs/bulk/preview — same validation, zero writes.
export const previewBulkCreate = asyncHandler(async (req, res) => {
  const data = await runBulkJobImport(req, true);
  res.json({ success: true, data });
});
