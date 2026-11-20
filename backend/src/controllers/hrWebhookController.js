/**
 * Receives status-change webhooks from the Django HR/Payroll system and
 * converts them into in-app + push notifications for the driver.
 *
 * Route: POST /api/hr-webhook/notify
 * Auth:  X-Fleet-Service-Key header (same shared secret as the read endpoints)
 */
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { isHrPayrollEnabled } from '../services/integrationSettings.service.js';
import { notify } from '../services/notification.service.js';
import logger from '../config/logger.js';
import { pushDriverPayableDays, pushAllDriversForPeriod } from '../services/driverPayrollSync.service.js';

const SERVICE_KEY = process.env.FLEET_HR_SERVICE_KEY || '';

function authWebhook(req) {
  const key = req.headers['x-fleet-service-key'] || '';
  if (!SERVICE_KEY || key !== SERVICE_KEY) throw ApiError.forbidden('Invalid webhook key');
}

/** Resolve the fleet userId from an HR employee code. */
async function userIdForHrCode(hrEmployeeCode) {
  const profile = await prisma.driverProfile.findFirst({
    where: { hrEmployeeCode, isActive: true, deletedAt: null },
    include: { employee: { select: { userId: true } } },
  });
  return profile?.employee?.userId || null;
}

const LEAVE_MESSAGES = {
  gcfo_pending: { title: 'Leave request forwarded', body: 'Your leave request has been approved by HR and forwarded to GCFO / GM for review.' },
  gceo_pending: { title: 'Leave request at final approval', body: 'Your leave request is now pending final GCEO approval.' },
  approved:     { title: 'Leave approved ✓', body: 'Your leave request has been fully approved.' },
  approved_on_behalf: { title: 'Leave approved ✓', body: 'Your leave request has been fully approved.' },
  rejected:     { title: 'Leave request rejected', body: 'Your leave request was not approved. Check your Fleet app for details.' },
  cancelled:    { title: 'Leave request cancelled', body: 'Your leave request has been cancelled.' },
};

const ADVANCE_MESSAGES = {
  gcfo_pending:      { title: 'Request forwarded to GCFO', body: 'HR has verified your request and forwarded it to GCFO / GM.' },
  gceo_pending:      { title: 'Request at final approval', body: 'Your request is now pending final GCEO approval.' },
  treasury_pending:  { title: 'Request approved — processing payment', body: 'Your advance/loan request is approved and being processed by Treasury.' },
  active_repayment:  { title: 'Advance/loan disbursed ✓', body: 'Your advance or loan has been paid out. Recovery starts next payroll.' },
  rejected:          { title: 'Request rejected', body: 'Your advance/loan request was not approved. Check your Fleet app for details.' },
  cancelled:         { title: 'Request cancelled', body: 'Your advance/loan request has been cancelled.' },
};

/**
 * HR created a new driver employee — try to auto-link their DriverProfile.
 * Matches by name (first+last) among unlinked drivers in the same company.
 * Idempotent: if already linked, skips.
 */
/** Build DriverProfile field updates from HR personal detail payload. */
function hrProfileFields(body) {
  const fields = {};
  if (body.licence_number !== undefined) fields.licenceNumber = body.licence_number || null;
  if (body.licence_expiry !== undefined) fields.licenceExpiry = body.licence_expiry ? new Date(body.licence_expiry) : null;
  if (body.passport_number !== undefined) fields.passportNumber = body.passport_number || null;
  if (body.passport_expiry !== undefined) fields.passportExpiry = body.passport_expiry ? new Date(body.passport_expiry) : null;
  if (body.phone !== undefined) fields.operationalPhone = body.phone || null;
  return fields;
}

/** Build User field updates from HR payload. */
function hrUserFields(body) {
  const fields = {};
  if (body.first_name) fields.firstName = body.first_name;
  if (body.last_name) fields.lastName = body.last_name;
  if (body.email) fields.email = body.email;
  if (body.phone) fields.phone = body.phone;
  return fields;
}

