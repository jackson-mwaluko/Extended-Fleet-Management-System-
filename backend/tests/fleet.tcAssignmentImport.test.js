import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';

// Any model / method not set below answers "nothing there".
vi.mock('../src/config/prisma.js', () => {
  const models = {};
  const model = (name) => {
    if (!models[name]) {
      models[name] = new Proxy({}, {
        get(target, method) {
          if (!target[method]) {
            target[method] = vi.fn(async (args) => {
              if (/^find(Many)$/.test(method)) return [];
              if (method === 'count') return 0;
              if (/^(updateMany|deleteMany|createMany)$/.test(method)) return { count: 1 }; // Prisma's real shape
              if (/^(update|create|upsert)$/.test(method)) return { id: args?.where?.id || 'new', ...(args?.data || {}) };
              return null;
            });
          }
          return target[method];
        },
      });
    }
    return models[name];
  };
  let client = null;
  const transaction = vi.fn(async (fn) => (typeof fn === 'function' ? fn(client) : Promise.all(fn)));
  client = new Proxy({}, {
    get(_t, key) {
      if (key === '$transaction') return transaction;
      if (typeof key !== 'string' || key === 'then') return undefined;
      return model(key);
    },
  });
  return { default: client };
});
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: vi.fn(), canAccessFleetCompany: vi.fn(async () => true) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/companyBrand.js', () => ({ loadBrand: vi.fn(async () => ({ company: { name: 'Test' }, brand: {} })) }));
vi.mock('../src/services/fleet/qr.service.js', () => ({ ensureQr: vi.fn() }));
vi.mock('../src/services/fleet/trip.service.js', () => ({ default: {} }));
vi.mock('../src/services/fleet/capacity.service.js', () => ({ assertCoordinatorCapacity: vi.fn() }));
vi.mock('../src/services/fleet/driverIdentity.service.js', () => ({ resolveOrCreateCoordinatorFromImport: vi.fn() }));

import prisma from '../src/config/prisma.js';
import { previewTruckCoordinators, importTruckCoordinators, importTemplate } from '../src/controllers/fleet/importExportController.js';

const tc = { id: 'e2', employeeNo: 'EMP-002', firstName: 'Grace', lastName: 'Kimaro', personalPhone: '0755111222' };
const truck = { id: 'v1', companyId: 'c1', registrationNumber: 'T123ABC', assignedCoordinatorId: null, assignedDriverId: null, chassisNumber: null, ownerName: null, notes: null };

beforeEach(() => {
  vi.clearAllMocks();
  prisma.vehicle.findMany.mockResolvedValue([truck]);
  prisma.employee.findFirst.mockResolvedValue(tc);
});

const req = (body, role = 'SUPER_ADMIN') => ({ user: { id: 'admin', role }, actingCompanyId: 'c1', body });
// The importer streams newline-delimited JSON; hand back the final event.
const run = async (handler, request) => {
  let out = '';
  const res = { setHeader: vi.fn(), flushHeaders: vi.fn(), write: (chunk) => { out += chunk; }, end: vi.fn(), json: vi.fn() };
  const next = vi.fn();
  await handler(request, res, next);
  const events = out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { done: events.find((e) => e.type === 'done')?.data, error: events.find((e) => e.type === 'error'), next };
};

it('gives every truck in the sheet to the TC picked on the screen and shows the comment', async () => {
  const { done, next } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', comment: 'Gearbox serviced' }] }));
  expect(next).not.toHaveBeenCalled();
  expect(done.preview[0]).toMatchObject({ truck: 'T123ABC', coordinatorName: 'Grace Kimaro', comment: 'Gearbox serviced', status: 'ready' });
  expect(prisma.vehicle.update).not.toHaveBeenCalled(); // preview writes nothing
});

