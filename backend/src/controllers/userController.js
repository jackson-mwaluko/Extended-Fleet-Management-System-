import prisma from '../config/prisma.js';
import { syncEmployeeName } from '../services/employeeNameSync.js';
import multer from 'multer';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { companyScopeWhere } from '../utils/companyScope.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../utils/exporter.js';
import { hashPassword } from '../utils/password.js';
import { notify } from '../services/notification.service.js';
import { ALL_ROLES } from '../middleware/rbac.js';
import { assignDriverToVehicle, ensureCoordinatorEmployeeForUser, ensureDriverProfileForUser, departmentIdForRole, normalizeDriverUsername, generateFleetTemporaryPassword, assertFleetCompanyScope, grantFleetRoleBundleForCompanies } from '../services/fleet/driverIdentity.service.js';
import { hasFleetRoleBundle } from '../config/fleetPermissions.js';
import { buildUserImportTemplate, parseUserImportFile } from '../services/userImport.service.js';
import { deliverImportResult } from '../services/importProgress.service.js';
import { loadBrand } from '../utils/companyBrand.js';
import { invalidateUserPermissions } from '../services/access/permissions.service.js';
import { revokeOtherRoleGrants } from '../services/fleet/roleBundle.service.js';
import { assertMayGrantRole, assertMayManageUser } from '../services/access/userAdmin.js';
import { invalidateAuthUser } from '../middleware/auth.js';
import { createLoginForDriver, assertStartingPassword } from '../services/fleet/userProvisioning.service.js';

const ROLES = ALL_ROLES;

export const uploadImport = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

// GET /api/users/import-template.xlsx?kind=drivers|reserve|staff
export const importTemplate = asyncHandler(async (req, res) => {
  const kind = String(req.query.kind || 'staff').toLowerCase();
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const wb = await buildUserImportTemplate({ kind, companyName: company?.name, brand });
  const slug = exportFileSlug(company);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-${kind}-import-template.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// Fields safe to return to the client — never exposes passwordHash.
const SAFE_SELECT = {
  id: true, email: true, firstName: true, lastName: true, role: true, avatarUrl: true,
  jobTitle: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true,
  invitationSentAt: true, invitationClickedAt: true, invitationAcceptedAt: true,
  departmentId: true, department: { select: { id: true, name: true } },
  companyId: true, company: { select: { id: true, name: true, shortName: true } },
  allCompanies: true, companies: { select: { id: true, name: true, shortName: true } },
};

async function attachDriverSummaries(users) {
  const driverUserIds = users.filter((u) => u.role === 'DRIVER').map((u) => u.id);
  if (!driverUserIds.length) return users.map((u) => ({ ...u, driverProfile: null }));

  const employees = await prisma.employee.findMany({
    where: { userId: { in: driverUserIds }, deletedAt: null },
    select: { id: true, userId: true, employeeNo: true },
  });
  const byUserId = new Map(employees.map((e) => [e.userId, e]));
  const profiles = employees.length
    ? await prisma.driverProfile.findMany({
      where: { employeeId: { in: employees.map((e) => e.id) }, deletedAt: null },
      select: {
        id: true, employeeId: true, category: true, opStatus: true, assignedVehicleId: true,
        licenceNumber: true, licenceClass: true, assignedCoordinatorId: true,
      },
    })
    : [];
  const byEmployeeId = new Map(profiles.map((p) => [p.employeeId, p]));
  const vehicleIds = [...new Set(profiles.map((p) => p.assignedVehicleId).filter(Boolean))];
  const vehicles = vehicleIds.length
    ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, status: true } })
    : [];
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

  return users.map((u) => {
    if (u.role !== 'DRIVER') return { ...u, driverProfile: null };
    const emp = byUserId.get(u.id);
    const profile = emp ? byEmployeeId.get(emp.id) : null;
    if (!profile) return { ...u, driverProfile: null, employeeNo: emp?.employeeNo || null };
    return {
      ...u,
      employeeNo: emp?.employeeNo || null,
      driverProfile: {
        ...profile,
        assignedVehicle: profile.assignedVehicleId ? vehicleById.get(profile.assignedVehicleId) || null : null,
      },
    };
  });
}

async function reserveDriverUserIds() {
  const profiles = await prisma.driverProfile.findMany({
    where: { deletedAt: null, category: 'RESERVE', employeeId: { not: null } },
    select: { employeeId: true },
  });
  const employeeIds = profiles.map((p) => p.employeeId).filter(Boolean);
  if (!employeeIds.length) return [];
  const employees = await prisma.employee.findMany({
    where: { id: { in: employeeIds }, userId: { not: null }, deletedAt: null },
    select: { userId: true },
  });
  return employees.map((e) => e.userId).filter(Boolean);
}