async function handleDriverCreated(req, res, body) {
  const { employee_code, first_name, last_name, email } = body;
  if (!employee_code) return res.json({ success: true, skipped: 'missing employee_code' });

  // If already linked — update the profile with the latest HR details instead of skipping
  const existing = await prisma.driverProfile.findFirst({
    where: { hrEmployeeCode: employee_code, deletedAt: null },
    include: { employee: { select: { userId: true } } },
  });
  if (existing) {
    const profileUpdate = hrProfileFields(body);
    const userUpdate = hrUserFields(body);
    await prisma.$transaction([
      ...(Object.keys(profileUpdate).length ? [prisma.driverProfile.update({ where: { id: existing.id }, data: profileUpdate })] : []),
      ...(existing.employee?.userId && Object.keys(userUpdate).length
        ? [prisma.user.update({ where: { id: existing.employee.userId }, data: userUpdate })]
        : []),
    ]);
    logger.info({ employee_code, driverProfileId: existing.id }, 'HR driver.created: updated existing profile');
    return res.json({ success: true, action: 'updated', driverProfileId: existing.id });
  }

  // Try to match by email first (most reliable), then by full name
  let matched = null;

  if (email) {
    const userByEmail = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      include: { employee: { include: { driverProfile: { where: { deletedAt: null, hrEmployeeCode: null } } } } },
    });
    if (userByEmail?.employee?.driverProfile) {
      matched = { profile: userByEmail.employee.driverProfile, userId: userByEmail.id };
    }
  }

  if (!matched && first_name && last_name) {
    const candidates = await prisma.driverProfile.findMany({
      where: { deletedAt: null, isActive: true, hrEmployeeCode: null },
      include: { employee: { include: { user: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    const normalise = (s) => (s || '').toLowerCase().trim();
    const exact = candidates.filter((p) => {
      const u = p.employee?.user;
      return u && normalise(u.firstName) === normalise(first_name) && normalise(u.lastName) === normalise(last_name);
    });
    if (exact.length === 1) matched = { profile: exact[0], userId: exact[0].employee?.user?.id };
  }

  if (!matched) {
    // No existing Fleet driver — auto-create one (no truck, no login) so TC/TM/OM can assign truck from Fleet
    return handleDriverAutoCreate(res, body);
  }

  // Link + populate profile with HR details
  const profileData = { hrEmployeeCode: employee_code, ...hrProfileFields(body) };
  const userData = hrUserFields(body);

  await prisma.$transaction([
    prisma.driverProfile.update({ where: { id: matched.profile.id }, data: profileData }),
    ...(matched.userId && Object.keys(userData).length
      ? [prisma.user.update({ where: { id: matched.userId }, data: userData })]
      : []),
  ]);

  logger.info({ employee_code, driverProfileId: matched.profile.id }, 'HR driver.created: linked and populated profile');
  return res.json({ success: true, action: 'linked', driverProfileId: matched.profile.id });
}

/**
 * HR created a driver with no match in Fleet — auto-create User + Employee + DriverProfile.
 * No truck assigned; password is locked (TC must use "Create logins" in Fleet to send invite).
 */
async function handleDriverAutoCreate(res, body) {
  const { employee_code, first_name, last_name, email, phone, job_title, company_name } = body;

  if (!employee_code || !first_name || !last_name) {
    return res.json({ success: true, action: 'skipped_auto_create', detail: 'Missing employee_code, first_name or last_name' });
  }

  // Resolve the Fleet company by name (case-insensitive)
  let company = null;
  if (company_name) {
    company = await prisma.company.findFirst({
      where: { name: { equals: company_name, mode: 'insensitive' }, isActive: true },
      select: { id: true },
    });
  }
  if (!company) {
    logger.warn({ employee_code, company_name }, 'HR driver.created auto-create: no matching Fleet company — skipped');
    return res.json({ success: true, action: 'skipped_auto_create', detail: `No active Fleet company matched "${company_name || '(none sent)'}"` });
  }

  // Check if employee_code already used as employeeNo to stay idempotent
  const existing = await prisma.employee.findUnique({ where: { employeeNo: `HR-${employee_code}` } });
  if (existing) {
    logger.info({ employee_code }, 'HR driver.created auto-create: already exists, skipping');
    return res.json({ success: true, action: 'already_exists' });
  }

  // Locked password — TC must send invite to unlock; not derivable from known input
  const lockedHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);

  const userEmail = email || `driver-${employee_code}@fleet.internal`;

  const [user, employee] = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email: userEmail,
        firstName: first_name,
        lastName: last_name,
        phone: phone || null,
        jobTitle: job_title || 'Driver',
        passwordHash: lockedHash,
        role: 'EMPLOYEE',
        mustChangePassword: true,
      },
    });
    const emp = await tx.employee.create({
      data: {
        employeeNo: `HR-${employee_code}`,
        firstName: first_name,
        lastName: last_name,
        companyEmail: userEmail,
        personalPhone: phone || null,
        companyId: company.id,
        userId: u.id,
      },
    });
    await tx.driverProfile.create({
      data: {
        companyId: company.id,
        employeeId: emp.id,
        hrEmployeeCode: employee_code,
        operationalName: `${first_name} ${last_name}`.trim(),
        operationalPhone: phone || null,
        licenceNumber: body.licence_number || null,
        licenceExpiry: body.licence_expiry ? new Date(body.licence_expiry) : null,
        passportNumber: body.passport_number || null,
        passportExpiry: body.passport_expiry ? new Date(body.passport_expiry) : null,
        nationality: body.nationality || null,
        isActive: true,
      },
    });
    return [u, emp];
  });

  logger.info({ employee_code, userId: user.id, employeeId: employee.id, company: company.id }, 'HR driver.created: auto-created Fleet driver (no truck, no login)');
  return res.json({ success: true, action: 'auto_created', userId: user.id, employeeId: employee.id, detail: 'Driver created in Fleet with no truck and no login. TC can assign truck and create login.' });
}

