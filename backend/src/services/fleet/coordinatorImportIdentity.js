import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

function normalizePhone(value) {
  let digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^0\d{9}$/.test(digits)) digits = `255${digits.slice(1)}`;
  return digits;
}

/** The coordinator picked on the import screen (an Employee id), checked to be an active TC here. */
export async function resolveCoordinatorById(companyId, employeeId) {
  const employee = await prisma.employee.findFirst({
    where: { id: String(employeeId), companyId, deletedAt: null, isActive: true, user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } },
    select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, user: { select: { phone: true } } },
  });
  if (!employee) throw ApiError.badRequest('The picked Transport Coordinator is not an active TC in this company');
  return { employeeId: employee.id, employeeNo: employee.employeeNo, phone: employee.personalPhone || employee.user?.phone || '', matchedBy: 'the TC picked', name: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') };
}

/**
 * The TC for one row of a TC sheet, from whatever the row gives: phone, email
 * or name (Employment ID is handled by resolveCoordinatorEmploymentId). Phone
 * wins, then email, then name; when a name is also given it must agree, so a
 * phone typed on the wrong row is caught. Never creates an account.
 */
export async function resolveCoordinatorFromSheet(companyId, { name, phone, email } = {}) {
  const key = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const wantedName = key(name);
  const wantedEmail = key(email);
  const hasPhone = String(phone ?? '').trim() !== '';
  const wantedPhone = normalizePhone(phone);
  if (hasPhone && wantedPhone.length < 7) throw ApiError.badRequest(`TC Phone ${String(phone).trim()} is not a valid number`);
  if (!wantedName && !wantedEmail && !hasPhone) throw ApiError.badRequest('No TC details on this row');
  const candidates = await prisma.employee.findMany({
    where: { companyId, deletedAt: null, isActive: true, user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } },
    select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, alternativePhone: true, personalEmail: true, companyEmail: true, user: { select: { phone: true, email: true } } },
  });
  const fullName = (e) => [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ');
  // "Grace Kimaro" also fits Grace Anna Kimaro.
  const nameFits = (e) => key(fullName(e)) === wantedName || key([e.firstName, e.lastName].filter(Boolean).join(' ')) === wantedName;
  const label = String(name ?? '').trim();

  let matches;
  let matchedBy;
  if (hasPhone) {
    matches = candidates.filter((e) => [e.personalPhone, e.alternativePhone, e.user?.phone].some((v) => v && normalizePhone(v) === wantedPhone));
    matchedBy = 'TC phone';
    if (!matches.length) throw ApiError.badRequest(`TC Phone ${String(phone).trim()} is not registered to an active TC in this company`);
  } else if (wantedEmail) {
    matches = candidates.filter((e) => [e.user?.email, e.companyEmail, e.personalEmail].some((v) => key(v) === wantedEmail));
    matchedBy = 'TC email';
    if (!matches.length) throw ApiError.badRequest(`TC Email ${String(email).trim()} is not an active TC in this company`);
  } else {
    matches = candidates.filter(nameFits);
    matchedBy = 'TC name';
    if (!matches.length) throw ApiError.badRequest(`No active Transport Coordinator called "${label}" in this company`);
  }
  // Phone or email shared by two TCs: let the name decide.
  if (matches.length > 1 && wantedName && matchedBy !== 'TC name') matches = matches.filter(nameFits);
  if (matches.length > 1) {
    throw ApiError.badRequest(matchedBy === 'TC name'
      ? `More than one TC is called "${label}" — add the TC Phone or Employment ID`
      : `The ${matchedBy} fits more than one TC — add the TC Name or Employment ID`);
  }
  const employee = matches[0];
  if (!employee) throw ApiError.badRequest(`The ${matchedBy} does not belong to "${label}"`);
  if (wantedName && !nameFits(employee)) throw ApiError.badRequest(`The ${matchedBy} belongs to ${fullName(employee)}, not "${label}"`);
  return { employeeId: employee.id, employeeNo: employee.employeeNo, phone: employee.personalPhone || employee.user?.phone || '', matchedBy, name: fullName(employee) };
}

export async function resolveCoordinatorEmploymentId(companyId, employmentId, phone) {
  const employeeNo = String(employmentId ?? '').trim();
  const hasPhone = String(phone ?? '').trim() !== '';
  const phoneNumber = normalizePhone(phone);
  if (!employeeNo && !hasPhone) throw ApiError.badRequest('Provide TC Employment ID or registered TC Phone');
  if (hasPhone && phoneNumber.length < 7) throw ApiError.badRequest('TC Phone is invalid');
  const where = { companyId, deletedAt: null, isActive: true,
    user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } };
  const select = { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true,
    personalPhone: true, user: { select: { phone: true } } };
  let employee = employeeNo ? await prisma.employee.findFirst({ where: { ...where, employeeNo }, select }) : null;
  if (employeeNo && !employee) throw ApiError.badRequest(`No active Transport Coordinator with Employment ID ${employeeNo} in this company. Check the ID on the coordinator's profile.`);
  if (hasPhone) {
    const candidates = await prisma.employee.findMany({ where, select });
    const matches = candidates.filter((candidate) => [candidate.personalPhone, candidate.user?.phone].some((value) => value && normalizePhone(value) === phoneNumber));
    if (!matches.length) throw ApiError.badRequest('TC Phone is not registered to an active coordinator in this company');
    if (matches.length > 1) throw ApiError.badRequest('TC Phone matches more than one coordinator. Use Employment ID and leave phone blank.');
    if (employee && employee.id !== matches[0].id) throw ApiError.badRequest('Employment ID and TC Phone identify different coordinators');
    employee = matches[0];
  }
  return { employeeId: employee.id, employeeNo: employee.employeeNo,
    phone: employee.personalPhone || employee.user?.phone || '', matchedBy: employeeNo ? 'Employment ID' : 'registered phone',
    name: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') };
}