// GET /api/users — list with optional search + role/kind filter (no secrets)
export const listUsers = asyncHandler(async (req, res) => {
  const { search, role } = req.query;
  const kind = String(req.query.kind || '').toLowerCase();
  const paginated = req.query.page != null && req.query.page !== '';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(paginated ? 100 : 5000, Math.max(1, parseInt(req.query.limit, 10) || (paginated ? 50 : 2000)));
  // Scope: an admin sees users whose primary company is one they can access.
  // All-companies / super admin see everyone (including users with no company).
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId);
  // `role` is a Prisma enum column — it has no `contains`/`mode` string filter,
  // so a role-name search has to be matched against the known enum values in JS
  // first, then passed to Prisma as an `in` list (e.g. "sheq" -> SHEQ_OFFICER, SHEQ_MANAGER).
  const matchingRoles = search ? ROLES.filter((r) => r.includes(search.trim().toUpperCase().replace(/\s+/g, '_'))) : [];
  const searchWhere = search ? {
    OR: [
      { firstName: { contains: search, mode: 'insensitive' } },
      { lastName: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { jobTitle: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search, mode: 'insensitive' } },
      ...(matchingRoles.length ? [{ role: { in: matchingRoles } }] : []),
      { department: { is: { name: { contains: search, mode: 'insensitive' } } } },
      { company: { is: { name: { contains: search, mode: 'insensitive' } } } },
      { company: { is: { shortName: { contains: search, mode: 'insensitive' } } } },
    ],
  } : {};

  const reserveIds = (kind === 'drivers' || kind === 'reserve' || req.query.counts) ? await reserveDriverUserIds() : [];
  const kindWhere = kind === 'staff'
    ? { role: { not: 'DRIVER' } }
    : kind === 'drivers'
      ? { role: 'DRIVER', ...(reserveIds.length ? { id: { notIn: reserveIds } } : {}) }
      : kind === 'reserve'
        ? { role: 'DRIVER', id: { in: reserveIds.length ? reserveIds : ['__none__'] } }
        : {};

  const where = {
    ...scope,
    ...(role && { role }),
    ...kindWhere,
    ...searchWhere,
  };

  const [total, users, staffCount, driverCount, reserveCount] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: SAFE_SELECT,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    req.query.counts ? prisma.user.count({ where: { ...scope, role: { not: 'DRIVER' } } }) : Promise.resolve(null),
    req.query.counts ? prisma.user.count({ where: { ...scope, role: 'DRIVER', ...(reserveIds.length ? { id: { notIn: reserveIds } } : {}) } }) : Promise.resolve(null),
    req.query.counts ? prisma.user.count({ where: { ...scope, role: 'DRIVER', id: { in: reserveIds.length ? reserveIds : ['__none__'] } } }) : Promise.resolve(null),
  ]);

  res.json({
    success: true,
    data: await attachDriverSummaries(users),
    meta: {
      total,
      page,
      limit,
      ...(req.query.counts ? { counts: { staff: staffCount, drivers: driverCount, reserve: reserveCount } } : {}),
    },
  });
});

function pickRowField(row, ...keys) {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') return String(val).trim();
  }
  return '';
}

function exportFileSlug(company) {
  return (company?.shortName || company?.name || 'company')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

async function resolveExportCompany(req) {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  if (companyId) {
    return prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, shortName: true } });
  }
  return prisma.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, shortName: true } });
}

function companyEmailDomain(company) {
  const slug = (company?.shortName || company?.name || 'fleet').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 16) || 'fleet';
  return `${slug}.local`;
}

async function driverTrailerByVehicle(vehicleIds) {
  if (!vehicleIds.length) return new Map();
  const assignments = await prisma.vehicleTrailerAssignment.findMany({
    where: { vehicleId: { in: vehicleIds }, unassignedAt: null },
    orderBy: { assignedAt: 'desc' },
    select: { vehicleId: true, trailerId: true },
  });
  const trailerIds = [...new Set(assignments.map((a) => a.trailerId))];
  const trailers = trailerIds.length
    ? await prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } })
    : [];
  const trailerById = new Map(trailers.map((t) => [t.id, t.registrationNumber]));
  const map = new Map();
  for (const a of assignments) {
    if (!map.has(a.vehicleId)) map.set(a.vehicleId, trailerById.get(a.trailerId) || '');
  }
  return map;
}

