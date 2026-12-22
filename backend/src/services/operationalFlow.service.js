import crypto from 'node:crypto';
import { coordinatorTruckIds } from './fleet/coordinatorTrucks.js';
import prisma from '../config/prisma.js';
import { notify } from './notification.service.js';
import { accessibleCompanyIds, activeCompanyIds } from '../utils/companyScope.js';
import { accessibleFleetCompanyIds, fleetPermissionsForUser, fleetPermissionScopeWhere, seesWholeRegister } from '../utils/fleetAccess.js';
import { coordinatorEmployeeForUser, activeTemporaryAssignmentsForCoordinator, activeTemporaryAssignmentForVehicle } from './fleet/responsibility.service.js';
import { getMyDesk, getControlTower, getOperationsIntelligence, getOperationalReadiness } from './connectedOperations.service.js';
import { buildComplianceAssetRows } from './fleet/compliance.service.js';
import { logActivity } from '../utils/activity.js';
import { cached, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';

const DAY = 864e5;
const OPEN_ACTION_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED', 'COMPLETED'];
const ACTIVE_TRIP_STATUSES = ['DRAFT','AWAITING_APPROVAL','OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','SUSPENDED'];
const CLOSED_SHEQ = ['RESOLVED','CLOSED','REJECTED','CANCELLED'];
const CLOSED_WORKSHOP = ['RELEASED'];

const MODULE_ROLE_ACCESS = {
  ICT: ['SUPER_ADMIN','ICT_ADMIN','ICT_TECHNICIAN','GENERAL_MANAGER','GCEO'],
  SHEQ: ['SUPER_ADMIN','SHEQ_MANAGER','SHEQ_OFFICER','GENERAL_MANAGER','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GCEO'],
  FLEET: ['SUPER_ADMIN','TRANSPORT_COORDINATOR','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','DRIVER'],
  WORKSHOP: ['SUPER_ADMIN','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO'],
  COMPLIANCE: ['SUPER_ADMIN','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO'],
  HR: ['SUPER_ADMIN','HR_MANAGER','GENERAL_MANAGER','GCEO'],
  TREASURY: ['SUPER_ADMIN','TREASURY','GCFO','FINANCE_MANAGER','FINANCE_OFFICER', 'FINANCE_ASSISTANT','GENERAL_MANAGER','GCEO','TREASURY_MANAGER','TREASURY_ASSISTANT'],
  // Trip Control departments.
  FUEL: ['SUPER_ADMIN','FUEL_MANAGER','FUEL_OFFICER','FUEL_ASSISTANT','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO'],
  FINANCE: ['SUPER_ADMIN','GCFO','FINANCE_MANAGER','FINANCE_OFFICER','FINANCE_ASSISTANT','GENERAL_MANAGER','GCEO'],
  COMMERCIAL: ['SUPER_ADMIN','TRANSPORT_MANAGER','OPERATIONS_MANAGER','FINANCE_MANAGER','GCFO','GENERAL_MANAGER','GCEO'],
};

// Notification recipients are intentionally narrower than read-access roles.
// Management can see cross-module exceptions in the Control Tower, but routine
// operational alerts first go to the team/person expected to act.
const MODULE_RECIPIENT_ROLES = {
  ICT: ['ICT_ADMIN','ICT_TECHNICIAN'],
  SHEQ: ['SHEQ_MANAGER','SHEQ_OFFICER'],
  FLEET: ['TRANSPORT_MANAGER','OPERATIONS_MANAGER'],
  WORKSHOP: [],
  COMPLIANCE: [],
  HR: ['HR_MANAGER'],
  TREASURY: ['TREASURY','FINANCE_MANAGER','FINANCE_OFFICER', 'FINANCE_ASSISTANT','GCFO','TREASURY_MANAGER'],
  FUEL: ['FUEL_MANAGER','FUEL_OFFICER'],
  FINANCE: ['FINANCE_MANAGER','FINANCE_OFFICER'],
  // No commercial role exists: rates are set by transport/operations managers with Finance.
  COMMERCIAL: ['TRANSPORT_MANAGER','OPERATIONS_MANAGER','FINANCE_MANAGER'],
};

const titleCase = (s='') => String(s).replace(/_/g,' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
const daysLeft = (d) => d ? Math.ceil((new Date(d).getTime() - Date.now()) / DAY) : null;
const priorityRank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const INTERNAL_OPERATIONAL_ROLES = new Set(['SUPER_ADMIN','GCEO','GCFO','GENERAL_MANAGER','OPERATIONS_MANAGER','TRANSPORT_MANAGER','SHEQ_MANAGER','ICT_ADMIN','HR_MANAGER','FINANCE_MANAGER','FINANCE_OFFICER', 'FINANCE_ASSISTANT','TREASURY','DEPARTMENT_MANAGER']);
const isManager = (role) => ['SUPER_ADMIN','TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','GCFO'].includes(role);

async function companyIdsFor(user, actingCompanyId = null, fleetOnly = false) {
  let ids = fleetOnly ? await accessibleFleetCompanyIds(user).catch(() => []) : await accessibleCompanyIds(user).catch(() => []);
  if (ids === 'ALL') {
    if (actingCompanyId) return [actingCompanyId];
    return activeCompanyIds();
  }
  if (!Array.isArray(ids)) ids = [];
  if (actingCompanyId && ids.includes(actingCompanyId)) return [actingCompanyId];
  return ids;
}

async function moduleAccess(user) {
  const grants = await fleetPermissionsForUser(user).catch(() => []);
  const modules = new Set();
  for (const [m, roles] of Object.entries(MODULE_ROLE_ACCESS)) if (roles.includes(user.role)) modules.add(m);
  if (grants.some(p => p.startsWith('fleet.workshop.'))) modules.add('WORKSHOP');
  if (grants.some(p => p.startsWith('fleet.compliance.'))) modules.add('COMPLIANCE');
  if (grants.some(p => p.startsWith('fleet.fuel.'))) modules.add('FUEL');
  if (grants.some(p => p.startsWith('fleet.cargo.rate'))) modules.add('COMMERCIAL');
  // Having Fleet read-awareness (for example a Compliance Officer who can see
  // trucks) must not make that user responsible for every Fleet action. Only
  // operational Fleet grants count as FLEET responsibility on My Desk.
  const fleetResponsibilityPrefixes = [
    'fleet.trip.', 'fleet.fuel.', 'fleet.myfleet.', 'fleet.handover.',
    'fleet.vehicle.operational.', 'fleet.coordinator.', 'fleet.driver.assign',
    'fleet.driver.operational.', 'fleet.tracking.verify', 'fleet.mileage.',
    'fleet.expense.', 'fleet.earning.', 'fleet.cargo.'
  ];
  if (grants.some(p => fleetResponsibilityPrefixes.some(prefix => p.startsWith(prefix)))) modules.add('FLEET');
  return { modules, grants };
}

async function fleetVehicleIdsForUser(user, actingCompanyId = null) {
  const companyIds = await companyIdsFor(user, actingCompanyId, true);
  if (!companyIds.length) return { companyIds, vehicleIds: [] };
  if (user.role === 'TRANSPORT_COORDINATOR') {
    const emp = await coordinatorEmployeeForUser(user.id).catch(() => null);
    if (!emp) return { companyIds, vehicleIds: [] };
    const permanent = await prisma.vehicle.findMany({ where: { companyId: emp.companyId, assignedCoordinatorId: emp.id, deletedAt: null, isActive: true }, select: { id: true } }).catch(() => []);
    const incoming = await activeTemporaryAssignmentsForCoordinator({ companyId: emp.companyId, coordinatorId: emp.id }).catch(() => []);
    return { companyIds: [emp.companyId], vehicleIds: [...new Set([...permanent.map(x => x.id), ...incoming.map(x => x.vehicleId)])] };
  }
  if (user.role === 'DRIVER') {
    const emp = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } }).catch(() => null);
    const d = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, companyId: emp.companyId, deletedAt: null }, select: { assignedVehicleId: true } }).catch(() => null) : null;
    return { companyIds: emp?.companyId ? [emp.companyId] : companyIds, vehicleIds: d?.assignedVehicleId ? [d.assignedVehicleId] : [] };
  }
  const rows = await prisma.vehicle.findMany({ where: { companyId: { in: companyIds }, deletedAt: null, isActive: true }, select: { id: true } }).catch(() => []);
  return { companyIds, vehicleIds: rows.map(x => x.id) };
}

function suggestedAction(item) {
  const code = String(item.code || item.actionCode || item.id || '').toUpperCase();
  const module = String(item.module || item.targetModule || item.sourceModule || '').toUpperCase();
  const text = `${code} ${item.title || ''} ${item.detail || item.description || ''}`.toUpperCase();
  if (text.includes('COMPLIANCE') || module === 'COMPLIANCE') return { label: 'Start renewal / verify document', owner: 'Compliance', action: 'OPEN_SOURCE' };
  if (text.includes('WAITING_FOR_PARTS')) return { label: 'Confirm parts availability', owner: 'Workshop / Inventory', action: 'OPEN_SOURCE' };
  if (module === 'WORKSHOP') return { label: 'Review job / release requirement', owner: 'Workshop', action: 'OPEN_SOURCE' };
  if (module === 'SHEQ') return { label: 'Review risk / CAPA action', owner: 'SHEQ', action: 'OPEN_SOURCE' };
  if (module === 'ICT' || text.includes('TRACKER')) return { label: 'Check device / connectivity', owner: 'ICT', action: 'OPEN_SOURCE' };
  if (text.includes('DELAY')) return { label: 'Contact driver and update ETA', owner: 'Fleet', action: 'OPEN_SOURCE' };
  if (text.includes('DELIVERED') || text.includes('OFFLOAD')) return { label: 'Review closeout / POD', owner: 'TC', action: 'OPEN_SOURCE' };
  if (text.includes('FUEL')) return { label: 'Review fuel evidence and variance', owner: 'Fleet / Fuel', action: 'OPEN_SOURCE' };
  return { label: 'Open and review', owner: item.owner || module || 'Responsible team', action: 'OPEN_SOURCE' };
}

