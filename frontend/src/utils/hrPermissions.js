// UI-side mirror of backend src/config/permissions.js. The backend remains the
// source of truth and enforces every check; this only gates what buttons/tabs
// are shown so users aren't offered actions that will 403.
const SELF_SERVICE_ROLES = ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'];
const HR_ADMIN_ROLES = ['ICT_ADMIN', 'HR_MANAGER'];
const EMPLOYEE_DIRECTORY_ROLES = ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'ICT_ADMIN', 'GENERAL_MANAGER', 'GCFO', 'GCEO'];
const EMPLOYEE_DOCUMENT_VIEW_ROLES = ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'ICT_ADMIN'];
const EMPLOYEE_BANK_SELF_ROLES = ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'ICT_ADMIN', 'HR_MANAGER'];

const PERMISSION_ROLES = {
  'hr.employee.view': EMPLOYEE_DIRECTORY_ROLES,
  'hr.employee.create': HR_ADMIN_ROLES,
  'hr.employee.edit': HR_ADMIN_ROLES,
  'hr.employee.delete': HR_ADMIN_ROLES,
  'hr.employee.export': HR_ADMIN_ROLES,
  'hr.employee.documents.view': EMPLOYEE_DOCUMENT_VIEW_ROLES,
  'hr.employee.documents.manage': HR_ADMIN_ROLES,
  'hr.employee.bank.view': EMPLOYEE_BANK_SELF_ROLES,
  'hr.employee.bank.manage': HR_ADMIN_ROLES,
  'hr.employee.salary.view': ['ICT_ADMIN'],
  'hr.employee.salary.manage': ['ICT_ADMIN'],
  'hr.onboarding.manage': HR_ADMIN_ROLES,
  'hr.offboarding.manage': HR_ADMIN_ROLES,
  'hr.disciplinary.manage': HR_ADMIN_ROLES,
  'hr.organization.manage': HR_ADMIN_ROLES,
};

export function hasHrPermission(user, key) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  // Prefer the server-provided list when present (from /auth/me), else derive.
  if (Array.isArray(user.hrPermissions)) return user.hrPermissions.includes(key);
  return (PERMISSION_ROLES[key] || []).includes(user.role);
}

export default hasHrPermission;