/**
 * HR enrolled an external Fleet driver as an employee.
 * Links the DriverProfile (by fleet_driver_id) to the new hrEmployeeCode,
 * and populates name/email from the HR record.
 */
async function handleDriverEnrolled(res, body) {
  const { fleet_driver_id, employee_code, first_name, last_name, email, job_title } = body;
  if (!fleet_driver_id || !employee_code) {
    return res.json({ success: true, skipped: 'missing fleet_driver_id or employee_code' });
  }

  const profile = await prisma.driverProfile.findUnique({
    where: { id: fleet_driver_id },
    include: { employee: { select: { userId: true } } },
  });

  if (!profile) {
    logger.info({ fleet_driver_id, employee_code }, 'driver.enrolled: no DriverProfile found for fleet_driver_id — skipped');
    return res.json({ success: true, skipped: 'no DriverProfile found for fleet_driver_id' });
  }

  const profileData = { hrEmployeeCode: employee_code, ...hrProfileFields(body) };
  const userData = hrUserFields(body);

  await prisma.$transaction([
    prisma.driverProfile.update({ where: { id: profile.id }, data: profileData }),
    ...(profile.employee?.userId && Object.keys(userData).length
      ? [prisma.user.update({ where: { id: profile.employee.userId }, data: userData })]
      : []),
  ]);

  logger.info({ fleet_driver_id, employee_code, driverProfileId: profile.id }, 'driver.enrolled: linked DriverProfile to HR employee');
  return res.json({ success: true, action: 'linked', driverProfileId: profile.id, hrEmployeeCode: employee_code });
}

/**
 * HR updated a driver's personal details — sync to Fleet DriverProfile + User.
 * Uses hrEmployeeCode to find the linked profile.
 */
async function handleDriverProfileUpdated(res, body) {
  const { employee_code } = body;
  if (!employee_code) return res.json({ success: true, skipped: 'missing employee_code' });

  const profile = await prisma.driverProfile.findFirst({
    where: { hrEmployeeCode: employee_code, deletedAt: null },
    include: { employee: { select: { userId: true } } },
  });

  if (!profile) {
    logger.info({ employee_code }, 'HR driver.profile_updated: no linked fleet driver — skipped');
    return res.json({ success: true, skipped: 'no linked fleet driver' });
  }

  const profileData = hrProfileFields(body);
  const userData = hrUserFields(body);

  await prisma.$transaction([
    ...(Object.keys(profileData).length ? [prisma.driverProfile.update({ where: { id: profile.id }, data: profileData })] : []),
    ...(profile.employee?.userId && Object.keys(userData).length
      ? [prisma.user.update({ where: { id: profile.employee.userId }, data: userData })]
      : []),
  ]);

  logger.info({ employee_code, driverProfileId: profile.id }, 'HR driver.profile_updated: synced to Fleet');
  return res.json({ success: true, action: 'synced', driverProfileId: profile.id });
}

/**
 * HR requests that fleet push payable days for a driver for a given period.
 * Body: { employee_code, period } — period = 'YYYY-MM'
 */
