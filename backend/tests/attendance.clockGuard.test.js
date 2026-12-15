import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    attendanceLocation: { findMany: vi.fn() },
    attendancePunch: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    attendanceRecord: { findFirst: vi.fn(), findUnique: vi.fn() },
    setting: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async () => ({ key: 'hr-document/selfie-1.jpg' })),
  readPrivateFile: vi.fn(async () => Buffer.from([0xff, 0xd8, 0xff])),
}));
vi.mock('../src/services/attendance/attendance.service.js', () => ({
  computeAndUpsert: vi.fn(async () => ({ record: { id: 'rec1' }, computed: {} })),
  startOfDay: (d) => { const x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); },
  resolveShift: vi.fn(),
}));
vi.mock('../src/services/attendance/correction.service.js', () => ({ createCorrection: vi.fn(), decideCorrection: vi.fn() }));
vi.mock('../src/services/attendance/payrollSync.service.js', () => ({ syncAttendanceToPayroll: vi.fn(), buildTimesheet: vi.fn() }));

import prisma from '../src/config/prisma.js';
import { logActivity } from '../src/utils/activity.js';
import { storePrivateFile } from '../src/services/storage.service.js';
import {
  distanceMeters, nearestLocation, photoType, parseNetwork, ipInNetwork, clientIp, checkLiveness, saveLocationNetworks,
} from '../src/services/attendance/clockGuard.service.js';
import { punch, punchSelfie } from '../src/controllers/attendance/attendanceController.js';
import { locationData } from '../src/controllers/attendance/configController.js';

