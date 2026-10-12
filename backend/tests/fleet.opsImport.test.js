import ExcelJS from 'exceljs';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { matchSpecColumn, parseSheetRows } from '../src/services/importWorkbook.service.js';
import { evaluateOpsPreviewRow, loadFleetRegistrationIndex } from '../src/services/fleet/opsImport.service.js';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    vehicle: { findMany: vi.fn() },
    trailer: { findMany: vi.fn() },
    fleetAssetIdentity: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';

const OPS_SPEC = [
  { key: 'truckRegistration', header: 'Truck', required: true, aliases: ['Horse No.'] },
  { key: 'trailerRegistration', header: 'Trailer' },
  { key: 'driverName', header: 'Driver Name' },
  { key: 'chassisNumber', header: 'Registration', aliases: ['Chassis Number'] },
];

describe('OPS import parsing', () => {
  it('maps Registration header to chassis, not truck', () => {
    expect(matchSpecColumn('Registration', OPS_SPEC)?.key).toBe('chassisNumber');
    expect(matchSpecColumn('Horse No.', OPS_SPEC)?.key).toBe('truckRegistration');
  });

  it('reads truck/trailer/driver rows from a minimal spreadsheet', async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('OPS');
    sheet.addRow(['Truck', 'Trailer', 'Driver Name', 'TC']);
    sheet.addRow(['T123ABC', 'TRL101', 'John Mushi', 'Grace']);
    sheet.addRow(['', '', '', '']);
    const { rows, errors } = await parseSheetRows(await wb.xlsx.writeBuffer(), OPS_SPEC);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].truckRegistration).toBe('T123ABC');
  });
});

describe('OPS preview index', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123ABC', chassisNumber: null, ownerName: null, assignedCoordinatorId: null, assignedDriverId: null }]);
    prisma.trailer.findMany.mockResolvedValue([]);
    prisma.fleetAssetIdentity.findMany.mockResolvedValue([]);
  });

  it('loads trucks once and validates preview rows in memory', async () => {
    const index = await loadFleetRegistrationIndex('c1');
    expect(prisma.vehicle.findMany).toHaveBeenCalledTimes(1);
    const seen = new Map();
    const ok = evaluateOpsPreviewRow({ __row: 2, truckRegistration: 'T123ABC' }, index, seen);
    const missing = evaluateOpsPreviewRow({ __row: 3, truckRegistration: 'MISSING' }, index, seen);
    expect(ok.status).toBe('ready');
    expect(missing.status).toBe('truck_not_found');
  });
});
