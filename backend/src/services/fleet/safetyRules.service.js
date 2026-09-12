import prisma from '../../config/prisma.js';

// Default violation weights used by the safety-score calculation. Each open
// violation of a type subtracts (weight) points from the score base.
export const DEFAULT_WEIGHTS = {
  OVERSPEEDING: 8,
  HARSH_BRAKING: 5,
  NIGHT_DRIVING: 6,
  EXCESSIVE_IDLING: 3,
  CONTINUOUS_DRIVING_24H: 15,
  CONTINUOUS_DRIVING_10H: 8,
  NO_GO_ZONE: 12,
  UNAUTHORIZED_PARKING: 4,
  OTHER: 3,
};

export const DEFAULT_RULES = {
  maxSpeedKph: 80,
  maxContinuousHours: 10,
  maxDailyHours: 24,
  nightStartHour: 22,
  nightEndHour: 5,
  allowedNightMinutes: 0,
  maxIdleMinutes: 15,
  geofenceRules: null,
  parkingRules: null,
  weights: DEFAULT_WEIGHTS,
  scoreBase: 100,
};

// Resolve the effective safety rules for a company: the company's own row wins,
// then the global (companyId = null) row, then the built-in defaults.
export async function getEffectiveRules(companyId) {
  const [company, global] = await Promise.all([
    companyId ? prisma.fleetSafetyRule.findFirst({ where: { companyId } }).catch(() => null) : null,
    prisma.fleetSafetyRule.findFirst({ where: { companyId: null } }).catch(() => null),
  ]);
  const base = { ...DEFAULT_RULES, ...(global || {}), ...(company || {}) };
  const weights = { ...DEFAULT_WEIGHTS, ...(global?.weights || {}), ...(company?.weights || {}) };
  return {
    ...base,
    weights,
    source: company ? 'COMPANY' : global ? 'GLOBAL' : 'DEFAULT',
    maxContinuousHours: Number(base.maxContinuousHours),
    maxDailyHours: Number(base.maxDailyHours),
  };
}

// List global + all company rules (for the config screen).
export async function listRules() {
  const rows = await prisma.fleetSafetyRule.findMany({ orderBy: [{ companyId: 'asc' }] });
  return rows;
}

// Upsert the global (companyId null) or a company rule.
export async function upsertRule(companyId, data) {
  const existing = await prisma.fleetSafetyRule.findFirst({ where: { companyId: companyId || null } });
  const payload = {
    maxSpeedKph: data.maxSpeedKph != null ? Math.max(0, Math.round(Number(data.maxSpeedKph))) : undefined,
    maxContinuousHours: data.maxContinuousHours != null ? Number(data.maxContinuousHours) : undefined,
    maxDailyHours: data.maxDailyHours != null ? Number(data.maxDailyHours) : undefined,
    nightStartHour: data.nightStartHour != null ? Number(data.nightStartHour) : undefined,
    nightEndHour: data.nightEndHour != null ? Number(data.nightEndHour) : undefined,
    allowedNightMinutes: data.allowedNightMinutes != null ? Number(data.allowedNightMinutes) : undefined,
    maxIdleMinutes: data.maxIdleMinutes != null ? Number(data.maxIdleMinutes) : undefined,
    geofenceRules: data.geofenceRules ?? undefined,
    parkingRules: data.parkingRules ?? undefined,
    weights: data.weights ?? undefined,
    scoreBase: data.scoreBase != null ? Number(data.scoreBase) : undefined,
    isActive: data.isActive ?? undefined,
  };
  if (existing) return prisma.fleetSafetyRule.update({ where: { id: existing.id }, data: payload });
  return prisma.fleetSafetyRule.create({ data: { companyId: companyId || null, ...DEFAULT_RULES, ...payload } });
}

export default { getEffectiveRules, listRules, upsertRule, DEFAULT_WEIGHTS, DEFAULT_RULES };