it('on import assigns the TC and saves the comment as a truck note', async () => {
  const { done } = await run(importTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', comment: 'Gearbox serviced' }] }));
  expect(done).toMatchObject({ coordinatorsAssigned: 1, notesSaved: 1 });
  expect(prisma.vehicle.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v1' }, data: expect.objectContaining({ notes: 'Gearbox serviced' }) }));
  expect(prisma.vehicle.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ assignedCoordinatorId: 'e2' }) }));
});

it('does not repeat a comment the truck already has', async () => {
  prisma.vehicle.findMany.mockResolvedValue([{ ...truck, assignedCoordinatorId: 'e2', notes: 'Gearbox serviced' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', comment: 'Gearbox serviced' }] }));
  expect(done.preview[0].status).toBe('unchanged');
});

it('reads the TC sheet with its own headings: TRUCK | TRAILER | DRIVERS NAME | PHONE | COMMENT', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['TRUCK', 'TRAILER', 'DRIVERS NAME', 'PHONE', 'COMMENT']);
  ws.addRow(['T123ABC', 'T610EQH', 'Selemani Nondo', '0712345678', 'Waiting for tyres']);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const request = { ...req({ coordinatorId: 'e2' }), file: { buffer, originalname: 'tc.xlsx' } };
  const { done } = await run(previewTruckCoordinators, request);
  expect(done.parseErrors).toEqual([]);
  expect(done.preview[0]).toMatchObject({ truck: 'T123ABC', trailer: 'T610EQH', driver: expect.stringMatching(/Selemani Nondo/i), driverPhone: '+255 712 345 678', comment: 'Waiting for tyres', coordinatorName: 'Grace Kimaro' });
});

it('takes the TC from the TC Name column, so one sheet can hold several TCs', async () => {
  prisma.employee.findMany.mockResolvedValue([tc, { id: 'e3', employeeNo: 'EMP-003', firstName: 'Scotty', lastName: 'Kyobe' }]);
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v2', registrationNumber: 'T999XYZ' }]);
  const { done, next } = await run(previewTruckCoordinators, req({ rows: [
    { truckRegistration: 'T123ABC', coordinatorName: 'grace  kimaro' },
    { truckRegistration: 'T999XYZ', coordinatorName: 'Scotty Kyobe' },
  ] }));
  expect(next).not.toHaveBeenCalled();
  expect(done.preview.map((p) => p.coordinatorName)).toEqual(['Grace Kimaro', 'Scotty Kyobe']);
});

it('a TC Name beats the picked TC; an unknown or shared name stops only that row', async () => {
  prisma.employee.findMany.mockResolvedValue([tc, { id: 'e3', firstName: 'Scotty', lastName: 'Kyobe' }, { id: 'e4', firstName: 'Scotty', lastName: 'Kyobe' }]);
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v2', registrationNumber: 'T999XYZ' }, { ...truck, id: 'v3', registrationNumber: 'T555AAA' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [
    { truckRegistration: 'T123ABC' },
    { truckRegistration: 'T999XYZ', coordinatorName: 'Nobody Here' },
    { truckRegistration: 'T555AAA', coordinatorName: 'Scotty Kyobe' },
  ] }));
  expect(done.preview[0]).toMatchObject({ coordinatorName: 'Grace Kimaro', status: 'ready' });
  expect(done.preview[1]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/No active Transport Coordinator called "Nobody Here"/) });
  expect(done.preview[2]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/More than one TC/) });
});