async function assignTrailerToVehicle({ companyId, vehicleId, trailerRegistration, actorId }) {
  const trailerReg = normalizeDriverUsername(trailerRegistration);
  if (!trailerReg) return;
  const trailer = await prisma.trailer.findFirst({
    where: { companyId, deletedAt: null, registrationNumber: { equals: trailerReg, mode: 'insensitive' } },
    select: { id: true },
  });
  if (!trailer) throw ApiError.badRequest(`Trailer ${trailerReg} was not found in this company`);
  await prisma.$transaction(async (tx) => {
    // Lock the truck and the trailer: two hook-ups at once can't see each
    // other's new open row and would both leave one open.
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
    await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${trailer.id} FOR UPDATE`;
    await tx.vehicleTrailerAssignment.updateMany({
      where: { companyId, unassignedAt: null, OR: [{ vehicleId }, { trailerId: trailer.id }] },
      data: { unassignedAt: new Date() },
    });
    await tx.trailer.updateMany({ where: { companyId, assignedVehicleId: vehicleId, id: { not: trailer.id } }, data: { assignedVehicleId: null } });
    await tx.trailer.update({ where: { id: trailer.id }, data: { assignedVehicleId: vehicleId, updatedById: actorId || null } });
    await tx.vehicleTrailerAssignment.create({ data: { companyId, vehicleId, trailerId: trailer.id, assignedById: actorId || null } });
  });
}

async function filterUsersForExport(users, kind) {
  const enriched = await attachDriverSummaries(users);
  if (kind === 'staff') return enriched.filter((u) => u.role !== 'DRIVER');
  const drivers = enriched.filter((u) => u.role === 'DRIVER');
  if (kind === 'reserve') return drivers.filter((u) => u.driverProfile?.category === 'RESERVE');
  return drivers.filter((u) => u.driverProfile?.category !== 'RESERVE');
}

// GET /api/users/export.xlsx — branded Excel of (scoped) users
export const exportUsers = asyncHandler(async (req, res) => {
  const kind = String(req.query.kind || 'staff').toLowerCase();
  const company = await resolveExportCompany(req);
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId);
  const users = await prisma.user.findMany({ where: scope, select: SAFE_SELECT, orderBy: { createdAt: 'desc' } });
  const filtered = await filterUsersForExport(users, kind);

  let columns;
  let rows;
  let title;
  if (kind === 'drivers' || kind === 'reserve') {
    title = kind === 'reserve' ? 'Reserve Drivers' : 'Drivers';
    if (kind === 'reserve') {
      rows = filtered.map((u) => ({
        firstName: u.firstName,
        lastName: u.lastName,
        phone: u.phone || '',
      }));
      columns = [
        { header: 'First Name', key: 'firstName', width: 16 },
        { header: 'Last Name', key: 'lastName', width: 16 },
        { header: 'Phone', key: 'phone', width: 18 },
      ];
    } else {
      const vehicleIds = filtered.map((u) => u.driverProfile?.assignedVehicleId).filter(Boolean);
      const trailerByVehicle = await driverTrailerByVehicle(vehicleIds);
      rows = filtered.map((u) => ({
        truck: u.username || u.driverProfile?.assignedVehicle?.registrationNumber || '',
        trailer: trailerByVehicle.get(u.driverProfile?.assignedVehicleId) || '',
        firstName: u.firstName,
        lastName: u.lastName,
        phone: u.phone || '',
      }));
      columns = [
        { header: 'Truck', key: 'truck', width: 14 },
        { header: 'Trailer', key: 'trailer', width: 14 },
        { header: 'First Name', key: 'firstName', width: 16 },
        { header: 'Last Name', key: 'lastName', width: 16 },
        { header: 'Phone', key: 'phone', width: 18 },
      ];
    }
  } else {
    title = 'Staff';
    rows = filtered.map((u) => ({
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      role: u.role,
      jobTitle: u.jobTitle || '',
      phone: u.phone || '',
      department: u.department?.name || '',
      status: u.isActive ? 'Active' : 'Disabled',
    }));
    columns = [
      { header: 'First Name', key: 'firstName', width: 16 },
      { header: 'Last Name', key: 'lastName', width: 16 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'Role', key: 'role', width: 18 },
      { header: 'Job Title', key: 'jobTitle', width: 20 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Status', key: 'status', width: 12 },
    ];
  }

  const slug = exportFileSlug(company);
  const wb = await buildListWorkbook({ title, columns, rows, companyName: company?.name || await firstCompanyName() });
  await sendWorkbook(res, wb, `${slug}-${kind === 'staff' ? 'staff' : kind}.xlsx`);
});

// POST /api/users/import — bulk-create users from uploaded .xlsx/.csv or JSON rows.
// Shared by the real import and the preview: same validation, same intra-file
// email/username reservation (so two rows in one file can never collide, and
// preview never predicts an email commit would then assign differently) —
// dryRun just skips the prisma.user.create/ensureDriverProfileForUser/
// assignDriverToVehicle calls.
async function runUserImport(req, dryRun, onProgress) {
  const kind = String(req.body?.kind || req.query?.kind || 'staff').toLowerCase();

  let rows = [];
  const skipped = [];
  if (req.file?.buffer) {
    const parsed = await parseUserImportFile(req.file.buffer, kind, req.file.originalname);
    rows = parsed.rows;
    for (const err of parsed.errors) {
      const match = err.match(/^Row (\d+):/);
      skipped.push({ row: match ? Number(match[1]) : 0, reason: err.replace(/^Row \d+:\s*/, '') });
    }
  } else if (Array.isArray(req.body?.rows)) {
    rows = req.body.rows.map((r, i) => ({ __row: i + 2, ...r }));
  }

  if (!rows.length && !skipped.length) throw ApiError.badRequest('No rows to import — upload an .xlsx or .csv file, or use Download template first.');
  if (rows.length > 500) throw ApiError.badRequest('Import is limited to 500 rows at a time');

  const company = await resolveExportCompany(req);
  if (!company?.id) throw ApiError.badRequest('Select a company before importing users');

  let excludeRows = new Set();
  if (!dryRun) {
    try { excludeRows = new Set((JSON.parse(req.body?.excludeRows || '[]')).map(Number)); } catch { /* ignore malformed */ }
  }
  const preview = [];

  if (kind === 'drivers' || kind === 'reserve') {
    let inserted = 0;
    const isReserve = kind === 'reserve';
    const fleetDeptId = await departmentIdForRole('DRIVER');
    const emailDomain = companyEmailDomain(company);
    const existingEmails = new Set((await prisma.user.findMany({ select: { email: true } })).map((u) => u.email.toLowerCase()));
    const existingUsernames = new Set((await prisma.user.findMany({ where: { username: { not: null } }, select: { username: true } })).map((u) => u.username.toUpperCase()));
    const fleetVehicles = await prisma.vehicle.findMany({
      where: { companyId: company.id, deletedAt: null },
      select: { id: true, registrationNumber: true, assignedDriverId: true },
    });
    const vehicleByReg = new Map(fleetVehicles.map((v) => [normalizeDriverUsername(v.registrationNumber), v]));
    onProgress?.({ processed: 0, total: rows.length });

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const rowNo = r.__row || i + 2;
      const firstName = pickRowField(r, 'firstName', 'firstname', 'First Name');
      const lastName = pickRowField(r, 'lastName', 'lastname', 'Last Name');
      const phone = pickRowField(r, 'phone', 'Phone');
      const truck = isReserve ? '' : normalizeDriverUsername(pickRowField(r, 'truck', 'Truck', 'registrationNumber', 'Registration'));
      const trailer = isReserve ? '' : pickRowField(r, 'trailer', 'Trailer');

      const fail = (reason) => {
        if (dryRun) preview.push({ row: rowNo, firstName: firstName || null, lastName: lastName || null, truck: truck || null, status: 'invalid', message: reason, include: false });
        else skipped.push({ row: rowNo, reason });
      };

      if (!firstName || !lastName) { fail('Missing first name or last name'); continue; } // eslint-disable-line no-continue
      if (isReserve && !phone) { fail('Missing phone (required for reserve drivers)'); continue; } // eslint-disable-line no-continue
      if (!isReserve && !truck) { fail('Missing truck registration (required for regular drivers)'); continue; } // eslint-disable-line no-continue
      if (truck && existingUsernames.has(truck)) { fail(`Truck login ${truck} is already assigned to another driver`); continue; } // eslint-disable-line no-continue

      const emailBase = truck
        ? `driver.${truck.toLowerCase()}`
        : `reserve.${firstName}.${lastName}`.replace(/\s+/g, '.').toLowerCase();
      let email = `${emailBase}@${emailDomain}`.replace(/[^a-z0-9@._-]/g, '');
      if (existingEmails.has(email)) {
        let suffix = 2;
        while (existingEmails.has(`${emailBase}${suffix}@${emailDomain}`)) suffix += 1;
        email = `${emailBase}${suffix}@${emailDomain}`;
      }

      let vehicle = null;
      if (truck) {
        vehicle = vehicleByReg.get(truck) || null;
        if (!vehicle) { fail(`Truck ${truck} not found — register it in Fleet first`); continue; } // eslint-disable-line no-continue
      }

      // Reserve the email/username for the rest of THIS file regardless of
      // mode, so a later row sees this one as taken the same way in both
      // preview and commit.
      existingEmails.add(email.toLowerCase());
      if (truck) existingUsernames.add(truck);

      if (dryRun) {
        preview.push({ row: rowNo, firstName, lastName, truck: truck || null, email, status: 'ready', message: `Will create login ${email}${truck ? ` (truck ${truck})` : ' (reserve)'}`, include: true });
        continue; // eslint-disable-line no-continue
      }
      if (excludeRows.has(rowNo)) continue; // eslint-disable-line no-continue

      try {
        const user = await prisma.user.create({
          data: {
            email,
            username: truck || null,
            passwordHash: await hashPassword(generateFleetTemporaryPassword()),
            firstName,
            lastName,
            role: 'DRIVER',
            departmentId: fleetDeptId,
            companyId: company.id,
            companies: { connect: [{ id: company.id }] },
            jobTitle: isReserve ? 'Reserve Driver' : 'Heavy Truck Driver',
            phone: phone || null,
            mustChangePassword: true,
          },
          select: SAFE_SELECT,
        });

        const profile = await ensureDriverProfileForUser(user, {
          driverPool: isReserve ? 'reserve' : 'regular',
          companyId: company.id,
        }, req.user);

        if (vehicle && profile?.id && !isReserve) {
          await assignDriverToVehicle({
            vehicleId: vehicle.id,
            driverId: profile.id,
            actorId: req.user.id,
            reason: 'Imported from Users & Roles',
            skipCoordinatorCheck: true,
          });
          if (trailer) await assignTrailerToVehicle({ companyId: company.id, vehicleId: vehicle.id, trailerRegistration: trailer, actorId: req.user.id });
        }

        inserted += 1;
      } catch (e) {
        skipped.push({ row: rowNo, reason: e.message || 'Could not create driver' });
      }
      onProgress?.({ processed: i + 1, total: rows.length });
    }

    if (dryRun) {
      return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: skipped.map((s) => `Row ${s.row}: ${s.reason}`) };
    }
    return {
      inserted, skippedCount: skipped.length, skipped, kind,
      message: `${inserted} driver(s) imported under ${company.name}. Temporary passwords were set — drivers can reset via Forgot password or ICT can assign truck login credentials.`,
    };
  }

  let inserted = 0;
  const existing = new Set((await prisma.user.findMany({ select: { email: true } })).map((u) => u.email.toLowerCase()));
  const fleetDeptId = await departmentIdForRole('DRIVER');
  onProgress?.({ processed: 0, total: rows.length });

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const rowNo = r.__row || i + 2;
    const email = pickRowField(r, 'email', 'Email').toLowerCase();
    const firstName = pickRowField(r, 'firstName', 'firstname', 'First Name');
    const lastName = pickRowField(r, 'lastName', 'lastname', 'Last Name');

    const fail = (reason) => {
      if (dryRun) preview.push({ row: rowNo, email: email || null, firstName: firstName || null, lastName: lastName || null, status: 'invalid', message: reason, include: false });
      else skipped.push({ row: rowNo, reason });
    };

    if (!email || !firstName || !lastName) { fail('Missing email, first name, or last name'); continue; } // eslint-disable-line no-continue
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { fail(`Invalid email "${email}"`); continue; } // eslint-disable-line no-continue
    if (existing.has(email)) { fail(`Duplicate email "${email}"`); continue; } // eslint-disable-line no-continue

    let role = pickRowField(r, 'role', 'Role', 'EMPLOYEE').toUpperCase().replace(/\s+/g, '_') || 'EMPLOYEE';
    if (!ROLES.includes(role)) role = 'EMPLOYEE';
    if (role === 'SUPER_ADMIN' && req.user.role !== 'SUPER_ADMIN') { fail('Only a Super Admin can create Super Admin accounts'); continue; } // eslint-disable-line no-continue

    let departmentId = null;
    const departmentName = pickRowField(r, 'department', 'Department');
    if (role === 'DRIVER') {
      departmentId = fleetDeptId;
    } else if (departmentName) {
      const dept = await prisma.department.findFirst({
        where: { OR: [{ name: { equals: departmentName, mode: 'insensitive' } }, { code: { equals: departmentName, mode: 'insensitive' } }] },
        select: { id: true },
      });
      departmentId = dept?.id || null;
    }

    existing.add(email);

    if (dryRun) {
      preview.push({ row: rowNo, email, firstName, lastName, role, status: 'ready', message: `Will create as ${role}`, include: true });
      continue; // eslint-disable-line no-continue
    }
    if (excludeRows.has(rowNo)) continue; // eslint-disable-line no-continue

    try {
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(generateFleetTemporaryPassword()),
          firstName,
          lastName,
          role,
          departmentId,
          companyId: company.id,
          companies: { connect: [{ id: company.id }] },
          jobTitle: pickRowField(r, 'jobTitle', 'job title', 'Job Title') || null,
          phone: pickRowField(r, 'phone', 'Phone') || null,
          mustChangePassword: true,
        },
      });
      if (role === 'DRIVER') {
        await ensureDriverProfileForUser(user, { driverPool: 'regular', companyId: company.id }, req.user);
      }
      inserted += 1;
    } catch (e) {
      skipped.push({ row: rowNo, reason: e.message || 'Could not create user' });
    }
    onProgress?.({ processed: i + 1, total: rows.length });
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: skipped.map((s) => `Row ${s.row}: ${s.reason}`) };
  }
  return {
    inserted, skippedCount: skipped.length, skipped, kind: 'staff',
    message: `${inserted} staff member(s) imported under ${company.name}. They can set a password via "Forgot password".`,
  };
}

export const importUsers = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, {
    dryRun: false,
    run: (onProgress) => runUserImport(req, false, onProgress),
    after: async (result) => {
      await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'User', metadata: { inserted: result.inserted, skipped: result.skippedCount, kind: result.kind } });
    },
  });
});

export const previewImportUsers = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, { dryRun: true, run: (onProgress) => runUserImport(req, true, onProgress) });
});

// GET /api/users/:id
export const getUser = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: SAFE_SELECT });
  if (!user) throw ApiError.notFound('User not found');
  res.json({ success: true, data: user });
});

// PATCH /api/users/:id — update profile, role, department, status, or password
export const updateUser = asyncHandler(async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: req.params.id }, include: { companies: { select: { id: true } } } });
  if (!target) throw ApiError.notFound('User not found');

  const isSelf = req.user.id === target.id;
  // A Super Admin's account, and the Super Admin role, are for Super Admins to change.
  assertMayManageUser(req.user, target);
  if (req.body.role !== undefined) assertMayGrantRole(req.user, req.body.role);
  const data = {};

  // Editable profile fields.
  for (const k of ['firstName', 'lastName', 'jobTitle', 'phone']) {
    if (req.body[k] !== undefined) data[k] = req.body[k];
  }
  if (req.body.departmentId !== undefined) {
    const pendingRole = req.body.role ?? target.role;
    if (pendingRole !== 'DRIVER') data.departmentId = req.body.departmentId || null;
  }
  if (req.body.companyId !== undefined) data.companyId = req.body.companyId || null;
  if (req.body.allCompanies !== undefined) data.allCompanies = !!req.body.allCompanies;
  // Company access set (M2M) — `set` replaces the whole list.
  if (req.body.companyIds !== undefined) {
    data.companies = { set: (req.body.companyIds || []).map((id) => ({ id })) };
  }

  // Email — admins can change their own or anyone else's. Must stay unique.
  let emailChanged = false;
  if (req.body.email !== undefined && req.body.email !== target.email) {
    const newEmail = String(req.body.email).trim().toLowerCase();
    const clash = await prisma.user.findFirst({ where: { email: newEmail, NOT: { id: target.id } } });
    if (clash) throw ApiError.conflict('That email is already in use by another account');
    data.email = newEmail;
    emailChanged = true;
  }

  // Role change — validate and guard against self-demotion / lockout.
  if (req.body.role !== undefined && req.body.role !== target.role) {
    if (!ROLES.includes(req.body.role)) throw ApiError.badRequest('Invalid role');
    if (isSelf) throw ApiError.badRequest('You cannot change your own role');
    data.role = req.body.role;
  }

  // Active/inactive — guard against self-deactivation / removing last admin.
  if (req.body.isActive !== undefined && req.body.isActive !== target.isActive) {
    if (isSelf && req.body.isActive === false) throw ApiError.badRequest('You cannot deactivate your own account');
    data.isActive = req.body.isActive;
  }

  // Optional password reset.
  if (req.body.password) {
    if (String(req.body.password).length < 8) throw ApiError.badRequest('Password must be at least 8 characters');
    data.passwordHash = await hashPassword(req.body.password);
  }

  const effectiveRole = data.role ?? target.role;
  if (effectiveRole === 'DRIVER' || effectiveRole === 'TRANSPORT_COORDINATOR') {
    data.departmentId = await departmentIdForRole(effectiveRole);
  }

  // Resolve the company scope this update leaves the user with — whatever this
  // request changed, falling back to what they already had.
  const effectiveAllCompanies = req.body.allCompanies !== undefined ? !!req.body.allCompanies : target.allCompanies;
  const effectiveCompanyId = req.body.companyId !== undefined ? (req.body.companyId || null) : target.companyId;
  const effectiveCompanyIds = req.body.companyIds !== undefined ? (req.body.companyIds || []) : (target.companies || []).map((c) => c.id);
  assertFleetCompanyScope(effectiveRole, { companyId: effectiveCompanyId, companyIds: effectiveCompanyIds, allCompanies: effectiveAllCompanies });

  // Removing a Super Admin: lock every active Super Admin row, then count,
  // then write — all in one transaction. Two admins demoting or deactivating
  // each other at once could otherwise both count 2 and leave none.
  const demoting = target.role === 'SUPER_ADMIN' && data.role !== undefined && data.role !== 'SUPER_ADMIN';
  const deactivating = target.role === 'SUPER_ADMIN' && data.isActive === false;
  const user = await prisma.$transaction(async (tx) => {
    if (demoting || deactivating) {
      await tx.$executeRaw`SELECT id FROM "User" WHERE role = 'SUPER_ADMIN' AND "isActive" = true FOR UPDATE`;
      const admins = await tx.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } });
      if (admins <= 1) throw ApiError.badRequest(demoting ? 'Cannot demote the last active Super Admin' : 'Cannot deactivate the last active Super Admin');
    }
    return tx.user.update({ where: { id: req.params.id }, data, select: SAFE_SELECT });
  });
  // The employee record Fleet shows takes the same name.
  if ('firstName' in data || 'lastName' in data) await syncEmployeeName(user.id, { firstName: data.firstName, lastName: data.lastName });
  // Role / activation / company changes must take effect on the next request,
  // not when the caches happen to expire.
  invalidateUserPermissions(user.id);
  invalidateAuthUser(user.id);

  // A new role replaces the old one: what the old role gave is taken away
  // (access given to this person individually stays).
  if (data.role !== undefined && data.role !== target.role) {
    await revokeOtherRoleGrants(user.id, effectiveRole);
    invalidateUserPermissions(user.id);
  }

  const driverPool = req.body.driverPool;
  const becameDriver = req.body.role === 'DRIVER' && target.role !== 'DRIVER';
  if (effectiveRole === 'DRIVER' && (driverPool !== undefined || becameDriver || target.role === 'DRIVER')) {
    await ensureDriverProfileForUser(user, { driverPool, companyId: user.companyId }, req.user);
  } else if (effectiveRole === 'TRANSPORT_COORDINATOR' && (data.role !== undefined || target.role === 'TRANSPORT_COORDINATOR')) {
    await ensureCoordinatorEmployeeForUser(user, { companyId: user.companyId }, req.user);
  } else if (hasFleetRoleBundle(effectiveRole)) {
    // Re-grant whenever the role changed or the company scope changed — cheap
    // and idempotent, and it self-heals accounts left without a scope before
    // this validation existed.
    const roleChanged = data.role !== undefined;
    const scopeTouched = req.body.companyId !== undefined || req.body.companyIds !== undefined || req.body.allCompanies !== undefined;
    if (roleChanged || scopeTouched) {
      await grantFleetRoleBundleForCompanies(
        user.id, effectiveRole,
        { companyId: effectiveCompanyId, companyIds: effectiveCompanyIds, allCompanies: effectiveAllCompanies },
        req.user.id,
      );
    }
  }

  const enriched = (await attachDriverSummaries([user]))[0];
  await logActivity({
    userId: req.user.id, action: 'UPDATE', entity: 'User', entityId: user.id,
    metadata: emailChanged ? { emailChanged: true, from: target.email, to: user.email } : undefined,
  });

  if (emailChanged) {
    await notify({
      userId: user.id, type: 'SYSTEM',
      title: 'Your account email was updated',
      message: `Your sign-in email is now ${user.email}. If you didn't expect this, contact ICT immediately.`,
      email: true,
    });
  }

  res.json({ success: true, data: enriched });
});

