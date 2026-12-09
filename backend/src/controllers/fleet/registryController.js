import prisma from '../../config/prisma.js';
import { teamCoordinatorIds } from '../../services/fleet/responsibility.service.js';
import { activeHoldsFor } from '../../services/sheq/dispatchHold.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany, hasFleetPermission, seesWholeRegister } from '../../utils/fleetAccess.js';
import { ensureQr } from '../../services/fleet/qr.service.js';
import { releaseDriverUsername, syncDriverUsernameFromVehicle } from '../../services/fleet/driverIdentity.service.js';
import { notifyHrExternalDriver } from '../../services/hrClient.js';
import { assertCoordinatorCapacity } from '../../services/fleet/capacity.service.js';
import { notify } from '../../services/notification.service.js';
import { normalizeFleetIdentifier, syncFleetAssetIdentity } from '../../services/fleet/assetIdentity.service.js';
import { activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { assertNoDuplicateDriver, findDuplicateDriver, rethrowDriverUniqueViolation } from '../../services/fleet/driverDuplicate.service.js';
import { FORMER_STATUSES, isFormerDriver, releaseDriverFromTruck, listExchanges } from '../../services/fleet/driverExchange.service.js';
import { coordinatorTruckIds } from '../../services/fleet/coordinatorTrucks.js';
import { truckDriverHistory } from '../../services/fleet/truckDriverHistory.service.js';
import { fleetRegisterSummary } from '../../services/fleet/fleetRegister.service.js';
import { openStatusPeriods, TEMPORARY_STATUSES } from '../../services/fleet/driverStatusPeriods.service.js';
import { driverPoolSummary } from '../../services/fleet/driverPoolDashboard.service.js';
import { driverDocAccess, driverDocuments, saveDriverDocument, recordInRegister } from '../../services/fleet/driverDocuments.service.js';
import { cardAccess, currentCard, loadAsset, saveCard } from '../../services/fleet/assetCard.service.js';
import { trailerAccess, getTrailer360 } from '../../services/fleet/trailer360.service.js';
import { askComplianceToCheck } from '../../services/fleet/complianceIntake.service.js';

/** Fire-and-forget: push an external DriverProfile to the HR enrollment queue. */
export async function pushExternalDriverToHr(driver, companyId, { autoEnroll = false } = {}) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  const vehicle = driver.assignedVehicleId
    ? await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { registrationNumber: true, make: true, model: true } }).catch(() => null)
    : null;
  return notifyHrExternalDriver({
    fleet_driver_id: driver.id,
    company_id: companyId,
    company_name: company?.name || '',
    full_name: driver.externalName || driver.licenceName || driver.operationalName || 'Unknown Driver',
    phone: driver.externalPhone || driver.operationalPhone || '',
    licence_number: driver.licenceNumber || '',
    licence_class: driver.licenceClass || '',
    licence_expiry: driver.licenceExpiry ? driver.licenceExpiry.toISOString().slice(0, 10) : null,
    passport_number: driver.passportNumber || '',
    passport_expiry: driver.passportExpiry ? driver.passportExpiry.toISOString().slice(0, 10) : null,
    nationality: driver.nationality || '',
    vehicle_reg: vehicle?.registrationNumber || '',
    vehicle_make: vehicle?.make || '',
    vehicle_model: vehicle?.model || '',
    auto_enroll: autoEnroll,
  });
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}
const publicBase = (req) => String(process.env.PUBLIC_APP_URL || process.env.CLIENT_URL || req.headers.origin || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const normaliseRegistration = (value) => normalizeFleetIdentifier(value);
const normaliseChassis = (value) => normalizeFleetIdentifier(value);
const ACTIVE_TRIP_STATUSES = ['OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'];

async function coordinatorEmployeeId(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true } });
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this coordinator account');
  return employee.id;
}

// The reserve pool: reserve drivers with no truck. Every TC sees them and can
// pick one for their truck; Driver Pool Officers add drivers and keep the pool.
/** Why a Transit driver can't be saved, or null. Exported for the tests. */
export function transitPassportProblem(b, now = new Date()) {
  if (b.category !== 'CROSS_BORDER') return null;
  if (!String(b.passportNumber || '').trim()) return 'Transit drivers need a passport number';
  if (!b.passportExpiry) return 'Transit drivers need the passport expiry date';
  const exp = new Date(b.passportExpiry);
  if (Number.isNaN(exp.getTime()) || exp <= now) return 'This passport has expired; a transit driver needs a valid one';
  return null;
}

/** A truck's TC is being replaced or removed (not given for the first time). Exported for the tests. */
export const tcChangeNeedsReason = (previousId, nextId) => Boolean(previousId) && (previousId || null) !== (nextId || null);

export const inReservePool = (d) => Boolean(d && d.category === 'RESERVE' && !d.assignedVehicleId && !isFormerDriver(d));

/** A truck that already has a driver, getting another one or none: a reason is required. */
export const driverChangeNeedsReason = (currentDriverId, nextDriverId) => Boolean(currentDriverId && currentDriverId !== (nextDriverId || null));

/** A TC's own driver: coordinated by them or their team, or on one of their trucks. Exported for the tests. */
export async function isCoordinatorsDriver({ driver, coordinatorId }) {
  if (driver.assignedCoordinatorId && (await teamCoordinatorIds(coordinatorId)).includes(driver.assignedCoordinatorId)) return true;
  if (driver.assignedVehicleId && await canCoordinatorOperateVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId })) return true;
  return false;
}

/** May this TC put `driver` on one of their trucks? Exported for the tests. */
export async function coordinatorMayPickDriver({ driver, coordinatorId }) {
  if (isFormerDriver(driver)) return false; // terminated, inactive or removed
  if (inReservePool(driver)) return true; // anyone's to pick
  if (driver.assignedCoordinatorId && (await teamCoordinatorIds(coordinatorId)).includes(driver.assignedCoordinatorId)) return true; // theirs or a team-mate's
  // Already on one of their (or their team's) trucks: moving between their own trucks.
  if (driver.assignedVehicleId && await canCoordinatorOperateVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId })) return true;
  return false;
}


// ── Vehicles ─────────────────────────────────────────────────────────────────
export const listVehicles = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const filters = [];
  if (req.query.status) filters.push({ status: req.query.status });
  if (req.query.coordinatorId === 'UNASSIGNED') filters.push({ assignedCoordinatorId: null });
  else if (req.query.coordinatorId) filters.push({ assignedCoordinatorId: req.query.coordinatorId });
  if (req.query.search) {
    const search = String(req.query.search).trim();
    const searchOr = [
      { registrationNumber: { contains: search, mode: 'insensitive' } },
      { chassisNumber: { contains: search, mode: 'insensitive' } },
      { ownerName: { contains: search, mode: 'insensitive' } },
      { make: { contains: search, mode: 'insensitive' } },
      { model: { contains: search, mode: 'insensitive' } },
    ];
    if (req.user.role !== 'TRANSPORT_COORDINATOR') {
      const matchingPeople = await prisma.employee.findMany({
        where: {
          ...scope,
          deletedAt: null,
          OR: [
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { employeeNo: { contains: search, mode: 'insensitive' } },
            { personalPhone: { contains: search, mode: 'insensitive' } },
          ],
        },
        select: { id: true, user: { select: { role: true } } },
        take: 200,
      });
      const matchingCoordinators = matchingPeople.filter((person) => person.user?.role === 'TRANSPORT_COORDINATOR');
      if (matchingCoordinators.length) {
        searchOr.push({ assignedCoordinatorId: { in: matchingCoordinators.map((c) => c.id) } });
      }
      const matchingDrivers = await prisma.driverProfile.findMany({
        where: {
          ...scope,
          deletedAt: null,
          OR: [
            { operationalName: { contains: search, mode: 'insensitive' } },
            { externalName: { contains: search, mode: 'insensitive' } },
            ...(matchingPeople.length ? [{ employeeId: { in: matchingPeople.map((person) => person.id) } }] : []),
          ],
        },
        select: { id: true },
        take: 200,
      });
      if (matchingDrivers.length) searchOr.push({ assignedDriverId: { in: matchingDrivers.map((driver) => driver.id) } });
    }
    filters.push({ OR: searchOr });
  }

  let coordinator = null;
  let incoming = [];
  let outgoing = [];
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    coordinator = await prisma.employee.findFirst({
      where: { userId: req.user.id, deletedAt: null, isActive: true },
      select: { id: true, companyId: true, firstName: true, middleName: true, lastName: true },
    });
    if (!coordinator) return res.json({ success: true, data: [], meta: { isTransportCoordinator: true, groups: [] } });
    [incoming, outgoing] = await Promise.all([
      activeTemporaryAssignmentsForCoordinator({ companyId: coordinator.companyId, coordinatorId: coordinator.id }),
      activeOutgoingAssignmentsForCoordinator({ companyId: coordinator.companyId, coordinatorId: coordinator.id }),
    ]);
    const incomingIds = incoming.map((x) => x.vehicleId);
    filters.push({ OR: [
      { assignedCoordinatorId: coordinator.id },
      ...(incomingIds.length ? [{ id: { in: incomingIds } }] : []),
    ] });
  }

  const where = { AND: [scope, { deletedAt: null }, ...filters] };
  const vehicles = await prisma.vehicle.findMany({
    // The dashboard's truck count is a plain DB count (no cap), so a fleet
    // past 500 trucks would otherwise silently disagree with this list —
    // matches the take:5000 convention already used for other large lists.
    where, orderBy: { registrationNumber: 'asc' }, take: 5000,
    include: { qr: { select: { token: true } } },
  });

  // Attach current hook status so the registry can flag trucks with no
  // trailer without a second round trip from the frontend.
  const vehicleIds = vehicles.map((v) => v.id);
  const hookedTrailers = vehicleIds.length ? await prisma.trailer.findMany({
    where: { deletedAt: null, assignedVehicleId: { in: vehicleIds } },
    select: { id: true, registrationNumber: true, assignedVehicleId: true },
  }) : [];
  const trailerByVehicleId = new Map(hookedTrailers.map((t) => [t.assignedVehicleId, t]));
  const driverIds = [...new Set(vehicles.map((vehicle) => vehicle.assignedDriverId).filter(Boolean))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({
    where: { id: { in: driverIds }, deletedAt: null },
    select: { id: true, employeeId: true, operationalName: true, externalName: true, opStatus: true, profilePhotoUrl: true },
  }) : [];
  const periods = await openStatusPeriods(drivers.map((d) => d.id));
  const driverEmployeeIds = [...new Set(drivers.map((driver) => driver.employeeId).filter(Boolean))];
  const driverEmployees = driverEmployeeIds.length ? await prisma.employee.findMany({
    where: { id: { in: driverEmployeeIds }, deletedAt: null },
    select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true },
  }) : [];
  const driverEmployeeMap = new Map(driverEmployees.map((employee) => [employee.id, employee]));
  const driverMap = new Map(drivers.map((driver) => {
    const employee = driver.employeeId ? driverEmployeeMap.get(driver.employeeId) : null;
    return [driver.id, {
      id: driver.id,
      name: driver.operationalName || (employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : driver.externalName) || 'Driver',
      employeeNo: employee?.employeeNo || null,
      status: driver.opStatus,
      photoUrl: driver.profilePhotoUrl || null,
      // On leave / suspended / terminated: since when, until when, days left.
      period: periods.get(driver.id) || null,
    }];
  }));
  const rows = vehicles.map((vehicle) => ({
    ...vehicle,
    hookedTrailer: trailerByVehicleId.get(vehicle.id) || null,
    assignedDriver: vehicle.assignedDriverId ? driverMap.get(vehicle.assignedDriverId) || null : null,
  }));

  if (!coordinator) {
    const coordIds = [...new Set(rows.map((v) => v.assignedCoordinatorId).filter(Boolean))];
    const coordinators = coordIds.length ? await prisma.employee.findMany({
      where: { id: { in: coordIds } },
      select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true, personalPhone: true },
    }) : [];
    const coordMap = new Map(coordinators.map((c) => [c.id, {
      ...c,
      name: [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' '),
    }]));
    const enriched = rows.map((v) => ({
      ...v,
      coordinator: v.assignedCoordinatorId ? coordMap.get(v.assignedCoordinatorId) || null : null,
    }));
    return res.json({ success: true, data: enriched, meta: { isTransportCoordinator: false } });
  }

  const relevantEmployeeIds = [...new Set([
    ...incoming.flatMap((x) => [x.originalCoordinatorId, x.temporaryCoordinatorId]),
    ...outgoing.flatMap((x) => [x.originalCoordinatorId, x.temporaryCoordinatorId]),
  ].filter(Boolean))];
  const employees = relevantEmployeeIds.length ? await prisma.employee.findMany({
    where: { id: { in: relevantEmployeeIds } },
    select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true },
  }) : [];
  const employeeMap = new Map(employees.map((e) => [e.id, {
    ...e, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '),
  }]));
  const incomingMap = new Map(incoming.map((x) => [x.vehicleId, x]));
  const outgoingMap = new Map(outgoing.map((x) => [x.vehicleId, x]));

  const decorated = rows.map((row) => {
    const inCover = incomingMap.get(row.id);
    const outCover = outgoingMap.get(row.id);
    const temporary = !!inCover && row.assignedCoordinatorId !== coordinator.id;
    return {
      ...row,
      responsibility: temporary ? {
        type: 'TEMPORARY_HANDOVER',
        sourceCoordinatorId: inCover.originalCoordinatorId,
        sourceCoordinatorName: employeeMap.get(inCover.originalCoordinatorId)?.name || 'Transport Coordinator',
        temporaryCoordinatorId: coordinator.id,
        handoverId: inCover.invite?.handover?.id || null,
        startDate: inCover.invite?.handover?.startDate || null,
        endDate: inCover.invite?.handover?.endDate || null,
        reasonType: inCover.invite?.handover?.reasonType || null,
      } : {
        type: 'PERMANENT',
        permanentCoordinatorId: coordinator.id,
      },
      outgoingHandover: outCover ? {
        temporaryCoordinatorId: outCover.temporaryCoordinatorId,
        temporaryCoordinatorName: employeeMap.get(outCover.temporaryCoordinatorId)?.name || 'Transport Coordinator',
        handoverId: outCover.invite?.handover?.id || null,
        startDate: outCover.invite?.handover?.startDate || null,
        endDate: outCover.invite?.handover?.endDate || null,
        reasonType: outCover.invite?.handover?.reasonType || null,
      } : null,
    };
  });

  // A Transport Coordinator's working registry must reflect current operational
  // responsibility, not permanent ownership history. Trucks temporarily handed
  // out to another coordinator are therefore hidden until the cover ends.
  const operationalDecorated = decorated.filter((row) => !row.outgoingHandover);

  const groups = [];
  groups.push({
    key: 'MY_TRUCKS',
    title: 'My Trucks',
    count: operationalDecorated.filter((x) => x.responsibility?.type === 'PERMANENT').length,
  });
  const sourceGroups = new Map();
  operationalDecorated.filter((x) => x.responsibility?.type === 'TEMPORARY_HANDOVER').forEach((x) => {
    const key = x.responsibility.sourceCoordinatorId;
    if (!sourceGroups.has(key)) sourceGroups.set(key, {
      key: `HANDOVER_${key}`,
      sourceCoordinatorId: key,
      sourceCoordinatorName: x.responsibility.sourceCoordinatorName,
      title: `Handover Trucks — From ${x.responsibility.sourceCoordinatorName}`,
      count: 0,
    });
    sourceGroups.get(key).count += 1;
  });
  groups.push(...[...sourceGroups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName)));

  res.json({
    success: true,
    data: operationalDecorated,
    meta: {
      isTransportCoordinator: true,
      coordinatorId: coordinator.id,
      coordinatorName: [coordinator.firstName, coordinator.middleName, coordinator.lastName].filter(Boolean).join(' '),
      permanentCount: operationalDecorated.filter((x) => x.responsibility?.type === 'PERMANENT').length,
      temporaryCount: operationalDecorated.filter((x) => x.responsibility?.type === 'TEMPORARY_HANDOVER').length,
      groups,
    },
  });
});

