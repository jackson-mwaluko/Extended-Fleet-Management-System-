/*
 * The registration card of a truck or trailer (a photo or PDF), kept as the
 * asset's current REGISTRATION compliance document, so Compliance and everyone
 * who can open the truck see the same file. Earlier cards stay as history.
 *
 * See:    anyone who can open the truck / trailer (its TC, TCs covering it, the
 *         Fleet Register duty, managers, Compliance).
 * Upload: the person who added the asset, its TC (or the TC of the truck the
 *         trailer is hooked to), the Fleet Register duty, managers, Compliance.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, hasFleetPermission, seesWholeRegister } from '../../utils/fleetAccess.js';
import { canCoordinatorOperateVehicle, canCoordinatorViewVehicle } from './responsibility.service.js';
import { kindAliases, legacyComplianceKind } from './compliance.service.js';

const MANAGERS = ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'FLEET_ADMINISTRATOR', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER'];
const TYPE = 'REGISTRATION';

/** Pure: what this person may do with the card. Exported for the tests. */
export function decideCardAccess({ role, isCreator, ownsTruck, seesTruck, wholeRegister, canManage }) {
  if (MANAGERS.includes(role) || canManage) return { view: true, edit: true };
  if (isCreator || wholeRegister) return { view: true, edit: true };
  if (role === 'TRANSPORT_COORDINATOR') return { view: Boolean(ownsTruck || seesTruck), edit: Boolean(ownsTruck) };
  return { view: false, edit: false };
}

async function loadAsset(ownerType, id) {
  const asset = ownerType === 'VEHICLE'
    ? await prisma.vehicle.findUnique({ where: { id }, select: { id: true, companyId: true, registrationNumber: true, createdById: true, deletedAt: true } })
    : await prisma.trailer.findUnique({ where: { id }, select: { id: true, companyId: true, registrationNumber: true, createdById: true, deletedAt: true, assignedVehicleId: true } });
  if (!asset || asset.deletedAt) throw ApiError.notFound(ownerType === 'VEHICLE' ? 'Truck not found' : 'Trailer not found');
  return asset;
}

export async function cardAccess(user, ownerType, asset) {
  if (!(await canAccessFleetCompany(user, asset.companyId))) throw ApiError.forbidden('No access to this company');
  const truckId = ownerType === 'VEHICLE' ? asset.id : asset.assignedVehicleId;
  let ownsTruck = false; let seesTruck = false;
  if (user.role === 'TRANSPORT_COORDINATOR' && truckId) {
    const me = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null, isActive: true }, select: { id: true } });
    if (me) {
      ownsTruck = await canCoordinatorOperateVehicle({ companyId: asset.companyId, vehicleId: truckId, coordinatorId: me.id });
      seesTruck = ownsTruck || await canCoordinatorViewVehicle({ companyId: asset.companyId, vehicleId: truckId, coordinatorId: me.id });
    }
  }
  const updatePerm = ownerType === 'VEHICLE' ? 'fleet.vehicle.update' : 'fleet.trailer.update';
  const canManage = await hasFleetPermission(user, updatePerm, asset.companyId) || await hasFleetPermission(user, 'fleet.compliance.manage', asset.companyId);
  return decideCardAccess({
    role: user.role, isCreator: asset.createdById === user.id, ownsTruck, seesTruck, canManage,
    wholeRegister: await seesWholeRegister(user, asset.companyId),
  });
}

const ownerField = (ownerType) => (ownerType === 'VEHICLE' ? 'vehicleId' : 'trailerId');

export async function currentCard(ownerType, asset) {
  const rows = await prisma.complianceDocument.findMany({
    where: { companyId: asset.companyId, ownerType, [ownerField(ownerType)]: asset.id, typeCode: { in: kindAliases(TYPE) } },
    orderBy: { createdAt: 'desc' }, take: 20,
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const who = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email]));
  const shape = (d) => ({
    id: d.id, number: d.number, expiryDate: d.expiryDate, fileUrl: d.fileUrl, fileName: d.fileName, mimeType: d.mimeType,
    verificationStatus: d.verificationStatus, verificationComment: d.verificationComment, uploadedBy: who.get(d.createdById) || null, uploadedAt: d.createdAt,
  });
  const current = rows.find((d) => d.isCurrent) || null;
  return { card: current ? shape(current) : null, history: rows.filter((d) => d !== current).map(shape) };
}

export async function saveCard(user, ownerType, asset, body) {
  if (!body.fileUrl && !body.number) throw ApiError.badRequest('Add the card (photo or PDF) or at least its number');
  const expiryDate = body.expiryDate ? new Date(body.expiryDate) : null;
  if (expiryDate && Number.isNaN(expiryDate.getTime())) throw ApiError.badRequest('The expiry date is not a date');
  const field = ownerField(ownerType);
  // No new file: keep the last one.
  const previous = await prisma.complianceDocument.findFirst({ where: { companyId: asset.companyId, ownerType, [field]: asset.id, typeCode: { in: kindAliases(TYPE) }, isCurrent: true } });
  const file = body.fileUrl
    ? { fileUrl: body.fileUrl, fileKey: body.fileKey || null, fileName: body.fileName || null, mimeType: body.mimeType || null }
    : { fileUrl: previous?.fileUrl || null, fileKey: previous?.fileKey || null, fileName: previous?.fileName || null, mimeType: previous?.mimeType || null };
  return prisma.$transaction(async (tx) => {
    // Lock the truck / trailer: two saves at once leave exactly one current card.
    if (ownerType === 'VEHICLE') await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${asset.id} FOR UPDATE`;
    else await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${asset.id} FOR UPDATE`;
    await tx.complianceDocument.updateMany({ where: { companyId: asset.companyId, ownerType, [field]: asset.id, typeCode: { in: kindAliases(TYPE) }, isCurrent: true }, data: { isCurrent: false } });
    return tx.complianceDocument.create({ data: {
      companyId: asset.companyId, ownerType, [field]: asset.id, kind: legacyComplianceKind(TYPE), typeCode: TYPE,
      number: String(body.number || '').trim() || previous?.number || asset.registrationNumber || null,
      expiryDate: expiryDate || (body.expiryDate === undefined ? previous?.expiryDate || null : null),
      blocksTrip: previous?.blocksTrip ?? false, remarks: String(body.remarks || '').trim() || null,
      ...file, isCurrent: true, verificationStatus: 'PENDING', createdById: user.id,
    } });
  });
}

export { loadAsset };