it('finds the TC by TC Phone or TC Email, and the phone settles two TCs with one name', async () => {
  const twin = { id: 'e4', firstName: 'Grace', lastName: 'Kimaro', personalPhone: '0766000111', user: { email: 'grace.k2@ssn.co' } };
  prisma.employee.findMany.mockResolvedValue([{ ...tc, user: { email: 'grace@ssn.co' } }, twin]);
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v2', registrationNumber: 'T999XYZ' }, { ...truck, id: 'v3', registrationNumber: 'T555AAA' }]);
  const { done } = await run(previewTruckCoordinators, req({ rows: [
    { truckRegistration: 'T123ABC', coordinatorName: 'Grace Kimaro', coordinatorPhone: '+255 766 000 111' },
    { truckRegistration: 'T999XYZ', coordinatorEmail: 'GRACE@ssn.co' },
    { truckRegistration: 'T555AAA', coordinatorName: 'Grace Kimaro' },
  ] }));
  expect(done.preview[0]).toMatchObject({ coordinatorName: 'Grace Kimaro', coordinatorPhone: '0766000111', status: 'ready' });
  expect(done.preview[1]).toMatchObject({ coordinatorName: 'Grace Kimaro', coordinatorPhone: '0755111222', status: 'ready' });
  expect(done.preview[2]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/add the TC Phone/) });
});

it('catches a TC phone that belongs to someone other than the TC named', async () => {
  prisma.employee.findMany.mockResolvedValue([tc, { id: 'e3', firstName: 'Scotty', lastName: 'Kyobe', personalPhone: '0700000001' }]);
  const { done } = await run(previewTruckCoordinators, req({ rows: [{ truckRegistration: 'T123ABC', coordinatorName: 'Scotty Kyobe', coordinatorPhone: '0755111222' }] }));
  expect(done.preview[0]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/belongs to Grace Kimaro, not "Scotty Kyobe"/) });
});

it('reads a trailer typed without its T as the existing T-plate instead of creating one', async () => {
  prisma.trailer.findMany.mockResolvedValue([{ id: 'tr1', companyId: 'c1', registrationNumber: 'T792ERU' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', trailerRegistration: '792ERU' }] }));
  expect(done.preview[0].trailer).toBe('T792ERU');
  expect(done.preview[0].message).toMatch(/Trailer 792ERU read as T792ERU/);
  expect(done.summary.newAssetRows).toBe(0);
});

it('names the existing driver a new name is one character from', async () => {
  prisma.fleetSetting.findUnique.mockResolvedValue({ allowExternalDrivers: true });
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', companyId: 'c1', externalName: 'IDDI RASHID MAHONDE', licenceNumber: 'L1' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', driverName: 'IDDI RASHID MAHONDI' }] }));
  expect(done.summary.newAssetWarnings.join(' ')).toMatch(/one character away: "IDDI RASHID MAHONDE"/);
});

it('says which TC is full and where the limit is set', async () => {
  const { assertCoordinatorCapacity } = await import('../src/services/fleet/capacity.service.js');
  const ApiError = (await import('../src/utils/ApiError.js')).default;
  assertCoordinatorCapacity.mockRejectedValueOnce(new ApiError(409, 'Transport Coordinator truck capacity exceeded: 50/50 permanently assigned trucks.', { max: 50, limitSource: 'COMPANY' }));
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(done.preview[0]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/Grace Kimaro already has 50 trucks.*Fleet Settings/) });
});

it('only uses existing trucks: an unknown truck is refused, with the close plates offered', async () => {
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v2', registrationNumber: 'T496EQP' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T496EOP' }, { truckRegistration: 'T000ZZZ' }] }));
  expect(done.preview[0]).toMatchObject({ status: 'invalid', suggestions: [{ field: 'truckRegistration', typed: 'T496EOP', options: ['T496EQP'], optionNotes: { T496EQP: 'No TC · no trailer' } }] });
  expect(done.preview[1]).toMatchObject({ status: 'invalid', message: expect.stringMatching(/only uses existing trucks/) });
  expect(prisma.vehicle.create).not.toHaveBeenCalled();
});

