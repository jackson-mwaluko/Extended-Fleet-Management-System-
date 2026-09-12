import prisma from '../../config/prisma.js';

// Map the logged-in user to their DriverProfile.id (User → Employee → DriverProfile).
export async function resolveDriverProfileId(userId) {
  const emp = await prisma.employee.findFirst({ where: { userId }, select: { id: true } });
  if (!emp) return null;
  const dp = await prisma.driverProfile.findFirst({ where: { employeeId: emp.id }, select: { id: true } });
  return dp?.id || null;
}

// Pure, testable rule for whether an existing daily update may be edited in place.
// Within the window: editable (old value goes to the audit log). After the
// window: only holders of correction access may act, and the change must be
// recorded as a NEW correction row that preserves the original.
export function canEditDailyUpdate(update, { now = new Date(), windowMinutes = 120, hasCorrectionPermission = false } = {}) {
  const ageMin = (now.getTime() - new Date(update.createdAt).getTime()) / 60000;
  if (ageMin <= windowMinutes) return { editable: true, requiresCorrection: false, reason: 'within-window' };
  if (hasCorrectionPermission) return { editable: true, requiresCorrection: true, reason: 'correction-access' };
  return { editable: false, requiresCorrection: false, reason: 'window-expired' };
}

export default { resolveDriverProfileId, canEditDailyUpdate };