export async function currentHrAssignmentPayloads(drivers, companyName) {
  const vehicleIds = [...new Set(drivers.map((driver) => driver.assignedVehicleId).filter(Boolean))];
  const coordinatorIds = [...new Set(drivers.map((driver) => driver.assignedCoordinatorId).filter(Boolean))];
  const [vehicles, trailers, coordinators] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({
      where: { id: { in: vehicleIds } },
      select: { id: true, registrationNumber: true, make: true, model: true },
    }) : [],
    vehicleIds.length ? prisma.trailer.findMany({
      where: { assignedVehicleId: { in: vehicleIds }, deletedAt: null },
      select: { assignedVehicleId: true, registrationNumber: true },
    }) : [],
    coordinatorIds.length ? prisma.employee.findMany({
      where: { id: { in: coordinatorIds } },
      select: { id: true, employeeNo: true, firstName: true, lastName: true, user: { select: { email: true, username: true } } },
    }) : [],
  ]);
  const vehicleById = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const trailerByVehicleId = new Map(trailers.map((trailer) => [trailer.assignedVehicleId, trailer]));
  const coordinatorById = new Map(coordinators.map((coordinator) => [coordinator.id, coordinator]));

  // Latest status-change note per driver, so a bulk "Sync from Fleet" carries
  // the suspension reason and author — not just the status word.
  const statusByDriverId = new Map();
  const historyByDriverId = new Map();
  const driverIds = drivers.map((driver) => driver.id);
  const HISTORY_PER_DRIVER = 20;
  if (driverIds.length) {
    const notes = await prisma.driverStatusHistory.findMany({
      where: { driverId: { in: driverIds } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, driverId: true, newStatus: true, previousStatus: true, actionType: true,
        reason: true, progressNote: true, createdAt: true, createdById: true,
        resolvedAt: true, source: true, hrLocked: true,
      },
    });
    const authorIds = [...new Set(notes.map((n) => n.createdById).filter(Boolean))];
    const authors = authorIds.length ? await prisma.user.findMany({
      where: { id: { in: authorIds } },
      select: { id: true, firstName: true, lastName: true, email: true },
    }) : [];
    const authorById = new Map(authors.map((a) => [a.id, a]));
    const nameOf = (id) => {
      const a = authorById.get(id);
      if (!a) return id === 'hr-system' ? 'HR' : '';
      return [a.firstName, a.lastName].filter(Boolean).join(' ') || a.email || '';
    };
    // findMany is newest-first, so the first status note per driver is the latest.
    for (const note of notes) {
      const list = historyByDriverId.get(note.driverId) || [];
      if (list.length < HISTORY_PER_DRIVER) {
        list.push({
          fleet_event_id: note.id,
          status: note.newStatus,
          previous_status: note.previousStatus || '',
          action: String(note.actionType || 'STATUS_CHANGE').toLowerCase(),
          reason: note.reason || '',
          progress_note: note.progressNote || '',
          by: nameOf(note.createdById),
          at: note.createdAt ? note.createdAt.toISOString() : '',
          resolved_at: note.resolvedAt ? note.resolvedAt.toISOString() : '',
          source: note.source || 'FLEET',
          hr_locked: !!note.hrLocked,
        });
        historyByDriverId.set(note.driverId, list);
      }
      if (note.actionType === 'PROGRESS_UPDATE') continue;  // not a status in its own right
      if (statusByDriverId.has(note.driverId)) continue;
      statusByDriverId.set(note.driverId, {
        status: note.newStatus,
        reason: note.reason || '',
        by: nameOf(note.createdById),
        at: note.createdAt ? note.createdAt.toISOString() : '',
      });
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  return new Map(drivers.map((driver) => {
    const vehicle = vehicleById.get(driver.assignedVehicleId);
    const trailer = trailerByVehicleId.get(driver.assignedVehicleId);
    const coordinator = coordinatorById.get(driver.assignedCoordinatorId);
    // opStatus is the live truth; the history note supplies reason/author. Only
    // trust the note's text when it matches the status the driver is in now.
    const note = statusByDriverId.get(driver.id);
    const liveStatus = driver.opStatus || '';
    const noteMatchesLive = note && note.status === liveStatus;
    return [driver.id, {
      employee_name: driver.operationalName || driver.externalName || driver.licenceName || '',
      // Dedicated keys so HR never confuses these with the truck-change reason.
      driver_status: liveStatus,
      driver_status_reason: noteMatchesLive ? note.reason : '',
      driver_status_by: noteMatchesLive ? note.by : '',
      driver_status_at: noteMatchesLive ? note.at : '',
      // Full suspend / progress / reinstate timeline, so one Sync rebuilds the
      // whole story in HR rather than only the latest word.
      driver_status_history: historyByDriverId.get(driver.id) || [],
      employee_phone: driver.operationalPhone || driver.externalPhone || '',
      licence_number: driver.licenceNumber || '',
      company_name: companyName,
      fleet_assignment_id: `fleet-current-${driver.id}`,
      truck_registration: vehicle?.registrationNumber || '',
      truck_make: vehicle?.make || '',
      truck_model: vehicle?.model || '',
      trailer_registration: trailer?.registrationNumber || '',
      tc_name: coordinator ? [coordinator.firstName, coordinator.lastName].filter(Boolean).join(' ') : '',
      tc_employee_no: coordinator?.employeeNo || '',
      tc_email: coordinator?.user?.email || '',
      tc_username: coordinator?.user?.username || '',
      assigned_at: today,
    }];
  }));
}

/** Push one driver's current Fleet assignment to HR after a Fleet edit. */
export async function syncDriverAssignmentToHr(driverId, { action = 'assigned', truckRegistration = null, reason = null, changedBy = null } = {}) {
  try {
    const driver = await prisma.driverProfile.findUnique({
      where: { id: driverId },
      select: {
        id: true, companyId: true, hrEmployeeCode: true, externalName: true,
        operationalName: true, operationalPhone: true, licenceName: true,
        licenceNumber: true, externalPhone: true, assignedVehicleId: true,
        assignedCoordinatorId: true, opStatus: true,
      },
    });
    if (!driver) throw new Error('Fleet driver profile was not found.');
    const company = await prisma.company.findUnique({ where: { id: driver.companyId }, select: { name: true } });
    if (!company?.name) throw new Error('Fleet company name was not found.');
    const payload = (await currentHrAssignmentPayloads([driver], company.name)).get(driver.id);
    payload.action = action;
    if (truckRegistration !== null) payload.truck_registration = truckRegistration;
    if (action === 'unassigned') payload.unassigned_at = new Date().toISOString().slice(0, 10);
    if (reason) payload.reason = reason;
    if (changedBy) payload.assigned_by = changedBy;
    const { pushTruckAssignment } = await import('../../services/hrClient.js');
    const result = await pushTruckAssignment(driver.hrEmployeeCode || '', payload);
    if (!result) throw new Error('HR assignment endpoint was not found.');
    // For unassigned events, HR closing the truck DVA by name-match is enough
    // even when this driver has no hrEmployeeCode yet — don't throw on not_found.
    if (result.linked === false && action !== 'unassigned') throw new Error(result.detail || 'HR could not match this driver.');
    if (!driver.hrEmployeeCode && result.employee_code) {
      await prisma.driverProfile.update({ where: { id: driver.id }, data: { hrEmployeeCode: result.employee_code } });
    }
    if (result.tc_not_found && !result.tc_synced) throw new Error('Truck/trailer synced, but HR could not match the transport coordinator.');
    return { success: true, linked: !driver.hrEmployeeCode && !!result.employee_code, tcSynced: !!result.tc_synced };
  } catch (err) {
    logger.warn({ driverId, action, error: err.message }, 'Fleet assignment HR sync failed');
    return { success: false, error: err.message };
  }
}

/** Push a driver status change (suspension / reinstatement) to HR as a history note. */
async function syncDriverStatusNoteToHr(driverId, { newStatus, reason, changedBy, fleetEventId = '' } = {}) {
  try {
    const driver = await prisma.driverProfile.findUnique({
      where: { id: driverId },
      select: { hrEmployeeCode: true, companyId: true, assignedVehicleId: true },
    });
    if (!driver?.hrEmployeeCode) return;
    const company = await prisma.company.findUnique({ where: { id: driver.companyId }, select: { name: true } });
    let currentTruck = null;
    if (driver.assignedVehicleId) {
      const v = await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { registrationNumber: true } });
      currentTruck = v?.registrationNumber || null;
    }
    const { pushTruckAssignment } = await import('../../services/hrClient.js');
    await pushTruckAssignment(driver.hrEmployeeCode, {
      action: 'status_note',
      company_name: company?.name || '',
      new_status: newStatus,
      reason: `${newStatus.replace(/_/g, ' ')}: ${reason}`,
      assigned_by: changedBy || '',
      truck_registration: currentTruck || '',
      // The DriverStatusHistory row id, so a later bulk sync recognises this
      // event instead of recording it a second time.
      fleet_event_id: fleetEventId || '',
    });
  } catch (err) {
    logger.warn({ driverId, newStatus, error: err.message }, 'HR status note sync failed');
  }
}

export const getVehicle = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id }, include: { qr: true, driverAssignments: { orderBy: { assignedAt: 'desc' }, take: 10 }, trailerAssignments: { orderBy: { assignedAt: 'desc' }, take: 10 } } });
  if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');
  await guard(req, v.companyId);
  // A TC who looks after the Fleet Register may look at any truck (not change it).
  if (req.user.role === 'TRANSPORT_COORDINATOR' && !(await seesWholeRegister(req.user, v.companyId))) {
    const ownId = await coordinatorEmployeeId(req);
    if (!ownId || !(await canCoordinatorOperateVehicle({ companyId: v.companyId, vehicleId: v.id, coordinatorId: ownId }))) {
      throw ApiError.forbidden('This truck is not currently under your operational responsibility');
    }
  }
  // SHEQ cases holding this truck from new trips, so Fleet sees why it is blocked.
  const sheqHolds = await activeHoldsFor({ vehicleId: v.id });
  res.json({ success: true, data: { ...v, sheqHolds } });
});

