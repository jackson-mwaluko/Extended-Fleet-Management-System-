import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { fleetScopeWhere } from '../../utils/fleetAccess.js';

// Role-aware fleet dashboard counts, scoped to the user's accessible companies.
export const dashboard = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const vWhere = { ...scope, deletedAt: null };
  const tWhere = { ...scope, deletedAt: null };

  const [totalVehicles, available, underMaintenance, inTransit, retired] = await Promise.all([
    prisma.vehicle.count({ where: vWhere }),
    prisma.vehicle.count({ where: { ...vWhere, status: 'AVAILABLE' } }),
    prisma.vehicle.count({ where: { ...vWhere, status: 'UNDER_MAINTENANCE' } }),
    prisma.vehicle.count({ where: { ...vWhere, status: 'IN_TRANSIT' } }),
    prisma.vehicle.count({ where: { ...vWhere, status: 'RETIRED' } }),
  ]);
  const activeTripStatuses = ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING'];
  const [activeTrips, delayedTrips, completedTrips, offered] = await Promise.all([
    prisma.trip.count({ where: { ...tWhere, status: { in: activeTripStatuses } } }),
    prisma.trip.count({ where: { ...tWhere, status: 'DELAYED' } }),
    prisma.trip.count({ where: { ...tWhere, status: 'COMPLETED' } }),
    prisma.trip.count({ where: { ...tWhere, status: 'OFFERED_TO_DRIVER' } }),
  ]);
  const [driversAvailable, driversOnTrip] = await Promise.all([
    prisma.driverProfile.count({ where: { ...scope, deletedAt: null, opStatus: 'AVAILABLE' } }),
    prisma.driverProfile.count({ where: { ...scope, deletedAt: null, opStatus: 'ON_TRIP' } }),
  ]);
  const [safetyBlocked, emergenciesNew] = await Promise.all([
    prisma.safetyInspection.count({ where: { ...scope, status: 'BLOCKED' } }),
    prisma.emergencyReport.count({ where: { ...scope, status: 'NEW' } }),
  ]);
  // Driver documents (licences/passports) expiring within 30 days.
  const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const expiringDocs = await prisma.driverProfile.count({ where: { ...scope, deletedAt: null, licenceExpiry: { not: null, lte: soon } } });

  res.json({ success: true, data: {
    vehicles: { total: totalVehicles, available, underMaintenance, inTransit, retired },
    trips: { active: activeTrips, delayed: delayedTrips, completed: completedTrips, offered },
    drivers: { available: driversAvailable, onTrip: driversOnTrip },
    alerts: { safetyBlocked, emergenciesNew, expiringDocs },
  } });
});
