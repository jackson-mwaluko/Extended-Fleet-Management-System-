import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

function normalizePhone(value) {
  let digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^0\d{9}$/.test(digits)) digits = `255${digits.slice(1)}`;
  return digits;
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