// POST /api/users/:id/assign-truck — assign a linked driver profile to a truck (reserve/emergency use).
export const assignUserTruck = asyncHandler(async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: req.params.id }, select: { ...SAFE_SELECT, id: true } });
  if (!target) throw ApiError.notFound('User not found');
  if (target.role !== 'DRIVER') throw ApiError.badRequest('Only driver accounts can be assigned a truck');

  const { vehicleId, reason } = req.body;
  if (!vehicleId) throw ApiError.badRequest('vehicleId is required');

  let profile = null;
  const employee = await prisma.employee.findFirst({ where: { userId: target.id, deletedAt: null }, select: { id: true } });
  if (employee) profile = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null } });
  if (!profile) {
    profile = await ensureDriverProfileForUser(target, { driverPool: req.body.driverPool || 'regular', companyId: target.companyId }, req.user);
  }
  if (!profile?.id) throw ApiError.badRequest('Could not link a fleet driver profile to this user');

  const result = await assignDriverToVehicle({
    vehicleId,
    driverId: profile.id,
    actorId: req.user.id,
    reason: reason || 'Assigned from Users & Roles',
    skipCoordinatorCheck: ['SUPER_ADMIN', 'ICT_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(req.user.role),
  });

  if (target.id) {
    await notify({
      userId: target.id, type: 'FLEET', title: 'Truck assigned to you',
      message: `You have been assigned to a truck${result.vehicle?.registrationNumber ? ` (${result.vehicle.registrationNumber})` : ''}.`,
      link: '/fleet/driver',
    });
  }

  await logActivity({
    userId: req.user.id, action: 'UPDATE', entity: 'User', entityId: target.id,
    metadata: { assignedVehicleId: vehicleId, driverProfileId: profile.id, reason: reason || null },
  });

  const enriched = (await attachDriverSummaries([target]))[0];
  res.json({ success: true, data: { ...result, user: enriched } });
});