// Office at a fixed point; 0.001° of latitude is about 111 m.
const OFFICE = { id: 'loc1', name: 'Head Office', code: 'HQ', gpsLat: '-6.8000000', gpsLng: '39.2800000', radiusMeters: 200 };
const jpeg = (size = 8000) => { const b = Buffer.alloc(size, 1); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
const selfie = { buffer: jpeg(), mimetype: 'image/jpeg', originalname: 'selfie.jpg' };
const live = JSON.stringify({ passed: true, steps: ['RIGHT', 'LEFT'], method: 'HEAD_TURN', ms: 4200 });

const call = (handler, req) => new Promise((resolve) => {
  const res = {
    statusCode: 200, headers: {}, status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    json(b) { resolve({ body: b }); return this; }, send(b) { resolve({ sent: b, res: this }); return this; },
  };
  handler({ user: { id: 'u1', role: 'EMPLOYEE' }, params: {}, body: {}, query: {}, ...req }, res, (err) => resolve({ err }));
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', userId: 'u1' });
  prisma.attendanceLocation.findMany.mockResolvedValue([OFFICE]);
});

describe('clock rules', () => {
  it('measures distance and picks the location the person is inside', () => {
    expect(Math.round(distanceMeters(-6.8, 39.28, -6.801, 39.28))).toBe(111);
    const far = { ...OFFICE, id: 'loc2', name: 'Depot', gpsLat: '-6.9', gpsLng: '39.3' };
    expect(nearestLocation([far, OFFICE], -6.8005, 39.28)).toMatchObject({ inside: true, location: { id: 'loc1' } });
    expect(nearestLocation([{ ...OFFICE, gpsLat: null }], -6.8, 39.28)).toBeNull();
  });

  it('knows a photo from other files', () => {
    expect(photoType(jpeg())).toBe('jpg');
    expect(photoType(Buffer.from('%PDF-1.7 not a photo'))).toBeNull();
  });
});

describe('clock in and out', () => {
  it('records a clock in with a selfie inside the location', async () => {
    const { body, err } = await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8005', gpsLng: '39.2800', gpsAccuracy: '12', liveness: live }, file: selfie });
    expect(err).toBeUndefined();
    expect(body.data.location).toMatchObject({ name: 'Head Office', distance: 56, method: 'GPS' });
    const data = prisma.attendancePunch.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ type: 'CLOCK_IN', locationId: 'loc1', source: 'WEB' });
    expect(data.raw).toMatchObject({ selfieKey: 'hr-document/selfie-1.jpg', distanceMeters: 56, method: 'GPS', liveness: { passed: true, steps: ['RIGHT', 'LEFT'] } });
  });

  it('never records a clock in without the live head-turn check', async () => {
    const { err } = await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8005', gpsLng: '39.28', gpsAccuracy: '12' }, file: selfie });
    expect(err.details.code).toBe('LIVENESS_MISSING');
    const half = JSON.stringify({ passed: true, steps: ['LEFT'] });
    expect((await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8005', gpsLng: '39.28', liveness: half }, file: selfie })).err.details.code).toBe('LIVENESS_MISSING');
    expect(prisma.attendancePunch.create).not.toHaveBeenCalled();
    expect(storePrivateFile).not.toHaveBeenCalled();
  });

  it('counts a computer on the office network even when its GPS is rough', async () => {
    prisma.setting.findUnique.mockResolvedValue({ value: JSON.stringify({ loc1: ['41.59.10.0/24'] }) });
    const { body, err } = await call(punch, { ip: '::ffff:41.59.10.77', body: { type: 'CLOCK_IN', gpsLat: '-6.5', gpsLng: '39.1', gpsAccuracy: '50000', liveness: live }, file: selfie });
    expect(err).toBeUndefined();
    expect(body.data.location).toMatchObject({ name: 'Head Office', method: 'NETWORK' });
    expect(prisma.attendancePunch.create.mock.calls[0][0].data.raw).toMatchObject({ method: 'NETWORK', ip: '41.59.10.77', accuracy: 50000 });
  });

  it('explains a rough computer location', async () => {
    const { err } = await call(punch, { ip: '10.9.9.9', body: { type: 'CLOCK_IN', gpsLat: '-6.8', gpsLng: '39.28', gpsAccuracy: '50000', liveness: live }, file: selfie });
    expect(err.details.code).toBe('LOCATION_IMPRECISE');
    expect(err.message).toMatch(/Computers have no GPS/);
  });

  it('never records a clock in without a selfie', async () => {
    const { err } = await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8', gpsLng: '39.28' } });
    expect(err.statusCode).toBe(400);
    expect(err.details.code).toBe('SELFIE_MISSING');
    expect(prisma.attendancePunch.create).not.toHaveBeenCalled();
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ action: 'ATTENDANCE_PUNCH_REFUSED' }));
  });

  it('refuses a file that is not a photo', async () => {
    const { err } = await call(punch, { body: { type: 'CLOCK_OUT', gpsLat: '-6.8', gpsLng: '39.28' }, file: { buffer: Buffer.alloc(9000, 65), mimetype: 'image/jpeg' } });
    expect(err.details.code).toBe('SELFIE_INVALID');
  });

  it('never records a clock in outside the approved location', async () => {
    const { err } = await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8100', gpsLng: '39.2800' }, file: selfie });
    expect(err.statusCode).toBe(403);
    expect(err.message).toMatch(/1\.1 km from Head Office/);
    expect(err.details).toMatchObject({ code: 'OUTSIDE_LOCATION', locationId: 'loc1' });
    expect(prisma.attendancePunch.create).not.toHaveBeenCalled();
    expect(storePrivateFile).not.toHaveBeenCalled();
  });

  it('refuses without location, with a vague location, or when HR has set none', async () => {
    expect((await call(punch, { body: { type: 'CLOCK_IN' }, file: selfie })).err.details.code).toBe('LOCATION_MISSING');
    expect((await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8', gpsLng: '39.28', gpsAccuracy: '900' }, file: selfie })).err.details.code).toBe('LOCATION_IMPRECISE');
    prisma.attendanceLocation.findMany.mockResolvedValue([]);
    expect((await call(punch, { body: { type: 'CLOCK_IN', gpsLat: '-6.8', gpsLng: '39.28' }, file: selfie })).err.details.code).toBe('NO_LOCATIONS');
    expect(prisma.attendancePunch.create).not.toHaveBeenCalled();
  });

  it('allows a break only after clocking in', async () => {
    prisma.attendanceRecord.findFirst.mockResolvedValue(null);
    expect((await call(punch, { body: { type: 'BREAK_START' } })).err.message).toMatch(/Clock in/);
    prisma.attendanceRecord.findFirst.mockResolvedValue({ clockIn: new Date(), clockOut: null });
    expect((await call(punch, { body: { type: 'BREAK_START' } })).err).toBeUndefined();
  });

  it('serves a selfie to HR only from the same company', async () => {
    prisma.attendancePunch.findUnique.mockResolvedValue({ id: 'p1', companyId: 'c1', raw: { selfieKey: 'hr-document/selfie-1.jpg' } });
    const { res } = await call(punchSelfie, { params: { id: 'p1' }, actingCompanyId: 'c1' });
    expect(res.headers['Content-Type']).toBe('image/jpeg');
    expect((await call(punchSelfie, { params: { id: 'p1' }, actingCompanyId: 'c2' })).err.statusCode).toBe(404);
  });
});