async function handlePayrollPushDays(req, res, body) {
  const { employee_code, period } = body;
  if (!employee_code || !period) {
    return res.json({ success: true, skipped: 'missing employee_code or period' });
  }

  const profile = await prisma.driverProfile.findFirst({
    where: { hrEmployeeCode: employee_code, deletedAt: null },
    select: { id: true },
  });

  if (!profile) {
    return res.json({ success: true, skipped: 'no fleet driver linked to this employee_code' });
  }

  try {
    const result = await pushDriverPayableDays(profile.id, period);
    return res.json({ success: true, ...result });
  } catch (err) {
    logger.error({ employee_code, period, err: err.message }, 'handlePayrollPushDays failed');
    return res.status(500).json({ success: false, error: err.message });
  }
}

/**
 * POST /api/hr-webhook/sync-assignments
 * Called by Django HR with the service key to trigger a truck+trailer push
 * for all drivers already linked (hrEmployeeCode set) in a given company.
 * Auth: X-Fleet-Service-Key header (no JWT required).
 */
export const syncAssignmentsToHr = asyncHandler(async (req, res) => {
  if (!(await isHrPayrollEnabled())) throw new ApiError(503, 'The HR/Payroll integration is turned off in Fleet.');
  authWebhook(req);
  const { company_name } = req.body;
  const where = { deletedAt: null, isActive: true };
  if (company_name) {
    const company = await prisma.company.findFirst({ where: { name: { contains: company_name, mode: 'insensitive' } }, select: { id: true } });
    if (!company) throw ApiError.badRequest(`No Fleet company matches "${company_name}"`);
    where.companyId = company.id;
  }

  const drivers = await prisma.driverProfile.findMany({
    where,
    select: {
      id: true, hrEmployeeCode: true, assignedVehicleId: true, assignedCoordinatorId: true,
      externalName: true, operationalName: true, licenceName: true, licenceNumber: true,
      externalPhone: true, operationalPhone: true, opStatus: true,
    },
  });

  const { pushTruckAssignment } = await import('../services/hrClient.js');
  // One payload builder for every HR push. It carries the truck, trailer, TC,
  // the driver's live status and the full suspend/reinstate timeline, so a single
  // "Sync from Fleet" rebuilds the whole picture in HR.
  const { currentHrAssignmentPayloads } = await import('./fleet/registryController.js');
  const payloadByDriverId = await currentHrAssignmentPayloads(drivers, company_name || '');
  let updated = 0;
  let linked = 0;
  let tc_updated = 0;
  let skipped = 0;
  const errors = [];

  const companyName = company_name || '';
  for (const driver of drivers) {
    try {
      const payload = payloadByDriverId.get(driver.id);
      const name = payload?.employee_name || '';
      if (/^(tba|shunting|unknown|unknown driver|n\/?a|none)$/i.test(name.trim())) { skipped++; continue; }

      // Driver has no truck in Fleet — close any stale open DVA in HR, but still
      // carry the status timeline so a suspended driver with no truck is visible.
      if (!payload.truck_registration) {
        if (!driver.hrEmployeeCode) { skipped++; continue; }
        await pushTruckAssignment(driver.hrEmployeeCode, {
          ...payload,
          company_name: companyName,
          action: 'unassigned',
          unassigned_at: new Date().toISOString().slice(0, 10),
        });
        updated++;
        continue;
      }

      const result = await pushTruckAssignment(driver.hrEmployeeCode || '', {
        ...payload,
        company_name: companyName,
      });
      if (!result) throw new Error('HR assignment endpoint was not found.');
      if (result.match_status === 'ambiguous' || (result.linked === false && result.match_status !== 'not_found')) {
        throw new Error(result.detail || 'HR could not safely match this driver.');
      }
      if (result.match_status === 'not_found' || result.linked === false) { skipped++; continue; }
      if (!driver.hrEmployeeCode && result.employee_code) {
        await prisma.driverProfile.update({ where: { id: driver.id }, data: { hrEmployeeCode: result.employee_code } });
        linked++;
      }
      if (result.tc_synced) tc_updated++;
      updated++;
    } catch (err) {
      errors.push({ name: driver.externalName || driver.operationalName, error: err.message });
    }
  }

  logger.info({ updated, linked, tc_updated, skipped, failed: errors.length }, 'syncAssignmentsToHr complete');
  res.json({ success: true, updated, linked, tc_updated, skipped, failed: errors.length, errors: errors.slice(0, 20) });
});

/** POST /api/hr-webhook/push-all-drivers — push payable days for all drivers in a period. */
export const pushAllDrivers = asyncHandler(async (req, res) => {
  const { period } = req.body;
  if (!period) throw ApiError.badRequest('period (YYYY-MM) is required');

  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Could not resolve company');

  const result = await pushAllDriversForPeriod(period, companyId);
  res.json({ success: true, period, ...result });
});

