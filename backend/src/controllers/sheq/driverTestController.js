/*
 * Driver tests.
 *   SHEQ (conducts):   GET  /sheq/driver-tests            list + figures
 *                      GET  /sheq/driver-tests/template   the modules and a theory paper
 *                      GET  /sheq/driver-tests/drivers    drivers to test (details collected)
 *                      POST /sheq/driver-tests            score and save one test
 *   Fleet (reads):     GET  /fleet/driver-tests           TC: their drivers · Compliance / TM / OM: all · driver: own
 *                      GET  /fleet/driver-tests/:id       one result (the certificate)
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { driverDocAccess } from '../../services/fleet/driverDocuments.service.js';
import {
  MODULES, MODULE_BY_CODE, announceTest, driverSnapshot, nextTestNumber, scoreModule, scoreTest,
} from '../../services/sheq/driverTest.service.js';

const shape = (t) => (t ? { ...t, overallScore: Number(t.overallScore) } : t);

/** Figures for a list of tests: count, pass rate, average, failed, due for a re-test. */
export function testFigures(rows, now = new Date()) {
  const latest = new Map();
  for (const t of rows) if (!latest.has(t.driverId) || new Date(t.testDate) > new Date(latest.get(t.driverId).testDate)) latest.set(t.driverId, t);
  const month = rows.filter((t) => { const d = new Date(t.testDate); return d.getUTCFullYear() === now.getUTCFullYear() && d.getUTCMonth() === now.getUTCMonth(); });
  const passed = rows.filter((t) => t.result !== 'FAIL').length;
  return {
    tests: rows.length,
    drivers: latest.size,
    thisMonth: month.length,
    passRate: rows.length ? Math.round((passed / rows.length) * 100) : null,
    average: rows.length ? Math.round((rows.reduce((n, t) => n + Number(t.overallScore), 0) / rows.length) * 10) / 10 : null,
    failed: [...latest.values()].filter((t) => t.result === 'FAIL').length,
    dueRetest: [...latest.values()].filter((t) => t.nextTestDue && new Date(t.nextTestDue) <= new Date(now.getTime() + 30 * 86400000)).length,
  };
}

async function companyOf(req) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  return scope;
}

export const listTests = asyncHandler(async (req, res) => {
  const scope = await companyOf(req);
  const where = { ...scope };
  if (req.query.driverId) where.driverId = String(req.query.driverId);
  if (req.query.result) where.result = String(req.query.result).toUpperCase();
  const rows = await prisma.driverTest.findMany({ where, orderBy: { testDate: 'desc' }, take: 1000 });
  res.json({ success: true, data: { rows: rows.map(shape), figures: testFigures(rows) } });
});

export const template = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { modules: MODULES.map(({ code, label, short, kind, passMark, weight, items, maxMinor }) => ({ code, label, short, kind, passMark, weight, items: items || null, maxMinor: maxMinor ?? null })) } });
});

