// Global default category catalogue for the unified "Report an Issue" system.
// Data-driven so companies can override/extend per-company in ReportCategory.
// Each entry: code, en, sw, area, responsible (routing), supporting[], flags.

const C = (serviceArea, code, en, sw, opts = {}) => ({
  serviceArea, code, labelEn: en, labelSw: sw,
  responsibleArea: opts.responsible || serviceArea,
  supportingAreas: opts.supporting || null,
  driverVisible: !!opts.driver,
  workshopPending: !!opts.workshop,
  sortOrder: opts.sort || 0,
});

export const CATEGORY_CATALOGUE = [
  // ICT
  C('ICT', 'LAPTOP_NO_DISPLAY', 'Laptop not displaying', 'Laptop haionyeshi'),
  C('ICT', 'COMPUTER_NOT_STARTING', 'Computer not starting', 'Kompyuta haiwaki'),
  C('ICT', 'SLOW_COMPUTER', 'Slow computer', 'Kompyuta ni polepole'),
  C('ICT', 'PRINTER_NOT_PRINTING', 'Printer not printing', 'Printa haichapishi'),
  C('ICT', 'TONER_PROBLEM', 'Toner problem', 'Tatizo la wino/toner'),
  C('ICT', 'INTERNET_DOWN', 'Internet unavailable', 'Hakuna intaneti'),
  C('ICT', 'WIFI_PROBLEM', 'Wi-Fi problem', 'Tatizo la Wi-Fi'),
  C('ICT', 'EMAIL_PROBLEM', 'Email problem', 'Tatizo la barua pepe'),
  C('ICT', 'M365_PROBLEM', 'Microsoft 365 problem', 'Tatizo la Microsoft 365'),
  C('ICT', 'SAP_PROBLEM', 'SAP Business One problem', 'Tatizo la SAP Business One'),
  C('ICT', 'LOGIN_PROBLEM', 'Password or login problem', 'Tatizo la neno-siri au kuingia'),
  C('ICT', 'CCTV_PROBLEM', 'CCTV problem', 'Tatizo la CCTV'),
  C('ICT', 'MALWARE', 'Malware or suspicious email', 'Programu hasidi au barua pepe ya kutiliwa shaka'),
  C('ICT', 'ACCESS_REQUEST', 'Access request', 'Ombi la ufikiaji'),
  C('ICT', 'ICT_OTHER', 'Other ICT issue', 'Tatizo lingine la TEHAMA'),

  // Safety
  C('SAFETY', 'UNSAFE_CONDITION', 'Unsafe condition', 'Hali isiyo salama'),
  C('SAFETY', 'UNSAFE_ACT', 'Unsafe act', 'Kitendo kisicho salama'),
  C('SAFETY', 'NEAR_MISS', 'Near miss', 'Karibu ajali'),
  C('SAFETY', 'WORKPLACE_ACCIDENT', 'Workplace accident', 'Ajali ya kazini'),
  C('SAFETY', 'FIRE_HAZARD', 'Fire hazard', 'Hatari ya moto'),
  C('SAFETY', 'ELECTRICAL_HAZARD', 'Electrical hazard', 'Hatari ya umeme'),
  C('SAFETY', 'BLOCKED_EXIT', 'Blocked emergency exit', 'Njia ya dharura imezuiwa'),
  C('SAFETY', 'PPE_NOT_AVAILABLE', 'PPE not available', 'Vifaa vya kujikinga havipo', { supporting: ['ENVIRONMENT'] }),
  C('SAFETY', 'PPE_NOT_USED', 'PPE not used', 'Vifaa vya kujikinga havitumiki'),
  C('SAFETY', 'MACHINE_GUARDING', 'Machine-guarding problem', 'Tatizo la kinga ya mashine'),
  C('SAFETY', 'WORKSHOP_SAFETY', 'Workshop safety concern', 'Wasiwasi wa usalama karakana', { supporting: ['FLEET'], workshop: true }),
  C('SAFETY', 'SAFETY_OTHER', 'Other safety issue', 'Tatizo lingine la usalama'),
  C('SAFETY', 'ROAD_PATROL_CRITICAL', 'Critical road patrol finding', 'Hoja muhimu ya ukaguzi barabarani', { supporting: ['FLEET'], driver: false }),
  C('SAFETY', 'TRIP_HIGH_RISK', 'High-risk trip safety alert', 'Tahadhari ya safari yenye hatari kubwa', { supporting: ['FLEET'], driver: false }),

  // Health
  C('HEALTH', 'EMPLOYEE_INJURY', 'Employee injury', 'Jeraha la mfanyakazi'),
  C('HEALTH', 'FIRST_AID_CASE', 'First-aid case', 'Huduma ya kwanza'),
  C('HEALTH', 'MEDICAL_EMERGENCY', 'Medical emergency', 'Dharura ya matibabu'),
  C('HEALTH', 'OCCUPATIONAL_ILLNESS', 'Occupational illness', 'Ugonjwa wa kazini'),
  C('HEALTH', 'FATIGUE', 'Fatigue', 'Uchovu'),
  C('HEALTH', 'HEAT_STRESS', 'Heat stress', 'Msongo wa joto'),
  C('HEALTH', 'SANITATION', 'Sanitation problem', 'Tatizo la usafi'),
  C('HEALTH', 'HEALTH_OTHER', 'Other health concern', 'Wasiwasi mwingine wa afya'),

  // Environment
  C('ENVIRONMENT', 'OIL_SPILL', 'Oil spill', 'Kumwagika kwa mafuta', { driver: true }),
  C('ENVIRONMENT', 'FUEL_SPILL', 'Fuel spill', 'Kumwagika kwa mafuta ya gari', { supporting: ['FLEET'], driver: true }),
  C('ENVIRONMENT', 'CHEMICAL_SPILL', 'Chemical spill', 'Kumwagika kwa kemikali'),
  C('ENVIRONMENT', 'WASTE_DISPOSAL', 'Waste disposal problem', 'Tatizo la utupaji taka'),
  C('ENVIRONMENT', 'HAZARDOUS_WASTE', 'Hazardous waste', 'Taka hatari'),
  C('ENVIRONMENT', 'WATER_POLLUTION', 'Water pollution', 'Uchafuzi wa maji'),
  C('ENVIRONMENT', 'AIR_POLLUTION', 'Air pollution', 'Uchafuzi wa hewa'),
  C('ENVIRONMENT', 'EXCESSIVE_NOISE', 'Excessive noise', 'Kelele kupita kiasi'),
  C('ENVIRONMENT', 'ENV_COMPLAINT', 'Environmental complaint', 'Malalamiko ya mazingira'),
  C('ENVIRONMENT', 'ENV_OTHER', 'Other environmental issue', 'Tatizo lingine la mazingira'),

  // Quality
  C('QUALITY', 'PROCESS_NOT_FOLLOWED', 'Process not followed', 'Utaratibu haukufuatwa'),
  C('QUALITY', 'WRONG_DATA', 'Wrong data entered', 'Data isiyo sahihi imeingizwa'),
  C('QUALITY', 'CUSTOMER_COMPLAINT', 'Customer complaint', 'Malalamiko ya mteja'),
  C('QUALITY', 'CARGO_HANDLING', 'Cargo-handling issue', 'Tatizo la ushughulikiaji mzigo', { supporting: ['FLEET'] }),
  C('QUALITY', 'MISSING_POD', 'Missing proof of delivery', 'Uthibitisho wa utoaji haupo', { supporting: ['FLEET'] }),
  C('QUALITY', 'NONCONFORMITY', 'Product or service nonconformity', 'Kutokidhi bidhaa au huduma'),
  C('QUALITY', 'SUPPLIER_QUALITY', 'Supplier-quality issue', 'Tatizo la ubora wa msambazaji'),
  C('QUALITY', 'QUALITY_OTHER', 'Other quality issue', 'Tatizo lingine la ubora'),

  // Security
  C('SECURITY', 'THEFT', 'Theft', 'Wizi'),
  C('SECURITY', 'ATTEMPTED_THEFT', 'Attempted theft', 'Jaribio la wizi', { driver: true }),
  C('SECURITY', 'UNAUTHORIZED_ACCESS', 'Unauthorized access', 'Ufikiaji usioruhusiwa'),
  C('SECURITY', 'SUSPICIOUS_PERSON', 'Suspicious person', 'Mtu wa kutiliwa shaka'),
  C('SECURITY', 'PROPERTY_DAMAGE', 'Property damage', 'Uharibifu wa mali'),
  C('SECURITY', 'VIOLENCE_THREAT', 'Violence or threat', 'Vurugu au tishio'),

  // Driver / road (routed to Fleet; some tagged for future Workshop)
  C('FLEET', 'ROAD_ACCIDENT', 'Road accident', 'Ajali ya barabarani', { responsible: 'FLEET', supporting: ['SAFETY'], driver: true, sort: 1 }),
  C('FLEET', 'ROAD_NEAR_MISS', 'Near miss', 'Karibu ajali', { responsible: 'FLEET', supporting: ['SAFETY'], driver: true }),
  C('FLEET', 'UNSAFE_ROAD', 'Unsafe road condition', 'Hali mbaya ya barabara', { responsible: 'FLEET', supporting: ['SAFETY'], driver: true }),
  C('FLEET', 'VEHICLE_BREAKDOWN', 'Vehicle breakdown', 'Gari limeharibika', { responsible: 'WORKSHOP', supporting: ['FLEET'], driver: true, workshop: true }),
  C('FLEET', 'TYRE_PROBLEM', 'Tyre problem', 'Tatizo la tairi', { responsible: 'WORKSHOP', supporting: ['FLEET'], driver: true, workshop: true }),
  C('FLEET', 'BRAKE_PROBLEM', 'Brake problem', 'Tatizo la breki', { responsible: 'WORKSHOP', supporting: ['FLEET', 'SAFETY'], driver: true, workshop: true }),
  C('FLEET', 'CARGO_DAMAGE', 'Cargo damage', 'Uharibifu wa mzigo', { responsible: 'FLEET', supporting: ['SAFETY', 'QUALITY'], driver: true }),
  C('FLEET', 'CARGO_THEFT', 'Cargo theft', 'Wizi wa mzigo', { responsible: 'FLEET', supporting: ['SECURITY'], driver: true }),
  C('FLEET', 'DRIVER_FATIGUE', 'Driver fatigue', 'Uchovu wa dereva', { responsible: 'FLEET', supporting: ['HEALTH'], driver: true }),
  C('FLEET', 'POLICE_STOP', 'Police stop', 'Kusimamishwa na polisi', { responsible: 'FLEET', driver: true }),
  C('FLEET', 'FINE_PENALTY', 'Fine or penalty', 'Faini au adhabu', { responsible: 'FLEET', driver: true }),
  C('FLEET', 'TRIP_OTHER', 'Other trip concern', 'Wasiwasi mwingine wa safari', { responsible: 'FLEET', driver: true }),

  // Workshop and maintenance — direct employee/fleet reporting to the workshop queue.
  C('WORKSHOP', 'ENGINE_PROBLEM', 'Engine problem', 'Tatizo la injini', { workshop: true, driver: true }),
  C('WORKSHOP', 'BRAKE_PROBLEM', 'Brake problem', 'Tatizo la breki', { supporting: ['SAFETY'], workshop: true, driver: true }),
  C('WORKSHOP', 'TYRE_PROBLEM', 'Tyre problem', 'Tatizo la tairi', { workshop: true, driver: true }),
  C('WORKSHOP', 'ELECTRICAL_PROBLEM', 'Vehicle electrical problem', 'Tatizo la umeme wa gari', { workshop: true, driver: true }),
  C('WORKSHOP', 'STEERING_PROBLEM', 'Steering problem', 'Tatizo la usukani', { workshop: true, driver: true }),
  C('WORKSHOP', 'SUSPENSION_PROBLEM', 'Suspension problem', 'Tatizo la suspension', { workshop: true, driver: true }),
  C('WORKSHOP', 'TRANSMISSION_PROBLEM', 'Transmission problem', 'Tatizo la transmission', { workshop: true, driver: true }),
  C('WORKSHOP', 'TRAILER_PROBLEM', 'Trailer problem', 'Tatizo la trela', { workshop: true, driver: true }),
  C('WORKSHOP', 'GPS_TRACKER_PROBLEM', 'GPS tracker problem', 'Tatizo la GPS tracker', { workshop: true, driver: true }),
  C('WORKSHOP', 'PREVENTIVE_MAINTENANCE', 'Preventive maintenance request', 'Ombi la matengenezo ya kinga', { workshop: true, driver: true }),
  C('WORKSHOP', 'BREAKDOWN_ASSISTANCE', 'Breakdown assistance', 'Msaada wa gari lililoharibika', { supporting: ['FLEET'], workshop: true, driver: true }),
  C('WORKSHOP', 'WORKSHOP_OTHER', 'Other workshop issue', 'Tatizo lingine la karakana', { workshop: true, driver: true }),

  // Facilities — office/site infrastructure issues stay outside ICT.
  C('FACILITIES', 'ELECTRICITY', 'Electricity problem', 'Tatizo la umeme'),
  C('FACILITIES', 'WATER', 'Water problem', 'Tatizo la maji'),
  C('FACILITIES', 'AIR_CONDITIONING', 'Air-conditioning problem', 'Tatizo la kiyoyozi'),
  C('FACILITIES', 'PLUMBING', 'Plumbing problem', 'Tatizo la mabomba'),
  C('FACILITIES', 'FURNITURE', 'Furniture problem', 'Tatizo la samani'),
  C('FACILITIES', 'BUILDING_DAMAGE', 'Building damage', 'Uharibifu wa jengo'),
  C('FACILITIES', 'CLEANING', 'Cleaning or sanitation request', 'Ombi la usafi'),
  C('FACILITIES', 'GENERATOR', 'Generator problem', 'Tatizo la jenereta'),
  C('FACILITIES', 'FACILITIES_OTHER', 'Other facility issue', 'Tatizo lingine la jengo'),
];

