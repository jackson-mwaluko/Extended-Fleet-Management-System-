import ExcelJS from 'exceljs';
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {
  fleetAssetIdentity: { findUnique: vi.fn() }, vehicle: { findUnique: vi.fn(), update: vi.fn() },
  employee: { findFirst: vi.fn(), findMany: vi.fn() }, trip: { updateMany: vi.fn() }, $transaction: vi.fn(),
} }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: vi.fn(), canAccessFleetCompany: vi.fn(async () => true) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/fleet/qr.service.js', () => ({ ensureQr: vi.fn() }));
vi.mock('../src/services/fleet/trip.service.js', () => ({ default: {} }));
vi.mock('../src/services/fleet/capacity.service.js', () => ({ assertCoordinatorCapacity: vi.fn() }));
vi.mock('../src/services/fleet/driverIdentity.service.js', () => ({ resolveOrCreateCoordinatorFromImport: vi.fn() }));
import prisma from '../src/config/prisma.js';
import { resolveOrCreateCoordinatorFromImport } from '../src/services/fleet/driverIdentity.service.js';
import { previewTruckCoordinators, importTruckCoordinators } from '../src/controllers/fleet/importExportController.js';

const employee = { id: 'e2', employeeNo: 'EMP-002', firstName: 'Grace', lastName: 'Kimaro', personalPhone: '0755111222' };
beforeEach(() => {
  vi.clearAllMocks();
  prisma.fleetAssetIdentity.findUnique.mockResolvedValue({ assetType: 'VEHICLE', assetId: 'v1' });
  prisma.vehicle.findUnique.mockResolvedValue({ id: 'v1', companyId: 'c1', registrationNumber: 'T123ABC' });
  prisma.employee.findFirst.mockResolvedValue(employee);
  prisma.employee.findMany.mockResolvedValue([employee]);
  prisma.$transaction.mockImplementation((fn) => fn(prisma));
});
const req = (rows) => ({ user: { id: 'admin', role: 'SUPER_ADMIN' }, actingCompanyId: 'c1', body: { rows } });
it.each([
  { coordinatorEmployeeNo: 'EMP-002' },
  { coordinatorPhone: '0755111222' },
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
