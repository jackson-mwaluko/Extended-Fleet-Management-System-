/*
 * A driver's licence and passport: who may see them, who may change them, and
 * saving a new number / expiry / scanned file.
 *
 * See:  managers (TM, OM, Fleet Administrator, Super Admin), Compliance, anyone
 *       with "view driver documents" or "manage drivers"; a TC for their own
 *       drivers, drivers on trucks they cover, and reserve-pool drivers (to check
 *       before picking); the driver themselves.
 * Edit: managers, Compliance, "manage drivers" / "manage compliance"; a TC for
 *       their own drivers (not reserve-pool drivers, not other TCs').
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { canCoordinatorViewVehicle } from './responsibility.service.js';
import { assertNoDuplicateDriver } from './driverDuplicate.service.js';
import { kindAliases, legacyComplianceKind } from './compliance.service.js';

const MANAGERS = ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'FLEET_ADMINISTRATOR', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER'];
export const DOC_TYPES = { DRIVING_LICENCE: { number: 'licenceNumber', expiry: 'licenceExpiry' }, PASSPORT: { number: 'passportNumber', expiry: 'passportExpiry' } };

/**
 * What this person may do with this driver's documents. Pure apart from the
 * lookups passed in; exported for the tests.
 */
export function decideDocAccess({ role, isOwnDriver, coversTruck, inPool, isSelf, canManage, canViewAll }) {
  if (MANAGERS.includes(role) || canManage) return { view: true, edit: true };
  if (role === 'TRANSPORT_COORDINATOR') {
    if (isOwnDriver || coversTruck) return { view: true, edit: true };
    if (inPool || canViewAll) return { view: true, edit: false };
    return { view: false, edit: false };
  }
  if (role === 'DRIVER') return { view: Boolean(isSelf), edit: false };
  return { view: Boolean(canViewAll), edit: false };
}

export async function driverDocAccess(user, driver) {
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(user, driver.companyId))) throw ApiError.forbidden('No access to this company');
  const employee = ['TRANSPORT_COORDINATOR', 'DRIVER'].includes(user.role)
    ? await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true } })
    : null;
  const isOwnDriver = Boolean(employee && driver.assignedCoordinatorId === employee.id);
  const coversTruck = Boolean(user.role === 'TRANSPORT_COORDINATOR' && employee && !isOwnDriver && driver.assignedVehicleId
    && await canCoordinatorViewVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId: employee.id }));
  const canManage = await hasFleetPermission(user, 'fleet.driver.manage', driver.companyId) || await hasFleetPermission(user, 'fleet.compliance.manage', driver.companyId);
  const canViewAll = await hasFleetPermission(user, 'fleet.driver.documents.view', driver.companyId);
  return decideDocAccess({
    role: user.role, isOwnDriver, coversTruck, canManage, canViewAll,
    inPool: driver.category === 'RESERVE' && !driver.assignedVehicleId,
    isSelf: Boolean(employee && driver.employeeId === employee.id),
  });
}

/** The licence and passport (latest record of each), plus the profile's own numbers. */
/**
 * The licence and passport (latest record of each), plus the profile's own
 * numbers. A licence or passport is kept in two places: the driver's documents
 * and the Compliance register. The newest of the two wins, so an upload on the
 * driver page and one made in Compliance are both seen everywhere.
 */
