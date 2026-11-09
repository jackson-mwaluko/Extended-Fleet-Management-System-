import prisma from './src/config/prisma.js';

// Get vehicles that have an assigned driver
const vehicles = await prisma.vehicle.findMany({
  where: { deletedAt: null, isActive: true, assignedDriverId: { not: null } },
  select: {
    id: true,
    registrationNumber: true,
    assignedDriverId: true,
  },
  orderBy: { registrationNumber: 'asc' },
  take: 20,
});

const driverIds = vehicles.map(v => v.assignedDriverId).filter(Boolean);
const vehicleIds = vehicles.map(v => v.id);

const [drivers, trailers] = await Promise.all([
  prisma.driverProfile.findMany({
    where: { id: { in: driverIds } },
    select: { id: true, operationalName: true, externalName: true, hrEmployeeCode: true },
  }),
  prisma.trailer.findMany({
    where: { assignedVehicleId: { in: vehicleIds }, deletedAt: null },
    select: { assignedVehicleId: true, registrationNumber: true },
  }),
]);

const driverById = new Map(drivers.map(d => [d.id, d]));
const trailerByVehicle = new Map(trailers.map(t => [t.assignedVehicleId, t.registrationNumber]));

console.log('FLEET STATE:');
console.log('Driver Name'.padEnd(30) + 'Truck'.padEnd(14) + 'Trailer'.padEnd(14) + 'HR Code');
console.log('-'.repeat(72));
for (const v of vehicles) {
  const d = driverById.get(v.assignedDriverId);
  const name = (d?.operationalName || d?.externalName || '?').padEnd(30);
  const truck = v.registrationNumber.padEnd(14);
  const trailer = (trailerByVehicle.get(v.id) || '-').padEnd(14);
  const code = d?.hrEmployeeCode || '(no HR link)';
  console.log(`${name}${truck}${trailer}${code}`);
}

await prisma.$disconnect();