export const createVehicle = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  const registrationNumber = normaliseRegistration(b.registrationNumber);
  const chassisNumber = normaliseChassis(b.chassisNumber);
  if (!registrationNumber) throw ApiError.badRequest('Truck registration number is required');
  try {
    const v = await prisma.$transaction(async (tx) => {
      const created = await tx.vehicle.create({ data: {
        companyId, branchId: b.branchId || null, costCentreId: b.costCentreId || null, registrationNumber,
        make: b.make || null, model: b.model || null, year: b.year ?? null, colour: b.colour || null,
        chassisNumber, engineNumber: normaliseChassis(b.engineNumber), fuelType: b.fuelType || 'DIESEL', tankCapacity: b.tankCapacity ?? null,
        kmPerLitre: b.kmPerLitre ?? null, payloadCapacity: b.payloadCapacity ?? null, ownershipType: b.ownershipType || 'OWNED', ownerName: b.ownerName || null, currentOdometer: b.currentOdometer ?? null,
        photos: b.photos || (b.photoUrl ? [b.photoUrl] : null),
        // A photo taken when adding the truck (e.g. on the phone) becomes its main picture.
        ...(b.photoUrl ? { primaryPhotoUrl: b.photoUrl, primaryPhotoKey: b.photoKey || null } : {}),
        createdById: req.user.id, updatedById: req.user.id,
      } });
      await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: created.id, registrationNumber, chassisNumber, tx });
      return created;
    });
    const qr = await ensureQr('VEHICLE', v.id, companyId);
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Vehicle', entityId: v.id, metadata: { registrationNumber: v.registrationNumber, chassisNumber: v.chassisNumber }, ipAddress: req.ip });
    // Auto-resolve any pending unregistered-asset record for this truck.
    await prisma.fleetUnregisteredAsset.updateMany({
      where: { companyId, ownerType: 'VEHICLE', registrationNumber, resolvedAt: null },
      data: { resolvedAt: new Date(), resolvedById: req.user.id },
    }).catch(() => {});
    res.status(201).json({ success: true, data: { ...v, qr: { token: qr.token } } });
  } catch (e) {
    if (e.statusCode || e.status) throw e;
    if (e.code === 'P2002') throw ApiError.conflict('Truck registration or chassis number already exists in Fleet');
    throw e;
  }
});

export const updateVehicle = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');
  await guard(req, v.companyId);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const ownId = await coordinatorEmployeeId(req);
    if (!ownId || !(await canCoordinatorOperateVehicle({ companyId: v.companyId, vehicleId: v.id, coordinatorId: ownId }))) {
      throw ApiError.forbidden('This truck is not currently under your operational responsibility');
    }
    if (v.assignedCoordinatorId !== ownId) throw ApiError.forbidden('Temporary handover access does not allow editing permanent truck master data');
  }
  const b = req.body; const data = { updatedById: req.user.id };
  // Trip status is the source of truth for an operating truck. Do not allow a
  // manual AVAILABLE flag while an active trip still owns the vehicle. Ending
  // or cancelling the trip releases the truck automatically.
  if (b.status === 'AVAILABLE' && v.status !== 'AVAILABLE') {
    const activeTrip = await prisma.trip.findFirst({ where: { vehicleId: v.id, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, select: { id: true, number: true, status: true } });
    if (activeTrip) throw ApiError.conflict(`Truck is still on active trip ${activeTrip.number} (${activeTrip.status}). End or cancel the trip before marking the truck AVAILABLE.`);
  }
  if ('registrationNumber' in b && !normaliseRegistration(b.registrationNumber)) throw ApiError.badRequest('Truck registration number is required');
  for (const k of ['registrationNumber', 'make', 'model', 'year', 'colour', 'chassisNumber', 'engineNumber', 'engineCapacity', 'status', 'kmPerLitre', 'tankCapacity', 'payloadCapacity', 'currentOdometer', 'notes', 'branchId', 'costCentreId', 'trackerDeviceId', 'ownershipType', 'ownerName', 'fuelType', 'photos']) {
    if (k in b) data[k] = k === 'registrationNumber' ? normaliseRegistration(b[k]) : ['chassisNumber', 'engineNumber'].includes(k) ? normaliseChassis(b[k]) : b[k];
  }
  const nextRegistration = 'registrationNumber' in data ? data.registrationNumber : v.registrationNumber;
  const nextChassis = 'chassisNumber' in data ? data.chassisNumber : v.chassisNumber;
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.vehicle.update({ where: { id: v.id }, data });
      await syncFleetAssetIdentity({ companyId: v.companyId, assetType: 'VEHICLE', assetId: v.id, registrationNumber: nextRegistration, chassisNumber: nextChassis, tx });
      return row;
    });
    await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Vehicle', entityId: v.id, metadata: { registrationNumber: nextRegistration, chassisNumber: nextChassis }, ipAddress: req.ip });
    res.json({ success: true, data: updated });
  } catch (e) {
    if (e.statusCode || e.status) throw e;
    if (e.code === 'P2002') throw ApiError.conflict('Truck registration or chassis number already exists in Fleet');
    throw e;
  }
});

export const retireVehicle = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');
  await guard(req, v.companyId);
  const updated = await prisma.vehicle.update({ where: { id: v.id }, data: { status: 'RETIRED', isActive: false } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Vehicle', entityId: v.id, metadata: { retired: true }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

/**
 * GET /fleet/vehicles/picker — every truck in the company scope (not only a TC's
 * own), light: for the Add driver truck picker. Each with its driver, hooked
 * trailer and TC.
 */
export const vehiclePicker = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const vehicles = await prisma.vehicle.findMany({
    where: { AND: [scope, { deletedAt: null }] }, orderBy: { registrationNumber: 'asc' }, take: 5000,
    select: { id: true, registrationNumber: true, make: true, model: true, status: true, companyId: true, assignedCoordinatorId: true, assignedDriverId: true },
  });
  const ids = vehicles.map((v) => v.id);
  const [trailers, drivers, coordinators] = await Promise.all([
    ids.length ? prisma.trailer.findMany({ where: { deletedAt: null, assignedVehicleId: { in: ids } }, select: { id: true, registrationNumber: true, assignedVehicleId: true, status: true } }) : [],
    prisma.driverProfile.findMany({ where: { id: { in: vehicles.map((v) => v.assignedDriverId).filter(Boolean) } }, select: { id: true, operationalName: true, externalName: true, employeeId: true } }),
    prisma.employee.findMany({ where: { id: { in: [...new Set(vehicles.map((v) => v.assignedCoordinatorId).filter(Boolean))] } }, select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true } }),
  ]);
  const fullName = (p) => (p ? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ') : '');
  const empIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const emps = new Map((empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : []).map((e) => [e.id, e]));
  const trailerOf = new Map(trailers.map((t) => [t.assignedVehicleId, t]));
  const driverOf = new Map(drivers.map((d) => [d.id, { id: d.id, name: d.operationalName || fullName(emps.get(d.employeeId)) || d.externalName || 'Driver' }]));
  const tcOf = new Map(coordinators.map((c) => [c.id, { ...c, name: fullName(c) }]));
  res.json({ success: true, data: vehicles.map((v) => ({
    ...v,
    hookedTrailer: trailerOf.get(v.id) || null,
    assignedDriver: v.assignedDriverId ? driverOf.get(v.assignedDriverId) || null : null,
    coordinator: v.assignedCoordinatorId ? tcOf.get(v.assignedCoordinatorId) || null : null,
  })) });
});

/** Driver Pool duty: may staff any truck in scope, not only their own (the driver then works under that truck's TC). */
async function mayStaffAnyTruck(req, companyId) {
  return hasFleetPermission(req.user, 'fleet.driver.pool.manage', companyId);
}