export { ROLES };

// ── Reserve pool for admins ────────────────────────────────────────────────
// Every reserve driver, with or without a login: pool drivers added by the
// Driver Pool Officer usually have no account yet, so the Reserve tab of
// Users & Roles would otherwise miss them.
const poolDriverName = (d, e) => d.operationalName || d.externalName || [e?.firstName, e?.lastName].filter(Boolean).join(' ') || d.licenceName || 'Driver';

// GET /api/users/reserve-pool?search=
export const listReservePool = asyncHandler(async (req, res) => {
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });
  const drivers = await prisma.driverProfile.findMany({
    where: { ...scope, category: 'RESERVE', deletedAt: null, isActive: true, opStatus: { notIn: ['TERMINATED', 'INACTIVE'] } },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  });
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const vehicleIds = drivers.map((d) => d.assignedVehicleId).filter(Boolean);
  const companyIds = [...new Set(drivers.map((d) => d.companyId))];
  const [employees, vehicles, companies] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true, phone: true, userId: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true, shortName: true } }),
  ]);
  const userIds = employees.map((e) => e.userId).filter(Boolean);
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, isActive: true, lastLoginAt: true } }) : [];
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const emp = byId(employees); const veh = byId(vehicles); const com = byId(companies); const usr = byId(users);
  const q = String(req.query.search || '').trim().toLowerCase();
  const rows = drivers.map((d) => {
    const e = d.employeeId ? emp.get(d.employeeId) : null;
    const u = e?.userId ? usr.get(e.userId) : null;
    return {
      id: d.id,
      name: poolDriverName(d, e),
      phone: d.operationalPhone || d.externalPhone || e?.phone || null,
      licenceNumber: d.licenceNumber,
      passportNumber: d.passportNumber,
      photoUrl: d.profilePhotoUrl,
      opStatus: d.opStatus,
      truck: d.assignedVehicleId ? veh.get(d.assignedVehicleId)?.registrationNumber || null : null,
      inPool: !d.assignedVehicleId,
      company: com.get(d.companyId) || null,
      login: u ? { userId: u.id, email: u.email, isActive: u.isActive, lastLoginAt: u.lastLoginAt } : null,
      createdAt: d.createdAt,
    };
  }).filter((r) => !q || [r.name, r.phone, r.licenceNumber, r.passportNumber, r.truck, r.login?.email].filter(Boolean).join(' ').toLowerCase().includes(q));
  res.json({ success: true, data: rows, meta: { total: rows.length, withoutLogin: rows.filter((r) => !r.login).length } });
});

// POST /api/users/reserve-pool/:driverId/login { username?, password? } — admins give a pool driver a login.
export const createReservePoolLogin = asyncHandler(async (req, res) => {
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });
  const driver = await prisma.driverProfile.findFirst({ where: { ...scope, id: req.params.driverId, deletedAt: null } });
  if (!driver) throw ApiError.notFound('Driver not found');
  const { employee, profile, user, loginIdentifier, tempPassword } = await createLoginForDriver(driver, {
    username: req.body?.username || undefined,
    password: req.body?.password ? assertStartingPassword(req.body.password) : undefined,
  }, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'DriverProfile', entityId: profile.id, metadata: { createdLoginForEmployeeId: employee.id, userId: user.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { user, loginIdentifier, temporaryPassword: tempPassword, mustChangePassword: true }, message: 'Login account created' });
});
