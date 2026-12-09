import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { syncEmployeeDriverStatus } from '../services/hr/employeeDriverStatus.service.js';
import multer from 'multer';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { roleHasPermission } from '../config/permissions.js';
import { employeeScopeWhere, canAccessEmployee, hrCompanyScopeWhere } from '../utils/hrScope.js';
import { canAccessCompany, resolveWriteCompanyId } from '../utils/companyScope.js';
import { nextEmployeeNo } from '../services/hr.service.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../utils/exporter.js';
import { loadBrand, fetchLogo } from '../utils/companyBrand.js';
import { provisionEmployeeUser } from '../services/hr/userProvisioning.service.js';
import { parseSheetRows, buildTemplateWorkbook } from '../services/hr/bulkImport.service.js';
import { ensureDriverProfile } from '../services/fleet/driverIdentity.service.js';
import { fleetSummaries, fleetSummary } from '../services/hr/employeeFleet.service.js';

const DATE_FIELDS = [
  'dateOfBirth', 'employmentStartDate', 'contractStartDate', 'contractEndDate',
  'probationEndDate', 'confirmationDate', 'terminationDate',
];
const STATUTORY_FIELDS = ['nationalId', 'passportNumber', 'tin', 'socialSecurityNumber', 'healthInsuranceNumber'];

const listInclude = {
  department: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
  position: { select: { id: true, title: true } },
  company: { select: { id: true, name: true } },
};

const detailInclude = {
  ...listInclude,
  site: { select: { id: true, name: true } },
  costCentre: { select: { id: true, name: true } },
  jobGrade: { select: { id: true, name: true } },
  employmentType: { select: { id: true, name: true } },
  workLocation: { select: { id: true, name: true } },
  manager: { select: { id: true, firstName: true, lastName: true, employeeNo: true } },
  user: { select: { id: true, email: true, username: true, role: true, mustChangePassword: true, isActive: true } },
  emergencyContacts: true,
  addresses: true,
  personalInformation: true,
};

const toData = (body) => {
  const data = { ...body };
  for (const f of DATE_FIELDS) if (data[f]) data[f] = new Date(data[f]);
  return data;
};

// Hide statutory IDs from viewers who aren't HR staff and aren't the employee themselves.
const redactEmployee = (emp, user) => {
  if (!emp) return emp;
  const isStaff = ROLE_RANK[user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  const isSelf = emp.userId && emp.userId === user.id;
  if (isStaff || isSelf) return emp;
  const clone = { ...emp };
  for (const f of STATUTORY_FIELDS) if (f in clone) clone[f] = null;
  clone._redacted = true;
  return clone;
};

// GET /api/hr/employees
export const listEmployees = asyncHandler(async (req, res) => {
  const { search, status, departmentId, branchId, staffType, page = 1, limit = 25 } = req.query;
  const scope = await employeeScopeWhere(req.user, req.actingCompanyId);

  const filters = {
    ...(status && { status }),
    ...(departmentId && { departmentId }),
    ...(branchId && { branchId }),
    ...(staffType && { staffType }),
    deletedAt: null,
  };
  const and = [scope, filters];
  if (search) {
    and.push({
      OR: ['firstName', 'lastName', 'middleName', 'preferredName', 'employeeNo', 'companyEmail', 'personalEmail']
        .map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })),
    });
  }
  const where = { AND: and };
  const skip = (Number(page) - 1) * Number(limit);

  const [items, total] = await Promise.all([
    prisma.employee.findMany({ where, include: listInclude, skip, take: Number(limit), orderBy: { createdAt: 'desc' } }),
    prisma.employee.count({ where }),
  ]);
  // Drivers carry their Fleet picture (code, truck, trailer, licence) — read-only.
  const fleet = await fleetSummaries(items.map((e) => e.id));
  const data = items.map((e) => ({ ...redactEmployee(e, req.user), fleet: fleet.get(e.id) || null }));
  res.json({ success: true, data, meta: { total, page: Number(page), limit: Number(limit) } });
});

// GET /api/hr/employees/:id
export const getEmployee = asyncHandler(async (req, res) => {
  const employee = await prisma.employee.findFirst({
    where: { id: req.params.id, deletedAt: null },
    include: detailInclude,
  });
  if (!employee) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, employee))) throw ApiError.notFound('Employee not found');
  const fleet = await fleetSummary(employee.id);
  res.json({ success: true, data: { ...redactEmployee(employee, req.user), fleet } });
});

