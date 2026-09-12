// Pure Workshop helpers (spec §4, §33, §39). No DB access → unit-tested.

// Vehicle statuses that must NOT be assignable to a trip (§33/§39).
export const NON_ASSIGNABLE_VEHICLE_STATUSES = ['INSPECTION_PENDING', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'OUT_OF_SERVICE', 'SUSPENDED', 'RETIRED'];

export function canAssignVehicle(status) {
  return !NON_ASSIGNABLE_VEHICLE_STATUSES.includes(String(status || '').toUpperCase());
}

// Severity + routing suggested from the driver's defect answers (§4). The driver
// answers are booleans; Workshop/SHEQ staff still confirm the final severity.
export function driverRouting({ safetyRisk, injured, fire, spill, cannotMove, brakeOrSteeringFailure } = {}) {
  const modules = new Set(['WORKSHOP']);
  let severity = 'MINOR';

  if (injured || fire || brakeOrSteeringFailure) {
    severity = 'CRITICAL';
    modules.add('SHEQ'); modules.add('FLEET');
  } else if (safetyRisk || spill) {
    severity = 'SERIOUS';
    modules.add('SHEQ'); modules.add('FLEET');
  } else if (cannotMove) {
    severity = 'SERIOUS';
    modules.add('FLEET');
  }
  // Primary responsible module is the first; supporting modules follow.
  const primary = (injured || fire || brakeOrSteeringFailure) ? 'SHEQ' : 'WORKSHOP';
  return { severity, primary, modules: [primary, ...[...modules].filter((m) => m !== primary)] };
}

// Vehicle status to set when a job reaches a given workshop stage.
export function vehicleStatusForJob(jobStatus) {
  if (jobStatus === 'RELEASED') return 'AVAILABLE';
  return 'UNDER_MAINTENANCE';
}

export default { NON_ASSIGNABLE_VEHICLE_STATUSES, canAssignVehicle, driverRouting, vehicleStatusForJob };
