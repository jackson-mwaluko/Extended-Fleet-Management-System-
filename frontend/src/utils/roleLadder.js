/*
 * The role ladder (mirror of backend/src/config/roleLadder.js): every
 * department has Manager, Officer, Assistant and Intern. Existing role codes
 * keep their meaning; new levels act as their department role, without
 * decisions (the server refuses those). The web follows the department role
 * for menus and homes, and shows the person's own title.
 */
export const DEPARTMENTS = [
  { key: 'TRANSPORT', label: 'Transport & Operations', manager: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'], officer: 'TRANSPORT_COORDINATOR', assistant: 'TRANSPORT_ASSISTANT', intern: 'TRANSPORT_INTERN' },
  { key: 'FUEL', label: 'Fuel', manager: ['FUEL_MANAGER'], officer: 'FUEL_OFFICER', assistant: 'FUEL_ASSISTANT', intern: 'FUEL_INTERN' },
  { key: 'TRACKING', label: 'Tracking', manager: ['TRACKING_MANAGER'], officer: 'TRACKING_OFFICER', assistant: 'TRACKING_ASSISTANT', intern: 'TRACKING_INTERN' },
  { key: 'WORKSHOP', label: 'Workshop', manager: ['WORKSHOP_MANAGER'], officer: 'WORKSHOP_OFFICER', assistant: 'WORKSHOP_ASSISTANT', intern: 'WORKSHOP_INTERN' },
  { key: 'PROCUREMENT', label: 'Procurement', manager: ['PROCUREMENT_MANAGER'], officer: 'PROCUREMENT_OFFICER', assistant: 'PROCUREMENT_ASSISTANT', intern: 'PROCUREMENT_TRAINEE' },
  { key: 'SHEQ', label: 'SHEQ', manager: ['SHEQ_MANAGER'], officer: 'SHEQ_OFFICER', assistant: 'SHEQ_ASSISTANT', intern: 'SHEQ_INTERN' },
  { key: 'COMPLIANCE', label: 'Compliance', manager: ['COMPLIANCE_MANAGER'], officer: 'COMPLIANCE_OFFICER', assistant: 'COMPLIANCE_ASSISTANT', intern: 'COMPLIANCE_INTERN' },
  { key: 'FINANCE', label: 'Finance', manager: ['FINANCE_MANAGER'], officer: 'FINANCE_OFFICER', assistant: 'FINANCE_ASSISTANT', intern: 'FINANCE_INTERN' },
  { key: 'TREASURY', label: 'Treasury', manager: ['TREASURY_MANAGER'], officer: 'TREASURY', assistant: 'TREASURY_ASSISTANT', intern: 'TREASURY_INTERN' },
  { key: 'HR', label: 'HR & Payroll', manager: ['HR_MANAGER'], officer: 'HR_OFFICER', assistant: 'HR_ASSISTANT', intern: 'HR_INTERN' },
  { key: 'ICT', label: 'ICT', manager: ['ICT_ADMIN'], officer: 'ICT_TECHNICIAN', assistant: 'ICT_ASSISTANT', intern: 'ICT_INTERN' },
];
export const EXECUTIVE_ROLES = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'];
export const GENERAL_ROLES = ['DEPARTMENT_MANAGER', 'EMPLOYEE', 'DRIVER'];

export const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin', GCEO: 'Group CEO', GCFO: 'Group CFO', GENERAL_MANAGER: 'General Manager',
  DEPARTMENT_MANAGER: 'Department Manager', EMPLOYEE: 'Employee', DRIVER: 'Driver',
  TRANSPORT_MANAGER: 'Transport Manager', OPERATIONS_MANAGER: 'Operations Manager', TRANSPORT_COORDINATOR: 'Transport Officer (Coordinator)', TRANSPORT_ASSISTANT: 'Transport Assistant', TRANSPORT_INTERN: 'Transport Intern',
  FUEL_MANAGER: 'Fuel Manager', FUEL_OFFICER: 'Fuel Officer', FUEL_ASSISTANT: 'Fuel Assistant', FUEL_INTERN: 'Fuel Intern',
  TRACKING_MANAGER: 'Tracking Manager', TRACKING_OFFICER: 'Tracking Officer', TRACKING_ASSISTANT: 'Tracking Assistant', TRACKING_INTERN: 'Tracking Intern',
  WORKSHOP_MANAGER: 'Workshop Manager', WORKSHOP_OFFICER: 'Workshop Officer', WORKSHOP_ASSISTANT: 'Workshop Assistant', WORKSHOP_INTERN: 'Workshop Intern',
  PROCUREMENT_MANAGER: 'Procurement Manager', PROCUREMENT_OFFICER: 'Procurement Officer', PROCUREMENT_ASSISTANT: 'Procurement Assistant', PROCUREMENT_TRAINEE: 'Procurement Intern',
  SHEQ_MANAGER: 'SHEQ Manager', SHEQ_OFFICER: 'SHEQ Officer', SHEQ_ASSISTANT: 'SHEQ Assistant', SHEQ_INTERN: 'SHEQ Intern',
  COMPLIANCE_MANAGER: 'Compliance Manager', COMPLIANCE_OFFICER: 'Compliance Officer', COMPLIANCE_ASSISTANT: 'Compliance Assistant', COMPLIANCE_INTERN: 'Compliance Intern',
  FINANCE_MANAGER: 'Finance Manager', FINANCE_OFFICER: 'Finance Officer', FINANCE_ASSISTANT: 'Finance Assistant', FINANCE_INTERN: 'Finance Intern',
  TREASURY_MANAGER: 'Treasury Manager', TREASURY: 'Treasury Officer', TREASURY_ASSISTANT: 'Treasury Assistant', TREASURY_INTERN: 'Treasury Intern',
  HR_MANAGER: 'HR Manager', HR_OFFICER: 'HR Officer', HR_ASSISTANT: 'HR Assistant', HR_INTERN: 'HR Intern',
  ICT_ADMIN: 'ICT Manager (Administrator)', ICT_TECHNICIAN: 'ICT Officer (Technician)', ICT_ASSISTANT: 'ICT Assistant', ICT_INTERN: 'ICT Intern',
};

