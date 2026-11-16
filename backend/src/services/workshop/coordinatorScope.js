/*
 * What a Transport Coordinator may see in the workshop: only the trucks they
 * are responsible for. That is their own trucks (Vehicle.assignedCoordinatorId)
 * plus any handed to them for now, minus any they have handed to someone else.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import {
  coordinatorEmployeeForUser,
  activeTemporaryAssignmentsForCoordinator,
  activeOutgoingAssignmentsForCoordinator,
} from '../fleet/responsibility.service.js';

/** null for anyone who is not a TC; otherwise their employee and handovers. */
export async function coordinatorVehicleScope(user) {
  if (user?.role !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await coordinatorEmployeeForUser(user.id);
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
  const [incoming, outgoing] = await Promise.all([
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  return { employee, incoming, outgoing };
}

/** The set of vehicle ids a TC is responsible for right now; null for anyone else (no limit). */
export async function coordinatorVehicleIds(user) {
  const tc = await coordinatorVehicleScope(user);
  if (!tc) return null;
  const incomingIds = tc.incoming.map((x) => x.vehicleId);
  const own = await prisma.vehicle.findMany({
    where: { companyId: tc.employee.companyId, deletedAt: null, OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])] },
    select: { id: true },
  });
  const handedOut = new Set(tc.outgoing.map((x) => x.vehicleId));
  return new Set(own.map((v) => v.id).filter((id) => !handedOut.has(id)));
}