async function actionVisibleWhere(user, actingCompanyId = null) {
  const companyIds = await companyIdsFor(user, actingCompanyId, false);
  const { modules } = await moduleAccess(user);
  const base = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };

  // Row-scoped Fleet users must never inherit every action in the company simply
  // because their role includes the FLEET module. Their operational desk follows
  // the same truck responsibility boundaries as My Fleet / My Truck.
  if (['TRANSPORT_COORDINATOR', 'DRIVER'].includes(user.role)) {
    const { vehicleIds } = await fleetVehicleIdsForUser(user, actingCompanyId);
    const scoped = vehicleIds.length ? vehicleIds : ['__none__'];
    let ownDriverId = null;
    if (user.role === 'DRIVER') {
      const emp = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } }).catch(() => null);
      const driver = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, companyId: emp.companyId, deletedAt: null }, select: { id: true } }).catch(() => null) : null;
      ownDriverId = driver?.id || null;
    }
    return {
      ...base,
      OR: [
        { assignedUserId: user.id },
        { requestedById: user.id },
        { AND: [
          { targetModule: 'FLEET' },
          { OR: [
            { vehicleId: { in: scoped } },
            ...(ownDriverId ? [{ driverId: ownDriverId }] : []),
          ] },
        ] },
      ],
    };
  }

  return {
    ...base,
    OR: [
      { assignedUserId: user.id },
      { requestedById: user.id },
      ...(modules.size ? [{ targetModule: { in: [...modules] } }] : []),
    ],
  };
}


export async function canAccessOperationalEntity({ user, actingCompanyId = null, entityType, entityId }) {
  if (!['TRANSPORT_COORDINATOR','DRIVER'].includes(user.role)) return true;
  const { vehicleIds } = await fleetVehicleIdsForUser(user, actingCompanyId);
  const allowed = new Set(vehicleIds);
  const t = String(entityType || '').toUpperCase();
  if (t === 'VEHICLE' || t === 'TRUCK' || t === 'TRAILER') {
    if (t !== 'TRAILER' && allowed.has(entityId)) return true;
    // A TC who looks after the Fleet Register may talk about any truck or trailer they can open.
    if (user.role === 'TRANSPORT_COORDINATOR' && await seesWholeRegister(user, actingCompanyId || null)) return true;
    if (t !== 'TRAILER') return false;
  }
  if (t === 'DRIVER') {
    const d = await prisma.driverProfile.findUnique({ where:{id:entityId}, select:{assignedVehicleId:true,employeeId:true,assignedCoordinatorId:true,category:true} }).catch(()=>null);
    if (!d) return false;
    if (allowed.has(d.assignedVehicleId)) return true;
    // A TC may also talk about their own drivers without a truck, and reserve-pool drivers
    // (any TC may pick them) — the same drivers Driver 360 lets them open.
    if (user.role === 'TRANSPORT_COORDINATOR') {
      if (d.category === 'RESERVE' && !d.assignedVehicleId) return true;
      const me = await coordinatorEmployeeForUser(user.id);
      if (me && d.assignedCoordinatorId === me.id) return true;
    }
    if (user.role === 'DRIVER' && d.employeeId) {
      const emp = await prisma.employee.findUnique({ where:{id:d.employeeId}, select:{userId:true} }).catch(()=>null);
      return emp?.userId === user.id;
    }
    return false;
  }
  if (t === 'TRIP') { const x=await prisma.trip.findUnique({where:{id:entityId},select:{vehicleId:true,driverId:true}}).catch(()=>null); return !!x && allowed.has(x.vehicleId); }
  if (t === 'WORKSHOP_JOB') { const x=await prisma.workshopJob.findUnique({where:{id:entityId},select:{vehicleId:true}}).catch(()=>null); return !!x && allowed.has(x.vehicleId); }
  if (t === 'SHEQ_CASE') { const x=await prisma.serviceReport.findUnique({where:{id:entityId},select:{relatedVehicleId:true,relatedDriverId:true}}).catch(()=>null); if(!x)return false; if(x.relatedVehicleId&&allowed.has(x.relatedVehicleId))return true; if(user.role==='DRIVER'&&x.relatedDriverId){ const d=await prisma.driverProfile.findUnique({where:{id:x.relatedDriverId},select:{employeeId:true}}).catch(()=>null); const e=d?.employeeId?await prisma.employee.findUnique({where:{id:d.employeeId},select:{userId:true}}).catch(()=>null):null; return e?.userId===user.id;} return false; }
  if (t === 'TRAILER') { const a=await prisma.vehicleTrailerAssignment.findFirst({where:{trailerId:entityId,unassignedAt:null,vehicleId:{in:vehicleIds.length?vehicleIds:['__none__']}},select:{id:true}}).catch(()=>null); return !!a; }
  if (t === 'COMPLIANCE_DOCUMENT') {
    const d=await prisma.complianceDocument.findUnique({where:{id:entityId},select:{vehicleId:true,trailerId:true,driverId:true}}).catch(()=>null); if(!d)return false;
    if(d.vehicleId&&allowed.has(d.vehicleId))return true;
    if(d.trailerId){const a=await prisma.vehicleTrailerAssignment.findFirst({where:{trailerId:d.trailerId,unassignedAt:null,vehicleId:{in:vehicleIds.length?vehicleIds:['__none__']}},select:{id:true}}).catch(()=>null);if(a)return true;}
    return false;
  }
  if (t === 'ACTION_REQUEST') { const where=await actionVisibleWhere(user,actingCompanyId); return !!(await prisma.operationalActionRequest.findFirst({where:{id:entityId,...where},select:{id:true}}).catch(()=>null)); }
  return false;
}

export async function listActionRequests({ user, actingCompanyId = null, status = null, limit = 100 }) {
  const where = await actionVisibleWhere(user, actingCompanyId);
  if (status) where.status = status;
  const rows = await prisma.operationalActionRequest.findMany({ where, orderBy: [{ priority: 'asc' }, { dueAt: 'asc' }, { createdAt: 'desc' }], take: Math.min(300, Number(limit || 100)) }).catch(() => []);
  return rows.sort((a,b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || new Date(a.dueAt || '2999-01-01') - new Date(b.dueAt || '2999-01-01'));
}

/**
 * Open operational requests that wait on this person: assigned to them, or to
 * their department with nobody named. Requests they raised themselves are left
 * out (they are waiting on others). Read by the E-Office Action Centre so one
 * list shows both kinds of work.
 */
export async function requestsForMe(user, actingCompanyId = null) {
  const rows = await listActionRequests({ user, actingCompanyId, limit: 100 });
  return rows.filter((r) => OPEN_ACTION_STATUSES.includes(r.status)
    && (r.assignedUserId === user.id || (r.requestedById !== user.id && !r.assignedUserId)));
}

const OFFICE_PRIORITY = { URGENT: 'CRITICAL', HIGH: 'HIGH', NORMAL: 'MEDIUM', LOW: 'LOW' };

/** E-Office items waiting on this person, as desk items (module OFFICE); none when E-Office is off. */
export async function officeItems(user) {
  try {
    const { getModuleVisibility } = await import('./moduleVisibility.service.js');
    if (user.companyId && (await getModuleVisibility(user.companyId)).documents === false) return [];
    const { actionCentre } = await import('./docCentre/actionCentre.service.js');
    const { items } = await actionCentre(user, { kind: 'ACTION' });
    return items.filter((x) => x.category !== 'OPERATIONS').map((x) => ({
      id: `office:${x.key}`, module: 'OFFICE', officeCategory: x.category, severity: x.priority === 'URGENT' ? 'CRITICAL' : 'ACTION_REQUIRED',
      title: x.title, detail: [x.what, x.forUser ? `for ${x.forUser}` : null].filter(Boolean).join(' · '), link: x.link, dueAt: x.dueAt, overdue: !!x.overdue,
      at: x.at, priority: OFFICE_PRIORITY[x.priority] || 'MEDIUM', reference: x.reference || null,
    }));
  } catch { return []; }
}

async function recipientIdsForModule(companyId, module, assignedUserId = null, context = {}) {
  if (assignedUserId) return [assignedUserId];
  const ids = new Set();

  // Fleet actions tied to a truck go to the people responsible for that truck,
  // not every coordinator in the company. During a handover the temporary TC is
  // operationally responsible; the permanent TC remains visible for awareness.
  if (module === 'FLEET' && context.vehicleId) {
    const vehicle = await prisma.vehicle.findFirst({ where:{ id:context.vehicleId, companyId, deletedAt:null }, select:{assignedCoordinatorId:true} }).catch(()=>null);
    const temporary = await activeTemporaryAssignmentForVehicle({ companyId, vehicleId:context.vehicleId }).catch(()=>null);
    const employeeIds = [...new Set([temporary?.temporaryCoordinatorId, vehicle?.assignedCoordinatorId].filter(Boolean))];
    if (employeeIds.length) {
      const employees = await prisma.employee.findMany({ where:{id:{in:employeeIds},deletedAt:null,isActive:true}, select:{userId:true} }).catch(()=>[]);
      for (const e of employees) if (e.userId) ids.add(e.userId);
    }
  }

  const roles = MODULE_RECIPIENT_ROLES[module] || [];
  if (!ids.size || module !== 'FLEET') {
    const users = roles.length ? await prisma.user.findMany({
      where: { isActive: true, role: { in: roles }, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] },
      select: { id: true }, take: 30,
    }).catch(() => []) : [];
    users.forEach(u => ids.add(u.id));
  }

  if (module === 'COMPLIANCE' || module === 'WORKSHOP') {
    const perms = module === 'COMPLIANCE' ? ['fleet.compliance.manage','fleet.compliance.review'] : ['fleet.workshop.job.manage','fleet.workshop.release'];
    const grantees = await prisma.fleetAccessGrant.findMany({ where: { companyId, isActive: true, permission: { in: perms } }, select: { userId: true }, distinct: ['userId'] }).catch(() => []);
    for (const g of grantees) if (g.userId) ids.add(g.userId);
  }

  // Never silently drop an action because a specialist grant is not seeded yet.
  // Fall back to the smallest sensible management group for the owning module.
  if (!ids.size) {
    const fallbackRoles = module === 'FLEET' ? ['TRANSPORT_MANAGER','OPERATIONS_MANAGER'] : module === 'WORKSHOP' ? ['OPERATIONS_MANAGER','TRANSPORT_MANAGER'] : module === 'COMPLIANCE' ? ['OPERATIONS_MANAGER','TRANSPORT_MANAGER'] : ['GENERAL_MANAGER'];
    const fallback = await prisma.user.findMany({ where:{isActive:true,role:{in:fallbackRoles},OR:[{companyId},{allCompanies:true},{companies:{some:{id:companyId}}}]},select:{id:true},take:10 }).catch(()=>[]);
    fallback.forEach(u=>ids.add(u.id));
  }
  return [...ids];
}