/** New levels and the department role each acts as. */
export const LADDER_BASE = {
  TRANSPORT_ASSISTANT: 'TRANSPORT_COORDINATOR', TRANSPORT_INTERN: 'TRANSPORT_COORDINATOR', FUEL_INTERN: 'FUEL_ASSISTANT',
  TRACKING_MANAGER: 'TRACKING_OFFICER', TRACKING_ASSISTANT: 'TRACKING_OFFICER', TRACKING_INTERN: 'TRACKING_OFFICER',
  WORKSHOP_OFFICER: 'WORKSHOP_MANAGER', WORKSHOP_ASSISTANT: 'WORKSHOP_MANAGER', WORKSHOP_INTERN: 'WORKSHOP_MANAGER',
  PROCUREMENT_ASSISTANT: 'PROCUREMENT_OFFICER', SHEQ_ASSISTANT: 'SHEQ_OFFICER', SHEQ_INTERN: 'SHEQ_OFFICER',
  COMPLIANCE_ASSISTANT: 'COMPLIANCE_OFFICER', COMPLIANCE_INTERN: 'COMPLIANCE_OFFICER', FINANCE_INTERN: 'FINANCE_ASSISTANT',
  TREASURY_MANAGER: 'TREASURY', TREASURY_ASSISTANT: 'TREASURY', TREASURY_INTERN: 'TREASURY',
  HR_OFFICER: 'HR_MANAGER', HR_ASSISTANT: 'HR_MANAGER', HR_INTERN: 'HR_MANAGER', ICT_ASSISTANT: 'ICT_TECHNICIAN', ICT_INTERN: 'ICT_TECHNICIAN',
};

export const roleLabel = (role) => ROLE_LABELS[role] || String(role || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** Each role's level in its department (pure). */
export function roleLevel(role) {
  for (const d of DEPARTMENTS) {
    if (d.manager.includes(role)) return { department: d.key, level: 'MANAGER' };
    if (d.officer === role) return { department: d.key, level: 'OFFICER' };
    if (d.assistant === role) return { department: d.key, level: 'ASSISTANT' };
    if (d.intern === role) return { department: d.key, level: 'INTERN' };
  }
  return { department: null, level: EXECUTIVE_ROLES.includes(role) ? 'EXECUTIVE' : null };
}

/** The roles grouped as the role picker shows them: leadership, each department top-down, then everyone else (pure). */
export const ROLE_GROUPS = [
  { label: 'Leadership', roles: EXECUTIVE_ROLES },
  ...DEPARTMENTS.map((d) => ({ label: d.label, roles: [...d.manager, d.officer, d.assistant, d.intern] })),
  { label: 'General', roles: GENERAL_ROLES },
];

/**
 * The signed-in user as the web uses it: a new level works under its
 * department role (menus, homes), keeping its own title in `actualRole`.
 */
export function uiUser(user) {
  if (!user) return user;
  const actual = user.actualRole || user.role;
  const base = user.baseRole || LADDER_BASE[actual];
  if (!base || base === actual) return user;
  return { ...user, actualRole: actual, role: base, roleLabel: user.roleLabel || roleLabel(actual) };
}