it('asks about a trailer or driver one character out, and applies the answer sent back', async () => {
  prisma.fleetSetting.findUnique.mockResolvedValue({ allowExternalDrivers: true });
  prisma.trailer.findMany.mockResolvedValue([{ id: 'tr1', companyId: 'c1', registrationNumber: 'T611EQH' }]);
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', companyId: 'c1', externalName: 'IDDI RASHID MAHONDE', licenceNumber: 'L1' }]);
  const row = { truckRegistration: 'T123ABC', trailerRegistration: 'T611EOH', driverName: 'IDDI RASHID MAHONDI' };
  const first = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [row] }));
  expect(first.done.preview[0].suggestions).toEqual([
    expect.objectContaining({ field: 'trailerRegistration', label: 'Trailer', typed: 'T611EOH', options: ['T611EQH'], optionNotes: { T611EQH: 'Not hooked to any truck' } }),
    expect.objectContaining({ field: 'driverName', label: 'Driver', typed: 'Iddi Rashid Mahondi', options: ['IDDI RASHID MAHONDE'], optionNotes: { 'IDDI RASHID MAHONDE': 'Not on a truck · licence L1' } }),
  ]);
  expect(first.done.summary.suggestionCount).toBe(2);
  const corrections = JSON.stringify({ 2: { trailerRegistration: 'T611EQH', driverName: 'IDDI RASHID MAHONDE' } });
  const second = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', corrections, rows: [{ ...row }] }));
  expect(second.done.preview[0]).toMatchObject({ trailer: 'T611EQH', suggestions: [] });
  expect(second.done.summary.newAssetRows).toBe(0);
});

it('"same person, change the name" renames the existing driver to the sheet\'s spelling instead of adding one', async () => {
  prisma.fleetSetting.findUnique.mockResolvedValue({ allowExternalDrivers: true });
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', companyId: 'c1', externalName: 'IDDI RASHIDI MAHONDI', licenceName: 'IDDI RASHIDI MAHONDI', licenceNumber: 'L1' }]);
  const row = { truckRegistration: 'T123ABC', driverName: 'IDDI RASHID MAHONDI' };
  const corrections = JSON.stringify({ 2: { driverName: 'IDDI RASHIDI MAHONDI', driverRename: 'IDDI RASHID MAHONDI' } });
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', corrections, rows: [{ ...row }] }));
  expect(done.preview[0].suggestions).toEqual([]);
  expect(done.preview[0].changeConfirmations).toEqual(expect.arrayContaining([{ type: 'Driver name', from: 'IDDI RASHIDI MAHONDI', to: 'Iddi Rashid Mahondi' }]));
  await run(importTruckCoordinators, req({ coordinatorId: 'e2', corrections, rows: [{ ...row }] }));
  expect(prisma.driverProfile.create).not.toHaveBeenCalled();
  expect(prisma.driverProfile.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 'd1' }, data: expect.objectContaining({ externalName: 'Iddi Rashid Mahondi', licenceName: 'Iddi Rashid Mahondi' }),
  }));
});

it('the TC keeps only the sheet\'s trucks: others are listed, and released when confirmed', async () => {
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v8', registrationNumber: 'T888OLD', assignedCoordinatorId: 'e2' }, { ...truck, id: 'v9', registrationNumber: 'T999OTH', assignedCoordinatorId: 'e7' }]);
  const preview = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(preview.done.summary.release).toEqual({ count: 1, trucks: [{ id: 'v8', registration: 'T888OLD', tc: 'Grace Kimaro' }] });
  expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();

  const commit = await run(importTruckCoordinators, req({ coordinatorId: 'e2', releaseMissing: '1', rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(commit.done.trucksReleased).toBe(1);
  expect(prisma.vehicle.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'c1', id: { in: ['v8'] } }, data: expect.objectContaining({ assignedCoordinatorId: null }) }));
});

it('the sheet\'s driver phone replaces the old one', async () => {
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', companyId: 'c1', externalName: 'SELEMANI NONDO', externalPhone: '0700000000', licenceNumber: 'L1' }]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', driverName: 'Selemani Nondo', driverPhone: '0712345678' }] }));
  expect(done.preview[0].changeConfirmations).toEqual(expect.arrayContaining([{ type: 'Driver phone', from: '0700000000', to: '+255 712 345 678' }]));
  await run(importTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', driverName: 'Selemani Nondo', driverPhone: '0712345678' }] }));
  expect(prisma.driverProfile.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1' }, data: expect.objectContaining({ externalPhone: '+255 712 345 678' }) }));
});