export const assignDriver = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');
  await guard(req, v.companyId);
  const { driverId, reason: assignmentReason } = req.body;
  const ownCoordinatorId = await coordinatorEmployeeId(req);
  let othersTruck = false;
  if (ownCoordinatorId && !(await canCoordinatorOperateVehicle({ companyId: v.companyId, vehicleId: v.id, coordinatorId: ownCoordinatorId }))) {
    if (!(await mayStaffAnyTruck(req, v.companyId))) throw ApiError.forbidden('This truck is temporarily under another TC’s operational responsibility');
    othersTruck = true;
  }
  let selectedDriver = null;
  if (driverId) {
    selectedDriver = await prisma.driverProfile.findFirst({ where: { id: driverId, companyId: v.companyId, deletedAt: null, isActive: true } });
    if (!selectedDriver) throw ApiError.badRequest('The selected driver is invalid');
    if (ownCoordinatorId && !(await coordinatorMayPickDriver({ driver: selectedDriver, coordinatorId: ownCoordinatorId }))) throw ApiError.forbidden('You can pick your own drivers, your team\'s, or a driver from the reserve pool');
    // Reserve pool set to "request": a TC (even one with the Driver Pool duty) asks and someone else approves.
    if (ownCoordinatorId && inReservePool(selectedDriver) && !req.approvedPoolRequest) {
      const setting = await prisma.fleetSetting.findUnique({ where: { companyId: v.companyId }, select: { reservePickMode: true } }).catch(() => null);
      if (setting?.reservePickMode === 'REQUEST') throw ApiError.forbidden('Reserve drivers are requested here: send a request and a manager approves it');
    }

    // Idempotent save: managing the TC or re-saving the same truck/driver pair
    // must not fail just because the driver is already ON_TRIP. No assignment is
    // changing in this case, so there is nothing unsafe to block.
    if (v.assignedDriverId === driverId && selectedDriver.assignedVehicleId === v.id) {
      return res.json({ success: true, data: { vehicleId: v.id, driverId, unchanged: true } });
    }

    if (!['AVAILABLE', 'ASSIGNED'].includes(selectedDriver.opStatus)) {
      const restriction = await prisma.driverStatusHistory.findFirst({ where: { driverId: selectedDriver.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      const suffix = selectedDriver.opStatus === 'ON_TRIP' ? ' End or cancel the active trip before changing the driver/truck pairing.' : '';
      throw ApiError.badRequest(`Driver cannot change truck assignment while ${selectedDriver.opStatus}${restriction?.reason ? `: ${restriction.reason}` : ''}.${suffix}`);
    }
  }
  // Replacing or removing a truck's driver needs a reason: it goes into the exchange history.
  if (driverChangeNeedsReason(v.assignedDriverId, driverId) && String(assignmentReason || '').trim().length < 5) {
    throw ApiError.badRequest(driverId ? 'Say why you are changing this truck\'s driver (at least 5 characters)' : 'Say why you are taking the driver off this truck (at least 5 characters)');
  }
  await prisma.$transaction(async (tx) => {
    // Lock the truck(s) and driver(s) involved (fixed order: Vehicle, then
    // DriverProfile, each by id) and re-check what was read above, so two
    // assignments at once cannot leave a driver on two trucks.
    const lockVehicleIds = [...new Set([v.id, selectedDriver?.assignedVehicleId].filter(Boolean))].sort();
    for (const id of lockVehicleIds) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;
    const lockDriverIds = [...new Set([driverId, v.assignedDriverId].filter(Boolean))].sort();
    for (const id of lockDriverIds) await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${id} FOR UPDATE`;
    const freshVehicle = await tx.vehicle.findUnique({ where: { id: v.id }, select: { assignedDriverId: true, deletedAt: true } });
    if (!freshVehicle || freshVehicle.deletedAt) throw ApiError.notFound('Vehicle not found');
    if ((freshVehicle.assignedDriverId || null) !== (v.assignedDriverId || null)) throw ApiError.conflict('This truck’s driver was just changed by someone else. Refresh and try again.');
    if (driverId) {
      const freshDriver = await tx.driverProfile.findFirst({ where: { id: driverId, companyId: v.companyId, deletedAt: null, isActive: true }, select: { assignedVehicleId: true, opStatus: true } });
      if (!freshDriver) throw ApiError.badRequest('The selected driver is invalid');
      if ((freshDriver.assignedVehicleId || null) !== (selectedDriver.assignedVehicleId || null)) throw ApiError.conflict('This driver’s truck was just changed by someone else. Refresh and try again.');
      if (!['AVAILABLE', 'ASSIGNED'].includes(freshDriver.opStatus)) throw ApiError.badRequest(`Driver cannot change truck assignment while ${freshDriver.opStatus}.`);
    }
    // Close both the truck's previous assignment and this driver's previous assignment.
    const closeReason = assignmentReason || 'Driver/truck reassigned';
    await tx.vehicleDriverAssignment.updateMany({ where: { companyId: v.companyId, unassignedAt: null, OR: [{ vehicleId: v.id }, ...(driverId ? [{ driverId }] : [])] }, data: { unassignedAt: new Date(), endReason: closeReason, endedById: req.user.id } });
    // The driver taken off stays with this truck's TC (unless already someone's), so they don't disappear from the TC's list.
    if (v.assignedDriverId && v.assignedDriverId !== driverId) {
      await tx.driverProfile.updateMany({ where: { id: v.assignedDriverId }, data: { assignedVehicleId: null } });
      if (v.assignedCoordinatorId) await tx.driverProfile.updateMany({ where: { id: v.assignedDriverId, assignedCoordinatorId: null, category: { not: 'RESERVE' } }, data: { assignedCoordinatorId: v.assignedCoordinatorId } });
    }
    if (driverId) {
      const previous = await tx.driverProfile.findUnique({ where: { id: driverId }, select: { assignedVehicleId: true } });
      if (previous?.assignedVehicleId && previous.assignedVehicleId !== v.id) await tx.vehicle.updateMany({ where: { id: previous.assignedVehicleId }, data: { assignedDriverId: null } });
      await tx.vehicleDriverAssignment.create({ data: { companyId: v.companyId, vehicleId: v.id, driverId, assignedById: req.user.id, reason: assignmentReason || 'Fleet assignment' } });
      // A driver picked from the reserve pool works under this truck's TC while on it.
      const pickedFromPool = inReservePool(selectedDriver);
      const poolTc = v.assignedCoordinatorId || ownCoordinatorId;
      // On another TC's truck (Driver Pool duty), the driver works under that truck's TC.
      const followTruckTc = othersTruck && v.assignedCoordinatorId;
      await tx.driverProfile.update({ where: { id: driverId }, data: { assignedVehicleId: v.id, updatedById: req.user.id, ...(followTruckTc ? { assignedCoordinatorId: v.assignedCoordinatorId } : pickedFromPool && poolTc ? { assignedCoordinatorId: poolTc } : {}) } });
    }
    await tx.vehicle.update({ where: { id: v.id }, data: { assignedDriverId: driverId || null, updatedById: req.user.id } });
  });
  if (v.assignedDriverId && v.assignedDriverId !== driverId) await releaseDriverUsername(v.assignedDriverId);
  const username = driverId ? await syncDriverUsernameFromVehicle(driverId, req.user.id) : null;
  if (driverId) {
    const assigned = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { employeeId: true, assignedCoordinatorId: true } });
    const driverEmployee = assigned?.employeeId ? await prisma.employee.findUnique({ where: { id: assigned.employeeId }, select: { userId: true } }) : null;
    if (driverEmployee?.userId) await notify({ userId: driverEmployee.userId, type: 'FLEET', title: 'Truck assigned to you', message: `${v.registrationNumber} has been assigned to your driver profile.`, link: '/fleet/driver' });
    const tc = assigned?.assignedCoordinatorId ? await prisma.employee.findUnique({ where: { id: assigned.assignedCoordinatorId }, select: { userId: true } }) : null;
    if (tc?.userId) await notify({ userId: tc.userId, type: 'FLEET', title: 'Driver assigned to a truck', message: `A driver under your responsibility was assigned to ${v.registrationNumber}.`, link: '/fleet/drivers' });
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Vehicle', entityId: v.id, metadata: { assignedDriverId: driverId, username }, ipAddress: req.ip });

  const changedBy = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email || '';
  const hrSync = [];
  if (v.assignedDriverId && v.assignedDriverId !== driverId) {
    hrSync.push(await syncDriverAssignmentToHr(v.assignedDriverId, { action: 'unassigned', truckRegistration: v.registrationNumber, reason: assignmentReason, changedBy }));
  }
  if (driverId) hrSync.push(await syncDriverAssignmentToHr(driverId, { reason: assignmentReason, changedBy }));

  res.json({ success: true, data: { vehicleId: v.id, driverId: driverId || null, username, hrSync } });
});


// Assign a truck directly to a Transport Coordinator. Capacity is enforced
// against the effective company setting (company override or global default).
export const assignCoordinator = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Vehicle not found');
  await guard(req, vehicle.companyId);
  const coordinatorId = req.body.coordinatorId || null;
  const reason = String(req.body.reason || '').trim() || null;
  const ownCoordinatorId = await coordinatorEmployeeId(req);
  // Full TC assignment needs "assign coordinators" (managers, or a TC given that right) or the
  // Driver Pool duty (the TC who adds drivers may hand a truck to any TC, themselves included).
  // Without either, someone who adds trucks may only take a truck that has no TC yet for themselves.
  const fullAssign = await hasFleetPermission(req.user, 'fleet.coordinator.assign', vehicle.companyId)
    || await hasFleetPermission(req.user, 'fleet.driver.pool.manage', vehicle.companyId);
  if (!fullAssign && !(ownCoordinatorId && coordinatorId === ownCoordinatorId && !vehicle.assignedCoordinatorId)) {
    throw ApiError.forbidden('Changing the TC of a truck needs the "assign coordinators" right. You can only take a truck with no TC for yourself.');
  }
  // Replacing or removing a truck's TC needs a reason (audit log). Giving a truck with no TC its first one does not.
  if (tcChangeNeedsReason(vehicle.assignedCoordinatorId, coordinatorId) && String(reason || '').length < 5) {
    throw ApiError.badRequest(coordinatorId ? 'Say why you are changing the TC of this truck (at least 5 characters)' : 'Say why you are taking this truck away from its TC (at least 5 characters)');
  }
  if (coordinatorId !== vehicle.assignedCoordinatorId) {
    const activeHandover = await prisma.fleetHandoverVehicle.findFirst({
      where: {
        vehicleId: vehicle.id,
        status: { in: ['PENDING', 'TEMPORARILY_ASSIGNED'] },
        invite: { status: { in: ['PENDING', 'ACCEPTED'] }, handover: { companyId: vehicle.companyId, endDate: { gte: new Date() }, status: { in: ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'] } } },
      },
      select: { id: true },
    });
    if (activeHandover) throw ApiError.conflict('Permanent TC assignment cannot be changed while this truck has a pending or active handover. Restore/cancel the handover first.');
  }
  if (coordinatorId) {
    const coordinator = await prisma.employee.findFirst({
      where: { id: coordinatorId, companyId: vehicle.companyId, deletedAt: null, isActive: true, user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } },
      select: { id: true },
    });
    if (!coordinator) throw ApiError.badRequest('The selected Transport Coordinator is invalid');
    if (vehicle.assignedCoordinatorId !== coordinatorId) {
      await assertCoordinatorCapacity({ companyId: vehicle.companyId, coordinatorId, additional: 1, excludeVehicleId: vehicle.id });
    }
  }
  const previousCoordinatorId = vehicle.assignedCoordinatorId;
  await prisma.$transaction(async (tx) => {
    // Lock the truck, then the TC (Employee), and re-count the TC's trucks under
    // the lock so two assignments at once cannot both take the last free slot.
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicle.id} FOR UPDATE`;
    if (coordinatorId) await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${coordinatorId} FOR UPDATE`;
    const fresh = await tx.vehicle.findUnique({ where: { id: vehicle.id }, select: { assignedCoordinatorId: true, assignedDriverId: true } });
    if (!fresh) throw ApiError.notFound('Vehicle not found');
    if ((fresh.assignedCoordinatorId || null) !== (previousCoordinatorId || null) || (fresh.assignedDriverId || null) !== (vehicle.assignedDriverId || null)) {
      throw ApiError.conflict('This truck was just changed by someone else. Refresh and try again.');
    }
    if (coordinatorId && previousCoordinatorId !== coordinatorId) {
      await assertCoordinatorCapacity({ companyId: vehicle.companyId, coordinatorId, additional: 1, excludeVehicleId: vehicle.id }, tx);
    }
    await tx.vehicle.update({ where: { id: vehicle.id }, data: { assignedCoordinatorId: coordinatorId, updatedById: req.user.id } });
    if (vehicle.assignedDriverId) await tx.driverProfile.update({ where: { id: vehicle.assignedDriverId }, data: { assignedCoordinatorId: coordinatorId, updatedById: req.user.id } });
    await tx.trip.updateMany({
      where: { vehicleId: vehicle.id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      data: { coordinatorId, updatedById: req.user.id },
    });
  });
  if (coordinatorId && coordinatorId !== previousCoordinatorId) {
    const coordinator = await prisma.employee.findUnique({ where: { id: coordinatorId }, select: { userId: true, firstName: true, lastName: true } });
    if (coordinator?.userId) await notify({ userId: coordinator.userId, type: 'FLEET', title: 'New truck responsibility', message: `${vehicle.registrationNumber} has been assigned to you.`, link: '/fleet/control-centre' });
  }
  if (vehicle.assignedDriverId && coordinatorId !== previousCoordinatorId) {
    const driver = await prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId }, select: { employeeId: true } });
    const employee = driver?.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }) : null;
    if (employee?.userId) await notify({ userId: employee.userId, type: 'FLEET', title: 'Transport Coordinator updated', message: `Your coordinator assignment for ${vehicle.registrationNumber} has changed.`, link: '/fleet/driver' });
  }
  // The TC losing the truck is told, with the reason.
  if (previousCoordinatorId && coordinatorId !== previousCoordinatorId) {
    const before = await prisma.employee.findUnique({ where: { id: previousCoordinatorId }, select: { userId: true } }).catch(() => null);
    if (before?.userId) await notify({ userId: before.userId, type: 'FLEET', title: 'Truck moved from you', message: `${vehicle.registrationNumber} is no longer yours${reason ? `: ${reason}` : '.'}`, link: '/fleet/control-centre' }).catch(() => {});
  }
  await logActivity({ userId: req.user.id, action: 'ASSIGN_COORDINATOR', entity: 'Vehicle', entityId: vehicle.id, metadata: { registrationNumber: vehicle.registrationNumber, previousCoordinatorId, coordinatorId, reason, driverId: vehicle.assignedDriverId || null }, ipAddress: req.ip });
  const hrSync = vehicle.assignedDriverId ? await syncDriverAssignmentToHr(vehicle.assignedDriverId) : null;
  res.json({ success: true, data: { vehicleId: vehicle.id, coordinatorId, previousCoordinatorId, hrSync } });
});

// ── Trailers ─────────────────────────────────────────────────────────────────
/**
 * Which trailers a Transport Coordinator sees: the ones on their own trucks
 * and the trucks they are covering; when hooking (`forHook`), also every free
 * trailer. Null = no limit (not a TC, or a TC with the Fleet Asset Officer
 * duty, who looks after the whole register). Exported for the tests.
 */
export function tcTrailerFilter({ isTc, wholeRegister, truckIds, forHook }) {
  if (!isTc || wholeRegister) return null;
  const mine = truckIds.length ? [{ assignedVehicleId: { in: truckIds } }] : [];
  const free = forHook ? [{ assignedVehicleId: null }] : [];
  const or = [...mine, ...free];
  return or.length ? { OR: or } : { id: { in: [] } };
}

export const listTrailers = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const isTc = req.user.role === 'TRANSPORT_COORDINATOR';
  let limit = null;
  if (isTc) {
    const wholeRegister = await hasFleetPermission(req.user, 'fleet.register.view', req.actingCompanyId || null)
      || await hasFleetPermission(req.user, 'fleet.trailer.create', req.actingCompanyId || null);
    let truckIds = [];
    if (!wholeRegister) {
      const coordinator = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
      if (coordinator) {
        const incoming = await activeTemporaryAssignmentsForCoordinator({ companyId: coordinator.companyId, coordinatorId: coordinator.id });
        const trucks = await prisma.vehicle.findMany({
          where: { deletedAt: null, OR: [{ assignedCoordinatorId: coordinator.id }, ...(incoming.length ? [{ id: { in: incoming.map((x) => x.vehicleId) } }] : [])] },
          select: { id: true },
        });
        truckIds = trucks.map((t) => t.id);
      }
    }
    limit = tcTrailerFilter({ isTc, wholeRegister, truckIds, forHook: req.query.forHook === '1' });
  }
  const where = { AND: [scope, { deletedAt: null }, ...(limit ? [limit] : [])] };
  const rows = await prisma.trailer.findMany({ where, orderBy: { registrationNumber: 'asc' }, take: 5000, include: { qr: { select: { token: true } } } });
  res.json({ success: true, data: rows, meta: { isTransportCoordinator: isTc, onlyMine: Boolean(limit) } });
});

export const createTrailer = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  const registrationNumber = normaliseRegistration(b.registrationNumber);
  const chassisNumber = normaliseChassis(b.chassisNumber);
  if (!registrationNumber) throw ApiError.badRequest('Trailer registration number is required');
  try {
    const t = await prisma.$transaction(async (tx) => {
      const created = await tx.trailer.create({ data: {
        companyId, branchId: b.branchId || null, registrationNumber, trailerType: b.trailerType || null,
        make: b.make || null, model: b.model || null, year: b.year ?? null, chassisNumber, payloadCapacity: b.payloadCapacity ?? null,
        axles: b.axles ?? null, ownershipType: b.ownershipType || 'OWNED', ownerName: b.ownerName || null, createdById: req.user.id, updatedById: req.user.id,
        ...(b.photos || b.photoUrl ? { photos: b.photos || [b.photoUrl] } : {}),
      } });
      await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: created.id, registrationNumber, chassisNumber, tx });
      return created;
    });
    const qr = await ensureQr('TRAILER', t.id, companyId);
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Trailer', entityId: t.id, metadata: { registrationNumber: t.registrationNumber, chassisNumber: t.chassisNumber }, ipAddress: req.ip });
    // Auto-resolve any pending unregistered-asset record for this trailer.
    await prisma.fleetUnregisteredAsset.updateMany({
      where: { companyId, ownerType: 'TRAILER', registrationNumber, resolvedAt: null },
      data: { resolvedAt: new Date(), resolvedById: req.user.id },
    }).catch(() => {});
    res.status(201).json({ success: true, data: { ...t, qr: { token: qr.token } } });
  } catch (e) {
    if (e.statusCode || e.status) throw e;
    if (e.code === 'P2002') throw ApiError.conflict('Trailer registration or chassis number already exists in Fleet');
    throw e;
  }
});

export const updateTrailer = asyncHandler(async (req, res) => {
  const t = await prisma.trailer.findUnique({ where: { id: req.params.id } });
  if (!t || t.deletedAt) throw ApiError.notFound('Trailer not found');
  await guard(req, t.companyId);
  const b = req.body; const data = { updatedById: req.user.id };
  if ('registrationNumber' in b && !normaliseRegistration(b.registrationNumber)) throw ApiError.badRequest('Trailer registration number is required');
  for (const k of ['registrationNumber', 'trailerType', 'make', 'model', 'year', 'chassisNumber', 'status', 'payloadCapacity', 'axles', 'canvasDetails', 'notes', 'ownershipType', 'ownerName']) {
    if (k in b) data[k] = k === 'registrationNumber' ? normaliseRegistration(b[k]) : k === 'chassisNumber' ? normaliseChassis(b[k]) : b[k];
  }
  const nextRegistration = 'registrationNumber' in data ? data.registrationNumber : t.registrationNumber;
  const nextChassis = 'chassisNumber' in data ? data.chassisNumber : t.chassisNumber;
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.trailer.update({ where: { id: t.id }, data });
      await syncFleetAssetIdentity({ companyId: t.companyId, assetType: 'TRAILER', assetId: t.id, registrationNumber: nextRegistration, chassisNumber: nextChassis, tx });
      return row;
    });
    res.json({ success: true, data: updated });
  } catch (e) {
    if (e.statusCode || e.status) throw e;
    if (e.code === 'P2002') throw ApiError.conflict('Trailer registration or chassis number already exists in Fleet');
    throw e;
  }
});

// Hook (or unhook, when trailerId is null) a trailer onto a truck. Enforces one
// active trailer per truck and one active truck per trailer, recording the
// change in VehicleTrailerAssignment for a full history.
export const assignTrailer = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  if (!v || v.deletedAt) throw ApiError.notFound('Truck not found');
  await guard(req, v.companyId);
  const ownCoordinatorId = await coordinatorEmployeeId(req);
  if (ownCoordinatorId && !(await canCoordinatorOperateVehicle({ companyId: v.companyId, vehicleId: v.id, coordinatorId: ownCoordinatorId })) && !(await mayStaffAnyTruck(req, v.companyId))) {
    throw ApiError.forbidden('This truck is temporarily under another TC’s operational responsibility');
  }
  const { trailerId } = req.body;
  if (trailerId) {
    const trailer = await prisma.trailer.findFirst({ where: { id: trailerId, companyId: v.companyId, deletedAt: null } });
    if (!trailer) throw ApiError.badRequest('The selected trailer is invalid for this company');
  }
  await prisma.$transaction(async (tx) => {
    // Lock the truck, then the incoming trailer (Vehicle before Trailer), so the
    // same trailer cannot be hooked to two trucks at once.
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${v.id} FOR UPDATE`;
    if (trailerId) {
      await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${trailerId} FOR UPDATE`;
      const freshTrailer = await tx.trailer.findFirst({ where: { id: trailerId, companyId: v.companyId, deletedAt: null }, select: { id: true } });
      if (!freshTrailer) throw ApiError.badRequest('The selected trailer is invalid for this company');
    }
    // Close any open assignment for this truck or this trailer.
    await tx.vehicleTrailerAssignment.updateMany({
      where: { companyId: v.companyId, unassignedAt: null, OR: [{ vehicleId: v.id }, ...(trailerId ? [{ trailerId }] : [])] },
      data: { unassignedAt: new Date() },
    });
    // Clear the previous truck of the incoming trailer.
    if (trailerId) {
      await tx.trailer.updateMany({ where: { companyId: v.companyId, assignedVehicleId: v.id, id: { not: trailerId } }, data: { assignedVehicleId: null } });
      await tx.trailer.update({ where: { id: trailerId }, data: { assignedVehicleId: v.id, updatedById: req.user.id } });
      await tx.vehicleTrailerAssignment.create({ data: { companyId: v.companyId, vehicleId: v.id, trailerId, assignedById: req.user.id } });
    } else {
      await tx.trailer.updateMany({ where: { companyId: v.companyId, assignedVehicleId: v.id }, data: { assignedVehicleId: null } });
    }
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Vehicle', entityId: v.id, metadata: { hookedTrailerId: trailerId || null }, ipAddress: req.ip });

  const hrSync = v.assignedDriverId ? await syncDriverAssignmentToHr(v.assignedDriverId) : null;
  res.json({ success: true, data: { vehicleId: v.id, trailerId: trailerId || null, hrSync } });
});

// ── Drivers ──────────────────────────────────────────────────────────────────
async function decorateDriver(d) {
  const [emp, vehicle, coordinator, statusHistory, workshopAssignments] = await Promise.all([
    d.employeeId ? prisma.employee.findUnique({ where: { id: d.employeeId }, select: { id: true, firstName: true, lastName: true, employeeNo: true, personalPhone: true, departmentId: true, profilePhotoUrl: true, user: { select: { id: true, username: true, email: true, role: true, isActive: true, mustChangePassword: true } } } }) : null,
    d.assignedVehicleId ? prisma.vehicle.findUnique({ where: { id: d.assignedVehicleId }, select: { id: true, registrationNumber: true, status: true } }) : null,
    d.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: d.assignedCoordinatorId }, select: { id: true, firstName: true, lastName: true, employeeNo: true, personalPhone: true, userId: true } }) : null,
    prisma.driverStatusHistory.findMany({ where: { driverId: d.id }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.workshopStockRequest.findMany({ where: { driverId: d.id, status: { in: ['PARTIALLY_FULFILLED', 'FULFILLED'] } }, include: { item: true }, orderBy: { fulfilledAt: 'desc' }, take: 50 }).catch(() => []),
  ]);
  return {
    ...d, employee: emp, assignedVehicle: vehicle, coordinator,
    statusHistory, activeRestriction: statusHistory.find((x) => !x.resolvedAt && ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'].includes(x.newStatus)) || null,
    workshopAssignments,
    displayName: d.operationalName || (emp ? `${emp.firstName} ${emp.lastName}` : d.externalName),
    displayPhone: d.operationalPhone || emp?.personalPhone || d.externalPhone || null,
    profilePhotoUrl: d.profilePhotoUrl || emp?.profilePhotoUrl || null,
  };
}

/** driverId → { registrationNumber, until } of the truck each driver last came off. */
async function lastTrucks(driverIds) {
  const out = new Map();
  if (!driverIds.length || !prisma.vehicleDriverAssignment?.findMany) return out;
  const rows = await prisma.vehicleDriverAssignment.findMany({
    where: { driverId: { in: driverIds }, unassignedAt: { not: null } },
    orderBy: { unassignedAt: 'desc' }, select: { driverId: true, vehicleId: true, unassignedAt: true },
  }).catch(() => []);
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.driverId)) latest.set(r.driverId, r);
  const vehicles = latest.size ? await prisma.vehicle.findMany({ where: { id: { in: [...new Set([...latest.values()].map((r) => r.vehicleId))] } }, select: { id: true, registrationNumber: true } }).catch(() => []) : [];
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  for (const [driverId, r] of latest) out.set(driverId, { registrationNumber: reg.get(r.vehicleId) || null, until: r.unassignedAt });
  return out;
}

async function decorateDriverList(rows) {
  if (!rows.length) return [];
  const employeeIds = [...new Set(rows.map((d) => d.employeeId).filter(Boolean))];
  const vehicleIds = [...new Set(rows.map((d) => d.assignedVehicleId).filter(Boolean))];
  const coordinatorIds = [...new Set(rows.map((d) => d.assignedCoordinatorId).filter(Boolean))];
  const driverIds = rows.map((d) => d.id);
  const [employees, vehicles, coordinators, restrictions, issued] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({
      where: { id: { in: employeeIds } },
      select: { id: true, firstName: true, lastName: true, employeeNo: true, personalPhone: true, departmentId: true, profilePhotoUrl: true, user: { select: { id: true, username: true, email: true, role: true, isActive: true, mustChangePassword: true } } },
    }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, status: true } }) : [],
    coordinatorIds.length ? prisma.employee.findMany({
      where: { id: { in: coordinatorIds } },
      select: { id: true, firstName: true, lastName: true, employeeNo: true, personalPhone: true, userId: true },
    }) : [],
    prisma.driverStatusHistory.findMany({
      where: { driverId: { in: driverIds }, resolvedAt: null, newStatus: { in: ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'] } },
      orderBy: { createdAt: 'desc' },
    }).catch(() => []),
    prisma.workshopStockRequest.groupBy({
      by: ['driverId'],
      where: { driverId: { in: driverIds }, status: { in: ['PARTIALLY_FULFILLED', 'FULFILLED'] } },
      _sum: { quantityIssued: true },
    }).catch(() => []),
  ]);
  const empById = new Map(employees.map((e) => [e.id, e]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const coordById = new Map(coordinators.map((c) => [c.id, c]));
  const restrictionByDriver = new Map();
  for (const row of restrictions) {
    if (!restrictionByDriver.has(row.driverId)) restrictionByDriver.set(row.driverId, row);
  }
  const issuedByDriver = new Map((issued || []).map((row) => [row.driverId, Number(row._sum?.quantityIssued || 0)]));
  // The last truck of each driver without one now (and how many trucks they have driven).
  const lastTruckByDriver = await lastTrucks(rows.filter((d) => !d.assignedVehicleId).map((d) => d.id));
  return rows.map((d) => {
    const emp = d.employeeId ? empById.get(d.employeeId) || null : null;
    const issuedCount = issuedByDriver.get(d.id) || 0;
    return {
      ...d,
      employee: emp,
      assignedVehicle: d.assignedVehicleId ? vehicleById.get(d.assignedVehicleId) || null : null,
      coordinator: d.assignedCoordinatorId ? coordById.get(d.assignedCoordinatorId) || null : null,
      statusHistory: [],
      workshopAssignments: issuedCount ? [{ quantityIssued: issuedCount }] : [],
      activeRestriction: restrictionByDriver.get(d.id) || null,
      displayName: d.operationalName || (emp ? `${emp.firstName} ${emp.lastName}` : d.externalName),
      displayPhone: d.operationalPhone || emp?.personalPhone || d.externalPhone || null,
      profilePhotoUrl: d.profilePhotoUrl || emp?.profilePhotoUrl || null,
      inReservePool: inReservePool(d),
      former: isFormerDriver(d),
      lastTruck: lastTruckByDriver.get(d.id) || null,
    };
  });
}

export const listDriverEmployeeCandidates = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const linked = await prisma.driverProfile.findMany({
    where: { ...scope, deletedAt: null, employeeId: { not: null } },
    select: { employeeId: true },
  });
  const linkedIds = linked.map((d) => d.employeeId).filter(Boolean);
  const rows = await prisma.employee.findMany({
    where: {
      ...scope,
      deletedAt: null,
      status: 'ACTIVE',
      staffType: 'DRIVER',
      ...(linkedIds.length ? { id: { notIn: linkedIds } } : {}),
    },
    select: { id: true, firstName: true, lastName: true, employeeNo: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 500,
  });
  res.json({ success: true, data: rows });
});

export const listDrivers = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, deletedAt: null };
  let coordinatorOutgoingVehicleIds = new Set();
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const own = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
    if (!own) where.id = '__none__';
    else {
      const [incoming, outgoing] = await Promise.all([
        activeTemporaryAssignmentsForCoordinator({ companyId: own.companyId, coordinatorId: own.id }),
        activeOutgoingAssignmentsForCoordinator({ companyId: own.companyId, coordinatorId: own.id }),
      ]);
      coordinatorOutgoingVehicleIds = new Set(outgoing.map((x) => x.vehicleId));
      const incomingVehicleIds = incoming.map((x) => x.vehicleId);
      // Drivers belong to a TC through the truck: most driver profiles carry no
      // coordinator of their own, so include drivers on the TC's own trucks.
      const ownVehicles = await prisma.vehicle.findMany({
        where: { companyId: own.companyId, assignedCoordinatorId: own.id, deletedAt: null },
        select: { id: true, assignedDriverId: true },
      });
      const ownVehicleIds = ownVehicles.map((v) => v.id);
      const ownVehicleDriverIds = ownVehicles.map((v) => v.assignedDriverId).filter(Boolean);
      const incomingVehicles = incomingVehicleIds.length ? await prisma.vehicle.findMany({
        where: { id: { in: incomingVehicleIds }, deletedAt: null },
        select: { assignedDriverId: true },
      }) : [];
      const incomingDriverIds = [...new Set(incomingVehicles.map((v) => v.assignedDriverId).filter(Boolean))];
      const mateIds = (await teamCoordinatorIds(own.id)).filter((id) => id !== own.id);
      where.OR = [
        { assignedCoordinatorId: own.id },
        ...(ownVehicleIds.length ? [{ assignedVehicleId: { in: ownVehicleIds } }] : []),
        ...(ownVehicleDriverIds.length ? [{ id: { in: ownVehicleDriverIds } }] : []),
        ...(incomingVehicleIds.length ? [{ assignedVehicleId: { in: incomingVehicleIds } }] : []),
        ...(incomingDriverIds.length ? [{ id: { in: incomingDriverIds } }] : []),
        // Team-mates' drivers.
        ...(mateIds.length ? [{ assignedCoordinatorId: { in: mateIds } }] : []),
        // The reserve pool, for every TC to pick from.
        { category: 'RESERVE', assignedVehicleId: null, isActive: true, opStatus: { notIn: FORMER_STATUSES } },
      ];
    }
  } else if (req.user.role === 'DRIVER') {
    const own = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true } });
    where.employeeId = own?.id || '__none__';
  }
  // Terminated, inactive or removed drivers are history, not drivers to pick:
  // left out unless asked for (?includeFormer=1, e.g. fines and reports).
  if (req.query.includeFormer !== '1') { where.isActive = true; where.opStatus = { notIn: FORMER_STATUSES }; }
  if (req.query.status) where.opStatus = req.query.status;
  if (req.query.category) where.category = req.query.category;
  if (req.query.pool === '1') { where.category = 'RESERVE'; where.assignedVehicleId = null; }
  const rows = await prisma.driverProfile.findMany({ where, orderBy: { createdAt: 'desc' }, take: 5000 });
  const visibleRows = req.user.role === 'TRANSPORT_COORDINATOR'
    ? rows.filter((driver) => !driver.assignedVehicleId || !coordinatorOutgoingVehicleIds.has(driver.assignedVehicleId))
    : rows;
  const decorated = await decorateDriverList(visibleRows);
  // Hooked trailer per driver (via their truck), so the list can be searched by trailer too.
  const vehicleIds = [...new Set(visibleRows.map((d) => d.assignedVehicleId).filter(Boolean))];
  const trailers = vehicleIds.length ? await prisma.trailer.findMany({
    where: { assignedVehicleId: { in: vehicleIds }, deletedAt: null }, select: { id: true, registrationNumber: true, assignedVehicleId: true },
  }) : [];
  const trailerByVehicle = new Map(trailers.map((t) => [t.assignedVehicleId, { id: t.id, registrationNumber: t.registrationNumber }]));
  res.json({ success: true, data: decorated.map((d) => ({ ...d, hookedTrailer: trailerByVehicle.get(d.assignedVehicleId) || null })) });
});

export const getDriver = asyncHandler(async (req, res) => {
  const d = await prisma.driverProfile.findUnique({ where: { id: req.params.id }, include: { documents: true } });
  if (!d || d.deletedAt) throw ApiError.notFound('Driver not found');
  await guard(req, d.companyId);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const own = await coordinatorEmployeeId(req);
    let allowed = inReservePool(d) || (!d.assignedVehicleId && (await teamCoordinatorIds(own)).includes(d.assignedCoordinatorId));
    if (d.assignedVehicleId) allowed = await canCoordinatorOperateVehicle({ companyId: d.companyId, vehicleId: d.assignedVehicleId, coordinatorId: own });
    if (!allowed) throw ApiError.forbidden('You can only view drivers currently under your operational responsibility');
  }
  if (req.user.role === 'DRIVER') {
    const own = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true } });
    if (!own || d.employeeId !== own.id) throw ApiError.forbidden('You can only view your own driver profile');
  }
  res.json({ success: true, data: await decorateDriver(d) });
});

/** DRV-0001 style: the number after DRV-, plus one. Exported for the tests. */
export function followingDriverCode(lastCode) {
  const n = Number(String(lastCode || '').replace(/^DRV-/, '')) || 0;
  return `DRV-${String(n + 1).padStart(4, '0')}`;
}
export async function nextDriverCode(companyId) {
  const last = await prisma.driverProfile.findFirst({ where: { companyId, driverCode: { startsWith: 'DRV-' } }, orderBy: { driverCode: 'desc' }, select: { driverCode: true } });
  return followingDriverCode(last?.driverCode);
}

// GET /fleet/drivers/next-code — the Driver ID the next new driver will get (shown on the form).
export const peekDriverCode = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId;
  await guard(req, companyId);
  res.json({ success: true, data: { code: await nextDriverCode(companyId) } });
});

// The licence and passport cards from the Add driver form (number, expiry, scanned file).
const FORM_DOC_TYPES = new Set(['DRIVING_LICENCE', 'PASSPORT']);

export const createDriver = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = { ...req.body };
  const ownCoordinatorId = await coordinatorEmployeeId(req);
  // Without full driver management (HR / TM), adding a driver needs the Driver Pool duty.
  const fullManage = await hasFleetPermission(req.user, 'fleet.driver.manage', companyId);
  const poolManage = fullManage || await hasFleetPermission(req.user, 'fleet.driver.pool.manage', companyId);
  if (!poolManage) throw ApiError.forbidden('Adding drivers needs the Driver Pool duty');
  // Put in the reserve pool: a reserve driver with no TC, for any TC to pick.
  const toPool = Boolean(b.reservePool) || b.category === 'RESERVE';
  if (toPool) { b.category = 'RESERVE'; b.assignedCoordinatorId = null; }
  else if (ownCoordinatorId) b.assignedCoordinatorId = ownCoordinatorId;
  if (b.assignedCoordinatorId) {
    const coordinator = await prisma.employee.findFirst({
      where: {
        id: b.assignedCoordinatorId,
        companyId,
        deletedAt: null,
        isActive: true,
        user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
      },
      select: { id: true },
    });
    if (!coordinator) throw ApiError.badRequest('The selected Transport Coordinator is invalid for this company');
  }
  if (!b.employeeId) {
    const setting = await prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null);
    if (!(setting?.allowExternalDrivers) && !b.externalName) throw ApiError.badRequest('Link an employee, or enable external drivers in Fleet configuration');
  }
  // Transit (CROSS_BORDER) drivers cross borders: they need a passport that is still valid.
  const passportProblem = transitPassportProblem(b);
  if (passportProblem) throw ApiError.badRequest(passportProblem);
  // One driver, one profile — refuse a second record for somebody already here.
  await assertNoDuplicateDriver(companyId, {
    licenceNumber: b.licenceNumber, passportNumber: b.passportNumber,
    externalPhone: b.externalPhone, name: b.externalName || b.licenceName,
  });
  try {
    // The Driver ID is given here; two people saving at once could pick the same one, so try again.
    let d = null;
    for (let attempt = 0; !d; attempt += 1) {
      const driverCode = await nextDriverCode(companyId);
      try {
        d = await prisma.driverProfile.create({ data: {
      companyId, employeeId: b.employeeId || null, externalName: b.externalName || null, externalPhone: b.externalPhone || null,
      driverCode, email: b.email || null, dateOfBirth: b.dateOfBirth ? new Date(b.dateOfBirth) : null, gender: b.gender || null,
      profilePhotoUrl: b.profilePhotoUrl || null, profilePhotoKey: b.profilePhotoKey || null,
      licenceNumber: b.licenceNumber || null, licenceName: b.licenceName || null, licenceClass: b.licenceClass || null,
      licenceIssue: b.licenceIssue ? new Date(b.licenceIssue) : null, licenceExpiry: b.licenceExpiry ? new Date(b.licenceExpiry) : null,
      nationality: b.nationality || null, passportNumber: b.passportNumber || null, passportExpiry: b.passportExpiry ? new Date(b.passportExpiry) : null,
      category: b.category || 'GENERAL', assignedCoordinatorId: b.assignedCoordinatorId || null, createdById: req.user.id, updatedById: req.user.id,
        } });
      } catch (e) {
        if (e.code === 'P2002' && String(e?.meta?.target || '').includes('driverCode') && attempt < 4) continue;
        throw e;
      }
    }
    // Licence and passport, each with its scanned file if one was added.
    const docs = (Array.isArray(b.documents) ? b.documents : []).filter((x) => FORM_DOC_TYPES.has(x?.type) && (x.number || x.fileUrl));
    for (const x of docs) {
      await prisma.driverDocument.create({ data: {
        companyId, driverId: d.id, type: x.type, number: x.number || null,
        expiryDate: x.expiryDate ? new Date(x.expiryDate) : null, fileUrl: x.fileUrl || null, fileKey: x.fileKey || null,
      } });
      // Compliance sees it in its register straight away, waiting to be checked.
      await prisma.$transaction((tx) => recordInRegister(tx, d, x.type, { number: x.number, expiryDate: x.expiryDate ? new Date(x.expiryDate) : null, fileUrl: x.fileUrl, fileKey: x.fileKey }, req.user.id));
    }
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'DriverProfile', entityId: d.id, metadata: { driverCode: d.driverCode, documents: docs.map((x) => x.type) }, ipAddress: req.ip });
    // If this is an external driver (no HR employee link), push to HR enrollment queue
    if (!d.employeeId) {
      pushExternalDriverToHr(d, companyId).catch(() => {});
    }
    // Tell the TC a new driver is on their team (not when the TC added them).
    if (d.assignedCoordinatorId && d.assignedCoordinatorId !== ownCoordinatorId) {
      const tc = await prisma.employee.findUnique({ where: { id: d.assignedCoordinatorId }, select: { userId: true } }).catch(() => null);
      if (tc?.userId) await notify({ userId: tc.userId, type: 'FLEET', title: 'New driver on your team', message: `${d.externalName || d.licenceName || 'A new driver'} has been added to your drivers.`, link: '/fleet/drivers' }).catch(() => {});
    }
    res.status(201).json({ success: true, data: d });
  } catch (e) {
    if (e.code === 'P2002' && String(e?.meta?.target || '').includes('employeeId')) throw ApiError.conflict('This employee already has a driver profile');
    rethrowDriverUniqueViolation(e);
  }
});

// POST /fleet/drivers/:id/reserve { reserve: true|false, category?, reason? }
// Into the pool: a reserve driver with no truck and no TC, for any TC to pick.
// Out of the pool: back to a normal category (GENERAL unless given).
export const setDriverReserve = asyncHandler(async (req, res) => {
  const d = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!d || d.deletedAt) throw ApiError.notFound('Driver not found');
  await guard(req, d.companyId);
  const reserve = req.body?.reserve !== false;
  if (reserve) {
    if (d.assignedVehicleId) throw ApiError.badRequest('Take the driver off their truck first, then put them in the reserve pool');
    if (['SUSPENDED', 'TERMINATED', 'INACTIVE'].includes(d.opStatus)) throw ApiError.badRequest(`A ${d.opStatus.toLowerCase()} driver cannot go into the reserve pool`);
  }
  const category = reserve ? 'RESERVE' : (req.body?.category && req.body.category !== 'RESERVE' ? req.body.category : 'GENERAL');
  const updated = await prisma.$transaction(async (tx) => {
    // Lock the driver and re-check: a truck assigned in the meantime keeps them out of the pool.
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${d.id} FOR UPDATE`;
    const fresh = await tx.driverProfile.findUnique({ where: { id: d.id }, select: { assignedVehicleId: true, opStatus: true, deletedAt: true } });
    if (!fresh || fresh.deletedAt) throw ApiError.notFound('Driver not found');
    if (reserve) {
      if (fresh.assignedVehicleId) throw ApiError.badRequest('Take the driver off their truck first, then put them in the reserve pool');
      if (['SUSPENDED', 'TERMINATED', 'INACTIVE'].includes(fresh.opStatus)) throw ApiError.badRequest(`A ${fresh.opStatus.toLowerCase()} driver cannot go into the reserve pool`);
    }
    return tx.driverProfile.update({ where: { id: d.id }, data: {
      category,
      ...(reserve ? { assignedCoordinatorId: null } : {}),
      updatedById: req.user.id,
    } });
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'DriverProfile', entityId: d.id, metadata: { reservePool: reserve, previousCategory: d.category, reason: req.body?.reason || null }, ipAddress: req.ip });
  res.json({ success: true, data: { ...updated, inReservePool: inReservePool(updated) } });
});

// GET /fleet/driver-exchanges?driverId=&vehicleId=&days=
// Who replaced whom on which truck, and where the driver who came off went.
// A TC sees their own (and team) trucks only.
export const listDriverExchanges = asyncHandler(async (req, res) => {
  const companyWhere = await fleetScopeWhere(req.user, req.actingCompanyId);
  // A TC sees exchanges on their own (and team) trucks; one driver's history is
  // shown in full, so a TC picking a driver sees every truck they have driven.
  const vehicleIds = req.query.driverId ? null : await coordinatorTruckIds(req.user); // null for anyone but a TC
  if (vehicleIds && req.query.vehicleId && !vehicleIds.includes(req.query.vehicleId)) return res.json({ success: true, data: [] });
  const days = Math.min(Math.max(Number(req.query.days) || 365, 1), 3650);
  const since = new Date(Date.now() - days * 86400000);
  const data = await listExchanges({
    companyWhere, vehicleIds,
    driverId: req.query.driverId || null, vehicleId: req.query.vehicleId || null, since,
  });
  res.json({ success: true, data });
});

// GET /fleet/register/summary?days=90 — the Fleet Register dashboard.
export const fleetRegister = asyncHandler(async (req, res) => {
  const where = await fleetScopeWhere(req.user, req.actingCompanyId);
  const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
  res.json({ success: true, data: await fleetRegisterSummary(where, { days }) });
});

// GET /fleet/driver-pool/summary — the Driver Pool Officer's dashboard (company-wide).
export const driverPoolDashboard = asyncHandler(async (req, res) => {
  const where = await fleetScopeWhere(req.user, req.actingCompanyId);
  res.json({ success: true, data: await driverPoolSummary(where) });
});

export const updateDriver = asyncHandler(async (req, res) => {
  const d = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!d || d.deletedAt) throw ApiError.notFound('Driver not found');
  await guard(req, d.companyId);
  const ownCoordinatorId = await coordinatorEmployeeId(req);
  if (ownCoordinatorId) {
    if (d.assignedCoordinatorId !== ownCoordinatorId) throw ApiError.forbidden('You can only manage drivers assigned to you');
    if (d.assignedVehicleId && !(await canCoordinatorOperateVehicle({ companyId: d.companyId, vehicleId: d.assignedVehicleId, coordinatorId: ownCoordinatorId }))) {
      throw ApiError.forbidden('This driver is currently operating under another coordinator’s temporary responsibility');
    }
  }
  const b = { ...req.body };
  if (ownCoordinatorId) b.assignedCoordinatorId = ownCoordinatorId;
  const data = { updatedById: req.user.id };
  for (const k of ['licenceNumber', 'licenceClass', 'licenceName', 'nationality', 'passportNumber', 'category', 'opStatus', 'assignedCoordinatorId', 'riskRating', 'safetyScore', 'fuelScore', 'performanceScore']) if (k in b) data[k] = b[k];
  // The profile's own details (Edit on the driver page). The name and phone of an employee stay with HR.
  for (const k of ['email', 'gender', 'operationalName', 'operationalPhone']) if (k in b) data[k] = String(b[k] ?? '').trim() || null;
  if (!d.employeeId) for (const k of ['externalName', 'externalPhone']) if (k in b) data[k] = String(b[k] ?? '').trim() || null;
  if ('externalName' in data && !data.externalName) throw ApiError.badRequest('The driver needs a name');
  for (const k of ['licenceIssue', 'licenceExpiry', 'passportExpiry', 'dateOfBirth']) if (k in b) data[k] = b[k] ? new Date(b[k]) : null;
  // Moving a driver to Transit needs a valid passport (what they already have, or what this edit gives).
  if (data.category === 'CROSS_BORDER' && d.category !== 'CROSS_BORDER') {
    const problem = transitPassportProblem({ category: 'CROSS_BORDER', passportNumber: 'passportNumber' in data ? data.passportNumber : d.passportNumber, passportExpiry: 'passportExpiry' in data ? data.passportExpiry : d.passportExpiry });
    if (problem) throw ApiError.badRequest(problem);
  }
  const coordinatorChanged = 'assignedCoordinatorId' in data && data.assignedCoordinatorId !== d.assignedCoordinatorId;
  if (coordinatorChanged && data.assignedCoordinatorId) {
    const coordinator = await prisma.employee.findFirst({
      where: {
        id: data.assignedCoordinatorId,
        companyId: d.companyId,
        deletedAt: null,
        isActive: true,
        user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
      },
      select: { id: true },
    });
    if (!coordinator) throw ApiError.badRequest('The selected Transport Coordinator is invalid for this company');
    if (d.assignedVehicleId) {
      const vehicle = await prisma.vehicle.findUnique({ where: { id: d.assignedVehicleId }, select: { assignedCoordinatorId: true } });
      if (vehicle?.assignedCoordinatorId !== data.assignedCoordinatorId) {
        await assertCoordinatorCapacity({
          companyId: d.companyId,
          coordinatorId: data.assignedCoordinatorId,
          additional: 1,
          excludeVehicleId: d.assignedVehicleId,
        });
      }
    }
  }
  // Editing a licence or passport onto somebody else's record is the same
  // duplicate by another route, so check it here as well as on create.
  if ('licenceNumber' in data || 'passportNumber' in data) {
    await assertNoDuplicateDriver(d.companyId, {
      licenceNumber: 'licenceNumber' in data ? data.licenceNumber : d.licenceNumber,
      passportNumber: 'passportNumber' in data ? data.passportNumber : d.passportNumber,
    }, d.id);
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (coordinatorChanged && d.assignedVehicleId) {
      // Lock the truck, the driver and the new TC (Vehicle, DriverProfile,
      // Employee), then re-check the TC's capacity against the locked state.
      await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${d.assignedVehicleId} FOR UPDATE`;
      await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${d.id} FOR UPDATE`;
      if (data.assignedCoordinatorId) await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${data.assignedCoordinatorId} FOR UPDATE`;
      const freshDriver = await tx.driverProfile.findUnique({ where: { id: d.id }, select: { assignedVehicleId: true } });
      if ((freshDriver?.assignedVehicleId || null) !== d.assignedVehicleId) throw ApiError.conflict('This driver’s truck was just changed by someone else. Refresh and try again.');
      if (data.assignedCoordinatorId) {
        const vehicle = await tx.vehicle.findUnique({ where: { id: d.assignedVehicleId }, select: { assignedCoordinatorId: true } });
        if (vehicle?.assignedCoordinatorId !== data.assignedCoordinatorId) {
          await assertCoordinatorCapacity({ companyId: d.companyId, coordinatorId: data.assignedCoordinatorId, additional: 1, excludeVehicleId: d.assignedVehicleId }, tx);
        }
      }
    }
    const profile = await tx.driverProfile.update({ where: { id: d.id }, data });
    if (coordinatorChanged && d.assignedVehicleId) {
      await tx.vehicle.update({ where: { id: d.assignedVehicleId }, data: { assignedCoordinatorId: data.assignedCoordinatorId || null, updatedById: req.user.id } });
      await tx.trip.updateMany({
        where: { vehicleId: d.assignedVehicleId, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
        data: { coordinatorId: data.assignedCoordinatorId || null, updatedById: req.user.id },
      });
    }
    return profile;
  });
  if (coordinatorChanged) {
    await logActivity({
      userId: req.user.id,
      action: 'ASSIGN_COORDINATOR',
      entity: 'DriverProfile',
      entityId: d.id,
      metadata: { previousCoordinatorId: d.assignedCoordinatorId, coordinatorId: data.assignedCoordinatorId || null },
      ipAddress: req.ip,
    });
  }
  res.json({ success: true, data: updated });
});

// ── Driver operational status / suspension history ──────────────────────────
const STATUS_MANAGERS = new Set(['SUPER_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER']);

export const changeDriverStatus = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  await guard(req, driver.companyId);
  // HR / TM / OM for any driver; a Transport Coordinator for their own (and team) drivers.
  if (!STATUS_MANAGERS.has(req.user.role)) {
    const ownCoordinatorId = await coordinatorEmployeeId(req);
    if (!ownCoordinatorId || !(await isCoordinatorsDriver({ driver, coordinatorId: ownCoordinatorId }))) {
      throw ApiError.forbidden('Only HR, Transport/Operations Managers, or the driver\'s own Transport Coordinator can change a driver\'s status');
    }
  }
  const newStatus = String(req.body.status || '').toUpperCase();
  const valid = ['AVAILABLE', 'ASSIGNED', 'ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'];
  if (!valid.includes(newStatus)) throw ApiError.badRequest('Invalid driver status');
  // HR owns its own restrictions. A suspension or off-boarding decided in
  // HR/Payroll cannot be undone here — only HR can lift it. Progress notes are
  // still allowed (see addDriverStatusProgress), so Fleet can record follow-up.
  const hrLock = await prisma.driverStatusHistory.findFirst({
    where: { driverId: driver.id, resolvedAt: null, hrLocked: true },
    orderBy: { createdAt: 'desc' },
    select: { newStatus: true, reason: true },
  });
  if (hrLock) {
    throw ApiError.forbidden(
      `This driver is ${String(hrLock.newStatus).replace(/_/g, ' ').toLowerCase()} by HR${hrLock.reason ? ` — ${hrLock.reason}` : ''}. `
      + 'Only HR/Payroll can change it; Fleet cannot reverse an HR decision. You can still add a progress note.',
    );
  }
  if (newStatus === 'AVAILABLE') {
    const activeTrip = await prisma.trip.findFirst({ where: { driverId: driver.id, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, select: { number: true, status: true } });
    if (activeTrip) throw ApiError.conflict(`Driver is still on active trip ${activeTrip.number} (${activeTrip.status}). End or cancel the trip first; FleetOps will then return the driver to AVAILABLE automatically.`);
  }
  const reason = String(req.body.reason || '').trim();
  if (newStatus === 'SUSPENDED' && reason.length < 5) throw ApiError.badRequest('A clear suspension reason is required');
  if (['TERMINATED', 'INACTIVE', 'ON_LEAVE', 'MEDICAL_RESTRICTION'].includes(newStatus) && reason.length < 3) throw ApiError.badRequest('Say why (a short reason)');
  const periodFrom = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : new Date();
  const periodTo = req.body.effectiveTo ? new Date(req.body.effectiveTo) : null;
  if (periodTo && periodTo < periodFrom) throw ApiError.badRequest('The end date must be after the start date');
  if (periodTo && !TEMPORARY_STATUSES.includes(newStatus)) throw ApiError.badRequest('Only leave, suspension and medical restriction have an end date');
  const becomesFormer = FORMER_STATUSES.includes(newStatus);
  if (becomesFormer && driver.assignedVehicleId) {
    const onTrip = await prisma.trip.findFirst({ where: { driverId: driver.id, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, select: { number: true } });
    if (onTrip) throw ApiError.conflict(`Driver is on active trip ${onTrip.number}. End the trip or change the truck's driver first, then mark them ${newStatus.toLowerCase()}.`);
  }
  if (driver.opStatus === newStatus && !req.body.progressNote) throw ApiError.badRequest('The driver already has this status');
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    // Lock the truck (if any), then the driver, and re-check the state read
    // above so two status changes at once cannot both apply on a stale status.
    if (driver.assignedVehicleId) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${driver.assignedVehicleId} FOR UPDATE`;
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driver.id} FOR UPDATE`;
    const fresh = await tx.driverProfile.findUnique({ where: { id: driver.id }, select: { opStatus: true, assignedVehicleId: true, category: true, deletedAt: true } });
    if (!fresh || fresh.deletedAt) throw ApiError.notFound('Driver not found');
    if (fresh.opStatus !== driver.opStatus || (fresh.assignedVehicleId || null) !== (driver.assignedVehicleId || null) || fresh.category !== driver.category) {
      throw ApiError.conflict('This driver was just changed by someone else. Refresh and try again.');
    }
    if (newStatus === 'AVAILABLE' || newStatus === 'ASSIGNED') {
      await tx.driverStatusHistory.updateMany({ where: { driverId: driver.id, resolvedAt: null }, data: { resolvedAt: now, effectiveTo: now } });
    }
    const history = await tx.driverStatusHistory.create({ data: {
      companyId: driver.companyId, driverId: driver.id, previousStatus: driver.opStatus, newStatus,
      actionType: newStatus === 'AVAILABLE' || newStatus === 'ASSIGNED' ? 'REINSTATEMENT' : 'STATUS_CHANGE',
      reason: reason || `Status changed to ${newStatus}`, progressNote: req.body.progressNote || null,
      effectiveFrom: req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : now,
      effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : null,
      createdById: req.user.id,
    } });
    // Terminated or inactive: off the truck (the exchange history keeps where they were) and out of the reserve pool.
    if (becomesFormer) await releaseDriverFromTruck(tx, driver, `Driver ${newStatus.toLowerCase()}${reason ? `: ${reason}` : ''}`, req.user.id);
    const updated = await tx.driverProfile.update({ where: { id: driver.id }, data: { opStatus: newStatus, updatedById: req.user.id, ...(becomesFormer && driver.category === 'RESERVE' ? { category: 'GENERAL' } : {}) } });
    return { updated, history };
  });
  if (driver.employeeId) {
    const employee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } });
    if (employee?.userId) await notify({ userId: employee.userId, type: 'FLEET', title: `Driver status: ${newStatus.replace(/_/g, ' ')}`, message: reason || 'Your operational driver status was updated.', link: '/fleet/driver' });
  }
  if (driver.assignedCoordinatorId) {
    const coordinator = await prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { userId: true } });
    if (coordinator?.userId) await notify({
      userId: coordinator.userId, type: 'FLEET', title: `Assigned driver status: ${newStatus.replace(/_/g, ' ')}`,
      message: reason || 'A driver under your responsibility has an updated operational status.', link: '/fleet/drivers',
    });
  }
  await logActivity({ userId: req.user.id, action: 'DRIVER_STATUS_CHANGE', entity: 'DriverProfile', entityId: driver.id, metadata: { previousStatus: driver.opStatus, newStatus, reason }, ipAddress: req.ip });

  // Push status event to HR so it appears in the assignment history.
  if (driver.hrEmployeeCode) {
    const changedBy = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email || '';
    syncDriverStatusNoteToHr(driver.id, {
      newStatus, reason, changedBy, fleetEventId: result.history?.id || '',
    }).catch(() => {});
  }

  res.json({ success: true, data: result });
});

