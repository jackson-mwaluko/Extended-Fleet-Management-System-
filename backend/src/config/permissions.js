import { LADDER_ROLES, baseRoleOf, limitPermissions, restrictionOf } from './roleLadder.js';
/*
 * HR permission catalog.
 * ----------------------
 * The base app is role-based (see middleware/rbac.js). Rather than bolt on a
 * parallel permissions table, HR permissions are declared here and mapped to
 * the existing roles. This keeps a single access model while giving the fine-
 * grained, permission-named guards the HR module needs for sensitive data.
 *
 * SUPER_ADMIN implicitly has every permission. Row-level visibility (an
 * employee seeing only their own record, a department manager seeing only
 * their departments) is enforced separately by utils/hrScope.js — a permission
 * grants the capability, the scope decides which rows.
 */

export const HR_PERMISSIONS = [
  { key: 'hr.employee.view', description: 'View employee records' },
  { key: 'hr.employee.create', description: 'Create employee records' },
  { key: 'hr.employee.edit', description: 'Edit employee records' },
  { key: 'hr.employee.delete', description: 'Delete (archive) employee records' },
  { key: 'hr.employee.export', description: 'Export employee data' },
  { key: 'hr.employee.documents.view', description: 'View employee documents' },
  { key: 'hr.employee.documents.manage', description: 'Upload / manage employee documents' },
  { key: 'hr.employee.bank.view', description: 'View employee bank account details' },
  { key: 'hr.employee.bank.manage', description: 'Manage employee bank account details' },
  { key: 'hr.employee.salary.view', description: 'View salary / compensation' },
  { key: 'hr.employee.salary.manage', description: 'Manage salary / compensation' },
  { key: 'hr.onboarding.manage', description: 'Manage onboarding workflows' },
  { key: 'hr.offboarding.manage', description: 'Manage offboarding workflows' },
  { key: 'hr.disciplinary.manage', description: 'Manage disciplinary records' },
  { key: 'hr.organization.manage', description: 'Manage organizational structure (branches, sites, positions…)' },

  // Leave (Module 16)
  { key: 'leave.self.view', description: 'View own leave balances and history' },
  { key: 'leave.self.apply', description: 'Apply for leave' },
  { key: 'leave.team.view', description: "View the team's leave" },
  { key: 'leave.team.approve', description: 'Approve/reject team leave (line manager)' },
  { key: 'leave.hr.manage', description: 'HR-level leave management and HR-stage approval' },
  { key: 'leave.policy.manage', description: 'Manage leave types, policies, calendars and holidays' },
  { key: 'leave.balance.adjust', description: 'Manually adjust leave balances' },
  { key: 'leave.report.view', description: 'View leave reports' },

  // Salary Advance & Employee Loan (Module 18)
  { key: 'advance.self.apply', description: 'Apply for a salary advance' },
  { key: 'advance.self.view', description: 'View own salary advances' },
  { key: 'advance.team.review', description: 'Line-manager review of advances' },
  { key: 'advance.hr.review', description: 'HR eligibility review of advances' },
  { key: 'advance.finance.review', description: 'Finance affordability review of advances' },
  { key: 'advance.final.approve', description: 'Final approval of advances (GCFO/GCEO)' },
  { key: 'advance.disburse', description: 'Record advance disbursement (Treasury)' },
  { key: 'advance.configure', description: 'Configure salary advance policies' },
  { key: 'loan.self.apply', description: 'Apply for an employee loan' },
  { key: 'loan.manage', description: 'Manage employee loans and loan types' },
  { key: 'loan.approve', description: 'Approve employee loans' },
  { key: 'loan.disburse', description: 'Record loan disbursement' },
  { key: 'loan.repayment.manage', description: 'Record manual loan/advance repayments and reschedule' },
  { key: 'loan.report.view', description: 'View advance/loan reports' },

  // Attendance, Shift, Timesheet & Overtime (Module 19)
  { key: 'attendance.self.view', description: 'View own attendance and timesheets' },
  { key: 'attendance.self.correct', description: 'Request corrections to own attendance' },
  { key: 'attendance.team.view', description: "View the team's attendance" },
  { key: 'attendance.team.manage', description: 'Supervisor attendance entry and team management' },
  { key: 'attendance.hr.manage', description: 'HR-level attendance management, imports and corrections' },
  { key: 'attendance.shift.manage', description: 'Manage schedules, shifts, devices, locations and policies' },
  { key: 'attendance.overtime.approve', description: 'Approve overtime requests' },
  { key: 'attendance.report.view', description: 'View attendance reports' },
];

