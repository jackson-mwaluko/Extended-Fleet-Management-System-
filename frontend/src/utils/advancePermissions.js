// UI-side mirror of the backend advance/loan permissions. The backend enforces
// every check; this only decides which buttons/tabs to show. Prefers the server
// list from /auth/me (user.hrPermissions, which includes advance.*/loan.* keys).
const ADVANCE_PERMISSION_ROLES = {
  'advance.self.apply': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'advance.self.view': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'advance.team.review': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER'],
  'advance.hr.review': ['HR_MANAGER'],
  'advance.finance.review': ['FINANCE_MANAGER'],
  'advance.final.approve': ['GCFO', 'GCEO'],
  'advance.disburse': ['TREASURY', 'FINANCE_MANAGER'],
  'advance.configure': ['HR_MANAGER', 'FINANCE_MANAGER', 'ICT_ADMIN'],
  'loan.self.apply': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'loan.manage': ['HR_MANAGER', 'FINANCE_MANAGER'],
  'loan.approve': ['GCFO', 'GCEO', 'FINANCE_MANAGER'],
  'loan.disburse': ['TREASURY'],
  'loan.repayment.manage': ['FINANCE_MANAGER', 'TREASURY'],
  'loan.report.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'GCFO', 'GCEO'],
};

export function can(user, key) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (Array.isArray(user.hrPermissions) && user.hrPermissions.length) return user.hrPermissions.includes(key);
  return (ADVANCE_PERMISSION_ROLES[key] || []).includes(user.role);
}
export const canReviewAdvance = (user) => ['advance.team.review', 'advance.hr.review', 'advance.finance.review', 'advance.final.approve'].some((k) => can(user, k));
export const canManageLoans = (user) => can(user, 'loan.manage') || can(user, 'loan.approve') || can(user, 'loan.disburse');
export default can;
