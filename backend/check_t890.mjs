import prisma from './src/config/prisma.js';

const v = await prisma.vehicle.findFirst({
  where: { registrationNumber: 'T890ETR' },
  select: { id: true, registrationNumber: true, assignedDriverId: true },
});
console.log('Vehicle assignedDriverId:', v?.assignedDriverId);

const drivers = await prisma.driverProfile.findMany({
  where: { assignedVehicleId: v.id },
  select: { id: true, operationalName: true, externalName: true, hrEmployeeCode: true },
});
console.log('DriverProfiles with assignedVehicleId = T890ETR:');
for (const d of drivers) console.log(' ', d.hrEmployeeCode, d.operationalName || d.externalName, '| id:', d.id);

const assignments = await prisma.vehicleDriverAssignment.findMany({
  where: { vehicleId: v.id, unassignedAt: null },
  select: { driverId: true, assignedAt: true },
});
console.log('Open VehicleDriverAssignments:', assignments.length);
for (const a of assignments) console.log(' ', a.driverId, 'since', a.assignedAt);

await prisma.$disconnect();
