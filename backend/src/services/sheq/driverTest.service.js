/*
 * Driver tests — a practical assessment of a driver, marked like an
 * international (DVSA-style) heavy-vehicle test: driving, reversing, parking
 * and manoeuvring, each on a fault sheet (driving / serious / dangerous faults).
 *
 * The examiner records raw observations; the server scores them (so a score
 * cannot be typed in), works out the result, grade and the date of the next
 * test, and tells the driver's TC, Compliance and the driver.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { reserveSequenceValue, maxNumericSuffix } from '../../utils/numberSequence.js';
import { notify } from '../notification.service.js';

// ── The modules ─────────────────────────────────────────────────────────────


// The test is practical only: driving, reversing, parking and manoeuvring,
// each marked on a fault sheet (driving / serious / dangerous faults).
export const MODULES = [
  {
    code: 'DRIVING', label: 'Driving', short: 'On-road driving: control, observation, speed, junctions and overtaking', kind: 'FAULTS', passMark: 0, weight: 40, maxMinor: 15,
    items: [
      { code: 'D1', label: 'Moving off safely' },
      { code: 'D2', label: 'Use of mirrors' },
      { code: 'D3', label: 'Signalling' },
      { code: 'D4', label: 'Speed for the road and conditions' },
      { code: 'D5', label: 'Following distance' },
      { code: 'D6', label: 'Gears, clutch and smooth control' },
      { code: 'D7', label: 'Junctions and roundabouts' },
      { code: 'D8', label: 'Lane discipline and road position' },
      { code: 'D9', label: 'Overtaking' },
      { code: 'D10', label: 'Awareness of pedestrians and other road users' },
    ],
  },
  {
    code: 'REVERSING', label: 'Reversing', short: 'Reversing the rig in a straight line and into a bay', kind: 'FAULTS', passMark: 0, weight: 20, maxMinor: 5,
    items: [
      { code: 'R1', label: 'All-round observation before and while reversing' },
      { code: 'R2', label: 'Use of mirrors on both sides' },
      { code: 'R3', label: 'Slow, controlled speed' },
      { code: 'R4', label: 'Accuracy: straight line / into the bay' },
      { code: 'R5', label: 'Stopping at the right point' },
      { code: 'R6', label: 'Using a guide (banksman) where needed' },
    ],
  },
  {
    code: 'PARKING', label: 'Parking', short: 'Choosing the spot, positioning the truck and securing it', kind: 'FAULTS', passMark: 0, weight: 20, maxMinor: 5,
    items: [
      { code: 'K1', label: 'Choosing a safe, legal place' },
      { code: 'K2', label: 'Positioning inside the bay / at the roadside' },
      { code: 'K3', label: 'Distance from kerb, other vehicles and obstacles' },
      { code: 'K4', label: 'Parking brake on, engine off, in gear / chocks' },
      { code: 'K5', label: 'Hazard lights / warning triangles when needed' },
      { code: 'K6', label: 'Checking before leaving the cab' },
    ],
  },
  {
    code: 'MANOEUVRING', label: 'Manoeuvring', short: 'Turning and moving the rig in tight spaces', kind: 'FAULTS', passMark: 0, weight: 20, maxMinor: 5,
    items: [
      { code: 'M1', label: 'Turning in a tight space (three-point / U-turn)' },
      { code: 'M2', label: 'Allowing for trailer cut-in (off-tracking)' },
      { code: 'M3', label: 'Clearance from obstacles, kerbs and people' },
      { code: 'M4', label: 'Observation throughout the manoeuvre' },
      { code: 'M5', label: 'Smooth clutch, steering and speed control' },
      { code: 'M6', label: 'Finishing in the right position' },
    ],
  },
];
export const MODULE_BY_CODE = Object.fromEntries(MODULES.map((m) => [m.code, m]));
const FAULT_POINTS = { minor: 2, serious: 15, dangerous: 40 };

const toInt = (v) => Math.max(0, Math.floor(Number(v) || 0));

/**
 * Score one module from the examiner's fault sheet:
 *   { faults: { D1: { minor, serious, dangerous }, … }, notes }
 * Returns the stored module: inputs, score %, passed and why.
 */
export function scoreModule(code, input = {}) {
  const m = MODULE_BY_CODE[code];
  if (!m) throw ApiError.badRequest(`Unknown test module ${code}`);
  const base = { code, label: m.label, passMark: m.passMark, weight: m.weight, notes: String(input.notes || '').slice(0, 1000) || null };
  // FAULTS — DVSA style: pass with up to the module's driving (minor) faults and no serious or dangerous fault.
  const faults = input.faults || {};
  const rows = m.items.map((it) => { const f = faults[it.code] || {}; return { code: it.code, label: it.label, minor: toInt(f.minor), serious: toInt(f.serious), dangerous: toInt(f.dangerous) }; });
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const minor = sum('minor'); const serious = sum('serious'); const dangerous = sum('dangerous');
  const score = Math.max(0, 100 - minor * FAULT_POINTS.minor - serious * FAULT_POINTS.serious - dangerous * FAULT_POINTS.dangerous);
  const passed = minor <= m.maxMinor && serious === 0 && dangerous === 0;
  return { ...base, score, passed, detail: { rows, minor, serious, dangerous, maxMinor: m.maxMinor, faulted: rows.filter((r) => r.minor + r.serious + r.dangerous > 0).map((r) => r.label) } };
}

/**
 * The whole test: weighted score, result, grade, next test due and
 * recommendations. Pure; exported for the tests.
 *   PASS         every module passed
 *   CONDITIONAL  a module other than the road test failed, overall ≥ 70, no dangerous fault
 *   FAIL         otherwise
 */
