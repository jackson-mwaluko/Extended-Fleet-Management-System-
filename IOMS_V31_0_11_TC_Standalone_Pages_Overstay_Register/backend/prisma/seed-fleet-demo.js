/**
 * IOMS Fleet Operations — all-in-one demo seeder
 *
 * Run:
 *   npm run seed
 *
 * This file uses the three companies from the main seed and creates users, HR-linked
 * drivers, access grants, trucks, trailers, QR records, clients, routes,
 * refuelling points, trips in different workflow states, safety checks, daily
 * updates, GPS pings, fuel, expenses, earnings, fines, compliance, workshop,
 * patrol, emergency, geofence, messages and profitability data.
 *
 * All demo accounts use: Password123!
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { FLEET_ROLE_BUNDLES } from '../src/config/fleetPermissions.js';

const prisma = new PrismaClient();
const fleetKey = (value) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
async function syncSeedFleetIdentity(assetType, asset) {
  const registrationKey = fleetKey(asset.registrationNumber);
  const chassisKey = fleetKey(asset.chassisNumber);
  if (!registrationKey) return;
  await prisma.fleetAssetIdentity.upsert({
    where: { assetType_assetId_identifierKind: { assetType, assetId: asset.id, identifierKind: 'REGISTRATION' } },
    update: { companyId: asset.companyId, identifierKey: registrationKey },
    create: { companyId: asset.companyId, assetType, assetId: asset.id, identifierKind: 'REGISTRATION', identifierKey: registrationKey },
  });
  if (chassisKey) {
    await prisma.fleetAssetIdentity.upsert({
      where: { assetType_assetId_identifierKind: { assetType, assetId: asset.id, identifierKind: 'CHASSIS' } },
      update: { companyId: asset.companyId, identifierKey: chassisKey },
      create: { companyId: asset.companyId, assetType, assetId: asset.id, identifierKind: 'CHASSIS', identifierKey: chassisKey },
    });
  }
}
const PASSWORD = 'Password123!';
const COMPANY_NAME = 'Six Continental Group';
const COMPANY_CODE = 'SCG';
const now = new Date();
const days = (n) => new Date(now.getTime() + n * 86_400_000);
const hours = (n) => new Date(now.getTime() + n * 3_600_000);
const hash = (value) => bcrypt.hashSync(value, 12);

function accountKey(email) {
  return email.split('@')[0].replace(/[^a-z0-9]+/gi, '-').toUpperCase();
}

async function upsertUser({ email, username = null, firstName, lastName, role, jobTitle, companyId, departmentId = null, allCompanies = null }) {
  return prisma.user.upsert({
    where: { email },
    update: {
      username,
      passwordHash: hash(PASSWORD),
      firstName,
      lastName,
      role,
      jobTitle,
      companyId,
      departmentId,
      isActive: true,
      allCompanies: allCompanies == null ? role === 'SUPER_ADMIN' : !!allCompanies,
      mustChangePassword: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
    create: {
      email,
      username,
      passwordHash: hash(PASSWORD),
      firstName,
      lastName,
      role,
      jobTitle,
      companyId,
      departmentId,
      isActive: true,
      allCompanies: allCompanies == null ? role === 'SUPER_ADMIN' : !!allCompanies,
      mustChangePassword: false,
    },
  });
}

async function upsertEmployee({ employeeNo, firstName, lastName, phone, email, staffType, companyId, departmentId, userId, createdById }) {
  return prisma.employee.upsert({
    where: { employeeNo },
    update: {
      firstName,
      lastName,
      personalPhone: phone,
      companyEmail: email,
      staffType,
      companyId,
      departmentId,
      userId,
      status: 'ACTIVE',
      isActive: true,
      deletedAt: null,
      updatedById: createdById,
    },
    create: {
      employeeNo,
      firstName,
      lastName,
      personalPhone: phone,
      companyEmail: email,
      staffType,
      companyId,
      departmentId,
      userId,
      status: 'ACTIVE',
      employmentStartDate: new Date('2024-01-15'),
      createdById,
      updatedById: createdById,
    },
  });
}

async function grantBundle(user, bundleName, companyId, grantedById, extra = []) {
  const permissions = [...new Set([...(FLEET_ROLE_BUNDLES[bundleName] || []), ...extra])];
  await prisma.fleetAccessGrant.deleteMany({ where: { userId: user.id, companyId } });
  if (!permissions.length) return;
  await prisma.fleetAccessGrant.createMany({
    data: permissions.map((permission) => ({
      userId: user.id,
      companyId,
      permission,
      grantedById,
      reason: `Fleet demo bundle: ${bundleName}`,
      isActive: true,
    })),
    skipDuplicates: true,
  });
}

async function grantTreasuryDemo(user, permissions, companyId, grantedById) {
  await prisma.treasuryAccessGrant.deleteMany({ where: { userId: user.id, reason: 'V26 executive demo' } });
  if (!permissions?.length) return;
  await prisma.treasuryAccessGrant.createMany({
    data: [...new Set(permissions)].map((permission) => ({
      userId: user.id, companyId, permission, grantedById, reason: 'V26 executive demo', isActive: true,
    })),
  });
}


async function grantPayrollDemo(user, permissions, companyId, grantedById) {
  await prisma.payrollAccessGrant.deleteMany({ where: { userId: user.id, reason: 'V28 finance dashboard demo' } });
  if (!permissions?.length) return;
  await prisma.payrollAccessGrant.createMany({
    data: [...new Set(permissions)].map((permission) => ({
      userId: user.id, companyId, permission, grantedById, reason: 'V28 finance dashboard demo', isActive: true,
    })),
  });
}

async function clearFleetDemo(companyId) {
  // V31 seeds Fleet into the primary main-seed company. Reruns intentionally
  // reset only Fleet-owned demo records for that company while preserving users.
  await prisma.operationalHold.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.operationalComment.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.operationalActionRequest.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.fleetCoordinatorHandover.deleteMany({ where: { companyId } });
  await prisma.workshopStockRequest.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.driverStatusHistory.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.leaveRequest.deleteMany({ where: { number: { startsWith: 'SSNDEMO-TC-' } } });
  await prisma.maintenancePlan.deleteMany({ where: { companyId } });
  const threads = await prisma.messageThread.findMany({ where: { companyId }, select: { id: true } });
  const threadIds = threads.map((r) => r.id);
  if (threadIds.length) await prisma.message.deleteMany({ where: { threadId: { in: threadIds } } });
  await prisma.messageThread.deleteMany({ where: { companyId } });

  const geofences = await prisma.geofence.findMany({ where: { companyId }, select: { id: true } });
  const geofenceIds = geofences.map((r) => r.id);
  if (geofenceIds.length) await prisma.geofenceEvent.deleteMany({ where: { geofenceId: { in: geofenceIds } } });
  await prisma.geofence.deleteMany({ where: { companyId } });

  const jobs = await prisma.workshopJob.findMany({ where: { companyId }, select: { id: true } });
  const jobIds = jobs.map((r) => r.id);
  if (jobIds.length) await prisma.workshopPart.deleteMany({ where: { jobId: { in: jobIds } } });
  await prisma.workshopJob.deleteMany({ where: { companyId } });
  await prisma.vehicleIssue.deleteMany({ where: { companyId } });
  const workshopInventory = await prisma.inventoryItem.findMany({ where: { companyId }, select: { id: true } }).catch(() => []);
  if (workshopInventory.length) await prisma.stockMovement.deleteMany({ where: { itemId: { in: workshopInventory.map((x) => x.id) } } });
  await prisma.inventoryItem.deleteMany({ where: { companyId } }).catch(() => {});

  await prisma.fuelTransaction.deleteMany({ where: { companyId } });
  await prisma.fuelRequest.deleteMany({ where: { companyId } });
  await prisma.tripExpense.deleteMany({ where: { companyId } });
  await prisma.fleetEarning.deleteMany({ where: { companyId } });
  await prisma.fine.deleteMany({ where: { companyId } });
  await prisma.tripBilling.deleteMany({ where: { companyId } });
  await prisma.fleetComplianceGateEvent.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.complianceDocument.deleteMany({ where: { companyId } });
  await prisma.fleetComplianceRequirement.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.fleetComplianceType.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.serviceSchedule.deleteMany({ where: { companyId } });
  await prisma.roadPatrolAssistanceCase.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.roadPatrolAssignment.deleteMany({ where: { companyId } }).catch(() => {});
  await prisma.roadPatrolInspection.deleteMany({ where: { companyId } });
  await prisma.emergencyReport.deleteMany({ where: { companyId } });
  await prisma.locationPing.deleteMany({ where: { companyId } });
  await prisma.tripDailyUpdate.deleteMany({ where: { companyId } });

  const trips = await prisma.trip.findMany({ where: { companyId }, select: { id: true } });
  const tripIds = trips.map((r) => r.id);
  if (tripIds.length) {
    const inspections = await prisma.safetyInspection.findMany({ where: { tripId: { in: tripIds } }, select: { id: true } });
    const inspectionIds = inspections.map((r) => r.id);
    if (inspectionIds.length) await prisma.safetyInspectionResult.deleteMany({ where: { inspectionId: { in: inspectionIds } } });
    await prisma.safetyInspection.deleteMany({ where: { tripId: { in: tripIds } } });
    await prisma.loadingRecord.deleteMany({ where: { tripId: { in: tripIds } } });
    await prisma.offloadingRecord.deleteMany({ where: { tripId: { in: tripIds } } });
    await prisma.tripOffer.deleteMany({ where: { tripId: { in: tripIds } } });
    await prisma.tripStatusHistory.deleteMany({ where: { tripId: { in: tripIds } } });
  }
  await prisma.trip.deleteMany({ where: { companyId } });

  const templates = await prisma.safetyChecklistTemplate.findMany({ where: { companyId }, select: { id: true } });
  const templateIds = templates.map((r) => r.id);
  if (templateIds.length) await prisma.safetyChecklistItem.deleteMany({ where: { templateId: { in: templateIds } } });
  await prisma.safetyChecklistTemplate.deleteMany({ where: { companyId } });

  await prisma.vehicleDriverAssignment.deleteMany({ where: { companyId } });
  await prisma.vehicleTrailerAssignment.deleteMany({ where: { companyId } });
  await prisma.qRCodeRecord.deleteMany({ where: { companyId } });
  await prisma.driverDocument.deleteMany({ where: { companyId } });
  await prisma.driverProfile.deleteMany({ where: { companyId } });
  await prisma.trailer.deleteMany({ where: { companyId } });
  await prisma.asset.updateMany({ where: { companyId, linkedVehicleId: { not: null } }, data: { linkedVehicleId: null, fleetTechnologyRole: null, technologyStatus: null, lastTelemetryAt: null } }).catch(() => {});
  await prisma.vehicle.deleteMany({ where: { companyId } });
  await prisma.routeRefuelPoint.deleteMany({ where: { companyId } });
  await prisma.route.deleteMany({ where: { companyId } });
  await prisma.client.deleteMany({ where: { companyId } });
}

async function main() {
  console.log('\n🚚 Seeding IOMS Fleet Operations demo...');

  const company = await prisma.company.findFirst({
    where: { OR: [{ code: COMPANY_CODE }, { name: COMPANY_NAME }] },
  });
  if (!company) throw new Error('Main seed company Six Continental Group (SCG) was not found. Run the base seed first.');

  // V31 uses ONLY the three companies created by the main/base seed. No Fleet,
  // executive, SHEQ or Compliance seeder is allowed to create extra demo tenants.
  const executiveCompanies = await prisma.company.findMany({
    where: { code: { in: ['SCG', 'SCL', 'SCT'] } },
    orderBy: { createdAt: 'asc' },
  });
  if (executiveCompanies.length !== 3) {
    throw new Error(`Expected the 3 main companies (SCG, SCL, SCT); found ${executiveCompanies.length}. Run the base seed first.`);
  }

  const departmentSpecs = [
    ['Fleet Operations', 'FLT'], ['Workshop', 'WSH'], ['SHEQ', 'SHEQ'], ['Compliance', 'CMP'], ['Finance', 'FIN'], ['Management', 'MGT'],
  ];
  const departments = {};
  for (const [name, code] of departmentSpecs) {
    departments[name] = await prisma.department.upsert({
      where: { name }, update: { code, companyId: company.id }, create: { name, code, companyId: company.id },
    });
  }

  const userSpecs = [
    { key: 'super', email: 'superadmin@ioms.local', firstName: 'System', lastName: 'Owner', role: 'SUPER_ADMIN', jobTitle: 'Super Administrator', department: 'Management' },
    { key: 'operations', email: 'operations@ioms.local', firstName: 'Amina', lastName: 'Mrema', role: 'OPERATIONS_MANAGER', jobTitle: 'Operations Manager', department: 'Fleet Operations' },
    { key: 'tm', email: 'transport.manager@ioms.local', firstName: 'Salim', lastName: 'Mashauri', role: 'TRANSPORT_MANAGER', jobTitle: 'Transport Manager', department: 'Fleet Operations' },
    { key: 'tc1', email: 'coordinator.one@ioms.local', firstName: 'Richard', lastName: 'Kimani', role: 'TRANSPORT_COORDINATOR', jobTitle: 'Transport Coordinator', department: 'Fleet Operations' },
    { key: 'tc2', email: 'coordinator.two@ioms.local', firstName: 'Patience', lastName: 'Mpofu', role: 'TRANSPORT_COORDINATOR', jobTitle: 'Transport Coordinator', department: 'Fleet Operations' },
    { key: 'tc3', email: 'coordinator.three@ioms.local', firstName: 'Grace', lastName: 'Mushi', role: 'TRANSPORT_COORDINATOR', jobTitle: 'Transport Coordinator', department: 'Fleet Operations' },
    { key: 'fuel', email: 'fuel.officer@ioms.local', firstName: 'Hassan', lastName: 'Juma', role: 'EMPLOYEE', jobTitle: 'Fuel Officer', department: 'Fleet Operations' },
    { key: 'workshop', email: 'workshop.manager@ioms.local', firstName: 'Suresh', lastName: 'Patel', role: 'DEPARTMENT_MANAGER', jobTitle: 'Workshop Manager', department: 'Workshop' },
    { key: 'complianceManager', email: 'compliance.manager@ioms.local', firstName: 'Mariam', lastName: 'Mhando', role: 'DEPARTMENT_MANAGER', jobTitle: 'Compliance Manager', department: 'Compliance' },
    { key: 'sheq', email: 'sheq.manager@ioms.local', firstName: 'Neema', lastName: 'Mushi', role: 'SHEQ_MANAGER', jobTitle: 'SHEQ Manager', department: 'SHEQ' },
    { key: 'compliance', email: 'compliance.officer@ioms.local', firstName: 'Rehema', lastName: 'Kweka', role: 'EMPLOYEE', jobTitle: 'Fleet Compliance Officer', department: 'Compliance' },
    { key: 'patrol', email: 'roadpatrol@ioms.local', firstName: 'Road', lastName: 'Patrol', role: 'EMPLOYEE', jobTitle: 'Road Patrol Officer', department: 'SHEQ' },
    { key: 'management', email: 'management@ioms.local', firstName: 'Benson', lastName: 'Mahenya', role: 'GCEO', jobTitle: 'Group CEO', department: 'Management' },
    { key: 'gcfo', email: 'gcfo.executive@ioms.local', firstName: 'Mathew', lastName: 'Mwangi', role: 'GCFO', jobTitle: 'Group CFO', department: 'Management', allCompanies: true },
    { key: 'gm', email: 'gm.executive@ioms.local', firstName: 'Lillian', lastName: 'Mrema', role: 'GENERAL_MANAGER', jobTitle: 'General Manager', department: 'Management' },
    { key: 'financeManager', email: 'finance.manager@ioms.local', firstName: 'Janet', lastName: 'Mwakalukwa', role: 'FINANCE_MANAGER', jobTitle: 'Finance Manager', department: 'Finance', allCompanies: true },
    { key: 'financeAssistant', email: 'finance.assistant@ioms.local', firstName: 'Asha', lastName: 'Nyerere', role: 'FINANCE_ASSISTANT', jobTitle: 'Finance Assistant', department: 'Finance' },
  ];

  const users = {};
  for (const spec of userSpecs) {
    users[spec.key] = await upsertUser({ ...spec, companyId: company.id, departmentId: departments[spec.department].id, allCompanies: spec.allCompanies });
  }

  // Company scope: ordinary operational users remain on the Fleet demo company;
  // GCEO and GCFO share the same group-wide intercompany view; GM stays focused
  // on the primary company unless management explicitly grants another company.
  for (const [key, user] of Object.entries(users)) {
    const exec = ['management', 'gcfo', 'super', 'financeManager'].includes(key);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        companies: { set: (exec ? executiveCompanies : [company]).map((c) => ({ id: c.id })) },
        allCompanies: exec,
      },
    });
  }

  const employeeSpecs = [
    ['operations', 'SSN-OPS-001', 'Amina', 'Mrema', '+255 754 100 001', 'STAFF', 'Fleet Operations'],
    ['tm', 'SSN-TM-001', 'Salim', 'Mashauri', '+255 754 100 002', 'STAFF', 'Fleet Operations'],
    ['tc1', 'SSN-TC-001', 'Richard', 'Kimani', '+255 754 100 003', 'STAFF', 'Fleet Operations'],
    ['tc2', 'SSN-TC-002', 'Patience', 'Mpofu', '+255 754 100 004', 'STAFF', 'Fleet Operations'],
    ['tc3', 'SSN-TC-003', 'Grace', 'Mushi', '+255 754 100 009', 'STAFF', 'Fleet Operations'],
    ['fuel', 'SSN-FUEL-001', 'Hassan', 'Juma', '+255 754 100 005', 'STAFF', 'Fleet Operations'],
    ['workshop', 'SSN-WSH-001', 'Suresh', 'Patel', '+255 754 100 006', 'STAFF', 'Workshop'],
    ['complianceManager', 'SSN-CMP-MGR-001', 'Mariam', 'Mhando', '+255 754 100 016', 'STAFF', 'Compliance'],
    ['sheq', 'SSN-SHEQ-001', 'Neema', 'Mushi', '+255 754 100 007', 'STAFF', 'SHEQ'],
    ['compliance', 'SSN-CMP-001', 'Rehema', 'Kweka', '+255 754 100 010', 'STAFF', 'Compliance'],
    ['patrol', 'SSN-RP-001', 'Road', 'Patrol', '+255 754 100 008', 'STAFF', 'SHEQ'],
    ['management', 'SSN-GCEO-001', 'Benson', 'Mahenya', '+255 754 100 011', 'STAFF', 'Management'],
    ['gcfo', 'SSN-GCFO-001', 'Mathew', 'Mwangi', '+255 754 100 012', 'STAFF', 'Management'],
    ['gm', 'SSN-GM-001', 'Lillian', 'Mrema', '+255 754 100 013', 'STAFF', 'Management'],
    ['financeManager', 'SSN-FIN-001', 'Janet', 'Mwakalukwa', '+255 754 100 014', 'STAFF', 'Finance'],
    ['financeAssistant', 'SSN-FIN-002', 'Asha', 'Nyerere', '+255 754 100 015', 'STAFF', 'Finance'],
  ];
  const employees = {};
  for (const [key, employeeNo, firstName, lastName, phone, staffType, department] of employeeSpecs) {
    employees[key] = await upsertEmployee({
      employeeNo, firstName, lastName, phone, email: users[key].email, staffType,
      companyId: company.id, departmentId: departments[department].id, userId: users[key].id,
      createdById: users.super.id,
    });
  }

  // Driver login usernames deliberately equal their assigned truck registrations.
  const driverSpecs = [
    ['d1', 'driver.t123abc@ioms.local', 'T123ABC', 'SSN-DRV-001', 'Joseph', 'Mhando', '+255 713 200 001'],
    ['d2', 'driver.t456def@ioms.local', 'T456DEF', 'SSN-DRV-002', 'Musa', 'Juma', '+255 713 200 002'],
    ['d3', 'driver.t789ghi@ioms.local', 'T789GHI', 'SSN-DRV-003', 'Daniel', 'Massawe', '+255 713 200 003'],
    ['d4', 'driver.t321jkl@ioms.local', 'T321JKL', 'SSN-DRV-004', 'Peter', 'Mollel', '+255 713 200 004'],
    ['d5', 'driver.t654mno@ioms.local', 'T654MNO', 'SSN-DRV-005', 'Abdul', 'Kassim', '+255 713 200 005'],
    ['d6', 'driver.t112stu@ioms.local', 'T112STU', 'SSN-DRV-006', 'Emmanuel', 'Kweka', '+255 713 200 006'],
  ];
  for (const [key, email, username, employeeNo, firstName, lastName, phone] of driverSpecs) {
    users[key] = await upsertUser({
      email, username, firstName, lastName, role: 'DRIVER', jobTitle: 'Heavy Truck Driver',
      companyId: company.id, departmentId: departments['Fleet Operations'].id,
    });
    await prisma.user.update({ where: { id: users[key].id }, data: { companies: { set: [{ id: company.id }] } } });
    employees[key] = await upsertEmployee({
      employeeNo, firstName, lastName, phone, email, staffType: 'DRIVER', companyId: company.id,
      departmentId: departments['Fleet Operations'].id, userId: users[key].id, createdById: users.super.id,
    });
  }

  await clearFleetDemo(company.id);
  await prisma.operationalUserState.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } }).catch(() => {});

  // Access bundles. The notification service now uses these same grants so a
  // hidden module cannot continue producing inaccessible notifications.
  await grantBundle(users.operations, 'OPERATIONS_MANAGER', company.id, users.super.id, ['fleet.emergency.manage']);
  await grantBundle(users.tm, 'TRANSPORT_MANAGER', company.id, users.super.id, ['fleet.emergency.manage', 'fleet.tracker.viewlive']);
  await grantBundle(users.tc1, 'TRANSPORT_COORDINATOR', company.id, users.super.id);
  await grantBundle(users.tc2, 'TRANSPORT_COORDINATOR', company.id, users.super.id);
  await grantBundle(users.tc3, 'TRANSPORT_COORDINATOR', company.id, users.super.id);
  await grantBundle(users.fuel, 'FUEL_OFFICER', company.id, users.super.id);
  await grantBundle(users.workshop, 'WORKSHOP_MANAGER', company.id, users.super.id);
  await grantBundle(users.complianceManager, 'COMPLIANCE_OFFICER', company.id, users.super.id, ['fleet.compliance.close', 'fleet.compliance.reopen']);
  await grantBundle(users.sheq, 'SHEQ_MANAGER', company.id, users.super.id, ['fleet.emergency.manage', 'fleet.compliance.manage']);
  await grantBundle(users.compliance, 'COMPLIANCE_OFFICER', company.id, users.super.id, ['fleet.report.view', 'fleet.report.export']);
  await grantBundle(users.patrol, 'ROAD_PATROL', company.id, users.super.id);
  await grantBundle(users.management, 'READ_ONLY_MANAGEMENT', null, users.super.id);
  await grantBundle(users.gcfo, 'READ_ONLY_MANAGEMENT', null, users.super.id);
  await grantBundle(users.gm, 'READ_ONLY_MANAGEMENT', company.id, users.super.id);

  // Confidential Treasury access is explicit even for executives. GCEO/GCFO get
  // the same group-wide visibility and final-approval authority but NOT payment
  // execution/mark-paid permissions; GM receives company-scoped dashboard/report
  // access plus the GM approval step. This preserves segregation of duties.
  await grantTreasuryDemo(users.management, [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.bankbalance.view',
    'treasury.cashposition.view', 'treasury.cashflow.view', 'treasury.report.view',
    'treasury.report.export', 'treasury.payment.supportingdocument.view',
    'treasury.payment.final.approve', 'treasury.payment.reject', 'treasury.payment.return',
  ], null, users.super.id);
  await grantTreasuryDemo(users.gcfo, [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.bankbalance.view',
    'treasury.cashposition.view', 'treasury.cashflow.view', 'treasury.report.view',
    'treasury.report.export', 'treasury.payment.supportingdocument.view',
    'treasury.payment.final.approve', 'treasury.payment.reject', 'treasury.payment.return',
  ], null, users.super.id);
  await grantTreasuryDemo(users.gm, [
    'treasury.dashboard.view', 'treasury.report.view', 'treasury.payment.supportingdocument.view',
    'treasury.payment.gm.approve', 'treasury.payment.reject', 'treasury.payment.return',
  ], company.id, users.super.id);
  await grantTreasuryDemo(users.financeManager, [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.bankbalance.view', 'treasury.cashposition.view',
    'treasury.cashflow.view', 'treasury.report.view', 'treasury.report.export', 'treasury.payment.supportingdocument.view',
    'treasury.payment.finance.review', 'treasury.payment.reject', 'treasury.payment.return',
  ], null, users.super.id);
  await grantTreasuryDemo(users.financeAssistant, [
    'treasury.dashboard.view', 'treasury.bankaccount.view', 'treasury.report.view', 'treasury.payment.create',
    'treasury.payment.edit', 'treasury.payment.submit', 'treasury.payment.supportingdocument.view',
    'treasury.payment.supportingdocument.manage', 'treasury.beneficiary.view',
  ], company.id, users.super.id);

  // Payroll approval governance: Department Managers receive no run-approval grant.
  // HR reviews first, Finance Manager second, General Manager third, then GCFO/GCEO final approval.
  await grantPayrollDemo(users.financeManager, ['payroll.run.review','payroll.run.import','payroll.finance.approve','payroll.report.view','payroll.bank.view'], null, users.super.id);
  await grantPayrollDemo(users.financeAssistant, ['payroll.run.review','payroll.run.import','payroll.report.view','payroll.bank.view'], company.id, users.super.id);
  await grantPayrollDemo(users.gm, ['payroll.run.review','payroll.gm.approve','payroll.report.view'], company.id, users.super.id);
  await grantPayrollDemo(users.gcfo, ['payroll.run.review','payroll.final.approve','payroll.report.view'], null, users.super.id);
  await grantPayrollDemo(users.management, ['payroll.run.review','payroll.final.approve','payroll.report.view'], null, users.super.id);
  for (const key of ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']) await grantBundle(users[key], 'DRIVER', company.id, users.super.id);


  // V26 group-dashboard pulse data for the two extra companies. It is intentionally
  // lightweight: enough Fleet/Workshop/SHEQ/ICT/Treasury activity to make the
  // intercompany comparison meaningful without duplicating the full Fleet demo.
  for (let ci = 1; ci < executiveCompanies.length; ci += 1) {
    const c = executiveCompanies[ci];
    const suffix = ci === 1 ? 'A' : 'B';
    for (let i = 1; i <= (ci === 1 ? 4 : 3); i += 1) {
      await prisma.employee.upsert({
        where: { employeeNo: `EXEC-${suffix}-00${i}` },
        update: { companyId: c.id, status: 'ACTIVE', isActive: true },
        create: { employeeNo: `EXEC-${suffix}-00${i}`, firstName: `Demo${i}`, lastName: c.shortName || suffix, companyId: c.id, status: 'ACTIVE', staffType: 'STAFF', isActive: true, createdById: users.super.id },
      });
    }
    const vehicleSpecs = ci === 1
      ? [
          [`T900EX${suffix}`, 'IN_TRANSIT', 'HOWO', 487200],
          [`T901EX${suffix}`, 'AVAILABLE', 'FAW', 351100],
          [`T902EX${suffix}`, 'AVAILABLE', 'SHACMAN', 299800],
        ]
      : [
          [`T910EX${suffix}`, 'UNDER_MAINTENANCE', 'HOWO', 410500],
          [`T911EX${suffix}`, 'IN_TRANSIT', 'FAW', 382900],
        ];
    const execVehicles = [];
    for (const [registrationNumber, status, make, currentOdometer] of vehicleSpecs) {
      const v = await prisma.vehicle.upsert({
        where: { companyId_registrationNumber: { companyId: c.id, registrationNumber } },
        update: { status, make, currentOdometer, isActive: true, deletedAt: null },
        create: { companyId: c.id, registrationNumber, make, model: 'Executive Demo', currentOdometer, status, isActive: true, createdById: users.super.id },
      });
      await syncSeedFleetIdentity('VEHICLE', v);
      execVehicles.push(v);
    }
    const activeVehicle = execVehicles.find((v) => v.status === 'IN_TRANSIT') || execVehicles[0];
    await prisma.trip.upsert({
      where: { number: `EXEC-${suffix}-TRIP-001` },
      update: { companyId: c.id, vehicleId: activeVehicle.id, status: ci === 1 ? 'IN_TRANSIT' : 'DELAYED', origin: 'Dar es Salaam', destination: ci === 1 ? 'Lusaka' : 'Mwanza', expectedArrival: days(ci === 1 ? 1 : -1), deletedAt: null },
      create: { number: `EXEC-${suffix}-TRIP-001`, companyId: c.id, vehicleId: activeVehicle.id, status: ci === 1 ? 'IN_TRANSIT' : 'DELAYED', origin: 'Dar es Salaam', destination: ci === 1 ? 'Lusaka' : 'Mwanza', expectedArrival: days(ci === 1 ? 1 : -1), createdById: users.super.id },
    });
    if (ci === 2) {
      await prisma.workshopJob.upsert({
        where: { jobNumber: 'EXEC-B-WJ-001' },
        update: { companyId: c.id, vehicleId: execVehicles[0].id, status: 'WAITING_FOR_PARTS', safetyCritical: true, operationalImpact: 'TRIP_BLOCKER', totalCost: 850000 },
        create: { companyId: c.id, vehicleId: execVehicles[0].id, jobNumber: 'EXEC-B-WJ-001', description: 'Brake chamber replacement awaiting parts', status: 'WAITING_FOR_PARTS', safetyCritical: true, operationalImpact: 'TRIP_BLOCKER', totalCost: 850000, createdById: users.super.id },
      });
    }
    await prisma.asset.upsert({
      where: { assetCode: `EXEC-${suffix}-RTR-0001` },
      update: { companyId: c.id, status: ci === 1 ? 'IN_STOCK' : 'IN_REPAIR' },
      create: { assetCode: `EXEC-${suffix}-RTR-0001`, name: `${c.shortName || suffix} Core Router`, type: 'ROUTER', status: ci === 1 ? 'IN_STOCK' : 'IN_REPAIR', companyId: c.id },
    });
  }
  const execAsset = await prisma.asset.findUnique({ where: { assetCode: 'EXEC-B-RTR-0001' } }).catch(() => null);
  if (execAsset) {
    await prisma.ticket.upsert({
      where: { ticketNo: 'EXEC-IOMS-CRIT-001' },
      update: { assetId: execAsset.id, priority: 'CRITICAL', status: 'IN_PROGRESS', requesterId: users.management.id },
      create: { ticketNo: 'EXEC-IOMS-CRIT-001', subject: 'Branch router intermittent outage', description: 'Executive dashboard demo critical ICT issue for intercompany visibility.', category: 'NETWORK', priority: 'CRITICAL', status: 'IN_PROGRESS', requesterId: users.management.id, assetId: execAsset.id },
    });
  }
  await prisma.serviceReport.upsert({
    where: { reportNumber: 'EXEC-SHEQ-CRIT-001' },
    update: { companyId: executiveCompanies[2].id, severity: 'CRITICAL', status: 'IN_PROGRESS' },
    create: { reportNumber: 'EXEC-SHEQ-CRIT-001', companyId: executiveCompanies[2].id, serviceArea: 'SAFETY', responsibleArea: 'SAFETY', severity: 'CRITICAL', urgency: 'HIGH', status: 'IN_PROGRESS', description: 'Executive dashboard demo safety-critical open case.', createdById: users.super.id },
  }).catch(() => null);
  await prisma.paymentRequest.upsert({
    where: { number: 'EXEC-PAY-001' },
    update: { companyId: executiveCompanies[1].id, status: 'PENDING_FINAL_APPROVAL', totalAmount: 12500000, outstandingAmount: 12500000 },
    create: { number: 'EXEC-PAY-001', companyId: executiveCompanies[1].id, description: 'Executive dashboard demo intercompany payment approval', totalAmount: 12500000, outstandingAmount: 12500000, status: 'PENDING_FINAL_APPROVAL', requesterId: users.management.id, createdById: users.super.id },
  }).catch(() => null);


  // V28 finance demo: balances, payment pipeline and payroll stages vary by company
  // so GCEO/GCFO/Finance Manager company-wise charts are meaningful immediately.
  const demoBank = await prisma.bank.upsert({
    where: { name_country: { name: 'NMB Bank Demo', country: 'TZ' } },
    update: { isActive: true }, create: { name: 'NMB Bank Demo', country: 'TZ', bankCode: 'NMBDEMO', isActive: true },
  });
  const financeShapes = [
    { cash: 485000000, current: 512000000, payroll: 128500000, employer: 151800000, status: 'PENDING_GENERAL_MANAGER_REVIEW' },
    { cash: 238000000, current: 251000000, payroll: 88400000, employer: 104200000, status: 'PENDING_FINANCE_REVIEW' },
    { cash: 126000000, current: 134000000, payroll: 64200000, employer: 75900000, status: 'PENDING_FINAL_APPROVAL' },
  ];
  for (let ci = 0; ci < executiveCompanies.length; ci += 1) {
    const c = executiveCompanies[ci]; const f = financeShapes[ci];
    let acct = await prisma.bankAccount.findFirst({ where: { companyId: c.id, accountNumber: `V28-DEMO-${ci+1}` } });
    const accountData = { bankId: demoBank.id, accountName: `${c.name} Operating`, currency: 'TZS', currentBalance: f.current, availableBalance: f.cash, ledgerBalance: f.current + 3500000, isActive: true, deletedAt: null, updatedById: users.super.id };
    acct = acct ? await prisma.bankAccount.update({ where: { id: acct.id }, data: accountData }) : await prisma.bankAccount.create({ data: { companyId: c.id, accountNumber: `V28-DEMO-${ci+1}`, ...accountData, createdById: users.super.id } });
    await prisma.payrollConfiguration.upsert({ where: { companyId: c.id }, update: { requireHrReview: true, requireFinanceReview: true, requireGeneralManagerReview: true }, create: { companyId: c.id, requireHrReview: true, requireFinanceReview: true, requireGeneralManagerReview: true, createdById: users.super.id } });
    const periodCode = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
    const period = await prisma.payrollPeriod.upsert({ where: { companyId_periodCode_frequency: { companyId: c.id, periodCode, frequency: 'MONTHLY' } }, update: { name: `${periodCode} Monthly`, startDate: new Date(now.getFullYear(), now.getMonth(), 1), endDate: new Date(now.getFullYear(), now.getMonth()+1, 0), payDate: new Date(now.getFullYear(), now.getMonth()+1, 1) }, create: { companyId: c.id, name: `${periodCode} Monthly`, periodCode, frequency: 'MONTHLY', startDate: new Date(now.getFullYear(), now.getMonth(), 1), endDate: new Date(now.getFullYear(), now.getMonth()+1, 0), payDate: new Date(now.getFullYear(), now.getMonth()+1, 1), createdById: users.super.id } });
    const payrollRun = await prisma.payrollRun.upsert({ where: { reference: `V28-PAYROLL-${ci+1}` }, update: { companyId: c.id, periodId: period.id, status: f.status, employeeCount: 28-ci*5, totalGross: f.payroll*1.35, totalNet: f.payroll, totalEmployerCost: f.employer, preparedById: users.financeAssistant.id }, create: { companyId: c.id, periodId: period.id, reference: `V28-PAYROLL-${ci+1}`, status: f.status, employeeCount: 28-ci*5, totalGross: f.payroll*1.35, totalNet: f.payroll, totalEmployerCost: f.employer, preparedById: users.financeAssistant.id, createdById: users.financeAssistant.id } });

    // Seed the actual approval ladder as well as the run status so every demo
    // persona can open the run and act immediately. Earlier stages are marked
    // approved; the stage represented by run.status remains PENDING.
    await prisma.payrollApproval.deleteMany({ where: { payrollRunId: payrollRun.id } });
    const stageRows = [
      ['HR_REVIEW', 'PENDING_HR_REVIEW'],
      ['FINANCE_REVIEW', 'PENDING_FINANCE_REVIEW'],
      ['GENERAL_MANAGER_REVIEW', 'PENDING_GENERAL_MANAGER_REVIEW'],
      ['FINAL_APPROVAL', 'PENDING_FINAL_APPROVAL'],
    ];
    const currentIndex = Math.max(0, stageRows.findIndex(([, status]) => status === f.status));
    await prisma.payrollApproval.createMany({
      data: stageRows.map(([stage], stageIndex) => ({
        companyId: c.id,
        payrollRunId: payrollRun.id,
        stage,
        sequence: stageIndex,
        decision: stageIndex < currentIndex ? 'APPROVED' : 'PENDING',
        decidedById: stageIndex < currentIndex
          ? (stage === 'FINANCE_REVIEW' ? users.financeManager.id : users.super.id)
          : null,
        decidedAt: stageIndex < currentIndex ? days(-(currentIndex - stageIndex)) : null,
        comment: stageIndex < currentIndex ? 'V28 demo stage completed' : null,
      })),
    });
  }
  const financePaymentSeeds = [
    ['V28-PAY-FIN-001', executiveCompanies[0].id, 'PENDING_FINANCE_MANAGER', 18500000, 'Fleet fuel supplier settlement', -2],
    ['V28-PAY-GM-001', executiveCompanies[0].id, 'PENDING_GENERAL_MANAGER', 9400000, 'Workshop parts settlement', 2],
    ['V28-PAY-FINAL-001', executiveCompanies[1].id, 'PENDING_FINAL_APPROVAL', 22100000, 'Cross-border operational supplier', 4],
    ['V28-PAY-FAIL-001', executiveCompanies[2].id, 'PAYMENT_FAILED', 6800000, 'Returned bank transfer requiring Finance follow-up', -3],
    ['V28-PAY-PAID-001', executiveCompanies[1].id, 'PAID', 15700000, 'Completed monthly service supplier payment', -1],
  ];
  for (const [number, companyId, status, amount, description, dueOffset] of financePaymentSeeds) {
    const dueDate = days(dueOffset);
    await prisma.paymentRequest.upsert({ where: { number }, update: { companyId, status, totalAmount: amount, baseAmount: amount, outstandingAmount: status === 'PAID' ? 0 : amount, paidAmount: status === 'PAID' ? amount : 0, description, dueDate }, create: { number, companyId, status, description, totalAmount: amount, baseAmount: amount, outstandingAmount: status === 'PAID' ? 0 : amount, paidAmount: status === 'PAID' ? amount : 0, dueDate, requesterId: users.financeAssistant.id, createdById: users.financeAssistant.id } });
  }

  // Six-month history makes the finance charts useful immediately after seeding
  // instead of drawing a single spike in the current month.
  for (let monthsBack = 1; monthsBack <= 5; monthsBack += 1) {
    const histDate = new Date(now.getFullYear(), now.getMonth() - monthsBack, 12, 10, 0, 0);
    const histCode = `${histDate.getFullYear()}-${String(histDate.getMonth() + 1).padStart(2, '0')}`;
    for (let ci = 0; ci < executiveCompanies.length; ci += 1) {
      const c = executiveCompanies[ci];
      const base = 14500000 + (5 - monthsBack) * 1800000 + ci * 2600000;
      const histPaymentNo = `V28-HIST-PAY-${ci + 1}-${histCode}`;
      await prisma.paymentRequest.upsert({
        where: { number: histPaymentNo },
        update: { companyId: c.id, status: 'PAID', totalAmount: base, baseAmount: base, paidAmount: base, outstandingAmount: 0, createdAt: histDate, dueDate: histDate },
        create: { number: histPaymentNo, companyId: c.id, status: 'PAID', description: `Historical finance trend ${histCode}`, totalAmount: base, baseAmount: base, paidAmount: base, outstandingAmount: 0, dueDate: histDate, requesterId: users.financeManager.id, createdById: users.financeManager.id, createdAt: histDate },
      });

      const histPeriod = await prisma.payrollPeriod.upsert({
        where: { companyId_periodCode_frequency: { companyId: c.id, periodCode: histCode, frequency: 'MONTHLY' } },
        update: { name: `${histCode} Monthly`, startDate: new Date(histDate.getFullYear(), histDate.getMonth(), 1), endDate: new Date(histDate.getFullYear(), histDate.getMonth() + 1, 0), payDate: new Date(histDate.getFullYear(), histDate.getMonth() + 1, 1) },
        create: { companyId: c.id, name: `${histCode} Monthly`, periodCode: histCode, frequency: 'MONTHLY', startDate: new Date(histDate.getFullYear(), histDate.getMonth(), 1), endDate: new Date(histDate.getFullYear(), histDate.getMonth() + 1, 0), payDate: new Date(histDate.getFullYear(), histDate.getMonth() + 1, 1), isClosed: true, createdById: users.super.id, createdAt: histDate },
      });
      const histNet = 54000000 + (5 - monthsBack) * 3500000 + ci * 9000000;
      await prisma.payrollRun.upsert({
        where: { reference: `V28-HIST-PAYROLL-${ci + 1}-${histCode}` },
        update: { companyId: c.id, periodId: histPeriod.id, status: 'COMPLETED', employeeCount: 20 + ci * 4, totalGross: histNet * 1.34, totalNet: histNet, totalEmployerCost: histNet * 1.18, createdAt: histDate },
        create: { companyId: c.id, periodId: histPeriod.id, reference: `V28-HIST-PAYROLL-${ci + 1}-${histCode}`, status: 'COMPLETED', employeeCount: 20 + ci * 4, totalGross: histNet * 1.34, totalNet: histNet, totalEmployerCost: histNet * 1.18, preparedById: users.financeManager.id, createdById: users.financeManager.id, createdAt: histDate },
      });
    }
  }

  await prisma.setting.upsert({ where: { key: 'fleet.defaultMaxTrucksPerCoordinator' }, update: {}, create: { key: 'fleet.defaultMaxTrucksPerCoordinator', value: '50' } });
  await prisma.setting.upsert({ where: { key: 'fleet.defaultMaxHandoverTrucksPerCoordinator' }, update: {}, create: { key: 'fleet.defaultMaxHandoverTrucksPerCoordinator', value: '40' } });

  await prisma.fleetSetting.upsert({
    where: { companyId: company.id },
    update: {
      fuelReservePercent: 10,
      requireSafetyBeforeDeparture: true,
      allowExternalDrivers: false,
      // Do not seed a company capacity override. Null inherits the Super Admin global setting.
      maxTrucksPerCoordinator: null,
      maxHandoverTrucksPerCoordinator: null,
      requireGpsForCrossBorder: true,
      requireGpsForTransit: true,
      trackerOfflineAfterMinutes: 180,
      criticalNotificationAckMinutes: 15,
      complianceDispatchMinValidityDays: 30,
      complianceAlertDays: '90,60,30,14,7,1',
      complianceRequireVerifiedDocuments: false,
    },
    create: {
      companyId: company.id,
      fuelReservePercent: 10,
      requireSafetyBeforeDeparture: true,
      allowExternalDrivers: false,
      // Do not seed a company capacity override. Null inherits the Super Admin global setting.
      maxTrucksPerCoordinator: null,
      maxHandoverTrucksPerCoordinator: null,
      requireGpsForCrossBorder: true,
      requireGpsForTransit: true,
      trackerOfflineAfterMinutes: 180,
      criticalNotificationAckMinutes: 15,
      complianceDispatchMinValidityDays: 30,
      complianceAlertDays: '90,60,30,14,7,1',
      complianceRequireVerifiedDocuments: false,
    },
  });

  // Seed data must not silently override Super Admin capacity configuration.
  // Previous demo values (6/2, 4/1, etc.) made TC workload cards ignore the
  // configured 50 permanent / 40 handover limits. Clear demo overrides so every
  // seeded TC inherits Company -> Global settings until an admin explicitly sets
  // an individual override in Fleet Settings.
  await prisma.fleetCoordinatorCapacity.deleteMany({
    where: { companyId: company.id, coordinatorId: { in: [employees.tc1.id, employees.tc2.id, employees.tc3.id] } },
  });

  const clients = {};
  for (const spec of [
    { key: 'mining', name: 'Copperbelt Mining Supplies Ltd', code: 'CMS', email: 'logistics@cms.demo', phone: '+260 977 000 111', address: 'Lusaka, Zambia', tin: 'TIN-CMS-001' },
    { key: 'foods', name: 'Lake Zone Foods Ltd', code: 'LZF', email: 'dispatch@lzf.demo', phone: '+255 754 555 111', address: 'Mwanza, Tanzania', tin: 'TIN-LZF-001' },
    { key: 'cement', name: 'Northern Cement Distributors', code: 'NCD', email: 'orders@ncd.demo', phone: '+255 754 555 222', address: 'Arusha, Tanzania', tin: 'TIN-NCD-001' },
  ]) {
    const { key, ...clientData } = spec;
    clients[key] = await prisma.client.create({ data: { companyId: company.id, ...clientData, createdById: users.super.id } });
  }

  const routes = {};
  const routeSpecs = [
    { key: 'lusaka', name: 'Dar es Salaam → Lusaka', origin: 'Dar es Salaam', destination: 'Lusaka', distanceKm: 1_950, expectedHours: 42, isCrossBorder: true, complianceOperation: 'CROSS_BORDER', fuelStandardKmPerL: 2.7, mileageRate: 300, allowanceRate: 120_000 },
    { key: 'mwanza', name: 'Dar es Salaam → Mwanza', origin: 'Dar es Salaam', destination: 'Mwanza', distanceKm: 1_140, expectedHours: 24, complianceOperation: 'LOCAL', fuelStandardKmPerL: 2.9, mileageRate: 270, allowanceRate: 80_000 },
    { key: 'arusha', name: 'Dar es Salaam → Arusha', origin: 'Dar es Salaam', destination: 'Arusha', distanceKm: 630, expectedHours: 12, complianceOperation: 'LOCAL', fuelStandardKmPerL: 3.0, mileageRate: 250, allowanceRate: 60_000 },
    { key: 'mbeya', name: 'Dar es Salaam → Mbeya', origin: 'Dar es Salaam', destination: 'Mbeya', distanceKm: 830, expectedHours: 17, complianceOperation: 'LOCAL', fuelStandardKmPerL: 2.8, mileageRate: 260, allowanceRate: 70_000 },
    { key: 'transit', name: 'Dar es Salaam Port → Tunduma Transit Corridor', origin: 'Dar es Salaam Port', destination: 'Tunduma Border', distanceKm: 1_000, expectedHours: 22, isCrossBorder: true, complianceOperation: 'TRANSIT', fuelStandardKmPerL: 2.7, mileageRate: 280, allowanceRate: 90_000 },
    { key: 'customs', name: 'Dar es Salaam Port → Inland Bonded Warehouse', origin: 'Dar es Salaam Port', destination: 'Inland Bonded Warehouse', distanceKm: 28, expectedHours: 2, isCrossBorder: false, complianceOperation: 'CUSTOMS_CONTROL', fuelStandardKmPerL: 2.5, mileageRate: 0, allowanceRate: 0 },
  ];
  for (const spec of routeSpecs) {
    const { key, ...data } = spec;
    routes[key] = await prisma.route.create({ data: { companyId: company.id, ...data, currency: 'TZS', createdById: users.super.id } });
  }
  await prisma.routeRefuelPoint.createMany({ data: [
    { companyId: company.id, routeId: routes.lusaka.id, sequence: 1, locationName: 'Morogoro', region: 'Morogoro', country: 'Tanzania', distanceFromOriginKm: 195, expectedLitres: 80, stationName: 'YAS Energy Morogoro', createdById: users.tm.id },
    { companyId: company.id, routeId: routes.lusaka.id, sequence: 2, locationName: 'Mbeya', region: 'Mbeya', country: 'Tanzania', distanceFromOriginKm: 830, expectedLitres: 230, stationName: 'Lake Oil Mbeya', createdById: users.tm.id },
    { companyId: company.id, routeId: routes.lusaka.id, sequence: 3, locationName: 'Tunduma', region: 'Songwe', country: 'Tanzania', distanceFromOriginKm: 1_000, expectedLitres: 85, stationName: 'TotalEnergies Tunduma', createdById: users.tm.id },
    { companyId: company.id, routeId: routes.lusaka.id, sequence: 4, locationName: 'Lusaka', region: 'Lusaka', country: 'Zambia', distanceFromOriginKm: 1_950, expectedLitres: 210, stationName: 'Puma Lusaka', createdById: users.tm.id },
    { companyId: company.id, routeId: routes.mwanza.id, sequence: 1, locationName: 'Dodoma', region: 'Dodoma', country: 'Tanzania', distanceFromOriginKm: 450, expectedLitres: 160, stationName: 'Lake Oil Dodoma', createdById: users.tm.id },
    { companyId: company.id, routeId: routes.mwanza.id, sequence: 2, locationName: 'Shinyanga', region: 'Shinyanga', country: 'Tanzania', distanceFromOriginKm: 970, expectedLitres: 185, stationName: 'Camel Shinyanga', createdById: users.tm.id },
  ] });

  const vehicleSpecs = [
    ['v1', 'T123ABC', 'Scania', 'R500', 2022, 'Blue', 2.7, 184_520, 'IN_TRANSIT', employees.tc1.id, 'TRK-GPS-001', 'YS2R6X40005510001', 'SSN Group'],
    ['v2', 'T456DEF', 'Shacman', 'X3000', 2021, 'White', 2.8, 226_840, 'IN_TRANSIT', employees.tc1.id, 'TRK-GPS-002', 'LZGJL4V47MX100002', 'SSN Group'],
    ['v3', 'T789GHI', 'FAW', 'J7', 2023, 'Red', 2.9, 98_730, 'OFFLOADING', employees.tc2.id, 'TRK-GPS-003', 'LFWSRXSJ8P1A00003', 'Six Continental'],
    ['v4', 'T321JKL', 'HOWO', 'T7H', 2020, 'Silver', 2.6, 310_420, 'AVAILABLE', employees.tc2.id, 'TRK-GPS-004', 'LZZ1CLVB0LA000004', 'SSN Group'],
    ['v5', 'T654MNO', 'Scania', 'G460', 2022, 'Blue', 2.8, 156_040, 'ASSIGNED', employees.tc1.id, 'TRK-GPS-005', 'YS2G6X20005510005', 'Six Continental'],
    ['v6', 'T987PQR', 'Shacman', 'F3000', 2019, 'Yellow', 2.5, 389_110, 'UNDER_MAINTENANCE', employees.tc2.id, 'TRK-GPS-006', 'LZGJL4V43KX100006', 'SSN Group'],
    ['v7', 'T112STU', 'FAW', 'J6P', 2021, 'White', 2.8, 201_250, 'IN_TRANSIT', employees.tc2.id, 'TRK-GPS-007', 'LFWSRXSJ2M1A00007', 'SSN Group'],
  ];
  const vehicles = {};
  for (const [key, registrationNumber, make, model, year, colour, kmPerLitre, currentOdometer, status, assignedCoordinatorId, trackerDeviceId, chassisNumber, ownerName] of vehicleSpecs) {
    vehicles[key] = await prisma.vehicle.create({ data: {
      companyId: company.id, registrationNumber, make, model, year, colour, chassisNumber, ownerName,
      kmPerLitre, currentOdometer, status, assignedCoordinatorId, trackerDeviceId,
      tankCapacity: 700, grossWeight: 45_000, tareWeight: 14_200, payloadCapacity: 30_800,
      axleConfig: '6x4', ownershipType: 'OWNED', acquisitionDate: new Date(`${Math.max(2019, year)}-02-01`),
      firstRegistrationDate: new Date(`${year}-03-15`),
      createdById: users.super.id, updatedById: users.tm.id,
    } });
    await syncSeedFleetIdentity('VEHICLE', vehicles[key]);
  }

  // V22 ICT ↔ Fleet technology linkage. These remain normal ICT Asset records
  // and are referenced by Fleet instead of copied into a second device register.
  await prisma.asset.upsert({
    where: { assetCode: 'SSNDEMO-GPS-0001' },
    update: { companyId: company.id, name: 'Teltonika GPS Tracker — T123ABC', status: 'ASSIGNED', linkedVehicleId: vehicles.v1.id, fleetTechnologyRole: 'GPS_TRACKER', technologyStatus: 'ONLINE', lastTelemetryAt: hours(-0.2) },
    create: { assetCode: 'SSNDEMO-GPS-0001', serialNumber: 'TEL-GPS-DEMO-001', name: 'Teltonika GPS Tracker — T123ABC', type: 'OTHER', status: 'ASSIGNED', manufacturer: 'Teltonika', model: 'FMB920', companyId: company.id, linkedVehicleId: vehicles.v1.id, fleetTechnologyRole: 'GPS_TRACKER', technologyStatus: 'ONLINE', lastTelemetryAt: hours(-0.2) },
  });
  await prisma.asset.upsert({
    where: { assetCode: 'SSNDEMO-GPS-0002' },
    update: { companyId: company.id, name: 'GPS Tracker — T456DEF', status: 'ASSIGNED', linkedVehicleId: vehicles.v2.id, fleetTechnologyRole: 'GPS_TRACKER', technologyStatus: 'OFFLINE', lastTelemetryAt: hours(-8) },
    create: { assetCode: 'SSNDEMO-GPS-0002', serialNumber: 'GPS-DEMO-002', name: 'GPS Tracker — T456DEF', type: 'OTHER', status: 'ASSIGNED', companyId: company.id, linkedVehicleId: vehicles.v2.id, fleetTechnologyRole: 'GPS_TRACKER', technologyStatus: 'OFFLINE', lastTelemetryAt: hours(-8) },
  });
  await prisma.asset.upsert({
    where: { assetCode: 'SSNDEMO-DASHCAM-0001' },
    update: { companyId: company.id, name: 'Fleet Dash Camera — T123ABC', status: 'ASSIGNED', linkedVehicleId: vehicles.v1.id, fleetTechnologyRole: 'DASH_CAMERA', technologyStatus: 'ONLINE', lastTelemetryAt: hours(-0.5) },
    create: { assetCode: 'SSNDEMO-DASHCAM-0001', serialNumber: 'CAM-DEMO-001', name: 'Fleet Dash Camera — T123ABC', type: 'CCTV_DEVICE', status: 'ASSIGNED', companyId: company.id, linkedVehicleId: vehicles.v1.id, fleetTechnologyRole: 'DASH_CAMERA', technologyStatus: 'ONLINE', lastTelemetryAt: hours(-0.5) },
  });

  const trailerSpecs = [
    ['t1', 'TRL101AA', 'FLATBED', 3, 32_000, 'IN_USE', 'AFTFB3A202100001', 'SSN Group'],
    ['t2', 'TRL202BB', 'CURTAIN_SIDE', 3, 30_000, 'IN_USE', 'AFTCS3A202100002', 'SSN Group'],
    ['t3', 'TRL303CC', 'FLATBED', 3, 32_000, 'IN_USE', 'AFTFB3A202100003', 'Six Continental'],
    ['t4', 'TRL404DD', 'LOWBED', 4, 45_000, 'AVAILABLE', 'AFTLB4A202100004', 'SSN Group'],
    ['t5', 'TRL505EE', 'FLATBED', 3, 32_000, 'ASSIGNED', 'AFTFB3A202100005', 'Six Continental'],
    ['t6', 'TRL606FF', 'CURTAIN_SIDE', 3, 30_000, 'UNDER_MAINTENANCE', 'AFTCS3A202100006', 'SSN Group'],
    ['t7', 'TRL707GG', 'FLATBED', 3, 32_000, 'IN_USE', 'AFTFB3A202100007', 'SSN Group'],
  ];
  const trailers = {};
  for (const [key, registrationNumber, trailerType, axles, payloadCapacity, status, chassisNumber, ownerName] of trailerSpecs) {
    trailers[key] = await prisma.trailer.create({ data: {
      companyId: company.id, registrationNumber, trailerType, axles, payloadCapacity, status, chassisNumber, ownerName,
      make: 'Afrit', model: 'Heavy Duty', year: 2021, ownershipType: 'OWNED', firstRegistrationDate: new Date('2021-04-10'), createdById: users.super.id, updatedById: users.tm.id,
    } });
    await syncSeedFleetIdentity('TRAILER', trailers[key]);
  }

  const driverProfileSpecs = [
    ['d1', employees.tc1.id, vehicles.v1.id, 'DL-TZ-10001', 'C+E', days(420), 'CROSS_BORDER', 'ON_TRIP', 95, 88, 92],
    ['d2', employees.tc1.id, vehicles.v2.id, 'DL-TZ-10002', 'C+E', days(260), 'LONG_HAUL', 'ON_TRIP', 82, 72, 78],
    ['d3', employees.tc2.id, vehicles.v3.id, 'DL-TZ-10003', 'C+E', days(530), 'LONG_HAUL', 'ON_TRIP', 91, 86, 89],
    ['d4', employees.tc2.id, vehicles.v4.id, 'DL-TZ-10004', 'C+E', days(340), 'GENERAL', 'AVAILABLE', 89, 84, 86],
    ['d5', employees.tc1.id, vehicles.v5.id, 'DL-TZ-10005', 'C+E', days(190), 'CROSS_BORDER', 'ASSIGNED', 87, 81, 84],
    ['d6', employees.tc2.id, vehicles.v7.id, 'DL-TZ-10006', 'C+E', days(380), 'LONG_HAUL', 'ON_TRIP', 93, 90, 91],
  ];

    // ✅ ADD THIS LINE HERE
    const drivers = {};
    
  for (const [key, assignedCoordinatorId, assignedVehicleId, licenceNumber, licenceClass, licenceExpiry, category, opStatus, safetyScore, fuelScore, performanceScore] of driverProfileSpecs) {
    drivers[key] = await prisma.driverProfile.create({ data: {
      companyId: company.id, employeeId: employees[key].id, assignedCoordinatorId, assignedVehicleId,
      licenceNumber, licenceName: `${employees[key].firstName} ${employees[key].lastName}`,
      licenceClass, licenceIssue: days(-900), licenceExpiry, nationality: 'Tanzanian',
      passportNumber: `P-${accountKey(users[key].email)}`, passportExpiry: days(900),
      category, opStatus, safetyScore, fuelScore, performanceScore, riskRating: 100 - performanceScore,
      createdById: users.super.id, updatedById: users.tm.id,
    } });
  }

  const driverVehiclePairs = [['d1','v1'],['d2','v2'],['d3','v3'],['d4','v4'],['d5','v5'],['d6','v7']];
  for (const [driverKey, vehicleKey] of driverVehiclePairs) {
    await prisma.vehicle.update({ where: { id: vehicles[vehicleKey].id }, data: { assignedDriverId: drivers[driverKey].id } });
    await prisma.vehicleDriverAssignment.create({ data: {
      companyId: company.id, vehicleId: vehicles[vehicleKey].id, driverId: drivers[driverKey].id,
      assignedById: users.tm.id, reason: 'Fleet demo active assignment',
    } });
  }

  const vehicleTrailerPairs = [['v1','t1'],['v2','t2'],['v3','t3'],['v5','t5'],['v6','t6'],['v7','t7']];
  for (const [vehicleKey, trailerKey] of vehicleTrailerPairs) {
    await prisma.trailer.update({ where: { id: trailers[trailerKey].id }, data: { assignedVehicleId: vehicles[vehicleKey].id } });
    await prisma.vehicleTrailerAssignment.create({ data: {
      companyId: company.id, vehicleId: vehicles[vehicleKey].id, trailerId: trailers[trailerKey].id, assignedById: users.tm.id,
    } });
  }

  // Permanent opaque demo QR tokens. They contain no truck data; the API always
  // resolves the latest safe/public or authenticated/private record from DB.
  const qr = {};
  for (const [key, vehicle] of Object.entries(vehicles)) {
    const token = `fleet-demo-${vehicle.registrationNumber.toLowerCase()}-v7`;
    qr[key] = await prisma.qRCodeRecord.create({ data: {
      companyId: company.id, entityType: 'VEHICLE', vehicleId: vehicle.id, token,
      scanCount: key === 'v1' ? 18 : key === 'v2' ? 7 : 0,
      lastScannedAt: key === 'v1' ? hours(-2) : null,
    } });
  }
  for (const [key, trailer] of Object.entries(trailers)) {
    await prisma.qRCodeRecord.create({ data: {
      companyId: company.id, entityType: 'TRAILER', trailerId: trailer.id,
      token: `fleet-demo-${trailer.registrationNumber.toLowerCase()}-v7`,
    } });
  }

  const template = await prisma.safetyChecklistTemplate.create({ data: {
    companyId: company.id, name: 'SSN Standard Pre-Trip Inspection', vehicleCategory: 'PRIME_MOVER', createdById: users.sheq.id,
    items: { create: [
      { label: 'Brakes and air pressure', critical: true, sortOrder: 1 },
      { label: 'Tyres, wheel nuts and spare tyre', critical: true, sortOrder: 2 },
      { label: 'Engine oil and coolant', critical: true, sortOrder: 3 },
      { label: 'Headlights, indicators and brake lights', critical: true, sortOrder: 4 },
      { label: 'Fire extinguisher and warning triangles', critical: true, sortOrder: 5 },
      { label: 'Mirrors, horn and windscreen', critical: false, sortOrder: 6 },
      { label: 'Cargo restraints and trailer coupling', critical: true, sortOrder: 7 },
    ] },
  } });

  const tripSpecs = [
    { key: 'tr1', number: 'DEMO-TRIP-001', client: 'mining', route: 'lusaka', vehicle: 'v1', trailer: 't1', driver: 'd1', coordinator: 'tc1', origin: 'Dar es Salaam', destination: 'Lusaka', loadingPoint: 'Kurasini Port', offloadingPoint: 'Lusaka Industrial Area', cargoDescription: 'Mining equipment and spare parts', cargoCategory: 'GENERAL_CARGO', cargoWeight: 28_500, containerNumber: 'MSCU-DEMO-001', sealNumber: 'SEAL-001', referenceNumber: 'CMS-PO-260801', expectedDeparture: hours(-26), actualDeparture: hours(-24), expectedArrival: hours(18), standardDistanceKm: 1_950, fuelAllocationLitres: 790, mileageAllowance: 585_000, returnMileageAllowance: 350_000, status: 'IN_TRANSIT', priority: 'HIGH', safetyCleared: true },
    { key: 'tr2', number: 'DEMO-TRIP-002', client: 'foods', route: 'mwanza', vehicle: 'v2', trailer: 't2', driver: 'd2', coordinator: 'tc1', origin: 'Dar es Salaam', destination: 'Mwanza', loadingPoint: 'Tabata Warehouse', offloadingPoint: 'Nyakato Distribution Centre', cargoDescription: 'Packaged food products', cargoCategory: 'FMCG', cargoWeight: 24_200, referenceNumber: 'LZF-DO-8831', expectedDeparture: hours(-20), actualDeparture: hours(-18), expectedArrival: hours(4), standardDistanceKm: 1_140, fuelAllocationLitres: 435, mileageAllowance: 307_800, status: 'DELAYED', priority: 'URGENT', safetyCleared: true },
    { key: 'tr3', number: 'DEMO-TRIP-003', client: 'cement', route: 'arusha', vehicle: 'v3', trailer: 't3', driver: 'd3', coordinator: 'tc2', origin: 'Dar es Salaam', destination: 'Arusha', loadingPoint: 'Dar Cement Depot', offloadingPoint: 'Njiro Distribution Yard', cargoDescription: 'Bagged cement', cargoCategory: 'CONSTRUCTION', cargoWeight: 29_500, referenceNumber: 'NCD-AR-2044', expectedDeparture: hours(-18), actualDeparture: hours(-17), expectedArrival: hours(-2), actualArrival: hours(-1), standardDistanceKm: 630, fuelAllocationLitres: 245, mileageAllowance: 157_500, status: 'OFFLOADING', priority: 'NORMAL', safetyCleared: true },
    { key: 'tr4', number: 'DEMO-TRIP-004', client: 'cement', route: 'mbeya', vehicle: 'v4', trailer: 't4', driver: 'd4', coordinator: 'tc2', origin: 'Dar es Salaam', destination: 'Mbeya', loadingPoint: 'Kisarawe Depot', offloadingPoint: 'Iyunga Yard', cargoDescription: 'Steel and construction materials', cargoCategory: 'CONSTRUCTION', cargoWeight: 26_000, referenceNumber: 'NCD-MB-1977', expectedDeparture: days(-5), actualDeparture: days(-5), expectedArrival: days(-4), actualArrival: days(-4), standardDistanceKm: 830, fuelAllocationLitres: 330, mileageAllowance: 215_800, status: 'COMPLETED', priority: 'NORMAL', safetyCleared: true },
    { key: 'tr5', number: 'DEMO-TRIP-005', client: 'mining', route: 'lusaka', vehicle: 'v5', trailer: 't5', driver: 'd5', coordinator: 'tc1', origin: 'Dar es Salaam', destination: 'Lusaka', loadingPoint: 'Kurasini Port', offloadingPoint: 'Lusaka Industrial Area', cargoDescription: 'Industrial pumps', cargoCategory: 'PROJECT_CARGO', cargoWeight: 21_500, referenceNumber: 'CMS-PO-260815', expectedDeparture: hours(8), expectedArrival: hours(56), standardDistanceKm: 1_950, fuelAllocationLitres: 780, mileageAllowance: 585_000, status: 'OFFERED_TO_DRIVER', priority: 'HIGH', safetyCleared: false },
    { key: 'tr6', number: 'DEMO-TRIP-006', client: 'foods', route: 'mwanza', vehicle: null, trailer: null, driver: null, coordinator: 'tc2', origin: 'Dar es Salaam', destination: 'Mwanza', loadingPoint: 'Tabata Warehouse', offloadingPoint: 'Nyakato Distribution Centre', cargoDescription: 'New transport order awaiting dispatch', cargoCategory: 'FMCG', cargoWeight: 20_000, referenceNumber: 'LZF-DO-8899', expectedDeparture: hours(30), expectedArrival: hours(56), standardDistanceKm: 1_140, fuelAllocationLitres: 430, status: 'DRAFT', priority: 'NORMAL', safetyCleared: false },
    { key: 'tr7', number: 'DEMO-TRIP-007', client: 'foods', route: 'mwanza', vehicle: 'v7', trailer: 't7', driver: 'd6', coordinator: 'tc2', origin: 'Mwanza', destination: 'Dar es Salaam', loadingPoint: 'Nyakato Distribution Centre', offloadingPoint: 'Tabata Warehouse', cargoDescription: 'Return journey — empty pallets', cargoCategory: 'RETURN', cargoWeight: 4_200, referenceNumber: 'LZF-RET-0801', expectedDeparture: hours(-10), actualDeparture: hours(-9), expectedArrival: hours(12), standardDistanceKm: 1_140, fuelAllocationLitres: 390, returnMileageAllowance: 307_800, status: 'RETURN_JOURNEY', priority: 'NORMAL', safetyCleared: true },
  ];
  const tripsMap = {};
  for (const spec of tripSpecs) {
    tripsMap[spec.key] = await prisma.trip.create({ data: {
      number: spec.number, companyId: company.id, clientId: clients[spec.client].id, routeId: routes[spec.route].id, complianceOperation: routes[spec.route].complianceOperation || (routes[spec.route].isCrossBorder ? 'CROSS_BORDER' : 'LOCAL'),
      vehicleId: spec.vehicle ? vehicles[spec.vehicle].id : null,
      trailerId: spec.trailer ? trailers[spec.trailer].id : null,
      driverId: spec.driver ? drivers[spec.driver].id : null,
      coordinatorId: employees[spec.coordinator].id,
      origin: spec.origin, destination: spec.destination, loadingPoint: spec.loadingPoint, offloadingPoint: spec.offloadingPoint,
      cargoDescription: spec.cargoDescription, cargoCategory: spec.cargoCategory, cargoWeight: spec.cargoWeight,
      containerNumber: spec.containerNumber, sealNumber: spec.sealNumber, referenceNumber: spec.referenceNumber,
      expectedDeparture: spec.expectedDeparture, actualDeparture: spec.actualDeparture,
      expectedArrival: spec.expectedArrival, actualArrival: spec.actualArrival,
      standardDistanceKm: spec.standardDistanceKm, fuelAllocationLitres: spec.fuelAllocationLitres,
      mileageAllowance: spec.mileageAllowance, returnMileageAllowance: spec.returnMileageAllowance,
      currency: 'TZS', specialInstructions: spec.route === 'lusaka' ? 'Cross-border documents must be verified before Tunduma.' : null,
      status: spec.status, priority: spec.priority, safetyCleared: spec.safetyCleared,
      createdById: users.tm.id, updatedById: users.tm.id,
    } });
  }

  // V22 intelligence history: enough clean history to demonstrate route baselines,
  // fuel anomaly review and transparent driver scoring immediately after reseeding.
  // The fourth Lusaka trip is intentionally above both its allocation and the
  // three-trip historical baseline so Fleet Intelligence has one explainable flag.
  const intelligenceTrips = [];
  const intelligenceSpecs = [
    { number: 'DEMO-HIST-LSK-001', offset: -96, durationHours: 49, fuel: 780, allocation: 790, safetyScore: 94, violations: 0 },
    { number: 'DEMO-HIST-LSK-002', offset: -72, durationHours: 50, fuel: 795, allocation: 790, safetyScore: 91, violations: 1 },
    { number: 'DEMO-HIST-LSK-003', offset: -48, durationHours: 47, fuel: 785, allocation: 790, safetyScore: 96, violations: 0 },
    { number: 'DEMO-HIST-LSK-004', offset: -24, durationHours: 58, fuel: 980, allocation: 790, safetyScore: 72, violations: 4 },
  ];
  for (const spec of intelligenceSpecs) {
    const departed = days(spec.offset);
    const arrived = new Date(departed.getTime() + spec.durationHours * 3_600_000);
    const expectedArrival = new Date(departed.getTime() + 52 * 3_600_000);
    const trip = await prisma.trip.create({ data: {
      number: spec.number, companyId: company.id, clientId: clients.mining.id, routeId: routes.lusaka.id,
      complianceOperation: routes.lusaka.complianceOperation || 'CROSS_BORDER', vehicleId: vehicles.v1.id, trailerId: trailers.t1.id,
      driverId: drivers.d1.id, coordinatorId: employees.tc1.id, origin: 'Dar es Salaam', destination: 'Lusaka',
      loadingPoint: 'Kurasini Port', offloadingPoint: 'Lusaka Industrial Area', cargoDescription: 'Historical V22 route-intelligence load',
      cargoCategory: 'GENERAL_CARGO', cargoWeight: 27_500, expectedDeparture: departed, actualDeparture: departed,
      expectedArrival, actualArrival: arrived, standardDistanceKm: 1_950, fuelAllocationLitres: spec.allocation,
      mileageAllowance: 585_000, currency: 'TZS', status: 'COMPLETED', priority: 'NORMAL', safetyCleared: true,
      createdById: users.tm.id, updatedById: users.tm.id, createdAt: departed,
    } });
    intelligenceTrips.push({ ...spec, trip });
    await prisma.fuelTransaction.create({ data: {
      companyId: company.id, tripId: trip.id, vehicleId: vehicles.v1.id, driverId: drivers.d1.id, loadState: 'LOADED',
      litres: spec.fuel, pricePerLitre: 3_200, totalAmount: spec.fuel * 3_200, stationName: 'V22 Historical Route Fuel',
      odometer: 170_000 + Math.abs(spec.offset) * 20, voucherNumber: `V22-${spec.number}`, filledAt: departed, createdById: users.fuel.id,
    } });
    await prisma.tripCompliance.create({ data: {
      companyId: company.id, tripId: trip.id, status: 'CLOSED', reviewStatus: spec.violations ? 'FLAGGED' : 'CLEARED',
      safetyScore: spec.safetyScore, totalViolations: spec.violations, startOdometer: 170_000, endOdometer: 171_950,
      distanceKm: 1_950, podStatus: 'RECEIVED', closedAt: arrived, closedById: users.tm.id,
      scoreBreakdown: { seededFor: 'V22 Fleet Intelligence', violations: spec.violations },
    } });
  }

  const history = async (trip, states) => {
    let previous = null;
    for (let index = 0; index < states.length; index += 1) {
      const state = states[index];
      await prisma.tripStatusHistory.create({ data: {
        tripId: trip.id, fromStatus: previous, toStatus: state,
        changedById: index === states.length - 1 ? users.tc1.id : users.tm.id,
        reason: state === 'DELAYED' ? 'Road closure and tyre pressure inspection near Singida.' : null,
        createdAt: hours(-(states.length - index) * 3),
      } });
      previous = state;
    }
  };
  await history(tripsMap.tr1, ['DRAFT','OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT']);
  await history(tripsMap.tr2, ['DRAFT','OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','LOADING','DEPARTED','IN_TRANSIT','DELAYED']);
  await history(tripsMap.tr3, ['DRAFT','ACCEPTED','PRE_TRIP_INSPECTION','LOADING','DEPARTED','IN_TRANSIT','ARRIVED','OFFLOADING']);
  await history(tripsMap.tr4, ['DRAFT','ACCEPTED','PRE_TRIP_INSPECTION','LOADING','DEPARTED','IN_TRANSIT','ARRIVED','OFFLOADING','DELIVERED','RETURN_JOURNEY','COMPLETED']);
  await history(tripsMap.tr5, ['DRAFT','OFFERED_TO_DRIVER']);
  await history(tripsMap.tr6, ['DRAFT']);
  await history(tripsMap.tr7, ['DRAFT','ACCEPTED','PRE_TRIP_INSPECTION','LOADING','DEPARTED','IN_TRANSIT','ARRIVED','DELIVERED','RETURN_JOURNEY']);

  await prisma.tripOffer.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, driverId: drivers.d1.id, status: 'ACCEPTED', offeredById: users.tc1.id, offeredAt: hours(-30), respondedAt: hours(-29), comment: 'Accepted in driver workspace.' },
    { companyId: company.id, tripId: tripsMap.tr2.id, driverId: drivers.d2.id, status: 'ACCEPTED', offeredById: users.tc1.id, offeredAt: hours(-24), respondedAt: hours(-23) },
    { companyId: company.id, tripId: tripsMap.tr5.id, driverId: drivers.d5.id, status: 'PENDING', offeredById: users.tc1.id, offeredAt: hours(-1), comment: 'Awaiting driver response.' },
  ] });

  await prisma.loadingRecord.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, loadedAt: hours(-25), location: 'Kurasini Port', gpsLat: -6.8416, gpsLng: 39.2864, odometer: 184_520, cargoWeight: 28_500, cargoCondition: 'Good', containerNumber: 'MSCU-DEMO-001', sealNumber: 'SEAL-001', deliveryNoteKey: 'demo/loading-note-001.pdf', driverComment: 'Cargo secured and sealed.', verifiedById: users.tc1.id },
    { companyId: company.id, tripId: tripsMap.tr2.id, loadedAt: hours(-19), location: 'Tabata Warehouse', gpsLat: -6.8338, gpsLng: 39.2074, odometer: 226_840, cargoWeight: 24_200, cargoCondition: 'Good', deliveryNoteKey: 'demo/loading-note-002.pdf', verifiedById: users.tc1.id },
    { companyId: company.id, tripId: tripsMap.tr3.id, loadedAt: hours(-17.5), location: 'Dar Cement Depot', gpsLat: -6.7924, gpsLng: 39.2083, odometer: 98_730, cargoWeight: 29_500, cargoCondition: 'Good', verifiedById: users.tc2.id },
    { companyId: company.id, tripId: tripsMap.tr4.id, loadedAt: days(-5), location: 'Kisarawe Depot', gpsLat: -6.9000, gpsLng: 39.0667, odometer: 309_570, cargoWeight: 26_000, cargoCondition: 'Good', verifiedById: users.tc2.id },
    { companyId: company.id, tripId: tripsMap.tr7.id, loadedAt: hours(-10), location: 'Nyakato Distribution Centre', gpsLat: -2.4800, gpsLng: 32.9000, odometer: 201_250, cargoWeight: 4_200, cargoCondition: 'Empty pallets returned', verifiedById: users.tc2.id },
  ] });
  await prisma.offloadingRecord.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr3.id, arrivedAt: hours(-1), offloadStart: hours(-0.8), gpsLat: -3.3869, gpsLng: 36.6829, finalOdometer: 99_365, quantityDelivered: 29_500, cargoCondition: 'Good', customerName: 'Njiro Yard Supervisor', driverComment: 'Offloading in progress.' },
    { companyId: company.id, tripId: tripsMap.tr4.id, arrivedAt: days(-4), offloadStart: days(-4), offloadEnd: days(-4), gpsLat: -8.9094, gpsLng: 33.4608, finalOdometer: 310_420, quantityDelivered: 26_000, cargoCondition: 'Good', shortage: 0, customerName: 'Iyunga Yard Receiver', customerSignatureKey: 'demo/signature-004.png', podKey: 'demo/pod-004.pdf', driverComment: 'Delivery completed without shortage.', verifiedById: users.tc2.id },
    { companyId: company.id, tripId: tripsMap.tr7.id, arrivedAt: hours(-12), offloadStart: hours(-11.5), offloadEnd: hours(-11), gpsLat: -2.4800, gpsLng: 32.9000, finalOdometer: 201_245, quantityDelivered: 23_500, cargoCondition: 'Good', shortage: 0, customerName: 'Nyakato Receiver', podKey: 'demo/pod-007.pdf', verifiedById: users.tc2.id },
  ] });

  const createInspection = async ({ tripKey, vehicleKey, driverKey, status = 'PASSED', failures = [] }) => {
    const inspection = await prisma.safetyInspection.create({ data: {
      companyId: company.id, tripId: tripsMap[tripKey].id, vehicleId: vehicles[vehicleKey].id,
      driverId: drivers[driverKey].id, templateId: template.id, status,
      criticalFailures: failures.filter((x) => x.critical).length, inspectedById: users[driverKey].id,
      createdAt: hours(-28),
    } });
    const labels = ['Brakes and air pressure','Tyres, wheel nuts and spare tyre','Engine oil and coolant','Headlights, indicators and brake lights','Fire extinguisher and warning triangles','Mirrors, horn and windscreen','Cargo restraints and trailer coupling'];
    await prisma.safetyInspectionResult.createMany({ data: labels.map((label) => {
      const failed = failures.find((x) => x.label === label);
      return {
        inspectionId: inspection.id, label, critical: failed?.critical || ['Brakes and air pressure','Tyres, wheel nuts and spare tyre','Engine oil and coolant','Headlights, indicators and brake lights','Fire extinguisher and warning triangles','Cargo restraints and trailer coupling'].includes(label),
        value: failed ? 'FAIL' : 'PASS', severity: failed ? (failed.critical ? 'CRITICAL' : 'MINOR') : null,
        comment: failed?.comment || 'Checked and serviceable.', correctiveAction: failed?.action || null,
      };
    }) });
    return inspection;
  };
  await createInspection({ tripKey: 'tr1', vehicleKey: 'v1', driverKey: 'd1' });
  await createInspection({ tripKey: 'tr2', vehicleKey: 'v2', driverKey: 'd2' });
  await createInspection({ tripKey: 'tr3', vehicleKey: 'v3', driverKey: 'd3' });
  await createInspection({ tripKey: 'tr4', vehicleKey: 'v4', driverKey: 'd4' });
  await createInspection({ tripKey: 'tr7', vehicleKey: 'v7', driverKey: 'd6' });

  await prisma.tripDailyUpdate.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, driverId: drivers.d1.id, status: 'AT_REFUELLING', updateDate: hours(-2), currentLocation: 'Mbeya', currentRegion: 'Mbeya', routePoint: 'Lake Oil Mbeya', odometer: 185_348, distanceTravelled: 828, remainingDistance: 1_122, cargoCondition: 'Secure', truckCondition: 'Good', trailerCondition: 'Good', tyreCondition: 'Good', engineCondition: 'Good', engineOilLevel: 'Normal', coolantLevel: 'Normal', brakeCondition: 'Good', lightsCondition: 'Good', batteryCondition: 'Good', mirrorsCondition: 'Good', hornCondition: 'Good', fireExtinguisherPresent: true, warningTrianglePresent: true, firstAidKitPresent: true, checkPassed: true, fuelLevel: 360, remarks: 'Refuel complete; proceeding to Tunduma.', gpsLat: -8.9094, gpsLng: 33.4608, enteredById: users.d1.id, enteredByRole: 'DRIVER', source: 'APP' },
    { companyId: company.id, tripId: tripsMap.tr2.id, driverId: drivers.d2.id, status: 'DELAYED', updateDate: hours(-1), currentLocation: 'Singida', currentRegion: 'Singida', odometer: 227_520, distanceTravelled: 680, remainingDistance: 460, cargoCondition: 'Secure', truckCondition: 'Requires tyre pressure check', trailerCondition: 'Good', tyreCondition: 'Low pressure rear-left', engineCondition: 'Good', checkPassed: false, delayStatus: true, delayReason: 'Road closure plus tyre pressure inspection.', fuelLevel: 185, remarks: 'Coordinator informed; mobile service assisting.', gpsLat: -4.8190, gpsLng: 34.7430, enteredById: users.tc1.id, enteredByRole: 'TRANSPORT_COORDINATOR', onBehalfOfDriver: true, source: 'PHONE_CALL', onBehalfReason: 'Driver had weak data signal.', communicationRef: 'CALL-DEMO-002' },
    { companyId: company.id, tripId: tripsMap.tr3.id, driverId: drivers.d3.id, status: 'OFFLOADING', updateDate: hours(-0.5), currentLocation: 'Njiro, Arusha', currentRegion: 'Arusha', odometer: 99_365, distanceTravelled: 635, remainingDistance: 0, cargoCondition: 'Good', truckCondition: 'Good', trailerCondition: 'Good', checkPassed: true, fuelLevel: 78, remarks: 'Customer is counting bags.', gpsLat: -3.3869, gpsLng: 36.6829, enteredById: users.d3.id, enteredByRole: 'DRIVER', source: 'APP' },
    { companyId: company.id, tripId: tripsMap.tr7.id, driverId: drivers.d6.id, status: 'RETURNING', updateDate: hours(-1.5), currentLocation: 'Dodoma', currentRegion: 'Dodoma', odometer: 201_900, distanceTravelled: 650, remainingDistance: 490, cargoCondition: 'Empty pallets secure', truckCondition: 'Good', trailerCondition: 'Good', checkPassed: true, fuelLevel: 170, gpsLat: -6.1630, gpsLng: 35.7516, remarks: 'Returning to Tabata.', enteredById: users.d6.id, enteredByRole: 'DRIVER', source: 'APP' },
  ] });

  await prisma.locationPing.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, vehicleId: vehicles.v1.id, driverId: drivers.d1.id, source: 'TRACKER', gpsLat: -8.9094, gpsLng: 33.4608, speed: 0, createdAt: hours(-2) },
    { companyId: company.id, tripId: tripsMap.tr2.id, vehicleId: vehicles.v2.id, driverId: drivers.d2.id, source: 'ISSUE', gpsLat: -4.8190, gpsLng: 34.7430, speed: 0, createdAt: hours(-1) },
    { companyId: company.id, tripId: tripsMap.tr3.id, vehicleId: vehicles.v3.id, driverId: drivers.d3.id, source: 'OFFLOADING', gpsLat: -3.3869, gpsLng: 36.6829, speed: 0, createdAt: hours(-0.5) },
    { companyId: company.id, tripId: tripsMap.tr7.id, vehicleId: vehicles.v7.id, driverId: drivers.d6.id, source: 'TRACKER', gpsLat: -6.1630, gpsLng: 35.7516, speed: 64, createdAt: hours(-1.5) },
    { companyId: company.id, vehicleId: vehicles.v6.id, source: 'WORKSHOP', gpsLat: -6.8338, gpsLng: 39.2074, speed: 0, createdAt: hours(-3) },
  ] });

  const fuelRequests = {};
  for (const spec of [
    { key: 'fr1', trip: 'tr1', vehicle: 'v1', driver: 'd1', route: 'lusaka', requested: 230, approved: 230, expected: 230, odometer: 185_348, station: 'Lake Oil Mbeya', status: 'ISSUED', gpsLat: -8.9094, gpsLng: 33.4608 },
    { key: 'fr2', trip: 'tr2', vehicle: 'v2', driver: 'd2', route: 'mwanza', requested: 165, approved: 150, expected: 160, odometer: 227_100, station: 'Lake Oil Dodoma', status: 'ISSUED', gpsLat: -6.1630, gpsLng: 35.7516 },
    { key: 'fr3', trip: 'tr5', vehicle: 'v5', driver: 'd5', route: 'lusaka', requested: 250, approved: 240, expected: 230, odometer: 156_040, station: 'Lake Oil Mbeya', status: 'APPROVED', gpsLat: -6.7924, gpsLng: 39.2083 },
  ]) {
    fuelRequests[spec.key] = await prisma.fuelRequest.create({ data: {
      companyId: company.id, tripId: tripsMap[spec.trip].id, vehicleId: vehicles[spec.vehicle].id,
      driverId: drivers[spec.driver].id, routeId: routes[spec.route].id,
      requestedLitres: spec.requested, approvedLitres: spec.approved, expectedLitres: spec.expected,
      currentOdometer: spec.odometer, stationName: spec.station, status: spec.status,
      gpsLat: spec.gpsLat, gpsLng: spec.gpsLng, reason: spec.key === 'fr3' ? 'First planned cross-border allocation.' : 'Planned route refuelling point.',
      approvedById: users.tm.id, createdById: users[spec.driver].id,
    } });
  }
  await prisma.fuelTransaction.createMany({ data: [
    { companyId: company.id, fuelRequestId: fuelRequests.fr1.id, tripId: tripsMap.tr1.id, vehicleId: vehicles.v1.id, driverId: drivers.d1.id, litres: 230, pricePerLitre: 3_250, totalAmount: 747_500, stationName: 'Lake Oil Mbeya', odometer: 185_348, voucherNumber: 'FUEL-VCH-001', receiptKey: 'demo/fuel-receipt-001.pdf', gpsLat: -8.9094, gpsLng: 33.4608, createdById: users.fuel.id, filledAt: hours(-2.2) },
    { companyId: company.id, fuelRequestId: fuelRequests.fr2.id, tripId: tripsMap.tr2.id, vehicleId: vehicles.v2.id, driverId: drivers.d2.id, litres: 150, pricePerLitre: 3_240, totalAmount: 486_000, stationName: 'Lake Oil Dodoma', odometer: 227_100, voucherNumber: 'FUEL-VCH-002', receiptKey: 'demo/fuel-receipt-002.pdf', gpsLat: -6.1630, gpsLng: 35.7516, createdById: users.fuel.id, filledAt: hours(-8) },
    { companyId: company.id, tripId: tripsMap.tr4.id, vehicleId: vehicles.v4.id, driverId: drivers.d4.id, litres: 325, pricePerLitre: 3_210, totalAmount: 1_043_250, stationName: 'Puma Dar es Salaam', odometer: 309_570, voucherNumber: 'FUEL-VCH-004', createdById: users.fuel.id, filledAt: days(-5) },
  ] });

  await prisma.tripExpense.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, driverId: drivers.d1.id, vehicleId: vehicles.v1.id, category: 'BORDER_FEE', description: 'Cross-border document processing', amount: 85_000, status: 'COORDINATOR_APPROVED', receiptKey: 'demo/border-fee-001.pdf', createdById: users.d1.id, approvedById: users.tc1.id },
    { companyId: company.id, tripId: tripsMap.tr2.id, driverId: drivers.d2.id, vehicleId: vehicles.v2.id, category: 'REPAIR', description: 'Mobile tyre pressure service', amount: 45_000, status: 'SUBMITTED', receiptKey: 'demo/repair-002.jpg', createdById: users.d2.id },
    { companyId: company.id, tripId: tripsMap.tr4.id, driverId: drivers.d4.id, vehicleId: vehicles.v4.id, category: 'TOLL', description: 'Route toll and parking', amount: 35_000, status: 'APPROVED', createdById: users.d4.id, approvedById: users.tm.id },
  ] });
  await prisma.fleetEarning.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, driverId: drivers.d1.id, kind: 'ONGOING_MILEAGE', distanceKm: 1_950, rate: 300, amount: 585_000, status: 'MANAGER_APPROVED', notes: 'Dar es Salaam to Lusaka mileage', createdById: users.tc1.id, approvedById: users.tm.id },
    { companyId: company.id, tripId: tripsMap.tr4.id, driverId: drivers.d4.id, kind: 'TRIP_COMPLETION_BONUS', amount: 75_000, status: 'APPROVED', notes: 'Completed safely with on-time POD.', createdById: users.tc2.id, approvedById: users.tm.id },
    { companyId: company.id, tripId: tripsMap.tr7.id, driverId: drivers.d6.id, kind: 'RETURN_MILEAGE', distanceKm: 1_140, rate: 270, amount: 307_800, status: 'SUBMITTED', createdById: users.d6.id },
  ] });
  await prisma.fine.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr2.id, driverId: drivers.d2.id, vehicleId: vehicles.v2.id, category: 'SPEED_WARNING', authority: 'Road Patrol', reference: 'RP-DEMO-002', fineDate: days(-18), location: 'Morogoro', amount: 30_000, description: 'Recorded warning under review.', driverExplanation: 'Speed reduced immediately after downhill section.', responsibleParty: 'DRIVER', status: 'DISPUTED', createdById: users.patrol.id },
    { companyId: company.id, tripId: tripsMap.tr4.id, driverId: drivers.d4.id, vehicleId: vehicles.v4.id, category: 'PARKING', authority: 'Municipal Council', reference: 'MC-DEMO-004', fineDate: days(-5), location: 'Mbeya', amount: 20_000, description: 'Commercial loading-zone parking fee.', responsibleParty: 'COMPANY', status: 'PAID', createdById: users.tc2.id },
  ] });
  await prisma.tripBilling.createMany({ data: [
    { companyId: company.id, tripId: tripsMap.tr1.id, revenue: 8_500_000, clientRate: 8_500_000, invoiceNumber: 'INV-DEMO-001', notes: 'Cross-border project cargo', createdById: users.tm.id },
    { companyId: company.id, tripId: tripsMap.tr2.id, revenue: 4_200_000, clientRate: 4_200_000, invoiceNumber: 'INV-DEMO-002', createdById: users.tm.id },
    { companyId: company.id, tripId: tripsMap.tr4.id, revenue: 3_400_000, clientRate: 3_400_000, invoiceNumber: 'INV-DEMO-004', createdById: users.tm.id },
  ] });

  // V20 statutory Fleet Compliance matrix. These are company-configurable; the
  // seed intentionally contains compliant, expiring, expired and missing examples.
  // V27 dynamic Compliance Type catalogue. The type catalogue drives the registers,
  // requirement matrix and live bulk-import templates; new types therefore appear
  // automatically without source-code changes.
  const complianceTypeSpecs = [
    ['INSURANCE', 'Insurance', 'VEHICLE,TRAILER', true, true, 'ALL', 30, 10, true],
    ['LATRA', 'LATRA', 'VEHICLE,TRAILER', true, true, 'ALL', 30, 20, true],
    ['COMESA', 'COMESA', 'VEHICLE,TRAILER', true, true, 'CROSS_BORDER,TRANSIT', 30, 30, true],
    ['CARBON_TAX', 'Carbon Tax', 'VEHICLE,TRAILER', true, true, 'CROSS_BORDER,TRANSIT', 30, 40, true],
    ['SAFETY_STICKER', 'Safety Sticker', 'VEHICLE,TRAILER', true, true, 'ALL', 30, 50, true],
    ['C28', 'C28 Transit Permit', 'TRAILER', true, true, 'TRANSIT', 30, 60, true],
    ['C40', 'C40 Customs Control', 'TRAILER', true, true, 'CUSTOMS_CONTROL', 30, 70, true],
    ['DRIVING_LICENCE', 'Driving Licence', 'DRIVER', true, true, 'ALL', 30, 80, true],
    ['PASSPORT', 'Passport', 'DRIVER', true, true, 'CROSS_BORDER,TRANSIT', 30, 90, true],
    ['MEDICAL', 'Medical Fitness', 'DRIVER', false, false, 'ALL', 0, 100, true],
    ['DEFENSIVE_DRIVING', 'Defensive Driving', 'DRIVER', false, false, 'ALL', 0, 110, true],
    ['DANGEROUS_GOODS', 'Dangerous Goods / ADR', 'DRIVER', false, false, 'ALL', 0, 120, true],
    // Custom demo types prove that the catalogue is genuinely dynamic.
    ['ROAD_TOLL_PERMIT', 'Road / Toll Permit', 'VEHICLE', false, false, 'ALL', 0, 200, false],
    ['TRAILER_LOAD_TEST', 'Trailer Load Test Certificate', 'TRAILER', false, false, 'ALL', 0, 210, false],
    ['DRIVER_MEDICAL_CARD', 'Driver Medical Card', 'DRIVER', false, false, 'ALL', 0, 220, false],
    ['ROADWORTHINESS_CERT', 'Roadworthiness Certificate', 'VEHICLE,TRAILER', false, false, 'ALL', 0, 230, false],
  ];
  await prisma.fleetComplianceType.createMany({ data: complianceTypeSpecs.map(([code, label, appliesTo, requiredByDefault, blocksTripByDefault, operationScopes, minimumValidityDays, sortOrder, isSystem]) => ({
    companyId: company.id, code, label, appliesTo, requiresExpiry: true, requiredByDefault, blocksTripByDefault, operationScopes,
    minimumValidityDays, alertDays: '90,60,30,14,7,1', sortOrder, isSystem, isActive: true, createdById: users.super.id, updatedById: users.super.id,
  })), skipDuplicates: true });

  await prisma.fleetComplianceRequirement.createMany({ data: [
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'INSURANCE', typeCode: 'INSURANCE', label: 'Insurance Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 10, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'LATRA', typeCode: 'LATRA', label: 'LATRA Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 20, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'COMESA', typeCode: 'COMESA', label: 'COMESA Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CROSS_BORDER,TRANSIT', minimumValidityDays: 30, sortOrder: 30, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'CARBON_TAX', typeCode: 'CARBON_TAX', label: 'Carbon Tax', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CROSS_BORDER,TRANSIT', minimumValidityDays: 30, sortOrder: 40, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'SAFETY_STICKER', typeCode: 'SAFETY_STICKER', label: 'Safety Sticker', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 50, createdById: users.super.id, updatedById: users.super.id },

    { companyId: company.id, ownerType: 'TRAILER', kind: 'INSURANCE', typeCode: 'INSURANCE', label: 'Insurance Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 10, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'LATRA', typeCode: 'LATRA', label: 'LATRA Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 20, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'COMESA', typeCode: 'COMESA', label: 'COMESA Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CROSS_BORDER,TRANSIT', minimumValidityDays: 30, sortOrder: 30, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'C28', typeCode: 'C28', label: 'C28 Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'TRANSIT', minimumValidityDays: 30, sortOrder: 40, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'CARBON_TAX', typeCode: 'CARBON_TAX', label: 'Carbon Tax', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CROSS_BORDER,TRANSIT', minimumValidityDays: 30, sortOrder: 50, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'C40', typeCode: 'C40', label: 'C40 Exp', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CUSTOMS_CONTROL', minimumValidityDays: 30, sortOrder: 60, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'SAFETY_STICKER', typeCode: 'SAFETY_STICKER', label: 'Safety Sticker', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 70, createdById: users.super.id, updatedById: users.super.id },

    { companyId: company.id, ownerType: 'DRIVER', kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', label: 'Driving Licence', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 30, sortOrder: 10, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'DRIVER', kind: 'PASSPORT', typeCode: 'PASSPORT', label: 'Passport', required: true, blocksTrip: true, alertDays: '90,60,30,14,7,1', operationScopes: 'CROSS_BORDER,TRANSIT', minimumValidityDays: 30, sortOrder: 20, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'DRIVER', kind: 'MEDICAL', typeCode: 'MEDICAL', label: 'Medical Fitness', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 30, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'DRIVER', kind: 'DEFENSIVE_DRIVING', typeCode: 'DEFENSIVE_DRIVING', label: 'Defensive Driving', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 40, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'DRIVER', kind: 'DANGEROUS_GOODS', typeCode: 'DANGEROUS_GOODS', label: 'Dangerous Goods / ADR', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 50, createdById: users.super.id, updatedById: users.super.id },

    // V27 custom types — optional by default so demo operations are not unexpectedly grounded.
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'OTHER', typeCode: 'ROAD_TOLL_PERMIT', label: 'Road / Toll Permit', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 200, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'OTHER', typeCode: 'TRAILER_LOAD_TEST', label: 'Trailer Load Test Certificate', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 210, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'DRIVER', kind: 'OTHER', typeCode: 'DRIVER_MEDICAL_CARD', label: 'Driver Medical Card', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 220, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'VEHICLE', kind: 'OTHER', typeCode: 'ROADWORTHINESS_CERT', label: 'Roadworthiness Certificate', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 230, createdById: users.super.id, updatedById: users.super.id },
    { companyId: company.id, ownerType: 'TRAILER', kind: 'OTHER', typeCode: 'ROADWORTHINESS_CERT', label: 'Roadworthiness Certificate', required: false, blocksTrip: false, alertDays: '90,60,30,14,7,1', operationScopes: 'ALL', minimumValidityDays: 0, sortOrder: 231, createdById: users.super.id, updatedById: users.super.id },
  ], skipDuplicates: true });

  const complianceRows = [];
  const legacyComplianceKinds = new Set(['INSURANCE','LATRA','COMESA','C28','CARBON_TAX','C40','SAFETY_STICKER','DRIVING_LICENCE','PASSPORT','MEDICAL','DEFENSIVE_DRIVING','DANGEROUS_GOODS','OTHER']);
  const addCompliance = (ownerType, asset, typeCode, expiryDays, number, { blocksTrip = true, remarks = null, fileKey = null, verificationStatus = 'VERIFIED', verificationComment = 'Verified demo compliance evidence.' } = {}) => {
    complianceRows.push({
      companyId: company.id, ownerType,
      ...(ownerType === 'VEHICLE' ? { vehicleId: asset.id } : ownerType === 'TRAILER' ? { trailerId: asset.id } : { driverId: asset.id }),
      kind: legacyComplianceKinds.has(typeCode) ? typeCode : 'OTHER', typeCode, number, issueDate: days(-260), expiryDate: days(expiryDays), blocksTrip,
      remarks, fileKey, isCurrent: true, verificationStatus, verificationComment,
      ...(verificationStatus === 'VERIFIED' ? { verifiedById: users.compliance.id, verifiedAt: days(-3) } : {}),
      ...(verificationStatus === 'REJECTED' ? { rejectedById: users.compliance.id, rejectedAt: days(-1) } : {}),
      createdById: users.compliance.id,
    });
  };
  const seedTruckSet = (asset, code, overrides = {}) => {
    addCompliance('VEHICLE', asset, 'INSURANCE', overrides.INSURANCE ?? 180, `INS-${code}`, { fileKey: overrides.insuranceFile ? `demo/compliance/${code.toLowerCase()}-insurance.pdf` : null });
    addCompliance('VEHICLE', asset, 'LATRA', overrides.LATRA ?? 150, `LATRA-${code}`);
    addCompliance('VEHICLE', asset, 'COMESA', overrides.COMESA ?? 120, `COMESA-${code}`);
    addCompliance('VEHICLE', asset, 'CARBON_TAX', overrides.CARBON_TAX ?? 200, `CT-${code}`, { blocksTrip: false });
    if (!overrides.missingSafety) addCompliance('VEHICLE', asset, 'SAFETY_STICKER', overrides.SAFETY_STICKER ?? 160, `SS-${code}`);
  };
  const seedTrailerSet = (asset, code, overrides = {}) => {
    addCompliance('TRAILER', asset, 'INSURANCE', overrides.INSURANCE ?? 180, `INS-${code}`);
    addCompliance('TRAILER', asset, 'LATRA', overrides.LATRA ?? 150, `LATRA-${code}`);
    if (!overrides.missingComesa) addCompliance('TRAILER', asset, 'COMESA', overrides.COMESA ?? 120, `COMESA-${code}`);
    addCompliance('TRAILER', asset, 'C28', overrides.C28 ?? 110, `C28-${code}`);
    addCompliance('TRAILER', asset, 'CARBON_TAX', overrides.CARBON_TAX ?? 200, `CT-${code}`, { blocksTrip: false });
    addCompliance('TRAILER', asset, 'C40', overrides.C40 ?? 130, `C40-${code}`);
    addCompliance('TRAILER', asset, 'SAFETY_STICKER', overrides.SAFETY_STICKER ?? 160, `SS-${code}`);
  };

  seedTruckSet(vehicles.v1, 'T123ABC', { COMESA: 20, insuranceFile: true });       // expiring
  seedTruckSet(vehicles.v2, 'T456DEF', { INSURANCE: 12 });                        // expiring
  seedTruckSet(vehicles.v3, 'T789GHI');                                            // compliant
  seedTruckSet(vehicles.v4, 'T321JKL', { missingSafety: true });                   // missing trip blocker
  seedTruckSet(vehicles.v5, 'T654MNO');                                            // compliant
  seedTruckSet(vehicles.v6, 'T987PQR', { SAFETY_STICKER: -10 });                  // expired trip blocker
  seedTruckSet(vehicles.v7, 'T112STU', { CARBON_TAX: 50 });                        // compliant

  seedTrailerSet(trailers.t1, 'TRL101AA', { C28: 18 });                            // expiring
  seedTrailerSet(trailers.t2, 'TRL202BB', { C40: -5 });                            // expired trip blocker
  seedTrailerSet(trailers.t3, 'TRL303CC');                                         // compliant
  seedTrailerSet(trailers.t4, 'TRL404DD', { missingComesa: true });                // missing trip blocker
  seedTrailerSet(trailers.t5, 'TRL505EE');                                         // compliant
  seedTrailerSet(trailers.t6, 'TRL606FF', { SAFETY_STICKER: -14 });                // expired
  seedTrailerSet(trailers.t7, 'TRL707GG');                                         // compliant

  // V27 custom compliance type examples appear immediately in registers and in
  // freshly downloaded bulk-import templates.
  addCompliance('VEHICLE', vehicles.v1, 'ROAD_TOLL_PERMIT', 65, 'TOLL-T123ABC', { blocksTrip: false, remarks: 'Custom company road/toll permit demo.' });
  addCompliance('TRAILER', trailers.t3, 'TRAILER_LOAD_TEST', 22, 'LOADTEST-TRL303CC', { blocksTrip: false, verificationStatus: 'PENDING', verificationComment: 'Custom load-test certificate uploaded for review.' });
  addCompliance('DRIVER', drivers.d1, 'DRIVER_MEDICAL_CARD', 95, 'MEDCARD-D1', { blocksTrip: false });
  addCompliance('VEHICLE', vehicles.v3, 'ROADWORTHINESS_CERT', 150, 'RW-T789GHI', { blocksTrip: false });
  addCompliance('TRAILER', trailers.t3, 'ROADWORTHINESS_CERT', 150, 'RW-TRL303CC', { blocksTrip: false });

  // V25 verification examples: current records can be pending or rejected even
  // when their expiry dates look healthy. This demonstrates document review
  // without changing the source Fleet asset itself.
  const pendingTruckSticker = complianceRows.find((r) => r.ownerType === 'VEHICLE' && r.vehicleId === vehicles.v7.id && r.typeCode === 'SAFETY_STICKER');
  if (pendingTruckSticker) Object.assign(pendingTruckSticker, { verificationStatus: 'PENDING', verificationComment: 'Uploaded by Fleet; awaiting Compliance Officer verification.', verifiedById: undefined, verifiedAt: undefined });
  const rejectedTrailerC40 = complianceRows.find((r) => r.ownerType === 'TRAILER' && r.trailerId === trailers.t7.id && r.typeCode === 'C40');
  if (rejectedTrailerC40) Object.assign(rejectedTrailerC40, { verificationStatus: 'REJECTED', verificationComment: 'Demo rejection: uploaded scan is unreadable; upload a clear replacement.', verifiedById: undefined, verifiedAt: undefined, rejectedById: users.compliance.id, rejectedAt: days(-1) });

  // Compliance remarks are operational notes, separate from the statutory files.
  await prisma.vehicle.update({ where: { id: vehicles.v4.id }, data: { complianceRemarks: 'Safety sticker renewal pending.' } });
  await prisma.vehicle.update({ where: { id: vehicles.v6.id }, data: { complianceRemarks: 'Vehicle in Workshop; expired safety sticker must be renewed before dispatch.' } });
  await prisma.trailer.update({ where: { id: trailers.t2.id }, data: { complianceRemarks: 'C40 renewal required before a customs-control (non-transit) movement that requires C40.' } });
  await prisma.trailer.update({ where: { id: trailers.t4.id }, data: { complianceRemarks: 'COMESA document not yet received.' } });

  await prisma.complianceDocument.createMany({ data: [
    ...complianceRows,
    // Superseded history: the current V1 insurance above remains authoritative.
    { companyId: company.id, ownerType: 'VEHICLE', vehicleId: vehicles.v1.id, kind: 'INSURANCE', typeCode: 'INSURANCE', number: 'INS-T123ABC-OLD', issueDate: days(-620), expiryDate: days(-190), blocksTrip: true, isCurrent: false, verificationStatus: 'VERIFIED', verificationComment: 'Superseded historical policy retained for audit.', verifiedById: users.compliance.id, verifiedAt: days(-400), createdById: users.compliance.id },

    // Driver Compliance Command Centre examples.
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d1.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10001', issueDate: days(-900), expiryDate: days(420), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verificationComment: 'Original licence checked by Compliance.', verifiedById: users.compliance.id, verifiedAt: days(-20), createdById: users.compliance.id, fileKey: 'demo/drivers/d1-licence.pdf' },
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d1.id, kind: 'PASSPORT', typeCode: 'PASSPORT', number: 'P-D1', issueDate: days(-500), expiryDate: days(900), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verifiedById: users.compliance.id, verifiedAt: days(-20), createdById: users.compliance.id, fileKey: 'demo/drivers/d1-passport.pdf' },
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d1.id, kind: 'DEFENSIVE_DRIVING', typeCode: 'DEFENSIVE_DRIVING', number: 'DD-D1-2026', issueDate: days(-120), expiryDate: days(245), blocksTrip: false, isCurrent: true, verificationStatus: 'VERIFIED', verifiedById: users.compliance.id, verifiedAt: days(-15), createdById: users.compliance.id },

    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d2.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10002', issueDate: days(-700), expiryDate: days(20), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verificationComment: 'Valid but inside the 30-day dispatch renewal window.', verifiedById: users.compliance.id, verifiedAt: days(-80), createdById: users.compliance.id },
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d2.id, kind: 'MEDICAL', typeCode: 'MEDICAL', number: 'MED-D2-2026', issueDate: days(-100), expiryDate: days(70), blocksTrip: false, isCurrent: true, verificationStatus: 'VERIFIED', verifiedById: users.compliance.id, verifiedAt: days(-95), createdById: users.compliance.id },

    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d3.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10003', issueDate: days(-720), expiryDate: days(-8), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verificationComment: 'Demo expired driving licence.', verifiedById: users.compliance.id, verifiedAt: days(-200), createdById: users.compliance.id },

    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d4.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10004', issueDate: days(-450), expiryDate: days(300), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verifiedById: users.compliance.id, verifiedAt: days(-25), createdById: users.compliance.id },
    // d4 intentionally has no Passport ComplianceDocument: cross-border/transit preview demonstrates a missing driver document.

    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d5.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10005', issueDate: days(-300), expiryDate: days(190), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verifiedById: users.compliance.id, verifiedAt: days(-35), createdById: users.compliance.id },
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d5.id, kind: 'PASSPORT', typeCode: 'PASSPORT', number: 'P-D5', issueDate: days(-500), expiryDate: days(28), blocksTrip: true, isCurrent: true, verificationStatus: 'VERIFIED', verificationComment: 'Passport is inside the 30-day renewal/dispatch window.', verifiedById: users.compliance.id, verifiedAt: days(-70), createdById: users.compliance.id },

    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d6.id, kind: 'DRIVING_LICENCE', typeCode: 'DRIVING_LICENCE', number: 'DL-TZ-10006', issueDate: days(-300), expiryDate: days(210), blocksTrip: true, isCurrent: true, verificationStatus: 'PENDING', verificationComment: 'New scan uploaded; Compliance verification pending.', createdById: users.tc3.id, fileKey: 'demo/drivers/d6-licence-pending.pdf' },
    { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d6.id, kind: 'PASSPORT', typeCode: 'PASSPORT', number: 'P-D6', issueDate: days(-260), expiryDate: days(350), blocksTrip: true, isCurrent: true, verificationStatus: 'REJECTED', verificationComment: 'Demo rejection: passport page is cropped.', rejectedById: users.compliance.id, rejectedAt: days(-1), createdById: users.d6.id },
  ] });
  await prisma.driverDocument.createMany({ data: [
    { companyId: company.id, driverId: drivers.d1.id, type: 'DRIVING_LICENCE', number: 'DL-TZ-10001', issueDate: days(-900), expiryDate: days(420), fileKey: 'demo/drivers/d1-licence.pdf', verified: true },
    { companyId: company.id, driverId: drivers.d1.id, type: 'PASSPORT', number: 'P-D1', issueDate: days(-500), expiryDate: days(900), fileKey: 'demo/drivers/d1-passport.pdf', verified: true },
    { companyId: company.id, driverId: drivers.d1.id, type: 'DEFENSIVE_DRIVING', number: 'DD-D1-2026', issueDate: days(-120), expiryDate: days(245), verified: true },
    { companyId: company.id, driverId: drivers.d2.id, type: 'MEDICAL_CERTIFICATE', number: 'MED-D2-2026', issueDate: days(-100), expiryDate: days(70), verified: true },
    { companyId: company.id, driverId: drivers.d5.id, type: 'CROSS_BORDER_PERMIT', number: 'CBP-D5', issueDate: days(-60), expiryDate: days(28), verified: true },
    { companyId: company.id, driverId: drivers.d6.id, type: 'DANGEROUS_GOODS', number: 'DG-D6-DEMO', issueDate: days(-30), expiryDate: days(300), verified: false },
  ] });

  // V27 Compliance Gate audit examples. The full `checked` snapshot makes the
  // decision explainable later, including PASSED previews (not only blockers).
  await prisma.fleetComplianceGateEvent.createMany({ data: [
    { companyId: company.id, routeId: routes.lusaka.id, vehicleId: vehicles.v1.id, trailerId: trailers.t1.id, driverId: drivers.d1.id, operation: 'CROSS_BORDER', gate: 'PREVIEW', decision: 'BLOCKED', minimumValidityDays: 30, expectedArrival: days(4), blockers: [{ ownerType: 'VEHICLE', ownerId: vehicles.v1.id, kind: 'COMESA', label: 'COMESA Exp', reason: 'VALIDITY_BELOW_MINIMUM', daysLeft: 20 }], checked: [{ ownerType: 'VEHICLE', kind: 'COMESA', status: 'EXPIRING', daysLeft: 20 }, { ownerType: 'DRIVER', kind: 'PASSPORT', status: 'VALID', daysLeft: 900 }], note: 'Demo cross-border preview: truck COMESA is inside the 30-day dispatch hold.', checkedById: users.compliance.id, createdAt: hours(-8) },
    { companyId: company.id, routeId: routes.transit.id, vehicleId: vehicles.v3.id, trailerId: trailers.t1.id, driverId: drivers.d1.id, operation: 'TRANSIT', gate: 'PREVIEW', decision: 'BLOCKED', minimumValidityDays: 30, expectedArrival: days(2), blockers: [{ ownerType: 'TRAILER', ownerId: trailers.t1.id, kind: 'C28', label: 'C28 Exp', reason: 'VALIDITY_BELOW_MINIMUM', daysLeft: 18 }], checked: [{ ownerType: 'TRAILER', kind: 'C28', status: 'EXPIRING', daysLeft: 18 }, { ownerType: 'DRIVER', kind: 'PASSPORT', status: 'VALID', daysLeft: 900 }], note: 'Demo transit preview: trailer C28 is inside the dispatch renewal window.', checkedById: users.compliance.id, createdAt: hours(-6) },
    { companyId: company.id, routeId: routes.customs.id, vehicleId: vehicles.v3.id, trailerId: trailers.t2.id, driverId: drivers.d1.id, operation: 'CUSTOMS_CONTROL', gate: 'PREVIEW', decision: 'BLOCKED', minimumValidityDays: 30, expectedArrival: hours(4), blockers: [{ ownerType: 'TRAILER', ownerId: trailers.t2.id, kind: 'C40', label: 'C40 Exp', reason: 'EXPIRED', daysLeft: -5 }], checked: [{ ownerType: 'TRAILER', kind: 'C40', status: 'EXPIRED', daysLeft: -5 }], note: 'Demo customs-control preview: C40 expired.', checkedById: users.compliance.id, createdAt: hours(-4) },
    { companyId: company.id, routeId: routes.mwanza.id, vehicleId: vehicles.v3.id, trailerId: trailers.t3.id, driverId: drivers.d1.id, operation: 'LOCAL', gate: 'PREVIEW', decision: 'PASSED', minimumValidityDays: 30, expectedArrival: days(2), blockers: [], checked: [{ ownerType: 'VEHICLE', kind: 'INSURANCE', status: 'VALID', daysLeft: 180 }, { ownerType: 'TRAILER', kind: 'LATRA', status: 'VALID', daysLeft: 150 }, { ownerType: 'DRIVER', kind: 'DRIVING_LICENCE', status: 'VALID', daysLeft: 420 }], note: 'Demo local readiness preview passed all applicable trip-blocking requirements.', checkedById: users.compliance.id, createdAt: hours(-2) },
  ] });

  // Seed verification/rejection work immediately so the V27 Compliance Action
  // Desk is populated even before the background exception sweep runs.
  const verificationDocs = await prisma.complianceDocument.findMany({
    where: { companyId: company.id, isCurrent: true, verificationStatus: { in: ['PENDING', 'REJECTED'] } },
    orderBy: { updatedAt: 'asc' }, take: 20,
  });
  const d2LicenceCompliance = await prisma.complianceDocument.findFirst({ where: { companyId: company.id, ownerType: 'DRIVER', driverId: drivers.d2.id, typeCode: 'DRIVING_LICENCE', isCurrent: true } });
  const t2C40Compliance = await prisma.complianceDocument.findFirst({ where: { companyId: company.id, ownerType: 'TRAILER', trailerId: trailers.t2.id, typeCode: 'C40', isCurrent: true } });
  await prisma.operationalActionRequest.createMany({ data: verificationDocs.map((d, index) => ({
    id: `ops-demo-compliance-verify-${index + 1}`, companyId: company.id, reference: `OPS-V25-VER-${String(index + 1).padStart(3, '0')}`,
    dedupeKey: `${company.id}:COMPLIANCE_VERIFICATION:${d.id}`, sourceModule: 'COMPLIANCE', targetModule: 'COMPLIANCE', actionCode: 'COMPLIANCE_VERIFICATION',
    sourceType: 'ComplianceDocument', sourceId: d.id, vehicleId: d.vehicleId, trailerId: d.trailerId, driverId: d.driverId,
    title: `${d.verificationStatus === 'REJECTED' ? 'Replace rejected' : 'Verify'} ${String(d.typeCode || d.kind).replace(/_/g, ' ')} document`,
    description: d.verificationStatus === 'REJECTED' ? (d.verificationComment || 'Rejected evidence requires replacement.') : 'Review uploaded evidence and verify or reject with a reason.',
    priority: d.verificationStatus === 'REJECTED' ? 'HIGH' : 'MEDIUM', status: 'OPEN', requestedById: users.tm.id, assignedUserId: users.compliance.id,
    dueAt: days(d.verificationStatus === 'REJECTED' ? 1 : 2), actionLink: '/compliance/actions', autoGenerated: true,
    metadata: { seededFor: 'V27 Dynamic Compliance Verification Queue', typeCode: d.typeCode || d.kind, verificationStatus: d.verificationStatus },
  })), skipDuplicates: true });

  const issue1 = await prisma.vehicleIssue.create({ data: {
    companyId: company.id, vehicleId: vehicles.v6.id, reportedById: users.workshop.id,
    title: 'Brake air-pressure loss', description: 'Pressure drops after engine shutdown; vehicle blocked from dispatch.',
    severity: 'CRITICAL', status: 'CONVERTED_TO_JOB', photos: ['demo/issues/t987-brake-1.jpg'],
  } });
  const job1 = await prisma.workshopJob.create({ data: {
    companyId: company.id, vehicleId: vehicles.v6.id, issueId: issue1.id, jobNumber: 'WS-DEMO-001',
    description: 'Inspect and repair brake air system.', diagnosis: 'Leaking rear brake chamber and worn hose connector.',
    status: 'UNDER_REPAIR', assignedToId: users.workshop.id, labourCost: 180_000, partsCost: 420_000,
    totalCost: 600_000, downtimeHours: 18, approvalStatus: 'MANAGER_APPROVED', safetyCritical: true,
    testPassed: false, operationalImpact: 'GROUNDED', sheqReleaseRequired: true, createdById: users.workshop.id,
  } });

  // Historical released jobs give the Workshop dashboard a meaningful six-month
  // workload/cost trend immediately after demo seeding.
  for (let monthsBack = 1; monthsBack <= 5; monthsBack += 1) {
    const openedAt = new Date(now.getFullYear(), now.getMonth() - monthsBack, 6 + monthsBack, 8, 0, 0);
    const releaseAt = new Date(openedAt.getTime() + (10 + monthsBack * 3) * 3_600_000);
    const cost = 280000 + monthsBack * 95000;
    await prisma.workshopJob.create({ data: {
      companyId: company.id,
      vehicleId: [vehicles.v1.id, vehicles.v2.id, vehicles.v3.id, vehicles.v4.id, vehicles.v5.id][monthsBack - 1],
      jobNumber: `WS-DEMO-HIST-${monthsBack}`,
      description: `Historical preventive/corrective Workshop job ${monthsBack}`,
      diagnosis: monthsBack % 2 ? 'Routine wear items replaced and verified.' : 'Minor mechanical defect corrected during scheduled inspection.',
      status: 'RELEASED', assignedToId: users.workshop.id, labourCost: Math.round(cost * .3), partsCost: Math.round(cost * .7), totalCost: cost,
      downtimeHours: 10 + monthsBack * 3, approvalStatus: 'MANAGER_APPROVED', safetyCritical: monthsBack === 2,
      testPassed: true, operationalImpact: monthsBack === 2 ? 'RESTRICTED' : 'MONITOR', sheqReleaseRequired: false,
      completedById: users.workshop.id, releasedById: users.workshop.id, releasedAt: releaseAt,
      createdById: users.workshop.id, createdAt: openedAt,
    } });
  }
  await prisma.workshopPart.createMany({ data: [
    { companyId: company.id, jobId: job1.id, name: 'Rear brake chamber', quantity: 1, unitCost: 350_000, totalCost: 350_000 },
    { companyId: company.id, jobId: job1.id, name: 'Air hose connector set', quantity: 2, unitCost: 35_000, totalCost: 70_000 },
  ] });
  await prisma.operationalHold.create({ data: {
    companyId: company.id, vehicleId: vehicles.v6.id, sourceModule: 'WORKSHOP', sourceId: job1.id,
    holdType: 'WORKSHOP_GROUNDED', severity: 'CRITICAL', reason: 'Brake air-pressure loss — Workshop repair and SHEQ release required before dispatch.',
    blocksTrip: true, status: 'ACTIVE', openedById: users.workshop.id, metadata: { jobNumber: job1.jobNumber, operationalImpact: 'GROUNDED' },
  } });
  await prisma.vehicleIssue.create({ data: {
    companyId: company.id, vehicleId: vehicles.v2.id, tripId: tripsMap.tr2.id, reportedById: users.d2.id,
    title: 'Rear-left tyre pressure warning', description: 'Pressure dropped during delayed trip; mobile inspection requested.',
    severity: 'MEDIUM', status: 'REVIEWED', photos: ['demo/issues/t456-tyre.jpg'],
  } });


  // Fleet V7 Workshop catalogue: drivers may request only these Workshop-published
  // items. Fulfilled rows are also the authoritative assignment record shown on
  // the driver dashboard and driver information screen.
  const workshopStock = {};
  for (const spec of [
    { key: 'brake', sku: 'SSNDEMO-BRAKE-CHAMBER', name: 'Rear brake chamber', category: 'SPARE_PART', unit: 'pcs', quantity: 6, reorderLevel: 2, unitCost: 350000, location: 'Workshop Store A-01' },
    { key: 'oil', sku: 'SSNDEMO-ENGINE-OIL-20L', name: 'Heavy-duty engine oil 20L', category: 'WORKSHOP_CONSUMABLE', unit: 'drum', quantity: 12, reorderLevel: 4, unitCost: 180000, location: 'Lubricants Bay' },
    { key: 'triangle', sku: 'SSNDEMO-WARNING-TRIANGLE', name: 'Emergency warning triangle', category: 'SAFETY_ITEM', unit: 'pcs', quantity: 14, reorderLevel: 5, unitCost: 35000, location: 'Safety Store' },
    { key: 'toolkit', sku: 'SSNDEMO-DRIVER-TOOLKIT', name: 'Driver roadside toolkit', category: 'WORKSHOP_ASSET', unit: 'set', quantity: 4, reorderLevel: 1, unitCost: 420000, location: 'Tool Cage' },
    { key: 'tyre', sku: 'SSNDEMO-315-80R22-5', name: 'Truck tyre 315/80R22.5', category: 'TYRE', unit: 'pcs', quantity: 8, reorderLevel: 3, unitCost: 980000, location: 'Tyre Store' },
  ]) {
    const { key, ...itemData } = spec;
    workshopStock[key] = await prisma.inventoryItem.create({ data: { companyId: company.id, allCompanies: false, ...itemData } });
  }
  const issuedToolkit = await prisma.workshopStockRequest.create({ data: {
    companyId: company.id, itemId: workshopStock.toolkit.id, driverId: drivers.d1.id, employeeId: employees.d1.id,
    vehicleId: vehicles.v1.id, tripId: tripsMap.tr1.id, quantityRequested: 1, quantityApproved: 1, quantityIssued: 1,
    status: 'FULFILLED', reason: 'Roadside emergency toolkit required for the Lusaka trip.', workshopNote: 'Issued complete; return on reassignment or employment exit.',
    returnRequired: true, requestedById: users.d1.id, reviewedById: users.workshop.id, fulfilledById: users.workshop.id,
    requestedAt: days(-4), reviewedAt: days(-4), fulfilledAt: days(-3),
  } });
  await prisma.inventoryItem.update({ where: { id: workshopStock.toolkit.id }, data: { quantity: { decrement: 1 } } });
  await prisma.stockMovement.create({ data: { itemId: workshopStock.toolkit.id, type: 'OUT', quantity: 1, reason: 'Issued to driver Joseph Mhando', reference: issuedToolkit.id, performedBy: users.workshop.id } });
  await prisma.workshopStockRequest.create({ data: {
    companyId: company.id, itemId: workshopStock.triangle.id, driverId: drivers.d1.id, employeeId: employees.d1.id,
    vehicleId: vehicles.v1.id, tripId: tripsMap.tr1.id, quantityRequested: 1, status: 'PENDING',
    reason: 'Replacement warning triangle requested after the previous unit was damaged.', returnRequired: false, requestedById: users.d1.id, requestedAt: hours(-5),
  } });
  await prisma.workshopStockRequest.create({ data: {
    companyId: company.id, itemId: workshopStock.tyre.id, driverId: drivers.d2.id, employeeId: employees.d2.id,
    vehicleId: vehicles.v2.id, tripId: tripsMap.tr2.id, quantityRequested: 1, quantityApproved: 1, status: 'APPROVED',
    reason: 'Rear-left tyre pressure continues to drop during the active trip.', workshopNote: 'Approved; mobile Workshop team to issue after physical inspection.',
    returnRequired: false, requestedById: users.d2.id, reviewedById: users.workshop.id, requestedAt: hours(-3), reviewedAt: hours(-2),
  } });

  // Driver restriction demo: assignment screens show the reason and progress,
  // while HR/TM/OM can add progress or reinstate the driver.
  await prisma.driverProfile.update({ where: { id: drivers.d5.id }, data: { opStatus: 'SUSPENDED', updatedById: users.tm.id } });
  await prisma.driverStatusHistory.createMany({ data: [
    { companyId: company.id, driverId: drivers.d5.id, previousStatus: 'ASSIGNED', newStatus: 'SUSPENDED', actionType: 'STATUS_CHANGE', reason: 'Pending review of repeated unauthorised route deviations.', effectiveFrom: days(-3), createdById: users.tm.id, createdAt: days(-3) },
    { companyId: company.id, driverId: drivers.d5.id, previousStatus: 'SUSPENDED', newStatus: 'SUSPENDED', actionType: 'PROGRESS_UPDATE', reason: 'Pending review of repeated unauthorised route deviations.', progressNote: 'Driver statement received; GPS and TC records are being reviewed.', effectiveFrom: days(-1), createdById: users.operations.id, createdAt: days(-1) },
  ] });

  await prisma.serviceSchedule.createMany({ data: [
    { companyId: company.id, vehicleId: vehicles.v1.id, intervalKm: 15_000, intervalDays: 90, lastServiceKm: 176_200, lastServiceDate: days(-40), createdById: users.workshop.id },
    { companyId: company.id, vehicleId: vehicles.v6.id, intervalKm: 12_000, intervalDays: 75, lastServiceKm: 378_100, lastServiceDate: days(-82), createdById: users.workshop.id },
  ] });

  await prisma.maintenancePlan.createMany({ data: [
    { companyId: company.id, vehicleId: vehicles.v1.id, taskName: 'Engine oil and filter', taskType: 'OIL', intervalKm: 15_000, intervalDays: 90, lastServiceKm: 176_200, lastServiceDate: days(-40), leadKm: 1_500, leadDays: 10, notes: 'Cross-border preventive service', createdById: users.workshop.id },
    { companyId: company.id, vehicleId: vehicles.v2.id, taskName: 'Tyre rotation and pressure inspection', taskType: 'TYRES', intervalKm: 10_000, intervalDays: 60, lastServiceKm: 218_000, lastServiceDate: days(-55), leadKm: 1_000, leadDays: 7, createdById: users.workshop.id },
    { companyId: company.id, vehicleId: vehicles.v6.id, taskName: 'Brake system inspection', taskType: 'BRAKES', intervalKm: 12_000, intervalDays: 75, lastServiceKm: 378_100, lastServiceDate: days(-82), leadKm: 1_500, leadDays: 10, notes: 'Overdue and safety critical', createdById: users.workshop.id },
  ] });

  const annualLeave = await prisma.leaveType.upsert({
    where: { companyId_code: { companyId: company.id, code: 'ANNUAL' } },
    update: { name: 'Annual Leave', isActive: true },
    create: { companyId: company.id, code: 'ANNUAL', name: 'Annual Leave', description: 'Demo annual leave', createdById: users.super.id },
  });
  const tcLeave = await prisma.leaveRequest.create({ data: {
    number: 'SSNDEMO-TC-LEAVE-001', companyId: company.id, employeeId: employees.tc2.id,
    leaveTypeId: annualLeave.id, startDate: days(-1), endDate: days(5), totalDays: 6,
    reason: 'Approved family leave', handoverNotes: 'Temporary truck responsibility is delegated in Fleet.',
    actingEmployeeId: employees.tc3.id, status: 'APPROVED', submittedAt: days(-8), decidedAt: days(-3),
    createdById: users.tc2.id, updatedById: users.operations.id,
  } });

  const activeLeaveHandover = await prisma.fleetCoordinatorHandover.create({ data: {
    companyId: company.id, sourceCoordinatorId: employees.tc2.id, reasonType: 'LEAVE',
    reason: 'Approved leave cover — test restoration after the end date', leaveRequestId: tcLeave.id,
    startDate: days(-1), endDate: days(5), status: 'ACTIVE', managerInitiated: true,
    createdById: users.operations.id,
    invites: { create: [{
      recipientCoordinatorId: employees.tc3.id, status: 'ACCEPTED', message: 'Please cover truck T321JKL during approved leave.',
      responseNote: 'Accepted and operational briefing completed.', respondedAt: days(-2),
      vehicles: { create: [{ vehicleId: vehicles.v4.id, originalCoordinatorId: employees.tc2.id, temporaryCoordinatorId: employees.tc3.id, status: 'TEMPORARILY_ASSIGNED', assignedAt: days(-1) }] },
    }] },
  } });
  // V14+ handover architecture: accepting temporary cover NEVER rewrites the
  // permanent Vehicle/DriverProfile coordinator. Patience remains the permanent
  // TC for T321JKL while Grace receives temporary operational responsibility.

  // A second active handover into Grace demonstrates the V19 grouped My Fleet
  // view: one receiving TC can cover trucks from more than one original TC.
  await prisma.fleetCoordinatorHandover.create({ data: {
    companyId: company.id, sourceCoordinatorId: employees.tc1.id, reasonType: 'EMERGENCY',
    reason: 'Emergency cover — second source TC for grouped handover demonstration',
    startDate: days(-1), endDate: days(3), status: 'ACTIVE', managerInitiated: true, createdById: users.operations.id,
    invites: { create: [{
      recipientCoordinatorId: employees.tc3.id, status: 'ACCEPTED', message: 'Please cover T654MNO during the emergency window.',
      responseNote: 'Accepted for temporary operational cover.', respondedAt: days(-1),
      vehicles: { create: [{ vehicleId: vehicles.v5.id, originalCoordinatorId: employees.tc1.id, temporaryCoordinatorId: employees.tc3.id, status: 'TEMPORARILY_ASSIGNED', assignedAt: days(-1) }] },
    }] },
  } });

  await prisma.fleetCoordinatorHandover.create({ data: {
    companyId: company.id, sourceCoordinatorId: employees.tc1.id, reasonType: 'EMERGENCY',
    reason: 'Future emergency cover simulation — invitation awaiting response', startDate: days(4), endDate: days(7),
    status: 'INVITED', managerInitiated: false, createdById: users.tc1.id,
    invites: { create: [
      { recipientCoordinatorId: employees.tc2.id, message: 'Please cover T123ABC.', vehicles: { create: [{ vehicleId: vehicles.v1.id, originalCoordinatorId: employees.tc1.id, temporaryCoordinatorId: employees.tc2.id }] } },
    ] },
  } });
  void activeLeaveHandover;

  await prisma.roadPatrolInspection.createMany({ data: [
    { companyId: company.id, qrToken: qr.v1.token, vehicleId: vehicles.v1.id, trailerId: trailers.t1.id, driverId: drivers.d1.id, officerId: users.patrol.id, officerName: 'Road Patrol', checkpoint: 'Chalinze', gpsLat: -6.6378, gpsLng: 38.3535, outcome: 'CLEAR', roadworthy: true, tyreCondition: 'Good', canvasCondition: 'Good', trailerCondition: 'Good', documentsVerified: true, observations: 'All documents and safety equipment verified.', createdAt: hours(-20) },
    { companyId: company.id, qrToken: qr.v2.token, vehicleId: vehicles.v2.id, trailerId: trailers.t2.id, driverId: drivers.d2.id, officerId: users.patrol.id, officerName: 'Road Patrol', checkpoint: 'Singida', gpsLat: -4.8190, gpsLng: 34.7430, outcome: 'OBSERVATION', roadworthy: true, tyreCondition: 'Rear-left pressure low', trailerCondition: 'Good', documentsVerified: true, observations: 'Driver instructed to check tyre pressure before continuing.', recommendation: 'CONTINUE_WITH_ATTENTION', mechanicalConcern: true, followUpRequired: true, followUpDueAt: hours(24), followUpStatus: 'OPEN', inspectionDetails: { driver: { identity: 'PASS', seatBelt: 'PASS' }, truck: { tyres: 'WARNING', lights: 'PASS' }, safety: { extinguisher: 'PASS' } }, createdAt: hours(-1.2) },
  ] });
  // V24 Road Patrol Command demo: patrol corridor assignment plus a live roadside
  // assistance case so the officer's dashboard is useful immediately after reseed.
  await prisma.roadPatrolAssignment.create({ data: {
    companyId: company.id, officerId: users.patrol.id, title: 'Dar es Salaam → Tunduma / Lusaka corridor', coverageType: 'ROUTE', routeId: routes.lusaka.id,
    corridorStart: 'Dar es Salaam', corridorEnd: 'Tunduma / Zambia corridor', shiftStart: '06:00', shiftEnd: '18:00', isActive: true, notes: 'Primary demo patrol corridor for cross-border Fleet assistance.', createdById: users.tm.id,
  } });
  await prisma.roadPatrolAssistanceCase.create({ data: {
    reference: 'RPA-DEMO-001', companyId: company.id, vehicleId: vehicles.v2.id, trailerId: trailers.t2.id, driverId: drivers.d2.id, tripId: tripsMap.tr2.id, requestedById: users.d2.id,
    source: 'DRIVER', assistanceType: 'TYRE', severity: 'MODERATE', status: 'REQUESTED', description: 'Rear-left tyre pressure is dropping again. Driver has stopped at a safe roadside point and requested Road Patrol follow-up.',
    locationText: 'Near Singida', gpsLat: -4.8190, gpsLng: 34.7430, driverCanContinue: false, createdAt: hours(-0.4),
  } });

  await prisma.emergencyReport.createMany({ data: [
    { reference: 'EMG-DEMO-001', companyId: company.id, qrToken: qr.v2.token, vehicleId: vehicles.v2.id, category: 'BREAKDOWN', description: 'Truck stopped safely near Singida for tyre-pressure assistance.', reporterName: 'Demo Road User', reporterPhone: '+255 700 000 001', gpsLat: -4.8190, gpsLng: 34.7430, photoKeys: ['demo/emergency/emg-001.jpg'], status: 'ACKNOWLEDGED', handledById: users.sheq.id, handledAt: hours(-0.8), createdAt: hours(-1.3) },
    { reference: 'EMG-DEMO-002', companyId: company.id, qrToken: qr.v6.token, vehicleId: vehicles.v6.id, category: 'UNSAFE_CONDITION', description: 'Workshop inspection confirmed brake air-pressure loss; truck is immobilised.', reporterName: 'Workshop Manager', reporterPhone: '+255 754 100 006', gpsLat: -6.8338, gpsLng: 39.2074, status: 'IN_REVIEW', handledById: users.sheq.id, handledAt: hours(-4), createdAt: hours(-5) },
    { reference: 'EMG-DEMO-003', companyId: company.id, qrToken: qr.v1.token, vehicleId: vehicles.v1.id, category: 'CARGO_PROBLEM', description: 'Driver called ahead requesting Road Patrol verification after noticing a loose cargo restraint before the next checkpoint.', reporterName: 'Joseph Mhando', reporterPhone: '+255 713 200 001', gpsLat: -7.7710, gpsLng: 35.6920, status: 'NEW', createdAt: hours(-0.2) },
  ] });

  const geofence = await prisma.geofence.create({ data: {
    companyId: company.id, name: 'Tabata Fleet Yard', type: 'CIRCLE', centerLat: -6.8338, centerLng: 39.2074,
    radiusM: 600, alertOnEnter: true, alertOnExit: true, createdById: users.tm.id,
  } });
  await prisma.geofenceEvent.createMany({ data: [
    { companyId: company.id, geofenceId: geofence.id, vehicleId: vehicles.v2.id, tripId: tripsMap.tr2.id, driverId: drivers.d2.id, type: 'EXIT', gpsLat: -6.8330, gpsLng: 39.2140, occurredAt: hours(-18) },
    { companyId: company.id, geofenceId: geofence.id, vehicleId: vehicles.v6.id, type: 'ENTER', gpsLat: -6.8338, gpsLng: 39.2074, occurredAt: hours(-6) },
  ] });

  const thread = await prisma.messageThread.create({ data: {
    companyId: company.id, scope: 'TRIP', subject: 'DEMO-TRIP-002 — delay coordination', tripId: tripsMap.tr2.id,
    participants: [users.d2.id, users.tc1.id, users.tm.id, users.workshop.id], createdById: users.tc1.id,
    lastMessageAt: hours(-0.7),
  } });
  await prisma.message.createMany({ data: [
    { companyId: company.id, threadId: thread.id, senderId: users.d2.id, body: 'Rear-left tyre pressure is low. I have stopped at a safe location.', createdAt: hours(-1.3) },
    { companyId: company.id, threadId: thread.id, senderId: users.tc1.id, body: 'Location received. Mobile service is on the way; do not continue until cleared.', createdAt: hours(-1.1) },
    { companyId: company.id, threadId: thread.id, senderId: users.workshop.id, body: 'Technician has checked the tyre. Pressure restored; monitor for 30 minutes.', createdAt: hours(-0.7) },
  ] });

  await prisma.notification.deleteMany({ where: { userId: users.tc1.id, type: 'FLEET', title: 'Critical Fleet alert — T987PQR grounded' } }).catch(() => {});
  await prisma.notification.create({ data: {
    userId: users.tc1.id, type: 'FLEET', title: 'Critical Fleet alert — T987PQR grounded',
    message: 'Workshop has grounded T987PQR for a safety-critical brake repair. Acknowledge this operational alert.',
    link: `/fleet/vehicles/${vehicles.v6.id}/360`, severity: 'CRITICAL', requiresAcknowledgement: true,
  } });

  // V23 exception-first demo: seed a few linked action wrappers so My Desk is
  // useful immediately after a development reseed. The source Trip/Workshop/
  // Fleet records remain authoritative; these rows only coordinate who acts.
  await prisma.operationalActionRequest.createMany({ data: [
    { id: 'ops-demo-fleet-delay', companyId: company.id, reference: 'OPS-DEMO-001', dedupeKey: `${company.id}:TRIP_DELAY:${tripsMap.tr2.id}`, sourceModule: 'FLEET', targetModule: 'FLEET', actionCode: 'TRIP_DELAY', sourceType: 'Trip', sourceId: tripsMap.tr2.id, vehicleId: vehicles.v2.id, driverId: drivers.d2.id, tripId: tripsMap.tr2.id, title: 'Review delayed trip DEMO-TRIP-002', description: 'Road closure plus tyre-pressure inspection. Contact the driver and update the expected arrival.', priority: 'HIGH', status: 'OPEN', requestedById: users.operations.id, assignedUserId: users.tc1.id, dueAt: hours(3), actionLink: `/fleet/trips/${tripsMap.tr2.id}/updates`, autoGenerated: true, metadata: { seededFor: 'V23 Exception-First My Desk' } },
    { id: 'ops-demo-workshop-release', companyId: company.id, reference: 'OPS-DEMO-002', dedupeKey: `${company.id}:WORKSHOP_REVIEW:${job1.id}`, sourceModule: 'WORKSHOP', targetModule: 'WORKSHOP', actionCode: 'WORKSHOP_REVIEW', sourceType: 'WorkshopJob', sourceId: job1.id, vehicleId: vehicles.v6.id, title: `Safety-critical Workshop review · ${job1.jobNumber}`, description: 'Brake repair is safety-critical. Review diagnosis, test evidence and release requirements before Fleet can use the truck.', priority: 'CRITICAL', status: 'OPEN', requestedById: users.operations.id, assignedUserId: users.workshop.id, dueAt: hours(2), actionLink: '/workshop/issues', verificationRequired: true, autoGenerated: true, metadata: { seededFor: 'V23 Exception-First My Desk' } },
    { id: 'ops-demo-compliance', companyId: company.id, reference: 'OPS-DEMO-003', dedupeKey: `${company.id}:COMPLIANCE_DEMO:${vehicles.v4.id}`, sourceModule: 'FLEET', targetModule: 'COMPLIANCE', actionCode: 'COMPLIANCE_RENEWAL', sourceType: 'Vehicle', sourceId: vehicles.v4.id, vehicleId: vehicles.v4.id, title: 'Renew expiring Fleet compliance · T321JKL', description: 'Review the upcoming document expiry and update the verified Compliance record.', priority: 'HIGH', status: 'OPEN', requestedById: users.tm.id, assignedUserId: users.compliance.id, dueAt: days(5), actionLink: '/compliance/actions', autoGenerated: true, metadata: { seededFor: 'V23 Exception-First My Desk' } },
    { id: 'ops-demo-compliance-driver', companyId: company.id, reference: 'OPS-DEMO-004', dedupeKey: `${company.id}:COMPLIANCE_RENEWAL:${d2LicenceCompliance.id}`, sourceModule: 'COMPLIANCE', targetModule: 'COMPLIANCE', actionCode: 'COMPLIANCE_RENEWAL', sourceType: 'ComplianceDocument', sourceId: d2LicenceCompliance.id, driverId: drivers.d2.id, vehicleId: vehicles.v2.id, title: 'Renew driver licence · Demo Driver 2', description: 'Driving licence has 20 days remaining and is inside the 30-day trip-dispatch renewal window.', priority: 'CRITICAL', status: 'ACKNOWLEDGED', requestedById: users.tm.id, assignedUserId: users.compliance.id, dueAt: days(3), acknowledgedAt: hours(-3), acknowledgedById: users.compliance.id, actionLink: '/compliance/actions', autoGenerated: true, metadata: { seededFor: 'V27 Compliance Action Desk', ownerType: 'DRIVER', typeCode: 'DRIVING_LICENCE' } },
    { id: 'ops-demo-compliance-trailer', companyId: company.id, reference: 'OPS-DEMO-005', dedupeKey: `${company.id}:COMPLIANCE_RENEWAL:${t2C40Compliance.id}`, sourceModule: 'COMPLIANCE', targetModule: 'COMPLIANCE', actionCode: 'COMPLIANCE_RENEWAL', sourceType: 'ComplianceDocument', sourceId: t2C40Compliance.id, trailerId: trailers.t2.id, title: 'Replace expired C40 · TRL202BB', description: 'C40 expired five days ago; customs-control movements remain blocked until a current verified record is supplied.', priority: 'CRITICAL', status: 'IN_PROGRESS', requestedById: users.operations.id, assignedUserId: users.compliance.id, dueAt: days(1), acknowledgedAt: hours(-8), acknowledgedById: users.compliance.id, actionLink: '/compliance/actions', autoGenerated: true, metadata: { seededFor: 'V27 Compliance Action Desk', ownerType: 'TRAILER', typeCode: 'C40' } }
  ], skipDuplicates: true });
  await prisma.operationalComment.createMany({ data: [
    { id: 'ops-comment-demo-trip', companyId: company.id, entityType: 'TRIP', entityId: tripsMap.tr2.id, actionRequestId: 'ops-demo-fleet-delay', userId: users.tc1.id, body: 'Driver contacted. Monitoring the tyre-pressure check and revised ETA before releasing the delay exception.' },
    { id: 'ops-comment-demo-workshop', companyId: company.id, entityType: 'WORKSHOP_JOB', entityId: job1.id, actionRequestId: 'ops-demo-workshop-release', userId: users.workshop.id, body: 'Safety-critical brake repair remains under Workshop control pending final test and independent release.' }
  ], skipDuplicates: true });

  console.log('\n✅ IOMS V30 demo seed complete — Finance, HR, Workshop dashboards, payroll governance, Compliance, Road Patrol and connected operations.');
  console.log('✅ V30 connected operations demo seeded — company-wise finance history, payroll approval stages, driver HR metrics, Workshop trends and dynamic Compliance are ready immediately.');
  console.log(`Company: ${company.name}`);
  console.log(`Password for every account: ${PASSWORD}`);
  console.log('\nMain test accounts:');
  console.log('  superadmin@ioms.local          Super Admin');
  console.log('  operations@ioms.local          Operations Manager');
  console.log('  transport.manager@ioms.local   Transport Manager');
  console.log('  coordinator.one@ioms.local     Transport Coordinator');
  console.log('  coordinator.two@ioms.local     Transport Coordinator');
  console.log('  coordinator.three@ioms.local   Transport Coordinator / leave cover');
  console.log('  fuel.officer@ioms.local        Fuel Officer');
  console.log('  workshop.manager@ioms.local    Workshop Manager');
  console.log('  sheq.manager@ioms.local        SHEQ Manager');
  console.log('  compliance.manager@ioms.local Compliance Manager');
  console.log('  compliance.officer@ioms.local Fleet Compliance Officer');
  console.log('  roadpatrol@ioms.local          Road Patrol');
  console.log('  management@ioms.local          GCEO — group My Dashboard');
  console.log('  gcfo.executive@ioms.local      GCFO — group My Dashboard');
  console.log('  gm.executive@ioms.local        General Manager — focused My Dashboard');
  console.log('  finance.manager@ioms.local     Finance Manager — finance-only group dashboard');
  console.log('  finance.assistant@ioms.local   Finance Assistant — finance preparation dashboard');
  console.log('  T123ABC                        Driver (username = truck registration)');
  console.log('\nQR test URLs:');
  console.log('  Public:  http://localhost:5173/fleet/qr/fleet-demo-t123abc-v7');
  console.log('  Scanner: http://localhost:5173/fleet/qr-scanner');
  console.log('  Secure:  http://localhost:5173/fleet/qr-details/fleet-demo-t123abc-v7');
}

main()
  .catch((error) => {
    console.error('\n❌ Fleet demo seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