export const testableDrivers = asyncHandler(async (req, res) => {
  const scope = await companyOf(req);
  const drivers = await prisma.driverProfile.findMany({
    where: { ...scope, deletedAt: null, isActive: true },
    select: { id: true, driverCode: true, operationalName: true, externalName: true, licenceName: true, licenceNumber: true, licenceClass: true, licenceExpiry: true, operationalPhone: true, externalPhone: true, profilePhotoUrl: true, category: true, assignedVehicleId: true },
    orderBy: [{ operationalName: 'asc' }, { externalName: 'asc' }],
  });
  const vehicleIds = [...new Set(drivers.map((d) => d.assignedVehicleId).filter(Boolean))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const last = await prisma.driverTest.findMany({ where: { driverId: { in: drivers.map((d) => d.id) } }, orderBy: { testDate: 'desc' }, select: { driverId: true, overallScore: true, result: true, testDate: true, nextTestDue: true } });
  const lastOf = new Map();
  for (const t of last) if (!lastOf.has(t.driverId)) lastOf.set(t.driverId, { ...t, overallScore: Number(t.overallScore) });
  res.json({
    success: true,
    data: drivers.map((d) => ({
      id: d.id, name: d.operationalName || d.externalName || d.licenceName || 'Driver', driverCode: d.driverCode, licenceNumber: d.licenceNumber, licenceClass: d.licenceClass, licenceExpiry: d.licenceExpiry,
      phone: d.operationalPhone || d.externalPhone || null, photoUrl: d.profilePhotoUrl || null, category: d.category, truck: reg.get(d.assignedVehicleId) || null, lastTest: lastOf.get(d.id) || null,
    })),
  });
});

export const createTest = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.driverId) throw ApiError.badRequest('Pick the driver');
  const { driver, snapshot, tcUserId } = await driverSnapshot(String(b.driverId));
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('You do not have access to this driver\'s company');
  const inputs = b.modules && typeof b.modules === 'object' ? b.modules : {};
  const codes = Object.keys(inputs).filter((c) => MODULE_BY_CODE[c]);
  if (!codes.length) throw ApiError.badRequest('Pick at least one test module');
  // In the order of the test, scored here from the examiner's marks.
  const modules = MODULES.filter((m) => codes.includes(m.code)).map((m) => scoreModule(m.code, inputs[m.code]));
  const testDate = b.testDate ? new Date(b.testDate) : new Date();
  if (Number.isNaN(testDate.getTime())) throw ApiError.badRequest('The test date is not a date');
  if (testDate.getTime() > Date.now() + 10 * 60 * 1000) throw ApiError.badRequest('The test date cannot be in the future');
  const summary = scoreTest(modules, testDate);
  const examinerName = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email || null;
  let test;
  for (let attempt = 0; attempt < 5 && !test; attempt++) {
    try {
      test = await prisma.driverTest.create({
        data: {
          companyId: driver.companyId, number: await nextTestNumber(driver.companyId), driverId: driver.id,
          examinerId: req.user.id, examinerName, testDate,
          location: String(b.location || '').trim().slice(0, 120) || null, vehicleReg: String(b.vehicleReg || '').trim().slice(0, 30) || null,
          driverSnapshot: snapshot, modules, overallScore: summary.overall, result: summary.result, grade: summary.grade,
          recommendations: summary.recommendations, nextTestDue: summary.nextTestDue, remarks: String(b.remarks || '').trim().slice(0, 2000) || null,
        },
      });
    } catch (e) { if (e?.code !== 'P2002') throw e; }
  }
  if (!test) throw ApiError.conflict('Could not number the test; try again');
  const driverUser = await prisma.driverProfile.findUnique({ where: { id: driver.id }, select: { employee: { select: { userId: true } } } }).catch(() => null);
  const told = await announceTest(test, { tcUserId, driverUserId: driverUser?.employee?.userId || null }).catch(() => 0);
  await logActivity({ userId: req.user.id, action: 'DRIVER_TEST', entity: 'DriverTest', entityId: test.id, metadata: { number: test.number, driverId: driver.id, result: test.result, score: summary.overall }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...shape(test), notified: told } });
});

// ── Fleet side: who sees which results ──────────────────────────────────────

const ALL_ROLES = new Set(['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'GENERAL_MANAGER', 'GCEO']);

/** May this person see this driver's results? Compliance, SHEQ and managers: all; a TC: their drivers; a driver: their own. */
async function seesDriver(user, driver) {
  if (ALL_ROLES.has(user.role)) return true;
  const access = await driverDocAccess(user, driver).catch(() => null);
  return Boolean(access?.view);
}

export const fleetTests = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.driverId) where.driverId = String(req.query.driverId);
  const rows = await prisma.driverTest.findMany({ where, orderBy: { testDate: 'desc' }, take: 1000 });
  let visible = rows;
  if (!ALL_ROLES.has(req.user.role)) {
    const ids = [...new Set(rows.map((r) => r.driverId))];
    const drivers = ids.length ? await prisma.driverProfile.findMany({ where: { id: { in: ids } } }) : [];
    const ok = new Set();
    for (const d of drivers) if (await seesDriver(req.user, d)) ok.add(d.id);
    visible = rows.filter((r) => ok.has(r.driverId));
  }
  res.json({ success: true, data: { rows: visible.map(shape), figures: testFigures(visible) } });
});

export const fleetTest = asyncHandler(async (req, res) => {
  const t = await prisma.driverTest.findUnique({ where: { id: req.params.id } });
  if (!t) throw ApiError.notFound('Test not found');
  if (!(await canAccessFleetCompany(req.user, t.companyId))) throw ApiError.forbidden('No access to this company');
  const driver = await prisma.driverProfile.findUnique({ where: { id: t.driverId } });
  if (!ALL_ROLES.has(req.user.role) && !(driver && await seesDriver(req.user, driver))) throw ApiError.forbidden('You can see the test results of your own drivers only');
  res.json({ success: true, data: shape(t) });
});
