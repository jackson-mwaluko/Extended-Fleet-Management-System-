/**
 * Thin HTTP client for the external Django HR/Payroll system.
 *
 * Every request is authenticated with a shared service key
 * (FLEET_HR_SERVICE_KEY env var) and scoped to one employee by their
 * HR employee code (hrEmployeeCode on DriverProfile).
 *
 * Base URL is set via FLEET_HR_API_URL (e.g. http://localhost:8000/api).
 */

import { isHrPayrollEnabled } from './integrationSettings.service.js';

const HR_API_URL = (process.env.FLEET_HR_API_URL || '').replace(/\/$/, '');
const HR_SERVICE_KEY = process.env.FLEET_HR_SERVICE_KEY || '';

/** Thrown when a Super Admin has the HR/Payroll link switched off. */
export class HrIntegrationDisabledError extends Error {
  constructor() {
    super('The HR/Payroll integration is turned off. A Super Admin can enable it under Settings.');
    this.name = 'HrIntegrationDisabledError';
    this.code = 'HR_INTEGRATION_DISABLED';
    this.status = 503;
  }
}

function hrHeaders() {
  return {
    'Content-Type': 'application/json',
    'X-Fleet-Service-Key': HR_SERVICE_KEY,
  };
}

async function hrFetch(path, options = {}) {
  // One gate for every call in this client: reads, submissions and background
  // pushes all go through here, so the switch cannot be bypassed by adding a
  // new function below.
  if (!(await isHrPayrollEnabled())) throw new HrIntegrationDisabledError();
  if (!HR_API_URL) throw new Error('FLEET_HR_API_URL is not configured.');
  if (!HR_SERVICE_KEY) throw new Error('FLEET_HR_SERVICE_KEY is not configured.');

  const url = `${HR_API_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: { ...hrHeaders(), ...(options.headers || {}) },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    let detail = `HR API error ${res.status}`;
    try {
      const body = await res.json();
      detail = body?.detail || body?.message || JSON.stringify(body) || detail;
    } catch { /* ignore */ }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return res;
}

/** GET /fleet-integration/summary/?employee_code=<code> */
export async function getHrPayrollSummary(employeeCode) {
  const res = await hrFetch(
    `/fleet-integration/summary/?employee_code=${encodeURIComponent(employeeCode)}`,
  );
  if (!res) return null;
  return res.json();
}

/** POST /fleet-integration/leave-requests/?employee_code=<code> */
export async function submitHrLeaveRequest(employeeCode, payload) {
  const res = await hrFetch(
    `/fleet-integration/leave-requests/?employee_code=${encodeURIComponent(employeeCode)}`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
  if (!res) return null;
  return res.json();
}

/** POST /fleet-integration/advances/?employee_code=<code> */
export async function submitHrAdvance(employeeCode, payload) {
  const res = await hrFetch(
    `/fleet-integration/advances/?employee_code=${encodeURIComponent(employeeCode)}`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
  if (!res) return null;
  return res.json();
}

/** GET /fleet-integration/payslips/<id>/download/?employee_code=<code>
 *  Returns a Node.js Response (fetch API) so the caller can pipe the body. */
export async function downloadHrPayslip(employeeCode, payslipId) {
  return hrFetch(
    `/fleet-integration/payslips/${payslipId}/download/?employee_code=${encodeURIComponent(employeeCode)}`,
  );
}

/**
 * POST /fleet-integration/truck-assignment/
 * Notify Django HR that a driver's truck assignment changed.
 * Fire-and-forget — caller should not await if non-critical.
 */
export async function pushTruckAssignment(employeeCode, payload) {
  const res = await hrFetch('/fleet-integration/truck-assignment/', {
    method: 'POST',
    body: JSON.stringify({ employee_code: employeeCode, ...payload }),
  });
  if (!res) return null;
  return res.json();
}

/**
 * POST /api/hr-webhook/notify (fleet's own webhook receiver, using service key)
 * Send any event from Fleet back to itself is wrong — this posts to Django's
 * generic fleet webhook endpoint instead to trigger a profile sync on HR side.
 *
 * Used when a driver updates their profile in Fleet so HR stays in sync.
 */
export async function notifyHrDriverProfileUpdated(employeeCode, payload) {
  // We POST to the fleet-integration endpoint, not the webhook, so Django can
  // apply the update directly without routing through the fleet webhook receiver.
  const res = await hrFetch('/fleet-integration/driver-profile/', {
    method: 'POST',
    body: JSON.stringify({ employee_code: employeeCode, ...payload }),
  });
  if (!res) return null;
  return res.json();
}

/**
 * POST /fleet-integration/enrollment-queue/notify/
 * Push an external (unlinked) Fleet driver to the HR enrollment queue.
 * HR sees them as a "recommended for enrollment" and can enroll or dismiss.
 * Fire-and-forget — caller should not await if non-critical.
 */
export async function notifyHrExternalDriver(payload) {
  const res = await hrFetch('/fleet-integration/enrollment-queue/notify/', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res) return null;
  return res.json();
}

/**
 * POST /fleet-integration/push-work-days/
 * Push payable work-day segments for a driver for a given period (YYYY-MM).
 * Django creates DriverTrip records used in payroll calculation.
 */
export async function pushWorkDays(employeeCode, { period, total_days, segments }) {
  const res = await hrFetch('/fleet-integration/push-work-days/', {
    method: 'POST',
    body: JSON.stringify({ employee_code: employeeCode, period, total_days, segments }),
  });
  if (!res) return null;
  return res.json();
}
