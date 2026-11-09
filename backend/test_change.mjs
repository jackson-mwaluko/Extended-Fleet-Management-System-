import prisma from './src/config/prisma.js';

// Find SIJA's vehicle and its current trailer
const vehicle = await prisma.vehicle.findFirst({
  where: { registrationNumber: 'T101EPN', deletedAt: null },
  select: { id: true, registrationNumber: true },
});
console.log('Vehicle:', vehicle.registrationNumber, vehicle.id);

const currentTrailer = await prisma.trailer.findFirst({
  where: { assignedVehicleId: vehicle.id, deletedAt: null },
  select: { id: true, registrationNumber: true },
});
console.log('Current trailer:', currentTrailer?.registrationNumber);

// Find another available trailer to swap in
const newTrailer = await prisma.trailer.findFirst({
  where: {
    assignedVehicleId: null,
    deletedAt: null,
    isActive: true,
  },
  select: { id: true, registrationNumber: true },
});
console.log('New trailer to assign:', newTrailer?.registrationNumber);

if (!newTrailer) { console.log('No free trailer available'); await prisma.$disconnect(); process.exit(0); }

// Unassign current trailer, assign new one
if (currentTrailer) {
  await prisma.trailer.update({ where: { id: currentTrailer.id }, data: { assignedVehicleId: null } });
}
await prisma.trailer.update({ where: { id: newTrailer.id }, data: { assignedVehicleId: vehicle.id } });

console.log(`\nFleet changed: T101EPN trailer ${currentTrailer?.registrationNumber} → ${newTrailer.registrationNumber}`);
await prisma.$disconnect();