export const addDriverStatusProgress = asyncHandler(async (req, res) => {
  if (!STATUS_MANAGERS.has(req.user.role)) throw ApiError.forbidden('Only HR, Transport Manager or Operations Manager can update driver restriction progress');
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  await guard(req, driver.companyId);
  const note = String(req.body.progressNote || '').trim();
  if (note.length < 3) throw ApiError.badRequest('progressNote is required');
  const current = await prisma.driverStatusHistory.findFirst({ where: { driverId: driver.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!current) throw ApiError.badRequest('This driver has no active restriction to update');
  const history = await prisma.driverStatusHistory.create({ data: {
    companyId: driver.companyId, driverId: driver.id, previousStatus: driver.opStatus, newStatus: driver.opStatus,
    actionType: 'PROGRESS_UPDATE', reason: current.reason, progressNote: note, effectiveFrom: new Date(), createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: history });
});

// ── QR management ────────────────────────────────────────────────────────────
export const qrForEntity = asyncHandler(async (req, res) => {
  const { entityType, id } = req.params;
  const model = entityType === 'vehicle' ? 'vehicle' : 'trailer';
  const ent = await prisma[model].findUnique({ where: { id } });
  if (!ent) throw ApiError.notFound('Not found');
  await guard(req, ent.companyId);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const coordinatorId = await coordinatorEmployeeId(req);
    if (entityType === 'vehicle') {
      if (!(await canCoordinatorOperateVehicle({ companyId: ent.companyId, vehicleId: ent.id, coordinatorId }))) throw ApiError.forbidden('You can only print QR codes for trucks currently under your operational responsibility');
    } else {
      let vehicleId = ent.assignedVehicleId || null;
      if (!vehicleId) vehicleId = (await prisma.vehicleTrailerAssignment.findFirst({ where: { trailerId: ent.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { vehicleId: true } }))?.vehicleId || null;
      if (!vehicleId || !(await canCoordinatorOperateVehicle({ companyId: ent.companyId, vehicleId, coordinatorId }))) throw ApiError.forbidden('You can only print QR codes for trailers hooked to trucks currently under your operational responsibility');
    }
  }
  const qr = await ensureQr(entityType.toUpperCase(), id, ent.companyId);
  const company = await prisma.company.findUnique({
    where: { id: ent.companyId },
    select: { name: true, shortName: true, logoUrl: true, brandPrimary: true, brandSecondary: true, brandAccent: true },
  });
  res.json({ success: true, data: {
    token: qr.token,
    publicUrl: `${publicBase(req)}/fleet/qr/${qr.token}`,
    entityType: qr.entityType,
    scanCount: qr.scanCount,
    registrationNumber: ent.registrationNumber,
    company,
  } });
});

/**
 * GET /fleet/drivers/enrollment-queue
 * List unlinked external Fleet drivers that have been pushed to HR for enrollment.
 * Shows name, truck, licence, and current HR enrollment status fetched from HR.
 * Accessible by TM and OM (fleet.driver.manage).
 */
export const listEnrollmentQueue = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId || companyId === 'ALL') throw ApiError.badRequest('Select a company first');
  await guard(req, companyId);

  // Get all unlinked (no hrEmployeeCode) external drivers for this company
  const externalDrivers = await prisma.driverProfile.findMany({
    where: {
      companyId,
      deletedAt: null,
      employeeId: null,         // no linked HR employee in Fleet
      hrEmployeeCode: null,     // not yet enrolled
    },
    include: {
      assignedVehicle: { select: { registrationNumber: true, make: true, model: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const data = externalDrivers.map((d) => ({
    id: d.id,
    name: d.externalName || d.licenceName || d.operationalName || 'Unknown',
    phone: d.externalPhone || d.operationalPhone || null,
    licenceNumber: d.licenceNumber || null,
    licenceClass: d.licenceClass || null,
    licenceExpiry: d.licenceExpiry || null,
    passportNumber: d.passportNumber || null,
    nationality: d.nationality || null,
    opStatus: d.opStatus,
    vehicle: d.assignedVehicle ? {
      registrationNumber: d.assignedVehicle.registrationNumber,
      make: d.assignedVehicle.make,
      model: d.assignedVehicle.model,
    } : null,
    hrEnrolled: false,
    createdAt: d.createdAt,
  }));

  res.json({ success: true, data, meta: { total: data.length, companyId } });
});

/**
 * POST /fleet/drivers/sync-to-hr
 * Push ALL unlinked external drivers for this company to HR with auto_enroll=true.
 * Use once to retroactively populate HR's Driver → Truck & Trailer page.
 * Accessible by Super Admin and TM.
 */
export const syncAllDriversToHr = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId;
  if (!companyId || companyId === 'ALL') throw ApiError.badRequest('Select a company first');
  await guard(req, companyId);
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  if (!company?.name) throw ApiError.badRequest('Could not resolve the selected Fleet company');

  // Match Fleet-only profiles to existing HR drivers by exact name and
  // company first. Enroll only profiles HR confirms are genuinely new.
  const syncProfiles = await prisma.driverProfile.findMany({
    where: { companyId, deletedAt: null, hrEmployeeCode: null, isActive: true },
    select: {
      id: true, externalName: true, operationalName: true, operationalPhone: true,
      licenceName: true, licenceNumber: true, externalPhone: true,
      assignedVehicleId: true, assignedCoordinatorId: true, opStatus: true,
    },
  });
  const linkedProfiles = await prisma.driverProfile.findMany({
    where: { companyId, deletedAt: null, hrEmployeeCode: { not: null }, isActive: true },
    select: {
      id: true, hrEmployeeCode: true, externalName: true, operationalName: true,
      operationalPhone: true, licenceName: true, licenceNumber: true, externalPhone: true,
      assignedVehicleId: true, assignedCoordinatorId: true, opStatus: true,
    },
  });
  const allProfiles = [...syncProfiles, ...linkedProfiles];
  const payloadByDriverId = await currentHrAssignmentPayloads(allProfiles, company.name);

  let pushed = 0;
  let skipped = 0;
  let ignored = 0;
  let updated = 0;
  const errors = [];
  const handledDriverIds = new Set();
  const { pushTruckAssignment } = await import('../services/hrClient.js');

  for (const driver of syncProfiles) {
    try {
      const payload = payloadByDriverId.get(driver.id);
      if (/^(tba|shunting|unknown|unknown driver|n\/?a|none)$/i.test(payload.employee_name.trim())) {
        ignored++;
        handledDriverIds.add(driver.id);
        continue;
      }
      const match = await pushTruckAssignment('', payload);
      if (!match) throw new Error('HR assignment endpoint was not found.');
      if (match.linked && match.employee_code) {
        await prisma.driverProfile.update({ where: { id: driver.id }, data: { hrEmployeeCode: match.employee_code, updatedById: req.user.id } });
        updated++;
        handledDriverIds.add(driver.id);
        continue;
      }
      if (match.match_status === 'ambiguous') {
        throw new Error(match.detail || 'Several HR employees match this name; link the driver manually to avoid changing the wrong record.');
      }
      if (match.match_status !== 'not_found') {
        throw new Error(match.detail || 'HR could not match this driver.');
      }

      const enrollment = await pushExternalDriverToHr(driver, companyId, { autoEnroll: true });
      if (!enrollment?.auto_enrolled || !enrollment.employee_code) {
        throw new Error(enrollment?.detail || 'HR did not enroll this new driver.');
      }
      await prisma.driverProfile.update({ where: { id: driver.id }, data: { hrEmployeeCode: enrollment.employee_code, updatedById: req.user.id } });
      const assignment = await pushTruckAssignment(enrollment.employee_code, payload);
      if (assignment?.linked === false) throw new Error(assignment.detail || 'HR enrolled the driver but did not save the current assignment.');
      if (assignment?.tc_not_found && !assignment?.tc_synced) throw new Error('Driver and truck/trailer synced, but the TC name could not be saved.');
      pushed++;
      handledDriverIds.add(driver.id);
    } catch (err) {
      skipped++;
      errors.push({ driverId: driver.id, name: driver.externalName || driver.operationalName, error: err.message });
    }
  }

  // 2. Push current truck+trailer for all already-linked drivers
  for (const driver of linkedProfiles) {
    if (handledDriverIds.has(driver.id)) continue;
    if (!driver.hrEmployeeCode) continue;
    try {
      const payload = payloadByDriverId.get(driver.id);
      const hrResult = await pushTruckAssignment(driver.hrEmployeeCode, payload);
      if (hrResult?.linked === false) throw new Error(hrResult.detail || 'HR employee code is not linked.');
      if (hrResult?.tc_not_found && !hrResult?.tc_synced) throw new Error('Truck/trailer synced, but the TC name could not be saved.');
      updated++;
    } catch (err) {
      errors.push({ driverId: driver.id, name: driver.externalName || driver.operationalName, error: err.message });
    }
  }

  logger.info({ companyId, pushed, skipped, updated }, 'syncAllDriversToHr complete');
  res.json({ success: true, pushed, skipped, ignored, updated, failed: errors.length, errors: errors.slice(0, 20) });
});

// GET /fleet/drivers/duplicate-check?licenceNumber=&passportNumber=&phone=&name=&excludeId=
// Warns while typing on the add-driver forms (web and mobile). Saving still refuses a duplicate.
export const checkDriverDuplicate = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId;
  await guard(req, companyId);
  const q = req.query;
  const found = await findDuplicateDriver(companyId, {
    licenceNumber: q.licenceNumber, passportNumber: q.passportNumber, externalPhone: q.phone, name: q.name,
  }, q.excludeId || null);
  res.json({ success: true, data: found ? { driverId: found.profile.id, message: found.reason } : null });
});

// GET /fleet/vehicles/:id/driver-history — who drove this truck, when, who changed it and why.
export const vehicleDriverHistory = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.id }, select: { id: true, companyId: true, deletedAt: true } });
  if (!v || v.deletedAt) throw ApiError.notFound('Truck not found');
  if (!(await canAccessFleetCompany(req.user, v.companyId))) throw ApiError.forbidden('No fleet access');
  const own = await coordinatorTruckIds(req.user); // null for anyone but a TC
  if (own && !own.includes(v.id) && !(await seesWholeRegister(req.user, v.companyId))) throw ApiError.forbidden('This truck is not one of yours');
  res.json({ success: true, data: await truckDriverHistory(v.id) });
});


