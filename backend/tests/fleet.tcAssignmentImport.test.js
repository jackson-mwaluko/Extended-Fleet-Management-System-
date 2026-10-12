import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  fleetAssetIdentity: { findUnique: vi.fn(), findMany: vi.fn() },
  vehicle: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  trailer: { findMany: vi.fn() },
  employee: { findFirst: vi.fn(), findMany: vi.fn() }, trip: { updateMany: vi.fn() }, $transaction: vi.fn(),
} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: vi.fn(), canAccessFleetCompany: vi.fn(async () => true) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/companyBrand.js', () => ({ loadBrand: vi.fn(async () => ({ company: { name: 'Test' }, brand: {} })) }));
vi.mock('../src/services/fleet/qr.service.js', () => ({ ensureQr: vi.fn() }));
vi.mock('../src/services/fleet/trip.service.js', () => ({ default: {} }));
vi.mock('../src/services/fleet/capacity.service.js', () => ({ assertCoordinatorCapacity: vi.fn() }));
vi.mock('../src/services/fleet/driverIdentity.service.js', () => ({ resolveOrCreateCoordinatorFromImport: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { resolveOrCreateCoordinatorFromImport } from '../src/services/fleet/driverIdentity.service.js';
import { previewTruckCoordinators, importTruckCoordinators, importTemplate } from '../src/controllers/fleet/importExportController.js';

const employee = { id: 'e2', employeeNo: 'EMP-002', firstName: 'Grace', lastName: 'Kimaro', personalPhone: '0755111222' };
beforeEach(() => {
  vi.clearAllMocks();
  prisma.fleetAssetIdentity.findUnique.mockResolvedValue({ assetType: 'VEHICLE', assetId: 'v1' });
  prisma.fleetAssetIdentity.findMany.mockResolvedValue([]);
  prisma.vehicle.findUnique.mockResolvedValue({ id: 'v1', companyId: 'c1', registrationNumber: 'T123ABC', assignedCoordinatorId: null, assignedDriverId: null, chassisNumber: null, ownerName: null });
  prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', companyId: 'c1', registrationNumber: 'T123ABC', assignedCoordinatorId: null, assignedDriverId: null, chassisNumber: null, ownerName: null }]);
  prisma.trailer.findMany.mockResolvedValue([]);
  prisma.employee.findFirst.mockResolvedValue(employee);
  prisma.employee.findMany.mockResolvedValue([employee]);
  prisma.$transaction.mockImplementation((fn) => fn(prisma));
});
const req = (rows) => ({ user: { id: 'admin', role: 'SUPER_ADMIN' }, actingCompanyId: 'c1', body: { rows } });
it.each([
  { coordinatorEmployeeNo: 'EMP-002' },
  { coordinatorEmployeeNo: 'EMP-002', coordinatorPhone: '0755111222' },
])('previews the registered identity without requiring a name: %j', async (identity) => {
  const res = { json: vi.fn() }, next = vi.fn();
  await previewTruckCoordinators(req([{ truckRegistration: 'T123ABC', ...identity }]), res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].data.preview[0]).toMatchObject({ coordinatorName: 'Grace Kimaro', coordinatorEmployeeNo: 'EMP-002', coordinatorPhone: '0755111222', status: 'ready' });
  expect(prisma.vehicle.update).not.toHaveBeenCalled();
  expect(resolveOrCreateCoordinatorFromImport).not.toHaveBeenCalled();
});
it('accepts an Excel file with only truck and Employment ID columns, ignoring blank rows', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Assignments');
  sheet.addRow(['Truck ID (Registration)', 'Employment ID']);
  sheet.addRow(['T123ABC', 'EMP-002']);
  sheet.addRow(['', '']);
  const request = req([]);
  request.file = { buffer: await workbook.xlsx.writeBuffer() };
  const res = { json: vi.fn() }, next = vi.fn();
  await previewTruckCoordinators(request, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].data.summary).toMatchObject({ total: 1, ready: 1 });
});
it('commits the matched employee ID instead of the supplied name', async () => {
  const res = { json: vi.fn() }, next = vi.fn();
  await importTruckCoordinators(req([{ truckRegistration: 'T123ABC', coordinatorEmployeeNo: 'EMP-002', coordinatorName: 'Another Person' }]), res, next);
  expect(next).not.toHaveBeenCalled();
  expect(prisma.vehicle.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { assignedCoordinatorId: 'e2', updatedById: 'admin' } });
  expect(resolveOrCreateCoordinatorFromImport).not.toHaveBeenCalled();
});
it('does not resolve or assign excluded rows', async () => {
  const request = req([{ truckRegistration: 'T123ABC', coordinatorEmployeeNo: 'EMP-002' }]);
  request.body.excludeRows = [2];
  await importTruckCoordinators(request, { json: vi.fn() }, vi.fn());
  expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  expect(prisma.vehicle.update).not.toHaveBeenCalled();
});
it('rejects a name-only row instead of matching a duplicate name', async () => {
  const res = { json: vi.fn() };
  await previewTruckCoordinators(req([{ truckRegistration: 'T123ABC', coordinatorName: 'Grace Kimaro' }]), res, vi.fn());
  expect(res.json.mock.calls[0][0].data.preview[0]).toMatchObject({ status: 'invalid', include: false });
  expect(prisma.employee.findFirst).not.toHaveBeenCalled();
});
it('requires Employment ID even if a registered phone is supplied', async () => {
  const res = { json: vi.fn() };
  await previewTruckCoordinators(req([{ truckRegistration: 'T123ABC', coordinatorPhone: '0755111222' }]), res, vi.fn());
  expect(res.json.mock.calls[0][0].data.preview[0]).toMatchObject({ status: 'invalid', message: 'Missing TC Employment ID' });
});
it('downloads a template with a star on Employment ID and no star on name or phone', async () => {
  const res = new PassThrough();
  res.setHeader = vi.fn();
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  const next = vi.fn();
  await importTemplate({ params: { entity: 'tc-assignments' }, actingCompanyId: 'c1' }, res, next);
  expect(next).not.toHaveBeenCalled();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.concat(chunks));
  const headers = workbook.worksheets[0].getRow(1).values;
  expect(headers).toContain('TC Employment ID *');
  expect(headers).toContain('TC Name');
  expect(headers).toContain('TC Phone');
  expect(headers).not.toContain('TC Name *');
});