// Roles other than SUPER_ADMIN that hold each permission.
// SUPER_ADMIN is always granted everything and is intentionally omitted here.
export const PERMISSION_ROLES = {
  // The Employee directory / management module is limited to HR, technical admin
  // and management oversight. Operational roles (transport, drivers, coordinators)
  // and rank-and-file employees use self-service ("My Profile") instead — they no
  // longer browse the employee directory. Department managers keep a team-scoped
  // view (rows are pinned to their departments by utils/hrScope.js).
  'hr.employee.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'ICT_ADMIN', 'GENERAL_MANAGER', 'GCFO', 'GCEO'],
  'hr.employee.create': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.employee.edit': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.employee.delete': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.employee.export': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.employee.documents.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'ICT_ADMIN'],
  'hr.employee.documents.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  // Bank details: an employee may see their own (scope pins to self); admins manage.
  'hr.employee.bank.view': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'ICT_ADMIN', 'HR_MANAGER'],
  'hr.employee.bank.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  // Salary is admin-only, both view and manage.
  'hr.employee.salary.view': ['ICT_ADMIN'],
  'hr.employee.salary.manage': ['ICT_ADMIN'],
  'hr.onboarding.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.offboarding.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.disciplinary.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  'hr.organization.manage': ['ICT_ADMIN', 'HR_MANAGER'],

  // Leave: self-service is available to everyone; team approval to managers;
  // HR-stage handling to HR officers/admins; config & adjustments to admins.
  'leave.self.view': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'leave.self.apply': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  // The HR stage belongs to HR (HR_MANAGER), with ICT_ADMIN as system administrator, as for
  // every other HR permission. It used to be held by ICT_TECHNICIAN from before the HR role existed.
  'leave.team.view': ['DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER'],
  'leave.team.approve': ['DEPARTMENT_MANAGER', 'ICT_ADMIN'],
  'leave.hr.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'leave.policy.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  'leave.balance.adjust': ['ICT_ADMIN', 'HR_MANAGER'],
  'leave.report.view': ['DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER'],

  // Salary Advance & Employee Loan (Module 18). SUPER_ADMIN is implicit.
  'advance.self.apply': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'advance.self.view': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'advance.team.review': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER'],
  'advance.hr.review': ['HR_MANAGER'],
  'advance.finance.review': ['FINANCE_MANAGER'],
  'advance.final.approve': ['GCFO', 'GCEO'],
  'advance.disburse': ['TREASURY', 'FINANCE_MANAGER'],
  'advance.configure': ['HR_MANAGER', 'FINANCE_MANAGER', 'ICT_ADMIN'],
  'loan.self.apply': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'loan.manage': ['HR_MANAGER', 'FINANCE_MANAGER'],
  'loan.approve': ['GCFO', 'GCEO', 'FINANCE_MANAGER'],
  'loan.disburse': ['TREASURY'],
  'loan.repayment.manage': ['FINANCE_MANAGER', 'TREASURY'],
  'loan.report.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'GCFO', 'GCEO'],

  // Attendance, Shift, Timesheet & Overtime (Module 19). SUPER_ADMIN is implicit.
  'attendance.self.view': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'attendance.self.correct': ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'attendance.team.view': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'HR_MANAGER'],
  'attendance.team.manage': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER'],
  'attendance.hr.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'attendance.shift.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'attendance.overtime.approve': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'HR_MANAGER'],
  'attendance.report.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'GCFO', 'GCEO'],
};

const PERMISSION_KEYS = new Set(HR_PERMISSIONS.map((p) => p.key));

/** True if a role holds a given permission. Unknown permission keys are denied. */
export function roleHasPermission(role, permission) {
  if (!role || !permission) return false;
  if (role === 'SUPER_ADMIN') return true;
  // Ladder roles (Assistants, Interns …): their department role's permission, unless it decides something.
  if (LADDER_ROLES[role]) return roleHasPermission(baseRoleOf(role), permission) && limitPermissions([permission], restrictionOf(role)).length > 0;
  if (!PERMISSION_KEYS.has(permission)) return false;
  return (PERMISSION_ROLES[permission] || []).includes(role);
}

/** The full set of permission keys a role holds (used by the /me endpoint & UI gating). */
export function permissionsForRole(role) {
  return HR_PERMISSIONS.map((p) => p.key).filter((k) => roleHasPermission(role, k));
}

export default { HR_PERMISSIONS, PERMISSION_ROLES, roleHasPermission, permissionsForRole };