// GET /fleet/drivers/:id/documents — the licence and passport with their files, and whether this person may change them.
export const listDriverDocuments = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  const access = await driverDocAccess(req.user, driver);
  if (!access.view) throw ApiError.forbidden('You can see the documents of your own drivers only');
  res.json({ success: true, data: { canEdit: access.edit, documents: await driverDocuments(driver) } });
});

// PUT /fleet/drivers/:id/documents/:type { number, expiryDate, fileUrl?, fileKey?, removeFile? } — a new licence or passport.
export const updateDriverDocument = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  const access = await driverDocAccess(req.user, driver);
  if (!access.edit) throw ApiError.forbidden('You can change the documents of your own drivers only');
  const type = String(req.params.type || '').toUpperCase();
  const doc = await saveDriverDocument(driver, type, req.body || {}, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'DriverDocument', entityId: doc.id, metadata: { driverId: driver.id, type, number: doc.number, expiryDate: doc.expiryDate, newFile: Boolean(req.body?.fileUrl) }, ipAddress: req.ip });
  askComplianceToCheck({ companyId: driver.companyId, ownerType: 'DRIVER', ownerId: driver.id, label: driver.externalName || driver.operationalName || driver.licenceName || 'driver', document: type === 'PASSPORT' ? 'passport' : 'driving licence', uploaderId: req.user.id }).catch(() => {});
  res.json({ success: true, data: await driverDocuments(await prisma.driverProfile.findUnique({ where: { id: driver.id } })) });
});


