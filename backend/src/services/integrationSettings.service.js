import prisma from '../config/prisma.js';

/**
 * Switches for optional outbound integrations.
 *
 * These are global (one value per install), not company-scoped, because an
 * integration is a property of the deployment — the HR/Payroll system either
 * exists on the network or it does not.
 *
 * The HR/Payroll link defaults to OFF. An install that has never been
 * configured must not start calling an HR system it has no credentials for, so
 * a Super Admin has to turn it on deliberately.
 */

export const HR_PAYROLL_ENABLED_KEY = 'integration.hrPayroll.enabled';

const CACHE_TTL_MS = 15_000;
let cached = null; // { at, value }

/** Env configuration is separate from the switch: both must be present to run. */
export function hrPayrollConfigured() {
  return Boolean(process.env.FLEET_HR_API_URL && process.env.FLEET_HR_SERVICE_KEY);
}

export function invalidateIntegrationCache() {
  cached = null;
}

/** Is the HR/Payroll link switched on? Defaults to false when never set. */
export async function isHrPayrollEnabled() {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  let value = false;
  try {
    const row = await prisma.setting.findUnique({ where: { key: HR_PAYROLL_ENABLED_KEY }, select: { value: true } });
    value = String(row?.value ?? 'false').toLowerCase() === 'true';
  } catch {
    // A database hiccup must not silently enable outbound calls.
    value = false;
  }
  cached = { at: Date.now(), value };
  return value;
}

export async function setHrPayrollEnabled(enabled) {
  const value = enabled ? 'true' : 'false';
  await prisma.setting.upsert({
    where: { key: HR_PAYROLL_ENABLED_KEY },
    update: { value },
    create: { key: HR_PAYROLL_ENABLED_KEY, value },
  });
  invalidateIntegrationCache();
  return enabled;
}

/** What the Settings screen shows: the switch, and whether the env is ready. */
export async function getIntegrationSettings() {
  const enabled = await isHrPayrollEnabled();
  return {
    hrPayroll: {
      enabled,
      configured: hrPayrollConfigured(),
      // Spelled out for the UI so it can explain an "on but inert" state.
      ready: enabled && hrPayrollConfigured(),
    },
  };
}

export default { HR_PAYROLL_ENABLED_KEY, isHrPayrollEnabled, setHrPayrollEnabled, getIntegrationSettings, hrPayrollConfigured, invalidateIntegrationCache };