function notificationTypeForModule(module) {
  if (module === 'SHEQ') return 'SHEQ';
  if (module === 'ICT') return 'SYSTEM';
  if (['FLEET','WORKSHOP','COMPLIANCE'].includes(module)) return 'FLEET';
  if (module === 'TREASURY') return 'TREASURY';
  if (module === 'FUEL') return 'FLEET';
  if (module === 'FINANCE') return 'TREASURY';
  if (module === 'COMMERCIAL') return 'FLEET';
  return 'SYSTEM';
}

export async function createActionRequest({ user = null, companyId, sourceModule, targetModule, actionCode = null, sourceType = null, sourceId = null, vehicleId = null, trailerId = null, driverId = null, tripId = null, title, description = null, priority = 'MEDIUM', assignedUserId = null, assignedRole = null, dueAt = null, actionLink = null, verificationRequired = false, autoGenerated = false, metadata = null, dedupeKey = null, silent = false }) {
  if (!companyId || !targetModule || !title) throw new Error('companyId, targetModule and title are required');
  const normalizedTarget = String(targetModule).toUpperCase();
  const key = dedupeKey || (autoGenerated && sourceId && actionCode ? `${companyId}:${String(sourceModule||'SYSTEM').toUpperCase()}:${sourceType||'SOURCE'}:${sourceId}:${normalizedTarget}:${actionCode}` : null);
  let existing = null;
  if (key) {
    existing = await prisma.operationalActionRequest.findUnique({ where: { dedupeKey: key } }).catch(() => null);
    if (existing && OPEN_ACTION_STATUSES.includes(existing.status)) return existing;
  }
  const reference = existing?.reference || `OPS-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const commonData = {
    companyId, dedupeKey: key, sourceModule: String(sourceModule || 'SYSTEM').toUpperCase(), targetModule: normalizedTarget,
    actionCode, sourceType, sourceId, vehicleId, trailerId, driverId, tripId, title, description,
    priority: String(priority || 'MEDIUM').toUpperCase(), assignedUserId, assignedRole, dueAt: dueAt ? new Date(dueAt) : null, actionLink,
    verificationRequired: !!verificationRequired, autoGenerated: !!autoGenerated, metadata,
  };
  // Two sweeps (or a sweep and a user) can get here together. Reopen only a
  // still-closed row, and let the unique dedupeKey decide which create wins;
  // the loser returns the winner's row without notifying again.
  let row;
  if (existing) {
    const reopened = await prisma.operationalActionRequest.updateMany({ where:{ id:existing.id, status:{ notIn: OPEN_ACTION_STATUSES } }, data:{ ...commonData, status:'OPEN', acknowledgedAt:null, acknowledgedById:null, completedAt:null, completedById:null, completionNote:null, verifiedAt:null, verifiedById:null, verificationNote:'Source condition became active again; action automatically reopened.' } });
    if (reopened.count !== 1) return prisma.operationalActionRequest.findUnique({ where: { id: existing.id } });
    row = await prisma.operationalActionRequest.findUnique({ where: { id: existing.id } });
  } else {
    try {
      row = await prisma.operationalActionRequest.create({ data: { ...commonData, reference, requestedById: user?.id || null } });
    } catch (err) {
      if (err?.code === 'P2002' && key) return prisma.operationalActionRequest.findUnique({ where: { dedupeKey: key } });
      throw err;
    }
  }
  await logActivity({ userId:user?.id || null, action:existing?'OPERATIONAL_ACTION_REOPENED':(autoGenerated?'OPERATIONAL_ACTION_AUTO_CREATED':'OPERATIONAL_ACTION_REQUEST'), entity:'OperationalActionRequest', entityId:row.id, metadata:{ companyId, reference:row.reference, sourceModule:row.sourceModule, targetModule:row.targetModule, sourceType, sourceId, priority:row.priority } });
  // `silent`: recorded on the desk without notifying (old history raised by a first sweep).
  const recipients = silent ? [] : await recipientIdsForModule(companyId, normalizedTarget, assignedUserId, { vehicleId, trailerId, driverId, tripId, sourceType, sourceId });
  for (const uid of recipients.slice(0, 20)) {
    await notify({ userId: uid, type: notificationTypeForModule(normalizedTarget), title: `Action required · ${title}`, message: description || `${normalizedTarget} action ${reference} requires attention.`, link: actionLink || '/my-desk', email: false, severity: priority === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', requiresAcknowledgement: priority === 'CRITICAL', groupKey: `ops:${normalizedTarget}:${sourceType || 'action'}:${sourceId || row.id}` }).catch(() => null);
  }
  return row;
}

export async function transitionActionRequest({ user, id, action, note = null }) {
  const row = await prisma.operationalActionRequest.findUnique({ where: { id } });
  if (!row) return null;
  const visible = await actionVisibleWhere(user, null);
  const allowed = await prisma.operationalActionRequest.findFirst({ where: { id, ...visible }, select: { id: true } }).catch(() => null);
  if (!allowed) throw new Error('You do not have access to this action request');
  const now = new Date(); const a = String(action || '').toUpperCase(); const data = {};
  if (a === 'ACKNOWLEDGE') Object.assign(data, { status: 'ACKNOWLEDGED', acknowledgedAt: now, acknowledgedById: user.id });
  else if (a === 'START') Object.assign(data, { status: 'IN_PROGRESS', acknowledgedAt: row.acknowledgedAt || now, acknowledgedById: row.acknowledgedById || user.id });
  else if (a === 'WAIT') Object.assign(data, { status: 'WAITING_SOURCE', completionNote: note || row.completionNote });
  else if (a === 'COMPLETE') {
    if (!String(note || '').trim()) throw new Error('Completion note is required');
    Object.assign(data, { status: row.verificationRequired ? 'COMPLETED' : 'VERIFIED', completedAt: now, completedById: user.id, completionNote: note, ...(row.verificationRequired ? {} : { verifiedAt: now, verifiedById: user.id, verificationNote: 'Verification not required' }) });
  } else if (a === 'VERIFY') {
    if (row.status !== 'COMPLETED') throw new Error('Only completed actions can be verified');
    if (row.completedById === user.id) throw new Error('The person who completed this action cannot verify their own work');
    Object.assign(data, { status: 'VERIFIED', verifiedAt: now, verifiedById: user.id, verificationNote: note || 'Verified' });
  } else if (a === 'RETURN') Object.assign(data, { status: 'RETURNED', verificationNote: note || 'Returned for further action', verifiedById: user.id, verifiedAt: now });
  else if (a === 'CANCEL') Object.assign(data, { status: 'CANCELLED', completionNote: note || 'Cancelled' });
  else throw new Error('Unsupported action transition');
  // Apply only to the status that was checked above (no double verify, no
  // verify racing a return).
  const moved = await prisma.operationalActionRequest.updateMany({ where: { id, status: row.status }, data });
  if (moved.count !== 1) throw new Error('This action request was just changed by someone else — reload and try again');
  const updated = await prisma.operationalActionRequest.findUnique({ where: { id } });
  await logActivity({ userId:user.id, action:`OPERATIONAL_ACTION_${a}`, entity:'OperationalActionRequest', entityId:id, metadata:{ companyId:row.companyId, reference:row.reference, fromStatus:row.status, toStatus:updated.status, note:note || null } });

  // Keep the handoff moving without broadcasting routine state changes to the
  // whole company. Completion that needs independent verification goes to the
  // responsible team; verified/returned work is surfaced back to the requester.
  if (a === 'COMPLETE' && updated.verificationRequired) {
    const verifiers = await recipientIdsForModule(updated.companyId, updated.targetModule, updated.assignedUserId, updated);
    for (const uid of verifiers.filter(uid => uid && uid !== user.id).slice(0, 12)) await notify({ userId:uid, type:notificationTypeForModule(updated.targetModule), title:`Verification required · ${updated.title}`, message:`${updated.reference} was completed and requires an independent verification.`, link:updated.actionLink || '/my-desk', severity:'ACTION_REQUIRED', groupKey:`ops-verify:${updated.id}` }).catch(()=>null);
  }
  if (['VERIFY','RETURN','CANCEL'].includes(a) && updated.requestedById && updated.requestedById !== user.id) {
    await notify({ userId:updated.requestedById, type:notificationTypeForModule(updated.sourceModule), title:`${a === 'VERIFY' ? 'Action verified' : a === 'RETURN' ? 'Action returned' : 'Action cancelled'} · ${updated.title}`, message:note || `${updated.reference} is now ${updated.status}.`, link:updated.actionLink || '/my-desk', severity:a === 'RETURN' ? 'ACTION_REQUIRED' : 'INFO', groupKey:`ops-result:${updated.id}` }).catch(()=>null);
  }
  return updated;
}

export async function addOperationalComment({ user, companyId, entityType, entityId, body, actionRequestId = null, isInternal = false, mentions = null, attachments = null }) {
  if (!String(body || '').trim()) throw new Error('Comment cannot be empty');
  const allowedCompanies = await companyIdsFor(user, null, false);
  if (!allowedCompanies.includes(companyId) && user.role !== 'SUPER_ADMIN') throw new Error('No access to this company');
  if (isInternal && !INTERNAL_OPERATIONAL_ROLES.has(user.role)) throw new Error('You are not allowed to create internal operational notes');
  const internal = !!isInternal;
  const normalizedType = String(entityType).toUpperCase();
  // A SHEQ case has one authoritative conversation: ServiceReportComment.
  // Previously this screen wrote OperationalComment while the reporter screen
  // wrote ServiceReportComment, leaving each side unable to see the other.
  if (normalizedType === 'SHEQ_CASE') {
    const row = await prisma.serviceReportComment.create({
      data: { reportId: entityId, authorId: user.id, body: String(body).trim(), isInternal: internal },
    });
    await logActivity({ userId:user.id, action:'OPERATIONAL_COMMENT', entity:normalizedType, entityId, metadata:{ companyId, commentId:row.id, actionRequestId, isInternal:internal } });
    return { ...row, userId: row.authorId };
  }
  const row = await prisma.operationalComment.create({ data: { companyId, entityType: normalizedType, entityId, actionRequestId, userId: user.id, body: String(body).trim(), isInternal: internal, mentions, attachments } });
  await logActivity({ userId:user.id, action:'OPERATIONAL_COMMENT', entity:normalizedType, entityId, metadata:{ companyId, commentId:row.id, actionRequestId, isInternal:internal } });
  return row;
}

export async function listOperationalComments({ user, companyId, entityType, entityId }) {
  const allowedCompanies = await companyIdsFor(user, null, false);
  if (!allowedCompanies.includes(companyId) && user.role !== 'SUPER_ADMIN') return [];
  const normalizedType = String(entityType).toUpperCase();
  const internalWhere = INTERNAL_OPERATIONAL_ROLES.has(user.role) ? {} : { isInternal:false };
  const operationalRows = await prisma.operationalComment.findMany({ where: { companyId, entityType: normalizedType, entityId, ...internalWhere }, orderBy: { createdAt: 'asc' }, take: 300 }).catch(() => []);
  const serviceRows = normalizedType === 'SHEQ_CASE'
    ? await prisma.serviceReportComment.findMany({ where: { reportId: entityId, ...internalWhere }, orderBy: { createdAt: 'asc' }, take: 300 }).catch(() => [])
    : [];
  // Keep legacy OperationalComment rows visible while all new SHEQ messages
  // are written to the report conversation used by the reporter portal.
  const rows = [
    ...operationalRows,
    ...serviceRows.map((row) => ({ ...row, id: `report-${row.id}`, userId: row.authorId, entityType: normalizedType, entityId })),
  ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).slice(-300);
  const userIds = [...new Set(rows.map(x => x.userId).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, role: true, avatarUrl: true } }).catch(() => []) : [];
  const map = new Map(users.map(x => [x.id,x]));
  return rows.map(x => ({ ...x, user: x.userId ? map.get(x.userId) || null : null }));
}

async function crossModuleActionItems(user, actingCompanyId = null) {
  const companyIds = await companyIdsFor(user, actingCompanyId, false);
  const allowed = companyIds.length ? companyIds : ['__none__'];
  const items = [];

  // ICT technicians work from assigned incidents; ICT Admin also sees unassigned
  // incidents that need ownership. This turns My Desk into the queue, not a link
  // to another dashboard users must remember to inspect.
  if (['ICT_ADMIN','ICT_TECHNICIAN'].includes(user.role)) {
    const ticketWhere = { status:{notIn:['RESOLVED','CLOSED']}, AND:[{ OR:[{requester:{companyId:{in:allowed}}},{asset:{companyId:{in:allowed}}}] }] };
    if (user.role === 'ICT_ADMIN') ticketWhere.OR = [{assigneeId:user.id},{assigneeId:null}]; else ticketWhere.assigneeId = user.id;
    const tickets = await prisma.ticket.findMany({ where:ticketWhere, orderBy:[{priority:'asc'},{createdAt:'asc'}], take:40 }).catch(()=>[]);
    for (const t of tickets) items.push({ id:`ict-task:${t.id}`, module:'ICT', severity:['CRITICAL','HIGH'].includes(t.priority)?'CRITICAL':'ACTION_REQUIRED', title:`${t.ticketNo} · ${t.subject}`, detail:t.assigneeId?'Assigned ICT issue':'Unassigned ICT issue — take ownership', link:`/ict/issues/${t.id}`, at:t.updatedAt, suggestedAction:{label:t.assigneeId?'Diagnose / update requester':'Take ownership',owner:'ICT'} });
  }

  const permissions = await fleetPermissionsForUser(user, actingCompanyId).catch(() => []);
  const canManageSheq = ['SUPER_ADMIN','SHEQ_MANAGER','SHEQ_OFFICER'].includes(user.role);
  const canManageWorkshop = permissions.some((p) => ['fleet.workshop.job.manage', 'fleet.workshop.release'].includes(p));
  const canDecideCompliance = permissions.includes('fleet.compliance.insurance.decide');
  const canLoad = permissions.includes('fleet.cargo.loading.all');
  const canOffload = permissions.includes('fleet.cargo.offloading.all');
  // A Transport Coordinator's loading / offloading tasks are only for their own trucks.
  const ownTrucks = (canLoad || canOffload) ? await coordinatorTruckIds(user).catch(() => []) : null;
  const truckLimit = ownTrucks ? { vehicleId: { in: ownTrucks.length ? ownTrucks : ['__none__'] } } : {};
  const [sheqCases, workshopJobs, complianceCases, loadingTrips, offloadingTrips] = await Promise.all([
    canManageSheq ? prisma.serviceReport.findMany({ where: { companyId: { in: allowed }, status: { notIn: CLOSED_SHEQ }, OR: [{ assignedToId: user.id }, { assignedToId: null }] }, orderBy: { createdAt: 'asc' }, take: 40 }).catch(() => []) : [],
    canManageWorkshop ? prisma.workshopJob.findMany({ where: { companyId: { in: allowed }, status: { notIn: CLOSED_WORKSHOP }, OR: [{ assignedToId: user.id }, { assignedToId: null }] }, orderBy: { createdAt: 'asc' }, take: 40 }).catch(() => []) : [],
    canDecideCompliance ? prisma.serviceReport.findMany({ where: { companyId: { in: allowed }, workshopReviewStatus: 'PENDING_COMPLIANCE', status: { notIn: CLOSED_SHEQ } }, orderBy: { updatedAt: 'asc' }, take: 40 }).catch(() => []) : [],
    canLoad ? fleetPermissionScopeWhere(user, 'fleet.cargo.loading.all', actingCompanyId, 'companyId', 'branchId').then((scope) => prisma.trip.findMany({ where: { AND: [scope, truckLimit, { tripKind: 'CARGO_MOVEMENT', deletedAt: null, status: 'ALLOCATED' }] }, orderBy: { allocationDate: 'asc' }, take: 40 })).catch(() => []) : [],
    canOffload ? fleetPermissionScopeWhere(user, 'fleet.cargo.offloading.all', actingCompanyId, 'companyId', 'branchId').then((scope) => prisma.trip.findMany({ where: { AND: [scope, truckLimit, { tripKind: 'CARGO_MOVEMENT', deletedAt: null, status: { in: ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'] } }] }, orderBy: { expectedOffloadingAt: 'asc' }, take: 40 })).catch(() => []) : [],
  ]);
  for (const report of sheqCases) items.push({ id:`sheq-work:${report.id}`, module:'SHEQ', severity:report.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', title:`${report.reportNumber} · ${titleCase(report.status)}`, detail:report.description, link:`/sheq/cases/${report.id}`, at:report.updatedAt, dueAt:report.slaResolveBy, suggestedAction:{label:report.assignedToId ? 'Continue case review' : 'Acknowledge and assign',owner:'SHEQ'} });
  for (const job of workshopJobs) items.push({ id:`workshop-work:${job.id}`, module:'WORKSHOP', severity:job.safetyCritical ? 'CRITICAL' : 'ACTION_REQUIRED', title:`${job.jobNumber} · ${titleCase(job.status)}`, detail:job.diagnosis || job.description || 'Workshop job requires action', link:'/workshop/issues', at:job.updatedAt, suggestedAction:{label:job.assignedToId ? 'Update workshop job' : 'Assign workshop owner',owner:'Workshop'} });
  for (const report of complianceCases) items.push({ id:`compliance-work:${report.id}`, module:'COMPLIANCE', severity:'ACTION_REQUIRED', title:`Insurance / payer decision · ${report.reportNumber}`, detail:report.complianceNotes || report.description, link:`/sheq/cases/${report.id}`, at:report.updatedAt, dueAt:report.slaResolveBy, suggestedAction:{label:'Decide insurance or company responsibility',owner:'Compliance'} });
  for (const trip of loadingTrips) items.push({ id:`cargo-load:${trip.id}`, module:'FLEET', severity:'ACTION_REQUIRED', title:`Load ${trip.shipmentNumber || trip.number}`, detail:`${trip.loadingPoint || trip.origin || 'Loading point'} → ${trip.offloadingPoint || trip.destination || 'Destination'}`, link:'/fleet/cargo/loading', at:trip.updatedAt, dueAt:trip.expectedLoadingAt || trip.allocationDate, suggestedAction:{label:'Record loading',owner:'Loading'} });
  for (const trip of offloadingTrips) items.push({ id:`cargo-offload:${trip.id}`, module:'FLEET', severity:'ACTION_REQUIRED', title:`Offload ${trip.shipmentNumber || trip.number}`, detail:`${trip.loadingPoint || trip.origin || 'Origin'} → ${trip.offloadingPoint || trip.destination || 'Offloading point'}`, link:'/fleet/cargo/offloading', at:trip.updatedAt, dueAt:trip.expectedOffloadingAt || trip.expectedArrival, suggestedAction:{label:'Record offloading / POD',owner:'Offloading'} });

  return items;
}

async function comingNextForUser(user, actingCompanyId = null) {
  const { companyIds, vehicleIds } = await fleetVehicleIdsForUser(user, actingCompanyId);
  const { modules } = await moduleAccess(user);
  const now = new Date(); const soon = new Date(Date.now() + 7 * DAY); const month = new Date(Date.now() + 30 * DAY);
  const items = [];
  if (modules.has('FLEET') && companyIds.length) {
    const tripWhere = { companyId: { in: companyIds }, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES }, OR: [{ expectedDeparture: { gte: now, lte: soon } }, { expectedArrival: { gte: now, lte: soon } }] };
    if (['TRANSPORT_COORDINATOR','DRIVER'].includes(user.role)) tripWhere.vehicleId = { in: vehicleIds.length ? vehicleIds : ['__none__'] };
    const trips = await prisma.trip.findMany({ where: tripWhere, orderBy: [{ expectedArrival: 'asc' }, { expectedDeparture: 'asc' }], take: 30 }).catch(() => []);
    for (const t of trips) items.push({ id:`next:trip:${t.id}`, module:'FLEET', title:`${t.number} · ${t.status.replace(/_/g,' ')}`, detail:`${t.origin || '—'} → ${t.destination || '—'}`, dueAt:t.expectedArrival || t.expectedDeparture, link:`/fleet/trips/${t.id}/updates`, suggestedAction:{ label:'Review trip milestone', owner:'Fleet' } });
  }
  if ((modules.has('COMPLIANCE') || user.role === 'TRANSPORT_COORDINATOR' || user.role === 'DRIVER') && companyIds.length) {
    const docWhere = { companyId: { in: companyIds }, isCurrent: true, expiryDate: { gte: now, lte: month } };
    if (['TRANSPORT_COORDINATOR','DRIVER'].includes(user.role)) docWhere.OR = [{ vehicleId: { in: vehicleIds.length ? vehicleIds : ['__none__'] } }, { trailerId: { in: (await prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId:{ in: vehicleIds.length?vehicleIds:['__none__'] }, unassignedAt:null }, select:{ trailerId:true } }).catch(()=>[])).map(x=>x.trailerId) } }];
    const docs = await prisma.complianceDocument.findMany({ where: docWhere, orderBy: { expiryDate:'asc' }, take: 30 }).catch(() => []);
    for (const d of docs) items.push({ id:`next:doc:${d.id}`, module:'COMPLIANCE', title:`${titleCase(d.typeCode || d.kind)} expires in ${daysLeft(d.expiryDate)} day(s)`, detail:'Renewal window is approaching.', dueAt:d.expiryDate, link:'/compliance', suggestedAction:{ label:'Start renewal', owner:'Compliance' } });
  }
  if (modules.has('SHEQ') && companyIds.length) {
    const actions = await prisma.correctiveAction.findMany({ where:{ companyId:{ in:companyIds }, dueDate:{ gte:now,lte:soon }, status:{ notIn:['VERIFIED','CLOSED','REJECTED'] } }, orderBy:{ dueDate:'asc' }, take:30 }).catch(()=>[]);
    for (const a of actions) items.push({ id:`next:capa:${a.id}`, module:'SHEQ', title:`CAPA ${a.actionNumber} due soon`, detail:a.description, dueAt:a.dueDate, link:'/sheq/actions', suggestedAction:{ label:'Review action evidence', owner:'SHEQ' } });
  }
  if (modules.has('WORKSHOP') && companyIds.length) {
    const jobs = await prisma.workshopJob.findMany({ where:{ companyId:{ in:companyIds }, status:{ in:['COMPLETED','TESTING','WAITING_FOR_PARTS'] } }, orderBy:{ updatedAt:'asc' }, take:30 }).catch(()=>[]);
    for (const j of jobs) items.push({ id:`next:job:${j.id}`, module:'WORKSHOP', title:`${j.jobNumber} · ${titleCase(j.status)}`, detail:j.description || j.diagnosis || 'Workshop follow-up required', dueAt:j.updatedAt, link:'/workshop/issues', suggestedAction:suggestedAction({module:'WORKSHOP',title:j.status}) });
  }
  if (modules.has('ICT') && companyIds.length) {
    const [subs, maintenance] = await Promise.all([
      prisma.subscription.findMany({ where:{ status:{in:['ACTIVE','EXPIRING_SOON']}, AND:[{OR:[{companyId:{in:companyIds}},{allCompanies:true}]},{OR:[{expiryDate:{gte:now,lte:month}},{renewalDate:{gte:now,lte:month}}]}] }, orderBy:{expiryDate:'asc'}, take:30 }).catch(()=>[]),
      prisma.maintenance.findMany({ where:{ status:{in:['SCHEDULED','OVERDUE']}, scheduledDate:{lte:soon}, asset:{companyId:{in:companyIds}} }, include:{asset:{select:{assetCode:true,name:true}}}, orderBy:{scheduledDate:'asc'}, take:30 }).catch(()=>[]),
    ]);
    for (const x of subs) { const due=x.expiryDate||x.renewalDate; items.push({id:`next:subscription:${x.id}`,module:'ICT',title:`${x.name} · renewal/expiry approaching`,detail:`${x.provider||'Subscription'} · ${daysLeft(due)} day(s)`,dueAt:due,link:'/subscriptions',suggestedAction:{label:'Review renewal and owner',owner:'ICT'}}); }
    for (const x of maintenance) items.push({id:`next:ict-maint:${x.id}`,module:'ICT',title:`ICT maintenance · ${x.asset?.assetCode||x.asset?.name||x.title}`,detail:x.title,dueAt:x.scheduledDate,link:'/maintenance',suggestedAction:{label:x.status==='OVERDUE'?'Complete overdue maintenance':'Prepare preventive maintenance',owner:'ICT'}});
  }

  const dayEnd = new Date(); dayEnd.setHours(23, 59, 59, 999);
  const weekEnd = new Date(Date.now() + 7 * DAY);
  return items
    .sort((a,b)=>new Date(a.dueAt||0)-new Date(b.dueAt||0))
    .slice(0,50)
    .map(item => {
      const due = item.dueAt ? new Date(item.dueAt) : null;
      const timeBucket = !due ? 'COMING_SOON' : due <= dayEnd ? 'TODAY' : due <= weekEnd ? 'THIS_WEEK' : 'COMING_SOON';
      return { ...item, timeBucket };
    });
}

async function changedSince(user, actingCompanyId, since) {
  const companyIds = await companyIdsFor(user, actingCompanyId, false);
  const logs = await prisma.activityLog.findMany({ where:{ createdAt:{ gte:since } }, orderBy:{ createdAt:'desc' }, include:{ user:{ select:{ firstName:true,lastName:true,role:true,companyId:true } } }, take:240 }).catch(()=>[]);
  let permittedEntityIds = null;

  // Prevent the activity stream from becoming a side channel around TC/Driver
  // row scoping. Managers keep their company-wide change feed; TCs and Drivers
  // only see changes touching their own operational objects (plus their own acts).
  if (['TRANSPORT_COORDINATOR','DRIVER'].includes(user.role)) {
    const { vehicleIds } = await fleetVehicleIdsForUser(user, actingCompanyId);
    const ids = new Set(vehicleIds);
    if (vehicleIds.length) {
      const [trips, drivers, assignments] = await Promise.all([
        prisma.trip.findMany({ where:{ vehicleId:{in:vehicleIds}, deletedAt:null }, select:{id:true,driverId:true,trailerId:true}, take:500 }).catch(()=>[]),
        prisma.driverProfile.findMany({ where:{ assignedVehicleId:{in:vehicleIds}, deletedAt:null }, select:{id:true}, take:200 }).catch(()=>[]),
        prisma.vehicleTrailerAssignment.findMany({ where:{ vehicleId:{in:vehicleIds}, unassignedAt:null }, select:{trailerId:true}, take:200 }).catch(()=>[]),
      ]);
      for (const x of trips) { ids.add(x.id); if (x.driverId) ids.add(x.driverId); if (x.trailerId) ids.add(x.trailerId); }
      for (const x of drivers) ids.add(x.id);
      for (const x of assignments) if (x.trailerId) ids.add(x.trailerId);
    }
    permittedEntityIds = ids;
  }

  const noisyActions = new Set(['LOGIN','LOGOUT','VIEW','SEARCH','AUTH_REFRESH','TOKEN_REFRESH']);
  return logs
    .filter(l => !noisyActions.has(String(l.action || '').toUpperCase()))
    .filter(l => {
      if (user.role === 'SUPER_ADMIN') return true;
      const logCompanyId = l.metadata?.companyId || l.user?.companyId || null;
      return !!logCompanyId && companyIds.includes(logCompanyId);
    })
    .filter(l => !permittedEntityIds || l.userId === user.id || (l.entityId && permittedEntityIds.has(l.entityId)))
    .slice(0,40)
    .map(l => ({ id:`change:${l.id}`, title:`${titleCase(l.action)} · ${l.entity}`, detail:l.user ? `${l.user.firstName || ''} ${l.user.lastName || ''}`.trim() : 'System', at:l.createdAt, entity:l.entity, entityId:l.entityId, metadata:l.metadata }));
}

/*
 * My Desk assembles six independent queries plus the whole My Desk payload, so
 * against a remote database it costs a couple of seconds to build. The build is
 * a read-only summary and is cached; the "I opened my desk" timestamp is a
 * per-request side effect, so it deliberately stays outside the cache — and it
 * is not awaited, because no part of the response depends on it.
 */
export async function getExceptionDesk({ user, actingCompanyId = null, touch = true, fresh = false }) {
  const build = () => buildExceptionDesk({ user, actingCompanyId });
  const data = fresh
    ? await build()
    : await cached(`desk:${user.id}:${actingCompanyId || 'ALL'}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  if (touch) {
    void prisma.operationalUserState.upsert({
      where: { userId: user.id },
      create: { userId: user.id, lastDeskOpenedAt: new Date() },
      update: { lastDeskOpenedAt: new Date() },
    }).catch(() => null);
  }
  return data;
}