export async function driverDocuments(driver) {
  const [own, register] = await Promise.all([
    prisma.driverDocument.findMany({ where: { driverId: driver.id, type: { in: Object.keys(DOC_TYPES) } }, orderBy: { createdAt: 'desc' } }),
    prisma.complianceDocument.findMany({ where: { companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, typeCode: { in: Object.keys(DOC_TYPES).flatMap((t) => kindAliases(t)) } }, orderBy: { createdAt: 'desc' } }).catch(() => []),
  ]);
  const typeOf = (code) => Object.keys(DOC_TYPES).find((t) => kindAliases(t).includes(code)) || code;
  const rows = [
    ...own.map((r) => ({ id: r.id, type: r.type, number: r.number, expiryDate: r.expiryDate, fileUrl: r.fileUrl, fileKey: r.fileKey, createdAt: r.createdAt, verificationStatus: r.verified ? 'VERIFIED' : null })),
    ...register.map((r) => ({ id: r.id, type: typeOf(r.typeCode), number: r.number, expiryDate: r.expiryDate, fileUrl: r.fileUrl, fileKey: r.fileKey, createdAt: r.createdAt, verificationStatus: r.verificationStatus, verificationComment: r.verificationComment, isCurrent: r.isCurrent, register: true })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return Object.entries(DOC_TYPES).map(([type, f]) => {
    const mine = rows.filter((r) => r.type === type);
    // The newest record; a newer register entry that was replaced (not current) does not win.
    const doc = mine.find((r) => !r.register || r.isCurrent) || null;
    // Same upload saved in both places: show it once in the history.
    const seen = new Set([doc && `${doc.number}|${doc.fileUrl}`]);
    const history = mine.filter((r) => r !== doc).filter((r) => { const k = `${r.number}|${r.fileUrl}`; if (seen.has(k)) return false; seen.add(k); return true; });
    return {
      type, id: doc?.id || null,
      number: doc?.number || driver[f.number] || null,
      expiryDate: doc?.expiryDate || driver[f.expiry] || null,
      fileUrl: doc?.fileUrl || null, fileKey: doc?.fileKey || null,
      verified: doc?.verificationStatus === 'VERIFIED', verificationStatus: doc?.verificationStatus || null, verificationComment: doc?.verificationComment || null,
      updatedAt: doc?.createdAt || null,
      history: history.map((r) => ({ id: r.id, number: r.number, expiryDate: r.expiryDate, fileUrl: r.fileUrl, createdAt: r.createdAt })),
    };
  });
}

/**
 * Save a new licence or passport: a new document record (the old one stays as
 * history), the same in the Compliance register (waiting for Compliance to
 * check it), and the number / expiry on the driver's profile. A licence or
 * passport already on another driver is refused.
 */
export async function saveDriverDocument(driver, type, body, actorId = null) {
  const f = DOC_TYPES[type];
  if (!f) throw ApiError.badRequest('Only the driving licence and passport can be changed here');
  const number = String(body.number ?? '').trim() || null;
  if (type === 'DRIVING_LICENCE' && !number) throw ApiError.badRequest('Type the licence number');
  const expiryDate = body.expiryDate ? new Date(body.expiryDate) : null;
  if (expiryDate && Number.isNaN(expiryDate.getTime())) throw ApiError.badRequest('The expiry date is not a date');
  if (number && number !== driver[f.number]) await assertNoDuplicateDriver(driver.companyId, { [f.number]: number }, driver.id);
  // No new file: the last scan stays, unless it was removed.
  const [current] = await driverDocuments(driver).then((all) => all.filter((d) => d.type === type));
  const file = body.fileUrl ? { fileUrl: body.fileUrl, fileKey: body.fileKey || null }
    : body.removeFile ? { fileUrl: null, fileKey: null } : { fileUrl: current?.fileUrl || null, fileKey: current?.fileKey || null };
  return prisma.$transaction(async (tx) => {
    // Lock the driver: two saves at once leave exactly one current register entry.
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driver.id} FOR UPDATE`;
    const doc = await tx.driverDocument.create({ data: { companyId: driver.companyId, driverId: driver.id, type, number, expiryDate, ...file } });
    await recordInRegister(tx, driver, type, { number, expiryDate, ...file }, actorId);
    await tx.driverProfile.update({ where: { id: driver.id }, data: { [f.number]: number, [f.expiry]: expiryDate } });
    return doc;
  });
}

/** The same licence / passport as the driver's current Compliance register entry (Compliance checks it). */
export async function recordInRegister(tx, driver, type, { number, expiryDate, fileUrl, fileKey }, actorId = null) {
  await tx.complianceDocument.updateMany({ where: { companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, typeCode: { in: kindAliases(type) }, isCurrent: true }, data: { isCurrent: false } });
  return tx.complianceDocument.create({ data: {
    companyId: driver.companyId, ownerType: 'DRIVER', driverId: driver.id, kind: legacyComplianceKind(type), typeCode: type,
    number: number || null, expiryDate: expiryDate || null, blocksTrip: true, fileUrl: fileUrl || null, fileKey: fileKey || null,
    isCurrent: true, verificationStatus: 'PENDING', createdById: actorId,
  } });
}