// GET /fleet/vehicles/:id/card, /fleet/trailers/:id/card — the registration card and who may change it.
const cardOwner = (req) => (String(req.originalUrl || req.path).includes('/trailers/') ? 'TRAILER' : 'VEHICLE');
export const getAssetCard = asyncHandler(async (req, res) => {
  const ownerType = cardOwner(req);
  const asset = await loadAsset(ownerType, req.params.id);
  const access = await cardAccess(req.user, ownerType, asset);
  if (!access.view) throw ApiError.forbidden('You can see the cards of your own trucks and trailers only');
  res.json({ success: true, data: { canEdit: access.edit, ...(await currentCard(ownerType, asset)) } });
});

// PUT /fleet/vehicles/:id/card, /fleet/trailers/:id/card { fileUrl, fileKey, fileName, mimeType, number?, expiryDate? }
export const saveAssetCard = asyncHandler(async (req, res) => {
  const ownerType = cardOwner(req);
  const asset = await loadAsset(ownerType, req.params.id);
  const access = await cardAccess(req.user, ownerType, asset);
  if (!access.edit) throw ApiError.forbidden('Only the person who added it, its TC, the Fleet Register duty, managers or Compliance can change the card');
  const doc = await saveCard(req.user, ownerType, asset, req.body || {});
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'ComplianceDocument', entityId: doc.id, metadata: { ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber, typeCode: 'REGISTRATION', newFile: Boolean(req.body?.fileUrl) }, ipAddress: req.ip });
  askComplianceToCheck({ companyId: asset.companyId, ownerType, ownerId: asset.id, label: asset.registrationNumber, document: 'registration card', uploaderId: req.user.id }).catch(() => {});
  res.json({ success: true, data: { canEdit: true, ...(await currentCard(ownerType, asset)) } });
});


// GET /fleet/trailers/:id/360 — trailer details: the truck it is on, compliance and hook history.
export const trailer360 = asyncHandler(async (req, res) => {
  const trailer = await trailerAccess(req.user, req.params.id);
  res.json({ success: true, data: await getTrailer360(trailer) });
});