async function buildExceptionDesk({ user, actingCompanyId = null }) {
  const state = await prisma.operationalUserState.findUnique({ where:{ userId:user.id } }).catch(()=>null);
  const lastVisit = state?.lastDeskOpenedAt || new Date(Date.now()-DAY);
  const yesterday = new Date(Date.now()-DAY);
  const [base, requests, crossModule, comingNext, changedVisit, changedYesterday, office] = await Promise.all([
    getMyDesk({ user, actingCompanyId }).catch(()=>({counts:{},items:[]})),
    listActionRequests({ user, actingCompanyId, limit:100 }),
    crossModuleActionItems(user, actingCompanyId),
    comingNextForUser(user, actingCompanyId),
    changedSince(user, actingCompanyId, lastVisit),
    changedSince(user, actingCompanyId, yesterday),
    officeItems(user),
  ]);
  const openRequests = requests.filter(r => OPEN_ACTION_STATUSES.includes(r.status));
  const requestItems = openRequests.map(r => ({ id:`request:${r.id}`, requestId:r.id, module:r.targetModule, severity:r.priority === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', title:r.title, detail:r.description || r.reference, link:r.actionLink || '/my-desk', dueAt:r.dueAt, overdue:!!r.dueAt && new Date(r.dueAt) < new Date(), at:r.updatedAt, status:r.status, priority:r.priority, reference:r.reference, suggestedAction:suggestedAction(r) }));
  const baseItems = (base.items||[]).filter(x => ['CRITICAL','ACTION_REQUIRED'].includes(String(x.severity || '').toUpperCase())).map(x => ({...x, suggestedAction:suggestedAction(x)}));
  const needsAction = [...requestItems.filter(x => ['OPEN','ACKNOWLEDGED','IN_PROGRESS','RETURNED','WAITING_SOURCE','COMPLETED'].includes(x.status)), ...crossModule, ...baseItems, ...office].reduce((acc,x)=>{
    const duplicate = acc.some(y => y.id===x.id || (y.link && x.link && y.link===x.link && y.title===x.title));
    if(!duplicate) acc.push(x); return acc;
  },[]).slice(0,80);
  const overdue = needsAction.filter((item) => item.overdue || (item.dueAt && new Date(item.dueAt) < new Date())).map((item) => ({ ...item, overdue:true }));
  const { modules } = await moduleAccess(user);
  const blockedByMyDepartment = needsAction.filter(x => modules.has(String(x.module||'').toUpperCase()) && ['CRITICAL','ACTION_REQUIRED'].includes(x.severity)).slice(0,40);
  return {
    generatedAt:new Date().toISOString(),
    principle:'What requires my action, what is blocked because of me/my department, what is coming next, and what changed since yesterday?',
    summary:{
      needsAction:needsAction.length, overdue:overdue.length, blockedByMyDepartment:blockedByMyDepartment.length, comingNext:comingNext.length,
      today:comingNext.filter(x=>x.timeBucket==='TODAY').length, thisWeek:comingNext.filter(x=>x.timeBucket==='THIS_WEEK').length, comingSoon:comingNext.filter(x=>x.timeBucket==='COMING_SOON').length,
      changedSinceLastVisit:changedVisit.length, changedSinceYesterday:changedYesterday.length, quiet:needsAction.length===0
    },
    needsAction, overdue, blockedByMyDepartment, comingNext,
    timeBuckets:{ today:comingNext.filter(x=>x.timeBucket==='TODAY'), thisWeek:comingNext.filter(x=>x.timeBucket==='THIS_WEEK'), comingSoon:comingNext.filter(x=>x.timeBucket==='COMING_SOON') },
    changedSinceLastVisit:changedVisit, changedSinceYesterday:changedYesterday,
    counts:{ ...(base.counts||{}), actionRequests:openRequests.length, office:office.length },
  };
}

function isToday(d) { if(!d)return false; const x=new Date(d), n=new Date(); return x.getFullYear()===n.getFullYear()&&x.getMonth()===n.getMonth()&&x.getDate()===n.getDate(); }

/**
 * The morning brief is expensive (it evaluates readiness for the whole fleet) and
 * is requested both by the Executive dashboard and by the standalone snapshot
 * card. Its inputs change on the order of minutes, not seconds, so the computed
 * brief is cached briefly per viewer+company; concurrent callers share one
 * computation rather than each running their own.
 */
export async function getMorningControlTower({ user, actingCompanyId = null, touch = true }) {
  const brief = await cached(`brief:${user.id}:${actingCompanyId || 'ALL'}`, TTL.MORNING_BRIEF,
    () => buildMorningControlTower({ user, actingCompanyId }), DASHBOARD_CACHE);
  // The "last opened" stamp is a side effect of the request, never of the cache.
  if (touch) await prisma.operationalUserState.upsert({ where: { userId: user.id }, create: { userId: user.id, lastBriefOpenedAt: new Date() }, update: { lastBriefOpenedAt: new Date() } }).catch(() => null);
  return brief;
}

async function buildMorningControlTower({ user, actingCompanyId = null }) {
  const companyIds = await companyIdsFor(user, actingCompanyId, true);
  const scope = { companyId:{ in:companyIds.length?companyIds:['__none__'] } };
  const [tower, intel, trips, jobs, docs, sheqCritical, ictTickets, trackers, changes] = await Promise.all([
    getControlTower({ user, actingCompanyId }).catch(()=>({totals:{},holds:{},readiness:[]})),
    getOperationsIntelligence({ user, actingCompanyId, lookbackDays:180 }).catch(()=>({summary:{},fuelAnomalies:[]})),
    prisma.trip.findMany({ where:{ ...scope, deletedAt:null, status:{ in:ACTIVE_TRIP_STATUSES } }, orderBy:{ updatedAt:'desc' }, take:400 }).catch(()=>[]),
    prisma.workshopJob.findMany({ where:{ ...scope, status:{ notIn:CLOSED_WORKSHOP } }, orderBy:{ updatedAt:'desc' }, take:300 }).catch(()=>[]),
    prisma.complianceDocument.findMany({ where:{ ...scope, isCurrent:true, expiryDate:{ lte:new Date(Date.now()+30*DAY) } }, orderBy:{ expiryDate:'asc' }, take:300 }).catch(()=>[]),
    prisma.serviceReport.findMany({ where:{ ...scope, status:{ notIn:CLOSED_SHEQ }, severity:'CRITICAL' }, orderBy:{ createdAt:'desc' }, take:100 }).catch(()=>[]),
    prisma.ticket.findMany({ where:{ status:{ notIn:['RESOLVED','CLOSED'] }, priority:'CRITICAL', OR:[{ requester:{companyId:{in:companyIds.length?companyIds:['__none__']}} },{ asset:{companyId:{in:companyIds.length?companyIds:['__none__']}} }] }, orderBy:{createdAt:'desc'}, take:100 }).catch(()=>[]),
    prisma.asset.findMany({ where:{ companyId:{in:companyIds.length?companyIds:['__none__']}, fleetTechnologyRole:{ in:['GPS_TRACKER','TRACKING_UNIT','GPS','TELEMATICS'] } }, select:{id:true,assetCode:true,name:true,technologyStatus:true,lastTelemetryAt:true,linkedVehicleId:true} }).catch(()=>[]),
    changedSince(user, actingCompanyId, new Date(Date.now()-DAY)),
  ]);
  const deliveriesToday = trips.filter(t => isToday(t.expectedArrival)).map(t=>({ id:t.id, number:t.number, route:`${t.origin||'—'} → ${t.destination||'—'}`, status:t.status, expectedArrival:t.expectedArrival, link:`/fleet/trips/${t.id}/updates` }));
  const borderDelays = trips.filter(t => t.status==='AT_BORDER' || (t.status==='DELAYED' && /border/i.test(`${t.origin||''} ${t.destination||''} ${t.delayReason||''}`))).map(t=>({id:t.id,number:t.number,status:t.status,detail:t.delayReason||`${t.origin||'—'} → ${t.destination||'—'}`,link:`/fleet/trips/${t.id}/updates`}));
  const workshopReleases = jobs.filter(j => ['COMPLETED','TESTING'].includes(j.status)).map(j=>({id:j.id,jobNumber:j.jobNumber,status:j.status,safetyCritical:j.safetyCritical,detail:j.description||j.diagnosis,link:'/workshop/issues'}));
  const now=Date.now(); const offlineAfter=180*60000;
  const trackerOffline = trackers.filter(a => !a.lastTelemetryAt || now-new Date(a.lastTelemetryAt).getTime()>offlineAfter || ['OFFLINE','FAILED','IN_REPAIR'].includes(String(a.technologyStatus||'').toUpperCase()));
  const criticalExceptions = [
    ...(tower.readiness||[]).filter(r => (r.blockers||[]).some(b=>b.level==='CRITICAL')).slice(0,20).map(r=>({module:'FLEET',title:`${r.vehicle?.registrationNumber} · ${r.status}`,detail:r.blockers?.[0]?.reason,link:`/fleet/vehicles/${r.vehicle?.id}/360`})),
    ...sheqCritical.slice(0,10).map(x=>({module:'SHEQ',title:x.reportNumber||'Critical SHEQ case',detail:x.description,link:`/sheq/cases/${x.id}`})),
    ...ictTickets.slice(0,10).map(x=>({module:'ICT',title:`${x.ticketNo} · ${x.subject}`,detail:'Critical ICT issue',link:`/ict/issues/${x.id}`})),
  ];
  const h=tower.holds||{}, t=tower.totals||{};
  const brief = {
    generatedAt:new Date().toISOString(),
    headline:{ fleet:t.fleet||0, onTrip:t.onTrip||0, ready:t.ready||0, workshopHold:h.workshop||0, complianceHold:h.compliance||0, sheqHold:h.sheq||0, driverHold:h.driver||0, ictHold:h.ict||0 },
    pulse:{ deliveriesToday:deliveriesToday.length, borderDelays:borderDelays.length, criticalExceptions:criticalExceptions.length, fuelExceptions:intel.summary?.fuelAnomalies||0, workshopReleases:workshopReleases.length, documents30:docs.length, changed24h:changes.length, ictTrackingHealthy:Math.max(0,trackers.length-trackerOffline.length), ictTrackingTotal:trackers.length },
    deliveriesToday, borderDelays, criticalExceptions, fuelExceptions:(intel.fuelAnomalies||[]), workshopReleases, documents30:docs.map(d=>({...d,daysRemaining:daysLeft(d.expiryDate)})), ictTracking:{ total:trackers.length, healthy:Math.max(0,trackers.length-trackerOffline.length), offline:trackerOffline.length, offlineItems:trackerOffline.slice(0,20) }, changedSinceYesterday:changes, readiness:(tower.readiness||[]).slice(0,50),
  };
  return brief;
}

export async function driverEligibilityPrecheck({ companyId, driverId }) {
  const d = await prisma.driverProfile.findFirst({ where:{id:driverId,companyId,deletedAt:null} }).catch(()=>null);
  if(!d) return {eligible:false,checks:[{label:'Driver exists',passed:false,reason:'Driver not found'}]};
  const checks=[
    {label:'Driver active',passed:!!d.isActive && !['SUSPENDED','TERMINATED','INACTIVE','ON_LEAVE','MEDICAL_RESTRICTION','LICENCE_EXPIRED'].includes(d.opStatus),blocking:true,reason:`Operational status: ${d.opStatus}`},
    {label:'Licence number recorded',passed:!!String(d.licenceNumber||'').trim(),blocking:true,reason:d.licenceNumber?'Recorded':'Missing licence number'},
    {label:'Licence valid',passed:!!d.licenceExpiry && new Date(d.licenceExpiry)>new Date(),blocking:false,reason:d.licenceExpiry?`Expires ${new Date(d.licenceExpiry).toLocaleDateString()}`:'Expiry date missing'},
    {label:'Phone/contact available',passed:!!String(d.operationalPhone||'').trim(),blocking:false,reason:d.operationalPhone?'Available':'Missing Fleet phone — warning only, update before long-haul dispatch'},
  ];
  return {eligible:checks.filter(x=>x.blocking).every(x=>x.passed),checks,score:`${checks.filter(x=>x.passed).length}/${checks.length}`,blockingPassed:`${checks.filter(x=>x.blocking&&x.passed).length}/${checks.filter(x=>x.blocking).length}`};
}

export async function workshopReleasePrecheck({ companyId, jobId, actorId = null }) {
  const j=await prisma.workshopJob.findFirst({where:{id:jobId,companyId}}).catch(()=>null); if(!j)return{eligible:false,checks:[{label:'Workshop job exists',passed:false,reason:'Not found'}]};
  const controlled = !!j.safetyCritical || Number(j.totalCost || 0) >= 1_000_000;
  const independentActor = !controlled || !actorId || (actorId !== j.assignedToId && actorId !== j.completedById);
  const checks=[
    {label:'Repair reached release stage',passed:['COMPLETED','TESTING'].includes(j.status),reason:`Current status: ${j.status}`},
    {label:'Safety test requirement',passed:!j.safetyCritical || !!j.testPassed,reason:!j.safetyCritical?'Not safety-critical':(j.testPassed?'Safety testing passed':'Safety-critical repair requires a passed test')},
    {label:'Independent release approver',passed:independentActor,reason:controlled?(independentActor?'Current user is independent of the mechanic/completer':'A controlled release cannot be approved by the mechanic or person who completed the work'):'Independent second approver not required'},
    {label:'SHEQ release',passed:!j.sheqReleaseRequired || !!j.sheqReleasedAt,reason:j.sheqReleaseRequired?(j.sheqReleasedAt?'SHEQ released':'Independent SHEQ release required'):'Not required'},
  ];
  return {eligible:checks.every(x=>x.passed),checks,score:`${checks.filter(x=>x.passed).length}/${checks.length}`,controlledRelease:controlled,job:j};
}

export async function sheqClosurePrecheck({ companyId, reportId }) {
  const report = await prisma.serviceReport.findFirst({ where: { id: reportId, companyId } }).catch(() => null);
  if (!report) return { eligible: false, checks: [{ label: 'SHEQ case exists', passed: false, reason: 'Not found' }] };
  const [investigation, actions, primaryRootCauses] = await Promise.all([
    prisma.sheqInvestigation.findFirst({ where: { companyId, reportId }, orderBy: { createdAt: 'desc' } }).catch(() => null),
    prisma.correctiveAction.findMany({ where: { companyId, reportId } }).catch(() => []),
    prisma.rootCause.findMany({ where: { companyId, reportId, isPrimary: true }, select: { id: true } }).catch(() => []),
  ]);
  const investigationRequired = ['SERIOUS', 'CRITICAL'].includes(report.severity)
    || report.anyoneInjured === true
    || report.medicalTreatment === true
    || report.lostTimeCase === true
    || Number(report.fatalityCount || 0) > 0
    || report.regulatorNotified === true;
  const investigationClosed = !!investigation
    && ['APPROVED', 'CLOSED'].includes(investigation.status)
    && !!String(investigation.conclusion || '').trim();
  const investigationComplete = investigationClosed && (!investigationRequired || primaryRootCauses.length > 0);
  const actionsComplete = actions.every((action) => action.verificationRequired
    ? action.status === 'VERIFIED' || (action.status === 'CLOSED' && !!action.verifiedById)
    : ['COMPLETED', 'VERIFIED', 'CLOSED'].includes(action.status));
  const investigationReason = !investigationRequired && !investigation
    ? 'No investigation required for this case'
    : !investigation
      ? 'A serious case needs a completed investigation and primary root cause'
      : !['APPROVED', 'CLOSED'].includes(investigation.status)
        ? `Investigation must be approved or closed (currently ${investigation.status})`
        : !String(investigation.conclusion || '').trim()
          ? 'Add the investigation conclusion before closing the case'
          : investigationRequired && !primaryRootCauses.length
            ? 'Add at least one primary root cause before closing the serious case'
            : 'Investigation requirements met';
  const checks = [
    { label: 'Investigation complete for serious cases', passed: investigationRequired ? investigationComplete : !investigation || investigationClosed, reason: investigationReason },
    { label: 'Corrective actions verified', passed: actionsComplete, reason: actionsComplete ? 'All linked actions meet their verification requirement' : 'Complete and verify every linked action before closing the case' },
    { label: 'Case is ready for final closure', passed: report.status !== 'CLOSED', reason: `Current status: ${report.status}` },
  ];
  return { eligible: checks.every((x) => x.passed), checks, score: `${checks.filter((x) => x.passed).length}/${checks.length}`, report };
}

async function autoCloseResolved(actionCode, activeSourceIds) {
  const open=await prisma.operationalActionRequest.findMany({where:{autoGenerated:true,actionCode,status:{in:OPEN_ACTION_STATUSES}},select:{id:true,sourceId:true}}).catch(()=>[]);
  const active=new Set(activeSourceIds.filter(Boolean)); let closed=0;
  for(const r of open){ if(r.sourceId && !active.has(r.sourceId)){ await prisma.operationalActionRequest.update({where:{id:r.id},data:{status:'VERIFIED',completedAt:new Date(),verificationNote:'Source condition cleared automatically by FleetOps.',verifiedAt:new Date()}}).catch(()=>null); closed++; } }
  return closed;
}


export function getDataOwnershipMatrix() {
  return [
    { module:'FLEET', owner:'Fleet / Transport', owns:['Trip assignment and lifecycle','Route and journey plan','Truck ↔ trailer hooking','Operational milestones','Fuel allocation and mileage allocation','Permanent TC / temporary handover responsibility'], protects:'Other departments may surface a hold or finding, but they do not rewrite the Fleet trip lifecycle.' },
    { module:'DRIVER', owner:'Driver self-service + Fleet', owns:['Driver-submitted trip milestones','POD / delivery evidence','Odometer and journey evidence','Operational phone/profile photo where permitted'], protects:'Driver self-service never rewrites the HR legal employee identity or verified Compliance master data.' },
    { module:'WORKSHOP', owner:'Workshop', owns:['Diagnosis','Repair work and parts used','Mechanical operational impact','Maintenance hold','Repair completion and Workshop release'], protects:'Fleet cannot manually clear a Workshop-owned hold.' },
    { module:'COMPLIANCE', owner:'Compliance', owns:['Verified document type and expiry','Renewal evidence/version history','Requirement applicability','Compliance dispatch hold'], protects:'Trip readiness consumes the verified Compliance record; Fleet/Driver can view awareness but do not rewrite it.' },
    { module:'SHEQ', owner:'SHEQ', owns:['Incident classification','Investigation and root cause','CAPA','Safety hold and safety release','Risk/inspection assurance'], protects:'Safety-critical Workshop/Fleet records link to SHEQ instead of being copied into a second incident.' },
    { module:'HR', owner:'Human Resources', owns:['Legal employee name','Employment status','Leave status','Formal restriction/disciplinary state','Official employee master data'], protects:'Fleet may keep an operational display name/phone where allowed, but HR remains authoritative for legal identity.' },
    { module:'ICT', owner:'ICT', owns:['ICT asset master','Tracker/device assignment','Technology health','Network/SIM/device support state','ICT issue resolution'], protects:'Fleet can consume tracker health for readiness without editing the ICT asset record.' },
    { module:'TREASURY', owner:'Finance / Treasury', owns:['Payment execution status','Financial approval state','Disbursement reference','Payment audit evidence'], protects:'Source modules create approved payables; Treasury owns the payment execution record.' },
  ];
}

export async function runOperationalExceptionSweep() {
  const now=new Date(), month=new Date(Date.now()+30*DAY), week=new Date(Date.now()+7*DAY);
  const [delayed, delivered, jobsParts, jobsRelease, docs, verificationDocs, capas, criticalTickets] = await Promise.all([
    prisma.trip.findMany({where:{deletedAt:null,status:'DELAYED'},take:500}).catch(()=>[]),
    prisma.trip.findMany({where:{deletedAt:null,status:'DELIVERED'},take:500}).catch(()=>[]),
    prisma.workshopJob.findMany({where:{status:'WAITING_FOR_PARTS'},take:500}).catch(()=>[]),
    prisma.workshopJob.findMany({where:{status:{in:['COMPLETED','TESTING']}},take:500}).catch(()=>[]),
    prisma.complianceDocument.findMany({where:{isCurrent:true,expiryDate:{lte:month}},take:1000}).catch(()=>[]),
    prisma.complianceDocument.findMany({where:{isCurrent:true,verificationStatus:{in:['PENDING','REJECTED']}},take:1000}).catch(()=>[]),
    prisma.correctiveAction.findMany({where:{status:{notIn:['VERIFIED','CLOSED','REJECTED']},dueDate:{lte:week}},take:500}).catch(()=>[]),
    prisma.ticket.findMany({where:{status:{notIn:['RESOLVED','CLOSED']},priority:'CRITICAL'},include:{requester:{select:{companyId:true}},asset:{select:{companyId:true}}},take:500}).catch(()=>[]),
  ]);
  let created=0;
  const ensure=async(data)=>{const before=await prisma.operationalActionRequest.findUnique({where:{dedupeKey:data.dedupeKey}}).catch(()=>null); await createActionRequest({...data,autoGenerated:true}); if(!before)created++;};
  for(const t of delayed) await ensure({companyId:t.companyId,sourceModule:'FLEET',targetModule:'FLEET',actionCode:'TRIP_DELAY',sourceType:'Trip',sourceId:t.id,vehicleId:t.vehicleId,driverId:t.driverId,tripId:t.id,title:`Delayed trip ${t.number}`,description:`Review the delay, contact the driver where necessary and update the expected arrival. ${t.delayReason||''}`.trim(),priority:'HIGH',actionLink:`/fleet/trips/${t.id}/updates`,dueAt:new Date(Date.now()+4*36e5),dedupeKey:`${t.companyId}:TRIP_DELAY:${t.id}`});
  for(const t of delivered) await ensure({companyId:t.companyId,sourceModule:'FLEET',targetModule:'FLEET',actionCode:'TRIP_CLOSEOUT',sourceType:'Trip',sourceId:t.id,vehicleId:t.vehicleId,driverId:t.driverId,tripId:t.id,title:`Close out delivered trip ${t.number}`,description:'Delivery is complete. Review POD, offloading, fuel/mileage and close the trip.',priority:'MEDIUM',actionLink:`/fleet/trips/${t.id}/updates`,dueAt:new Date(Date.now()+DAY),dedupeKey:`${t.companyId}:TRIP_CLOSEOUT:${t.id}`});
  for(const j of jobsParts) await ensure({companyId:j.companyId,sourceModule:'WORKSHOP',targetModule:'WORKSHOP',actionCode:'WORKSHOP_PARTS',sourceType:'WorkshopJob',sourceId:j.id,vehicleId:j.vehicleId,title:`Parts required for ${j.jobNumber}`,description:j.description||j.diagnosis||'Workshop job is waiting for parts.',priority:j.safetyCritical?'CRITICAL':'HIGH',actionLink:'/workshop/issues',dueAt:new Date(Date.now()+DAY),dedupeKey:`${j.companyId}:WORKSHOP_PARTS:${j.id}`});
  for(const j of jobsRelease) await ensure({companyId:j.companyId,sourceModule:'WORKSHOP',targetModule:'WORKSHOP',actionCode:'WORKSHOP_RELEASE',sourceType:'WorkshopJob',sourceId:j.id,vehicleId:j.vehicleId,title:`Review vehicle release · ${j.jobNumber}`,description:'Repair/testing has reached the release stage. Complete release readiness checks.',priority:j.safetyCritical?'CRITICAL':'MEDIUM',actionLink:'/workshop/issues',dueAt:new Date(Date.now()+12*36e5),dedupeKey:`${j.companyId}:WORKSHOP_RELEASE:${j.id}`});
  for(const d of docs){ const days=daysLeft(d.expiryDate); const pr=days<=0?'CRITICAL':days<=7?'HIGH':'MEDIUM'; await ensure({companyId:d.companyId,sourceModule:'COMPLIANCE',targetModule:'COMPLIANCE',actionCode:'COMPLIANCE_RENEWAL',sourceType:'ComplianceDocument',sourceId:d.id,vehicleId:d.vehicleId,trailerId:d.trailerId,driverId:d.driverId,title:`Renew ${titleCase(d.typeCode || d.kind)} · ${days<=0?'expired':`${days} days remaining`}`,description:'Verify renewal requirements and upload/update the authoritative Compliance record.',priority:pr,actionLink:'/compliance/actions',dueAt:d.expiryDate||new Date(Date.now()+7*DAY),dedupeKey:`${d.companyId}:COMPLIANCE_RENEWAL:${d.id}`}); }
  for(const d of verificationDocs){ const rejected=d.verificationStatus==='REJECTED'; await ensure({companyId:d.companyId,sourceModule:'COMPLIANCE',targetModule:'COMPLIANCE',actionCode:'COMPLIANCE_VERIFICATION',sourceType:'ComplianceDocument',sourceId:d.id,vehicleId:d.vehicleId,trailerId:d.trailerId,driverId:d.driverId,title:`${rejected?'Replace rejected':'Verify'} ${titleCase(d.typeCode || d.kind)} document`,description:rejected?(d.verificationComment||'The submitted Compliance evidence was rejected. Obtain a clear/current replacement and verify the new record.'):'Review the uploaded evidence and either verify it or reject it with a reason.',priority:rejected?'HIGH':'MEDIUM',actionLink:'/compliance/actions',dueAt:new Date(Date.now()+(rejected?DAY:2*DAY)),dedupeKey:`${d.companyId}:COMPLIANCE_VERIFICATION:${d.id}`}); }
  for(const a of capas){ const pr=(a.dueDate&&new Date(a.dueDate)<now)?'CRITICAL':String(a.priority||'HIGH').toUpperCase(); await ensure({companyId:a.companyId,sourceModule:'SHEQ',targetModule:'SHEQ',actionCode:'SHEQ_CAPA_DUE',sourceType:'CorrectiveAction',sourceId:a.id,title:`CAPA ${a.actionNumber} ${new Date(a.dueDate)<now?'overdue':'due soon'}`,description:a.description,priority:pr,assignedUserId:a.responsibleUserId||null,actionLink:'/sheq/actions',dueAt:a.dueDate,dedupeKey:`${a.companyId}:SHEQ_CAPA_DUE:${a.id}`,verificationRequired:true}); }
  for(const t of criticalTickets){ const companyId=t.requester?.companyId||t.asset?.companyId; if(!companyId)continue; await ensure({companyId,sourceModule:'ICT',targetModule:'ICT',actionCode:'ICT_CRITICAL',sourceType:'Ticket',sourceId:t.id,title:`Critical ICT issue · ${t.ticketNo||t.subject}`,description:t.subject,priority:'CRITICAL',actionLink:`/ict/issues/${t.id}`,dueAt:new Date(Date.now()+2*36e5),dedupeKey:`${companyId}:ICT_CRITICAL:${t.id}`}); }
  const closed = (await autoCloseResolved('TRIP_DELAY', delayed.map(x=>x.id))) + (await autoCloseResolved('TRIP_CLOSEOUT', delivered.map(x=>x.id))) + (await autoCloseResolved('WORKSHOP_PARTS', jobsParts.map(x=>x.id))) + (await autoCloseResolved('WORKSHOP_RELEASE', jobsRelease.map(x=>x.id))) + (await autoCloseResolved('COMPLIANCE_RENEWAL', docs.map(x=>x.id))) + (await autoCloseResolved('COMPLIANCE_VERIFICATION', verificationDocs.map(x=>x.id))) + (await autoCloseResolved('SHEQ_CAPA_DUE', capas.map(x=>x.id))) + (await autoCloseResolved('ICT_CRITICAL', criticalTickets.map(x=>x.id)));
  return {created,autoClosed:closed,checked:{delayed:delayed.length,delivered:delivered.length,workshopParts:jobsParts.length,workshopRelease:jobsRelease.length,documents:docs.length,verificationDocuments:verificationDocs.length,capa:capas.length,criticalIct:criticalTickets.length},ranAt:new Date().toISOString()};
}

export default { getExceptionDesk, getMorningControlTower, createActionRequest, listActionRequests, transitionActionRequest, addOperationalComment, listOperationalComments, driverEligibilityPrecheck, workshopReleasePrecheck, sheqClosurePrecheck, getDataOwnershipMatrix, canAccessOperationalEntity, runOperationalExceptionSweep };
