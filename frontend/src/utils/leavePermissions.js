// UI-side mirror of the backend leave permissions. The backend enforces every
// check; this only decides which buttons/tabs to show. Prefers the server list
// from /auth/me (user.hrPermissions, which includes leave.* keys) when present.
const LEAVE_PERMISSION_ROLES = {
  'leave.self.view': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN'],
  'leave.self.apply': ['EMPLOYEE', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN'],
  'leave.team.view': ['DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER'],
  'leave.team.approve': ['DEPARTMENT_MANAGER', 'ICT_ADMIN'],
  'leave.hr.manage': ['HR_MANAGER', 'ICT_ADMIN'],
  'leave.policy.manage': ['ICT_ADMIN', 'HR_MANAGER'],
  'leave.balance.adjust': ['ICT_ADMIN', 'HR_MANAGER'],
  'leave.report.view': ['DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER'],
};

export function hasLeavePermission(user, key) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (Array.isArray(user.hrPermissions)) return user.hrPermissions.includes(key);
  return (LEAVE_PERMISSION_ROLES[key] || []).includes(user.role);
}

export function canApproveLeave(user) {
  return hasLeavePermission(user, 'leave.team.approve') || hasLeavePermission(user, 'leave.hr.manage');
}

export default hasLeavePermission;