// Which system roles are responsible for a given service area. Used both to
// build the assignee picker AND to route/notify a new report to the RIGHT people
// only — an ICT report never lands on SHEQ desks and vice-versa.
//
// V15 introduces dedicated SHEQ roles. Department/general management remain
// escalation/oversight owners, while day-to-day cases land on SHEQ desks first.
const SHEQ_OWNERS = ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'];
export const AREA_ASSIGNEE_ROLES = {
  ICT: ['ICT_TECHNICIAN', 'ICT_ADMIN'],
  SAFETY: SHEQ_OWNERS,
  HEALTH: SHEQ_OWNERS,
  ENVIRONMENT: SHEQ_OWNERS,
  QUALITY: SHEQ_OWNERS,
  SECURITY: ['SHEQ_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'],
  FLEET: ['TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'],
  WORKSHOP: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'],
  FACILITIES: ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'],
};

// The roles responsible for a report, given its resolved routing.
export function responsibleRolesFor({ responsibleArea, workshopPending, supportingAreas = [] } = {}) {
  const roles = new Set(AREA_ASSIGNEE_ROLES[responsibleArea] || AREA_ASSIGNEE_ROLES.FACILITIES);
  // Supporting teams receive visibility/notification without taking ownership
  // away from the responsible operational team. This is how Fleet road events
  // can land on the SHEQ desk while remaining one authoritative report record.
  for (const area of Array.isArray(supportingAreas) ? supportingAreas : []) {
    (AREA_ASSIGNEE_ROLES[area] || []).forEach((r) => roles.add(r));
  }
  if (workshopPending) AREA_ASSIGNEE_ROLES.WORKSHOP.forEach((r) => roles.add(r));
  return [...roles];
}

export function resolveRouting(cat) {
  return { responsibleArea: cat.responsibleArea || cat.serviceArea, supportingAreas: cat.supportingAreas || [], workshopPending: !!cat.workshopPending };
}

export default { CATEGORY_CATALOGUE, AREA_ASSIGNEE_ROLES, resolveRouting, responsibleRolesFor };
