import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { DEFAULT_SETTINGS } from './constants.js';

const NUMERIC = ['tolerancePercent', 'minExcessLitres', 'idleAllowanceLitresPerDay', 'priceChangeAlertPercent'];
const INTS = ['loadedNoFuelAmberHours', 'loadedNoFuelRedHours', 'noUpdateHours', 'creditAlertPercent'];
const BOOLS = ['requireEndTankReading', 'autoDetectOnClose'];

/** A company's fuel settings as plain numbers, defaults where nothing is saved. */
export function normaliseSettings(row) {
  const out = { ...DEFAULT_SETTINGS };
  if (!row) return out;
  for (const k of NUMERIC) if (row[k] != null) out[k] = Number(row[k]);
  for (const k of INTS) if (row[k] != null) out[k] = Number(row[k]);
  for (const k of BOOLS) if (row[k] != null) out[k] = !!row[k];
  out.approvalThresholdAmount = row.approvalThresholdAmount == null ? null : Number(row.approvalThresholdAmount);
  if (row.defaultCurrency) out.defaultCurrency = row.defaultCurrency;
  return out;
}

/*
 * Payroll recovery settings live in the generic Setting table (key per
 * company), so they needed no new column on FuelModuleSetting.
 */
const recoveryKey = (companyId, k) => `company.${companyId}.fuel.${k}`;
// The monthly fuel budget (Fuel Dashboard) is kept the same way.
const RECOVERY_KEYS = ['autoRecoverInPayroll', 'recoveryInstalments', 'monthlyFuelBudget', 'fuelBudgetCurrency'];

async function readRecoverySettings(companyId) {
  const rows = await prisma.setting.findMany({ where: { key: { in: RECOVERY_KEYS.map((k) => recoveryKey(companyId, k)) } }, select: { key: true, value: true } }).catch(() => []);
  const v = new Map(rows.map((r) => [r.key, r.value]));
  const auto = v.get(recoveryKey(companyId, 'autoRecoverInPayroll'));
  const inst = Number(v.get(recoveryKey(companyId, 'recoveryInstalments')));
  const budget = Number(v.get(recoveryKey(companyId, 'monthlyFuelBudget')));
  return { monthlyFuelBudget: budget > 0 ? budget : null, fuelBudgetCurrency: v.get(recoveryKey(companyId, 'fuelBudgetCurrency')) || null, autoRecoverInPayroll: auto == null ? DEFAULT_SETTINGS.autoRecoverInPayroll : auto !== 'false', recoveryInstalments: Number.isInteger(inst) && inst >= 1 ? inst : DEFAULT_SETTINGS.recoveryInstalments };
}

export async function getFuelOperationalSettings(companyId) {
  const row = await prisma.fuelModuleSetting.findUnique({ where: { companyId } }).catch(() => null);
  return normaliseSettings(row);
}

export async function getFuelSettings(companyId) {
  const [settings, recovery] = await Promise.all([
    getFuelOperationalSettings(companyId),
    readRecoverySettings(companyId),
  ]);
  return { ...settings, ...recovery };
}

/** Validate and save. Unknown keys are ignored. */
export async function saveFuelSettings(companyId, body, userId) {
  const data = {};
  for (const k of NUMERIC) {
    if (body[k] === undefined) continue;
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < 0) throw ApiError.badRequest(`${k} must be zero or more`);
    data[k] = n;
  }
  for (const k of INTS) {
    if (body[k] === undefined) continue;
    const n = Number(body[k]);
    if (!Number.isInteger(n) || n < 0) throw ApiError.badRequest(`${k} must be a whole number`);
    data[k] = n;
  }
  for (const k of BOOLS) if (body[k] !== undefined) data[k] = !!body[k];
  if (body.approvalThresholdAmount !== undefined) {
    const v = body.approvalThresholdAmount;
    data.approvalThresholdAmount = v === null || v === '' ? null : Number(v);
    if (data.approvalThresholdAmount != null && !(data.approvalThresholdAmount > 0)) throw ApiError.badRequest('The approval amount must be above zero, or empty for none');
  }
  if (body.defaultCurrency) data.defaultCurrency = String(body.defaultCurrency).toUpperCase().slice(0, 3);
  if (data.tolerancePercent != null && data.tolerancePercent > 50) throw ApiError.badRequest('Tolerance above 50% would hide real losses');
  if (data.creditAlertPercent != null && data.creditAlertPercent > 100) throw ApiError.badRequest('The credit alert is a percentage of the limit (0–100)');
  if (data.loadedNoFuelAmberHours != null || data.loadedNoFuelRedHours != null) {
    const cur = await getFuelOperationalSettings(companyId);
    const amber = data.loadedNoFuelAmberHours ?? cur.loadedNoFuelAmberHours;
    const red = data.loadedNoFuelRedHours ?? cur.loadedNoFuelRedHours;
    if (red < amber) throw ApiError.badRequest('The red alert must come at or after the amber alert');
  }
  const recovery = [];
  if (body.autoRecoverInPayroll !== undefined) recovery.push(['autoRecoverInPayroll', String(!!body.autoRecoverInPayroll)]);
  if (body.recoveryInstalments !== undefined) {
    const n = Number(body.recoveryInstalments);
    if (!(Number.isInteger(n) && n >= 1 && n <= 36)) throw ApiError.badRequest('Recovery instalments must be 1 to 36 months');
    recovery.push(['recoveryInstalments', String(n)]);
  }
  if (body.monthlyFuelBudget !== undefined) {
    const raw = body.monthlyFuelBudget;
    const n = raw === null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(n) || n < 0) throw ApiError.badRequest('The monthly fuel budget must be zero or more, or empty for none');
    recovery.push(['monthlyFuelBudget', String(n)]);
  }
  if (body.fuelBudgetCurrency) recovery.push(['fuelBudgetCurrency', String(body.fuelBudgetCurrency).toUpperCase().slice(0, 3)]);
  for (const [k, value] of recovery) {
    const key = recoveryKey(companyId, k);
    // eslint-disable-next-line no-await-in-loop
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
  const row = await prisma.fuelModuleSetting.upsert({
    where: { companyId },
    create: { companyId, ...data, updatedById: userId },
    update: { ...data, updatedById: userId },
  });
  return { ...normaliseSettings(row), ...await readRecoverySettings(companyId) };
}