it('the sheet\'s licence and passport replace the driver\'s current ones', async () => {
  prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', companyId: 'c1', externalName: 'SELEMANI NONDO', externalPhone: '0712345678', licenceNumber: 'OLD-111', passportNumber: 'AB000001' }]);
  const row = { truckRegistration: 'T123ABC', driverName: 'Selemani Nondo', driverPhone: '0712345678', licenceNumber: '4007719037', passportNumber: 'TAE703553' };
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ ...row }] }));
  expect(done.preview[0].changeConfirmations).toEqual(expect.arrayContaining([
    { type: 'Licence number', from: 'OLD-111', to: '4007719037' },
    { type: 'Passport number', from: 'AB000001', to: 'TAE703553' },
  ]));
  expect(done.preview[0].changeConfirmations.some((c) => c.type === 'Driver phone')).toBe(false); // same phone, no change
  await run(importTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ ...row }] }));
  expect(prisma.driverProfile.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1' }, data: expect.objectContaining({ licenceNumber: '4007719037', passportNumber: 'TAE703553' }) }));
});

it('skips a licence that already belongs to another driver', async () => {
  prisma.driverProfile.findMany.mockResolvedValue([
    { id: 'd1', companyId: 'c1', externalName: 'SELEMANI NONDO', licenceNumber: 'OLD-111' },
    { id: 'd2', companyId: 'c1', externalName: 'HUSEIN KINERO', licenceNumber: '4000295901' },
  ]);
  const { done } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC', driverName: 'Selemani Nondo', licenceNumber: '4000295901' }] }));
  expect(done.preview[0].changeConfirmations.some((c) => c.type === 'Licence number')).toBe(false);
});

it('does not release anything unless asked', async () => {
  prisma.vehicle.findMany.mockResolvedValue([truck, { ...truck, id: 'v8', registrationNumber: 'T888OLD', assignedCoordinatorId: 'e2' }]);
  const commit = await run(importTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(commit.done.trucksReleased).toBeUndefined();
  expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
});

it('asks for the TC when none is picked and the sheet names none', async () => {
  const { next } = await run(previewTruckCoordinators, req({ rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/^Pick the Transport Coordinator/) }));
});

it('refuses a TC who is not an active coordinator here', async () => {
  prisma.employee.findFirst.mockResolvedValue(null);
  const { next } = await run(previewTruckCoordinators, req({ coordinatorId: 'nobody', rows: [{ truckRegistration: 'T123ABC' }] }));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/not an active TC/) }));
});

it('does not let a Transport Coordinator move trucks between coordinators', async () => {
  const { next } = await run(previewTruckCoordinators, req({ coordinatorId: 'e2', rows: [{ truckRegistration: 'T123ABC' }] }, 'TRANSPORT_COORDINATOR'));
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
});

it('downloads a template laid out as Truck, Trailer, Driver Name, Phone, Comment', async () => {
  const stream = new PassThrough();
  const chunks = [];
  stream.on('data', (c) => chunks.push(c));
  stream.setHeader = vi.fn();
  await importTemplate({ params: { entity: 'tc-assignments' }, actingCompanyId: 'c1' }, stream, vi.fn());
  await new Promise((r) => (stream.writableEnded ? r() : stream.on('finish', r)));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks));
  const headers = [];
  wb.worksheets.forEach((ws) => ws.eachRow((row) => row.eachCell((cell) => headers.push(String(cell.value || '')))));
  const text = headers.join('|');
  for (const h of ['Truck', 'Trailer', 'Driver Name', 'Phone', 'Licence Number', 'Passport Number', 'Comment', 'TC Name', 'TC Phone', 'TC Email']) expect(text).toContain(h);
});