// POST /api/hr/employees
export const createEmployee = asyncHandler(async (req, res) => {
  const body = toData(req.body);
  // Driver setup and login provisioning are orchestration inputs, not Employee columns.
  const driverSetup = body.driverSetup || {};
  const provision = body.provisionUser;
  delete body.driverSetup;
  delete body.provisionUser;

  // Resolve + validate the target company. A stale acting-company (from a
  // reseeded DB) is ignored gracefully instead of crashing with a raw FK error.
  body.companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: body.companyId,
    actingCompanyId: req.actingCompanyId,
  });
  body.employeeNo = body.employeeNo || (await nextEmployeeNo());
  body.createdById = req.user.id;
  body.updatedById = req.user.id;

  try {
    const employee = await prisma.employee.create({ data: body, include: listInclude });
    await prisma.employmentHistory.create({
      data: { employeeId: employee.id, event: 'CREATED', title: 'Employee record created', createdById: req.user.id },
    });
    await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Employee', entityId: employee.id });

    let driverProfile = null;
    let account = null;
    if (employee.staffType === 'DRIVER') {
      driverProfile = await ensureDriverProfile(employee, driverSetup, req.user);
      // Drivers receive a login by default. HR can explicitly disable it with enabled:false.
      const shouldProvision = !(provision && typeof provision === 'object' && provision.enabled === false);
      if (shouldProvision) {
        const opts = typeof provision === 'object' ? provision : {};
        account = await provisionEmployeeUser(employee, {
          ...opts,
          role: 'DRIVER',
          username: opts.username || driverSetup.username,
          assignedVehicleId: driverSetup.assignedVehicleId,
        }, req.user);
      }
    } else if (provision && (provision === true || provision.enabled)) {
      const opts = typeof provision === 'object' ? provision : {};
      account = await provisionEmployeeUser(employee, opts, req.user);
    }
    res.status(201).json({ success: true, data: employee, driverProfile, account });
  } catch (e) {
    if (e.code === 'P2002') throw ApiError.conflict('An employee with that number already exists');
    throw e;
  }
});

// POST /api/hr/employees/:id/provision-user — turn an existing employee into a
// login user. Body: { role, email?, jobTitle?, password? }.
export const provisionUser = asyncHandler(async (req, res) => {
  const employee = await prisma.employee.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!employee) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, employee))) throw ApiError.notFound('Employee not found');
  const account = await provisionEmployeeUser(employee, req.body || {}, req.user);
  res.status(201).json({ success: true, data: account, message: 'Login account created' });
});

// PATCH /api/hr/employees/:id
export const updateEmployee = asyncHandler(async (req, res) => {
  const existing = await prisma.employee.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!existing) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, existing))) throw ApiError.notFound('Employee not found');

  const body = toData(req.body);
  const driverSetup = body.driverSetup || {};
  const provision = body.provisionUser;
  delete body.driverSetup;
  delete body.provisionUser;
  delete body.statusReason; // why HR changed the status: goes to the Fleet status row, not the employee
  if (body.companyId && body.companyId !== existing.companyId && !(await canAccessCompany(req.user, body.companyId))) {
    throw ApiError.forbidden('You cannot move an employee to that company');
  }
  body.updatedById = req.user.id;
  delete body.employeeNo; // immutable once assigned

  const employee = await prisma.employee.update({ where: { id: existing.id }, data: body, include: listInclude });
  if (body.status && body.status !== existing.status) {
    await prisma.employmentHistory.create({
      data: { employeeId: employee.id, event: 'STATUS_CHANGE', title: `Status → ${body.status}`, createdById: req.user.id },
    });
  }
  // HR status → Fleet driver status (suspended / off-boarded / reinstated), so
  // Fleet, Compliance, SHEQ and dispatch all see it. Never fails the HR change.
  let fleetStatus = null;
  if (body.status && body.status !== existing.status) {
    fleetStatus = await syncEmployeeDriverStatus(employee.id, { reason: req.body.statusReason ? String(req.body.statusReason) : null, userId: req.user.id }).catch((e) => {
      logger.error({ err: e.message, employeeId: employee.id }, 'HR → Fleet driver status sync failed (the hourly sweep will retry)');
      return null;
    });
  }
  let driverProfile = null;
  let account = null;
  if (employee.staffType === 'DRIVER') {
    driverProfile = await ensureDriverProfile(employee, driverSetup, req.user);
    const linked = await prisma.employee.findUnique({ where: { id: employee.id }, select: { userId: true } });
    if (!linked?.userId && !(provision && typeof provision === 'object' && provision.enabled === false)) {
      const opts = typeof provision === 'object' ? provision : {};
      account = await provisionEmployeeUser(employee, {
        ...opts, role: 'DRIVER', username: opts.username || driverSetup.username,
        assignedVehicleId: driverSetup.assignedVehicleId,
      }, req.user);
    }
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Employee', entityId: employee.id });
  res.json({ success: true, data: employee, driverProfile, account, fleetStatus });
});

