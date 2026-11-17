/*
 * The trucks a Transport Coordinator answers for right now: their own trucks,
 * plus trucks handed over to them, minus trucks they have handed out.
 * Everything a coordinator sees or does in Fleet is limited to these.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import {
  coordinatorEmployeeForUser, activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator,
} from './responsibility.service.js';

export const isCoordinator = (user) => String(user?.role || '').toUpperCase() === 'TRANSPORT_COORDINATOR';

/** Their truck ids; null for anyone who is not a Transport Coordinator. */
export async function coordinatorTruckIds(user) {
  if (!isCoordinator(user)) return null;
  const employee = await coordinatorEmployeeForUser(user.id);
  if (!employee) return [];
  const [own, incoming, outgoing] = await Promise.all([
    prisma.vehicle.findMany({ where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null }, select: { id: true } }),
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  const out = new Set(outgoing.map((x) => x.vehicleId));
  return [...new Set([...own.map((v) => v.id).filter((id) => !out.has(id)), ...incoming.map((x) => x.vehicleId)])];
}

/** Throws unless a coordinator answers for this truck (anyone else passes). */
export async function assertCoordinatorTruck(user, vehicleId, message = 'This truck is not one of your trucks') {
  const trucks = await coordinatorTruckIds(user);
  if (trucks === null) return;
  if (!vehicleId || !trucks.includes(vehicleId)) throw ApiError.forbidden(message);
}

/** Route guard for what stays with managers (cargo types, the drivers' cargo register…). */
export function notForCoordinators(message = 'Transport Coordinators cannot do this — ask your Transport Manager') {
  return (req, _res, next) => (isCoordinator(req.user) ? next(ApiError.forbidden(message)) : next());
}

/**
 * Routes are shared by the whole company. A coordinator may change only the
 * routes they created; a single trip's days, stops and charges go in its Trip Plan.
 */
export function assertCoordinatorRoute(user, route) {
  if (!isCoordinator(user)) return;
  if (route?.createdById !== user.id) {
    throw ApiError.forbidden("This route is shared by the company. You can change routes you created; set this trip's own days in its Trip Plan.");
  }
}