/** POST /api/hr-webhook/push-driver-days — HR admin triggers payable-days push to Django. */
export const pushDriverDays = asyncHandler(async (req, res) => {
  const { driverProfileId, period } = req.body;
  if (!driverProfileId || !period) throw ApiError.badRequest('driverProfileId and period (YYYY-MM) are required');

  const profile = await prisma.driverProfile.findFirst({
    where: { id: driverProfileId, deletedAt: null },
    select: { id: true, hrEmployeeCode: true, companyId: true },
  });
  if (!profile) throw ApiError.notFound('Driver profile not found');
  if (!profile.hrEmployeeCode) throw ApiError.badRequest('This driver has no HR employee code linked');

  const result = await pushDriverPayableDays(profile.id, period);
  res.json({ success: true, ...result });
});

/**
 * HR suspended / held / reinstated / off-boarded a driver.
 *
 * HR owns these decisions: the row is written with source=HR and hrLocked set for
 * a restriction, and changeDriverStatus refuses to lift a locked row.
 *
 * A restriction keeps the truck paired to the driver. The status alone already
 * stops dispatch (trip.service, connectedOperations, cargo eligibility), so
 * detaching would only erase the pairing Fleet and HR still need to see — the
 * driver would vanish from a truck-registration search while suspended. Fleet
 * can still hand the truck to another driver, which releases it the normal way.
 * Only an off-boarding returns it to the pool, since that driver is not coming back.
 */
const HR_RESTRICTED = new Set(['SUSPENDED', 'INACTIVE', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'TERMINATED']);
const HR_RELEASES_TRUCK = new Set(['TERMINATED']);

async function handleDriverStatusChanged(res, body) {
  const {
    employee_code: hrCode, status, reason, progress_note: progressNote,
    changed_by: changedBy, effective_from: effectiveFrom, effective_to: effectiveTo,
    hr_locked: hrLocked, hr_event_id: hrEventId, action,
  } = body;

  const newStatus = String(status || '').toUpperCase();
  const valid = ['AVAILABLE', 'ASSIGNED', 'ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'];
  if (!valid.includes(newStatus)) return res.json({ success: false, message: `invalid status: ${status}` });

  const driver = await prisma.driverProfile.findFirst({
    where: { hrEmployeeCode: hrCode, deletedAt: null },
    select: { id: true, companyId: true, opStatus: true, assignedVehicleId: true, employeeId: true },
  });
  if (!driver) return res.json({ success: false, message: 'no Fleet driver profile for this employee code' });

  // Replayed push — HR retried, or the same decision arrived twice.
  if (hrEventId) {
    const seen = await prisma.driverStatusHistory.findFirst({
      where: { companyId: driver.companyId, hrEventId: String(hrEventId) },
      select: { id: true },
    });
    if (seen) return res.json({ success: true, duplicate: true, driverId: driver.id, opStatus: driver.opStatus });
  }

  const restricting = HR_RESTRICTED.has(newStatus);
  const now = new Date();
  const releasedVehicleId = HR_RELEASES_TRUCK.has(newStatus) ? driver.assignedVehicleId : null;

  await prisma.$transaction(async (tx) => {
    // A new decision closes whatever was open, HR's or Fleet's.
    await tx.driverStatusHistory.updateMany({
      where: { driverId: driver.id, resolvedAt: null },
      data: { resolvedAt: now, effectiveTo: now },
    });
    await tx.driverStatusHistory.create({
      data: {
        companyId: driver.companyId,
        driverId: driver.id,
        previousStatus: driver.opStatus,
        newStatus,
        actionType: restricting ? 'STATUS_CHANGE' : 'REINSTATEMENT',
        reason: String(reason || `HR set status to ${newStatus}`).slice(0, 500),
        progressNote: progressNote || null,
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : now,
        effectiveTo: effectiveTo ? new Date(effectiveTo) : null,
        resolvedAt: restricting ? null : now,
        createdById: 'hr-system',
        source: 'HR',
        hrLocked: restricting && hrLocked !== false,
        hrEventId: hrEventId ? String(hrEventId) : null,
      },
    });
    await tx.driverProfile.update({
      where: { id: driver.id },
      data: {
        opStatus: newStatus,
        ...(releasedVehicleId ? { assignedVehicleId: null } : {}),
        ...(newStatus === 'TERMINATED' ? { isActive: false } : {}),
      },
    });
    // Close the truck history row, so the exchange history shows where they went.
    if (releasedVehicleId) await tx.vehicleDriverAssignment.updateMany({ where: { driverId: driver.id, unassignedAt: null }, data: { unassignedAt: new Date(), endReason: `Driver ${newStatus.toLowerCase()} by HR` } });
  });

  if (releasedVehicleId) {
    await prisma.vehicle.update({
      where: { id: releasedVehicleId },
      data: { assignedDriverId: null },
    }).catch(() => {});
  }

  // Tell the driver and their coordinator, when they have logins.
  const changedLabel = newStatus.replace(/_/g, ' ');
  if (driver.employeeId) {
    const emp = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } });
    if (emp?.userId) {
      await notify({
        userId: emp.userId, type: 'FLEET', title: `HR set your driver status: ${changedLabel}`,
        message: reason || 'Your operational driver status was updated by HR.', link: '/fleet/driver',
      }).catch(() => {});
    }
  }

  logger.info({ hrCode, newStatus, hrLocked: restricting }, 'HR driver status applied in Fleet');
  return res.json({
    success: true, driverId: driver.id, opStatus: newStatus,
    hrLocked: restricting && hrLocked !== false,
    truckReleased: !!releasedVehicleId,
  });
}