describe('attendance location settings', () => {
  it('checks the coordinates and radius', () => {
    expect(locationData({ name: 'Head Office', gpsLat: '-6.8', gpsLng: '39.28', radiusMeters: '150' })).toMatchObject({ name: 'Head Office', code: 'HEAD-OFFICE', gpsLat: -6.8, radiusMeters: 150 });
    expect(() => locationData({ name: 'X', gpsLat: '', gpsLng: '39' })).toThrow(/latitude/);
    expect(() => locationData({ name: 'X', gpsLat: '1', gpsLng: '2', radiusMeters: 5 })).toThrow(/radius/);
    expect(locationData({ isActive: false }, { partial: true })).toEqual({ isActive: false });
  });
});

describe('office networks and liveness', () => {
  it('finds the visitor address behind the host proxies', () => {
    const req = (headers, ip = '10.197.204.123') => ({ ip, headers, get: (h) => headers[h] });
    expect(clientIp(req({ 'cf-connecting-ip': '102.205.248.196', 'x-forwarded-for': '102.205.248.196, 10.197.204.123' }))).toBe('102.205.248.196');
    expect(clientIp(req({ 'x-forwarded-for': '102.205.248.196, 10.197.204.123, 10.0.0.4' }))).toBe('102.205.248.196');
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 102.205.248.196, 10.0.0.4' }))).toBe('102.205.248.196');
    expect(clientIp(req({}, '::ffff:41.59.10.20'))).toBe('41.59.10.20');
  });

  it('reads addresses and ranges', () => {
    expect(parseNetwork(' 41.59.10.20 ')).toBe('41.59.10.20');
    expect(parseNetwork('41.59.10.0/24')).toBe('41.59.10.0/24');
    expect(parseNetwork('2001:db8::1')).toBe('2001:db8::1');
    expect(() => parseNetwork('41.59.0.0/8')).toThrow(/16 to \/32/);
    expect(() => parseNetwork('office wifi')).toThrow(/not a network/);
    expect(() => parseNetwork('10.197.204.123')).toThrow(/private address/);
    expect(() => parseNetwork('192.168.1.0/24')).toThrow(/private address/);
    expect(ipInNetwork('41.59.10.200', '41.59.10.0/24')).toBe(true);
    expect(ipInNetwork('41.59.11.1', '41.59.10.0/24')).toBe(false);
    expect(ipInNetwork('::ffff:41.59.10.20', '41.59.10.20')).toBe(true);
  });

  it('saves a location\'s networks next to the others', async () => {
    prisma.setting.findUnique.mockResolvedValue({ value: JSON.stringify({ other: ['1.2.3.4'] }) });
    expect(await saveLocationNetworks('loc1', ['41.59.10.20', '41.59.10.20', ''])).toEqual(['41.59.10.20']);
    expect(JSON.parse(prisma.setting.upsert.mock.calls[0][0].update.value)).toEqual({ other: ['1.2.3.4'], loc1: ['41.59.10.20'] });
  });

  it('needs the device to report a passed head turn both ways', () => {
    expect(checkLiveness(JSON.stringify({ passed: true, steps: ['LEFT', 'RIGHT'], ms: '3000' }))).toMatchObject({ passed: true, ms: 3000 });
    expect(() => checkLiveness(undefined)).toThrow(/live check/);
    expect(() => checkLiveness('{bad json')).toThrow(/live check/);
    expect(() => checkLiveness({ passed: false, steps: ['LEFT', 'RIGHT'] })).toThrow(/live check/);
  });
});