export function scoreTest(modules, at = new Date()) {
  if (!modules.length) throw ApiError.badRequest('Pick at least one test module');
  const weightSum = modules.reduce((n, m) => n + m.weight, 0) || 1;
  const overall = Math.round((modules.reduce((n, m) => n + m.score * m.weight, 0) / weightSum) * 10) / 10;
  const failed = modules.filter((m) => !m.passed);
  const serious = modules.reduce((n, m) => n + (m.detail?.serious || 0), 0);
  const dangerous = modules.reduce((n, m) => n + (m.detail?.dangerous || 0), 0);
  let result = 'PASS';
  if (failed.length) {
    result = overall >= 70 && !serious && !dangerous && !failed.some((m) => m.code === 'DRIVING') ? 'CONDITIONAL' : 'FAIL';
  }
  const grade = result === 'FAIL' ? 'F' : overall >= 90 ? 'A' : overall >= 80 ? 'B' : overall >= 70 ? 'C' : 'D';
  const months = result === 'PASS' ? 12 : result === 'CONDITIONAL' ? 3 : 1;
  const nextTestDue = new Date(at); nextTestDue.setMonth(nextTestDue.getMonth() + months);
  const recommendations = [];
  for (const m of modules) {
    const d = m.detail || {};
    if (d.serious || d.dangerous) recommendations.push(`${m.label}: supervised practice and re-test — ${d.serious} serious, ${d.dangerous} dangerous fault(s)${d.faulted?.length ? ` (${d.faulted.slice(0, 3).join(', ')})` : ''}`);
    else if (d.faulted?.length) recommendations.push(`${m.label} coaching: ${d.faulted.slice(0, 4).join(', ')}`);
  }
  return { overall, result, grade, passedModules: modules.length - failed.length, totalModules: modules.length, nextTestDue, recommendations };
}

/** The driver at the time of the test, kept on the record. */
export async function driverSnapshot(driverId) {
  const d = await prisma.driverProfile.findUnique({
    where: { id: driverId },
    select: { id: true, companyId: true, driverCode: true, operationalName: true, externalName: true, licenceName: true, licenceNumber: true, licenceClass: true, licenceExpiry: true, operationalPhone: true, externalPhone: true, profilePhotoUrl: true, category: true, assignedVehicleId: true, assignedCoordinatorId: true, deletedAt: true },
  });
  if (!d || d.deletedAt) throw ApiError.notFound('Driver not found');
  const vehicle = d.assignedVehicleId ? await prisma.vehicle.findUnique({ where: { id: d.assignedVehicleId }, select: { registrationNumber: true, assignedCoordinatorId: true } }).catch(() => null) : null;
  const tcId = vehicle?.assignedCoordinatorId || d.assignedCoordinatorId || null;
  const tc = tcId ? await prisma.employee.findUnique({ where: { id: tcId }, select: { id: true, firstName: true, lastName: true, userId: true } }).catch(() => null) : null;
  return {
    driver: d,
    snapshot: {
      name: d.operationalName || d.externalName || d.licenceName || 'Driver', driverCode: d.driverCode || null, photoUrl: d.profilePhotoUrl || null,
      licenceNumber: d.licenceNumber || null, licenceClass: d.licenceClass || null, licenceExpiry: d.licenceExpiry || null,
      phone: d.operationalPhone || d.externalPhone || null, category: d.category || null,
      truck: vehicle?.registrationNumber || null, tcName: tc ? [tc.firstName, tc.lastName].filter(Boolean).join(' ') : null,
    },
    tcId, tcUserId: tc?.userId || null,
  };
}

/** The next number for a company: DT-0001… (atomic per-company counter, so simultaneous tests never share one). */
export async function nextTestNumber(companyId) {
  const n = await reserveSequenceValue({ key: `DT:${companyId}`, seed: () => maxNumericSuffix('driverTest', 'number', 'DT-', { where: { companyId } }) });
  return `DT-${String(n).padStart(4, '0')}`;
}

const RESULT_WORD = { PASS: 'passed', CONDITIONAL: 'passed with conditions', FAIL: 'did not pass' };

/** Tell the driver's TC, Compliance and the driver. */
export async function announceTest(test, { tcUserId, driverUserId }) {
  const { complianceRecipients } = await import('../fleet/complianceIntake.service.js');
  const compliance = await complianceRecipients(test.companyId).catch(() => []);
  const s = test.driverSnapshot || {};
  const head = `${s.name || 'Driver'} ${RESULT_WORD[test.result] || ''} the driver test ${test.number}: ${test.overallScore}% (grade ${test.grade}).`;
  const next = test.nextTestDue ? ` Next test by ${new Date(test.nextTestDue).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}.` : '';
  const recs = (test.recommendations || []).length ? ` ${test.recommendations.slice(0, 2).join(' · ')}` : '';
  const severity = test.result === 'FAIL' ? 'WARNING' : 'INFO';
  const sends = new Map();
  const add = (id, link, message) => { if (id && !sends.has(id)) sends.set(id, { link, message }); };
  add(tcUserId, `/fleet/drivers/${test.driverId}/360`, head + next + recs);
  for (const u of compliance) add(u.id, `/fleet/driver-tests?test=${test.id}`, head + next + recs);
  add(driverUserId, '/fleet/driver', `Your driver test ${test.number}: ${test.overallScore}% — ${String(test.result).toLowerCase()}.${next}`);
  await Promise.all([...sends.entries()].map(([userId, m]) => notify({ userId, type: 'FLEET', severity, title: `Driver test ${test.number}: ${s.name || 'driver'} — ${test.result}`, message: m.message, link: m.link }).catch(() => null)));
  return sends.size;
}
