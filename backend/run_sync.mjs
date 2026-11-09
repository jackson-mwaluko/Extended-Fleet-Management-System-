/**
 * Standalone sync script — runs the same logic as syncAssignmentsToHr
 * but without the HTTP layer. Run: node run_sync.mjs
 */
import prisma from './src/config/prisma.js';
import { pushTruckAssignment } from './src/services/hrClient.js';

const drivers = await prisma.driverProfile.findMany({
  where: { deletedAt: null, isActive: true },
  select: {
    id: true, hrEmployeeCode: true, assignedVehicleId: true, assignedCoordinatorId: true,
    externalName: true, operationalName: true, licenceName: true, licenceNumber: true,
    externalPhone: true, operationalPhone: true,
  },
});

const vehicleIds = [...new Set(drivers.map(d => d.assignedVehicleId).filter(Boolean))];
const [vehicles, trailers] = await Promise.all([
  vehicleIds.length ? prisma.vehicle.findMany({
    where: { id: { in: vehicleIds } },
    select: { id: true, registrationNumber: true, make: true, model: true },
  }) : [],
  vehicleIds.length ? prisma.trailer.findMany({
    where: { assignedVehicleId: { in: vehicleIds }, deletedAt: null },
    select: { assignedVehicleId: true, registrationNumber: true },
  }) : [],
]);
const vehicleById = new Map(vehicles.map(v => [v.id, v]));
const trailerByVehicleId = new Map(trailers.map(t => [t.assignedVehicleId, t]));

let updated = 0, skipped = 0;
const errors = [];

for (const driver of drivers) {
  const name = driver.operationalName || driver.externalName || driver.licenceName || '';
  if (/^(tba|shunting|unknown|unknown driver|n\/?a|none)$/i.test(name.trim())) { skipped++; continue; }
  if (!driver.hrEmployeeCode) { skipped++; continue; }

  const vehicle = vehicleById.get(driver.assignedVehicleId);
  const trailer = trailerByVehicleId.get(driver.assignedVehicleId);

  try {
    if (!vehicle) {
      await pushTruckAssignment(driver.hrEmployeeCode, {
        employee_name: name,
        company_name: '',
        action: 'unassigned',
        unassigned_at: new Date().toISOString().slice(0, 10),
      });
      console.log(`UNASSIGNED ${driver.hrEmployeeCode} ${name}`);
    } else {
      const result = await pushTruckAssignment(driver.hrEmployeeCode, {
        employee_name: name,
        company_name: '',
        fleet_assignment_id: `fleet-current-${driver.id}`,
        truck_registration: vehicle.registrationNumber,
        truck_make: vehicle.make || '',
        truck_model: vehicle.model || '',
        trailer_registration: trailer?.registrationNumber || '',
        assigned_at: new Date().toISOString().slice(0, 10),
      });
      const trailerReg = trailer?.registrationNumber || '-';
      console.log(`OK  ${driver.hrEmployeeCode} | ${vehicle.registrationNumber} | trailer=${trailerReg} | linked=${result?.linked}`);
    }
    updated++;
    await new Promise(r => setTimeout(r, 50)); // small gap to avoid overwhelming HR
  } catch (e) {
    console.error(`ERR ${driver.hrEmployeeCode} ${name}: ${e.message}`);
    errors.push({ code: driver.hrEmployeeCode, name, error: e.message });
  }
}

console.log(`\nDone. updated=${updated} skipped=${skipped} errors=${errors.length}`);
await prisma.$disconnect();