export const handleHrWebhook = asyncHandler(async (req, res) => {
  authWebhook(req);
  // Off means isolated in both directions, not just outbound.
  if (!(await isHrPayrollEnabled())) throw new ApiError(503, 'The HR/Payroll integration is turned off in Fleet.');

  const { event, employee_code, status, status_label, request_type, leave_type, start_date, end_date, reference, amount, currency } = req.body;

  if (!event || !employee_code) {
    return res.json({ success: true, skipped: 'missing event or employee_code' });
  }

  // Handled before the login lookup: a driver status decision must apply even
  // when the driver has no Fleet user account.
  if (event === 'driver.status_changed') {
    return handleDriverStatusChanged(res, req.body);
  }

  const userId = await userIdForHrCode(employee_code);
  if (!userId) {
    // No fleet user linked to this HR code — log and continue gracefully
    logger.info({ employee_code, event }, 'HR webhook: no fleet user found for employee_code');
    return res.json({ success: true, skipped: 'no fleet user linked' });
  }

  let title, message, link, severity;

  if (event === 'leave.status_changed') {
    const msg = LEAVE_MESSAGES[status] || { title: `Leave update: ${status_label || status}`, body: `Your ${leave_type || 'leave'} request status changed to ${status_label || status}.` };
    title = msg.title;
    message = `${leave_type ? `${leave_type}: ` : ''}${msg.body}${start_date ? ` (${start_date} – ${end_date})` : ''}`;
    link = '/fleet/my-workspace';
    severity = status === 'rejected' ? 'WARNING' : status === 'approved' || status === 'approved_on_behalf' ? 'SUCCESS' : 'INFO';
  } else if (event === 'advance.status_changed') {
    const typeLabel = request_type === 'loan' ? 'Loan' : 'Salary advance';
    const msg = ADVANCE_MESSAGES[status] || { title: `${typeLabel} update`, body: `Your ${typeLabel.toLowerCase()} request status changed to ${status_label || status}.` };
    title = msg.title;
    message = `${typeLabel}${reference ? ` (${reference})` : ''}${amount ? ` · ${currency || 'TZS'} ${Number(amount).toLocaleString()}` : ''}: ${msg.body}`;
    link = '/fleet/my-workspace';
    severity = status === 'rejected' ? 'WARNING' : status === 'active_repayment' ? 'SUCCESS' : 'INFO';
  } else if (event === 'driver.created') {
    return handleDriverCreated(req, res, req.body);
  } else if (event === 'driver.profile_updated') {
    return handleDriverProfileUpdated(res, req.body);
  } else if (event === 'driver.enrolled') {
    return handleDriverEnrolled(res, req.body);
  } else if (event === 'payroll.push_days') {
    return handlePayrollPushDays(req, res, req.body);
  } else {
    return res.json({ success: true, skipped: `unknown event: ${event}` });
  }

  await notify({
    userId,
    type: `HR_${event.toUpperCase().replace('.', '_')}`,
    title,
    message,
    link,
    severity,
    email: false,
  });

  res.json({ success: true });
});
