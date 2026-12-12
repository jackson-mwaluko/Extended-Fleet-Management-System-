// UI-side mirror of the backend attendance permissions. The backend enforces
// every check; this only decides which buttons/tabs to show.
const ATTENDANCE_PERMISSION_ROLES = {
  'attendance.self.view': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'attendance.self.correct': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO'],
  'attendance.team.view': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'HR_MANAGER'],
  'attendance.team.manage': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER'],
  'attendance.hr.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'attendance.shift.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'attendance.overtime.approve': ['DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'HR_MANAGER'],
  'attendance.report.view': ['DEPARTMENT_MANAGER', 'HR_MANAGER', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'GCFO', 'GCEO'],
};

export function can(user, key) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (Array.isArray(user.hrPermissions) && user.hrPermissions.length) return user.hrPermissions.includes(key);
  return (ATTENDANCE_PERMISSION_ROLES[key] || []).includes(user.role);
}
export const canManageTeam = (user) => can(user, 'attendance.team.manage') || can(user, 'attendance.hr.manage');
export const canApproveOvertime = (user) => can(user, 'attendance.overtime.approve');
export const canManageShifts = (user) => can(user, 'attendance.shift.manage');
export default can;