// DELETE /api/hr/employees/:id  — soft delete (archive)
export const deleteEmployee = asyncHandler(async (req, res) => {
  const existing = await prisma.employee.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!existing) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, existing))) throw ApiError.notFound('Employee not found');

  await prisma.employee.update({ where: { id: existing.id }, data: { deletedAt: new Date(), isActive: false } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'Employee', entityId: existing.id });
  res.json({ success: true, message: 'Employee archived' });
});

// GET /api/hr/employees/lookups/fleet-setup — trucks and operational staff HR can use when creating a driver.
export const fleetSetupLookups = asyncHandler(async (req, res) => {
  const scope = await hrCompanyScopeWhere(req.user, req.actingCompanyId);
  const companyIds = scope.companyId?.in || (typeof scope.companyId === 'string' ? [scope.companyId] : null);
  const companyWhere = companyIds ? { companyId: { in: companyIds } } : {};
  const [vehicles, coordinators] = await Promise.all([
    prisma.vehicle.findMany({ where: { ...companyWhere, deletedAt: null, isActive: true, status: { notIn: ['RETIRED', 'OUT_OF_SERVICE'] } }, select: { id: true, companyId: true, registrationNumber: true, assignedDriverId: true, status: true }, orderBy: { registrationNumber: 'asc' }, take: 1000 }),
    prisma.employee.findMany({ where: { ...companyWhere, deletedAt: null, isActive: true, user: { role: { in: ['TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] }, isActive: true } }, select: { id: true, companyId: true, employeeNo: true, firstName: true, lastName: true, user: { select: { role: true, username: true } } }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 500 }),
  ]);
  res.json({ success: true, data: { vehicles, coordinators } });
});

// GET /api/hr/employees/lookups/managers — potential reporting managers within scope
export const listManagers = asyncHandler(async (req, res) => {
  const scope = await hrCompanyScopeWhere(req.user, req.actingCompanyId);
  const items = await prisma.employee.findMany({
    where: { AND: [scope, { deletedAt: null, isActive: true }] },
    select: { id: true, firstName: true, lastName: true, employeeNo: true, position: { select: { title: true } } },
    orderBy: [{ firstName: 'asc' }],
    take: 500,
  });
  res.json({ success: true, data: items });
});

// GET /api/hr/employees/export.xlsx
export const exportEmployees = asyncHandler(async (req, res) => {
  const scope = await employeeScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.employee.findMany({
    where: { AND: [scope, { deletedAt: null }] },
    include: listInclude,
    orderBy: { employeeNo: 'asc' },
  });
  const columns = [
    { header: 'Employee No', key: 'employeeNo', width: 16 },
    { header: 'First Name', key: 'firstName', width: 18 },
    { header: 'Last Name', key: 'lastName', width: 18 },
    { header: 'Staff Type', key: 'staffType', width: 14 },
    { header: 'Company Email', key: 'companyEmail', width: 28 },
    { header: 'Department', key: 'department', width: 20 },
    { header: 'Position', key: 'position', width: 20 },
    { header: 'Status', key: 'status', width: 14 },
  ];
  const data = rows.map((r) => ({
    employeeNo: r.employeeNo, firstName: r.firstName, lastName: r.lastName, staffType: r.staffType,
    companyEmail: r.companyEmail || '', department: r.department?.name || '',
    position: r.position?.title || '', status: r.status,
  }));
  const { company, brand, addressLines } = await loadBrand(req.actingCompanyId);
  const logoBuffer = await fetchLogo(company?.logoUrl);
  const wb = await buildListWorkbook({ title: 'Employees', columns, rows: data, companyName: company?.name || await firstCompanyName(), brand, addressLines, logoBuffer });
  await sendWorkbook(res, wb, `fleetops-employees-${Date.now()}.xlsx`);
});

export const canViewSalary = (user) => roleHasPermission(user.role, 'hr.employee.salary.view');

// ── Bulk upload ──────────────────────────────────────────────────────────────
// Column spec shared by the downloadable template and the parser.
const EMPLOYEE_IMPORT_SPEC = [
  { key: 'firstName', header: 'First Name', required: true, example: 'Amina', note: 'Given name.' },
  { key: 'lastName', header: 'Last Name', required: true, example: 'Juma', note: 'Family name.' },
  { key: 'staffType', header: 'Staff Type', example: 'STAFF', note: 'One of: STAFF, DRIVER, CONTRACTOR, INTERN, CASUAL. Defaults to STAFF.' },
  { key: 'gender', header: 'Gender', example: 'FEMALE', note: 'MALE / FEMALE / OTHER (optional).' },
  { key: 'personalEmail', header: 'Personal Email', example: 'amina@example.com', note: 'Optional.' },
  { key: 'companyEmail', header: 'Company Email', example: 'amina.juma@company.co.tz', note: 'Optional; used as the login if you provision a system user.' },
  { key: 'personalPhone', header: 'Phone', example: '+255700000000', note: 'Optional.' },
  { key: 'nationalId', header: 'National ID', example: '', note: 'NIDA number (optional).' },
  { key: 'employeeNo', header: 'Employee No', example: '', note: 'Leave blank to auto-generate.' },
];

const GENDERS = ['MALE', 'FEMALE', 'OTHER'];
const STAFF_TYPES = ['STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL'];

// GET /api/hr/employees/import-template.xlsx
export const importTemplate = asyncHandler(async (req, res) => {
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildTemplateWorkbook({
    title: 'Employees', spec: EMPLOYEE_IMPORT_SPEC, brand, companyName: company?.name,
    instructions: ['Rows with a blank First or Last name are skipped.', 'Employee numbers left blank are generated automatically.', 'Provisioning login accounts is done separately, per employee, after import.'],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="employee-import-template.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// POST /api/hr/employees/import   (multipart: file=<xlsx>)
export const importEmployees = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded');
  const companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: req.body.companyId,
    actingCompanyId: req.actingCompanyId,
  });

  const { rows, errors } = await parseSheetRows(req.file.buffer, EMPLOYEE_IMPORT_SPEC);
  const created = [];
  const rowErrors = [...errors];

  for (const row of rows) {
    try {
      const staffType = STAFF_TYPES.includes(String(row.staffType).toUpperCase()) ? String(row.staffType).toUpperCase() : 'STAFF';
      const gender = GENDERS.includes(String(row.gender).toUpperCase()) ? String(row.gender).toUpperCase() : null;
      const emp = await prisma.employee.create({
        data: {
          firstName: row.firstName, lastName: row.lastName, staffType, gender,
          personalEmail: row.personalEmail || null, companyEmail: row.companyEmail || null,
          personalPhone: row.personalPhone || null, nationalId: row.nationalId || null,
          employeeNo: row.employeeNo || (await nextEmployeeNo()),
          companyId, createdById: req.user.id, updatedById: req.user.id,
        },
      });
      if (staffType === 'DRIVER') await ensureDriverProfile(emp, {}, req.user);
      created.push({ id: emp.id, employeeNo: emp.employeeNo, name: `${emp.firstName} ${emp.lastName}` });
    } catch (e) {
      rowErrors.push(`Row ${row.__row}: ${e.code === 'P2002' ? 'duplicate employee number' : e.message}`);
    }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Employee', metadata: { created: created.length, errors: rowErrors.length } });
  res.status(created.length ? 201 : 400).json({ success: created.length > 0, data: { created, createdCount: created.length, errors: rowErrors } });
});

// In-memory upload for the bulk-import spreadsheet (<= 5 MB).
export const uploadImport = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
