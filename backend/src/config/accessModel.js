// The canonical access model seeded into the dynamic RBAC tables. Kept as pure
// data so it can be unit-tested and diffed without a database.

// ── Permission catalogue (module.action) ─────────────────────────────────────
export const EXECUTIVE_ACCESS = {
  GENERAL_MANAGER: ['self.profile.view', 'self.ticket.create', 'self.asset.view', 'ict.dashboard.view', 'ict.asset.view', 'sheq.dashboard.view', 'sheq.case.view', 'sheq.fleet_safety.view', 'sheq.report.export', 'workshop.view'],
  GCEO: ['self.profile.view', 'self.ticket.create', 'self.asset.view', 'ict.dashboard.view', 'ict.asset.view', 'sheq.dashboard.view', 'sheq.case.view', 'sheq.fleet_safety.view', 'sheq.report.export', 'workshop.view', 'system.audit.view'],
  GCFO: ['self.profile.view', 'self.ticket.create', 'self.asset.view', 'ict.dashboard.view', 'ict.asset.view', 'sheq.dashboard.view', 'sheq.case.view', 'sheq.fleet_safety.view', 'sheq.report.export', 'workshop.view', 'system.audit.view'],
};

export const PERMISSIONS = [
  ['workshop.view', 'workshop', 'view'],
  // Self-service
  ['self.profile.view', 'self', 'view'], ['self.payslip.view', 'self', 'view'],
  ['self.leave.request', 'self', 'request'], ['self.advance.request', 'self', 'request'],
  ['self.ticket.create', 'self', 'create'], ['self.asset.view', 'self', 'view'],
  // HR
  ['hr.dashboard.view', 'hr', 'view'], ['hr.employee.view', 'hr', 'view'], ['hr.employee.create', 'hr', 'create'],
  ['hr.employee.update', 'hr', 'update'], ['hr.employee.document', 'hr', 'document'], ['hr.employee.provision', 'hr', 'provision'],
  ['hr.driver.view', 'hr', 'view'], ['hr.payroll.prepare', 'hr', 'prepare'],
  // ICT
  ['ict.dashboard.view', 'ict', 'view'], ['ict.ticket.view', 'ict', 'view'], ['ict.ticket.manage', 'ict', 'manage'],
  ['ict.asset.view', 'asset', 'view'], ['ict.asset.manage', 'asset', 'manage'], ['ict.inventory.manage', 'inventory', 'manage'],
  // The rest of ICT, each on its own (the ICT Admin holds every ict.* permission as module manager).
  ['ict.category.manage', 'asset', 'manage'], ['ict.printer.manage', 'ict', 'manage'], ['ict.maintenance.manage', 'ict', 'manage'],
  ['ict.knowledge.manage', 'ict', 'manage'], ['ict.subscription.manage', 'ict', 'manage'], ['ict.vendor.manage', 'ict', 'manage'],
  ['ict.project.manage', 'ict', 'manage'], ['ict.purchase.request', 'ict', 'request'], ['ict.purchase.order', 'ict', 'manage', 'SENSITIVE'],
  ['ict.renewal.view', 'ict', 'view'], ['ict.renewal.manage', 'ict', 'manage'], ['ict.report.view', 'ict', 'view'],
  // The mobile app register: every phone the app is on, who uses it and when.
  ['ict.device.view', 'ict', 'view'],
  // Finance / Treasury
  ['finance.dashboard.view', 'finance', 'view'], ['finance.payment.review', 'finance', 'review'],
  ['treasury.dashboard.view', 'treasury', 'view'], ['treasury.payment.prepare', 'treasury', 'prepare'],
  ['treasury.payment.execute', 'treasury', 'execute', 'SENSITIVE'],
  // Fleet
  ['fleet.dashboard.view', 'fleet', 'view'], ['fleet.trip.manage', 'fleet', 'manage'], ['fleet.driver.view', 'fleet', 'view'],
  // SHEQ
  ['sheq.dashboard.view', 'sheq', 'view'], ['sheq.case.view', 'sheq', 'view'], ['sheq.case.manage', 'sheq', 'manage'],
  ['sheq.case.assign', 'sheq', 'assign'], ['sheq.investigation.manage', 'sheq', 'manage'], ['sheq.capa.manage', 'sheq', 'manage'],
  ['sheq.capa.verify', 'sheq', 'verify', 'SENSITIVE'], ['sheq.risk.manage', 'sheq', 'manage'], ['sheq.inspection.manage', 'sheq', 'manage'],
  ['sheq.training.manage', 'sheq', 'manage'], ['sheq.fleet_safety.view', 'sheq', 'view'], ['sheq.settings.manage', 'sheq', 'manage', 'SENSITIVE'],
  ['sheq.report.export', 'sheq', 'export'],
  // Access administration
  ['access.user.view', 'access', 'view'], ['access.user.manage', 'access', 'manage', 'SENSITIVE'],
  ['access.role.manage', 'access', 'manage', 'CRITICAL'], ['access.authority.manage', 'access', 'manage', 'CRITICAL'],
  ['access.company.manage', 'access', 'manage', 'SENSITIVE'],
  // System
  ['system.config.manage', 'system', 'manage', 'CRITICAL'], ['system.audit.view', 'system', 'view', 'SENSITIVE'],
].map(([code, module, action, sensitivity = 'NORMAL']) => ({ code, module, action, sensitivity }));

// ── Roles by category ────────────────────────────────────────────────────────
// perms: array of permission codes, or '*' handled specially by the resolver.
export const ROLES = [
  // SYSTEM
  { code: 'SUPER_ADMIN', name: 'Super Administrator', category: 'SYSTEM', system: true, hr: false, authority: false, perms: '*' },
  { code: 'TECHNICAL_ADMIN', name: 'Technical Administrator', category: 'SYSTEM', system: true, hr: false, authority: false, perms: '*' },
  { code: 'USER_ADMIN', name: 'User Administrator', category: 'SYSTEM', system: true, hr: false, authority: false, perms: ['access.user.view', 'access.user.manage', 'access.company.manage'] },
  { code: 'SECURITY_ADMIN', name: 'Security Administrator', category: 'SYSTEM', system: true, hr: false, authority: false, perms: ['system.audit.view', 'access.user.view'] },
  { code: 'SYSTEM_AUDITOR', name: 'System Auditor', category: 'SYSTEM', system: true, hr: false, authority: false, perms: ['system.audit.view', 'hr.dashboard.view', 'finance.dashboard.view'] },
  // OPERATIONAL
  { code: 'EMPLOYEE_SELF_SERVICE', name: 'Employee', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view', 'self.payslip.view', 'self.leave.request', 'self.advance.request', 'self.ticket.create', 'self.asset.view'] },
  { code: 'DRIVER', name: 'Driver', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view', 'self.payslip.view', 'self.leave.request', 'self.advance.request', 'fleet.dashboard.view', 'self.ticket.create'] },
  { code: 'HR_OFFICER', name: 'HR Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['hr.dashboard.view', 'hr.employee.view', 'hr.employee.create', 'hr.employee.update', 'hr.employee.document', 'hr.driver.view'] },
  { code: 'HR_MANAGER', name: 'HR Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['hr.dashboard.view', 'hr.employee.view', 'hr.employee.create', 'hr.employee.update', 'hr.employee.document', 'hr.employee.provision', 'hr.driver.view', 'hr.payroll.prepare', 'access.authority.manage'] },
  { code: 'ICT_SUPPORT', name: 'ICT Support Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: [
    // Issues, assets (register, edit, assign and take back: deleting and bulk import stay with the ICT Admin),
    // stock, printers and toners, maintenance, the knowledge base; raising ICT purchases and seeing renewals.
    'ict.dashboard.view', 'ict.ticket.view', 'ict.ticket.manage', 'ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage',
    'ict.printer.manage', 'ict.maintenance.manage', 'ict.knowledge.manage', 'ict.purchase.request', 'ict.renewal.view', 'ict.report.view',
  ] },
  { code: 'ICT_ADMIN', name: 'ICT Administrator', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: [
    // All of ICT (module manager: every ict.* permission), plus user accounts and their roles,
    // companies and the audit trail. Super Admin accounts and the Super Admin role stay with Super Admins
    // (services/access/userAdmin.js).
    'ict.dashboard.view', 'ict.ticket.view', 'ict.ticket.manage', 'ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage',
    'access.user.view', 'access.user.manage', 'access.role.manage', 'access.company.manage', 'system.audit.view',
  ] },
  { code: 'ASSET_OFFICER', name: 'Asset Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['ict.asset.view', 'ict.asset.manage', 'ict.inventory.manage'] },
  { code: 'FINANCE_OFFICER', name: 'Finance Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['finance.dashboard.view', 'finance.payment.review'] },
  { code: 'FINANCE_MANAGER', name: 'Finance Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['finance.dashboard.view', 'finance.payment.review', 'treasury.dashboard.view'] },
  { code: 'FINANCE_ASSISTANT', name: 'Finance Assistant', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['finance.dashboard.view', 'treasury.dashboard.view'] },
  { code: 'TREASURY_OFFICER', name: 'Treasury Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['treasury.dashboard.view', 'treasury.payment.prepare'] },
  { code: 'TRANSPORT_COORDINATOR', name: 'Transport Coordinator', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['fleet.dashboard.view', 'fleet.trip.manage', 'fleet.driver.view'] },
  { code: 'TRANSPORT_MANAGER', name: 'Transport Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['fleet.dashboard.view', 'fleet.trip.manage', 'fleet.driver.view'] },
  { code: 'OPERATIONS_MANAGER', name: 'Operations Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['fleet.dashboard.view', 'fleet.trip.manage', 'fleet.driver.view'] },
  { code: 'SHEQ_OFFICER', name: 'SHEQ Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['sheq.dashboard.view', 'sheq.case.view', 'sheq.case.manage', 'sheq.investigation.manage', 'sheq.capa.manage', 'sheq.risk.manage', 'sheq.inspection.manage', 'sheq.training.manage', 'sheq.fleet_safety.view', 'sheq.report.export'] },
  { code: 'SHEQ_MANAGER', name: 'SHEQ Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['sheq.dashboard.view', 'sheq.case.view', 'sheq.case.manage', 'sheq.case.assign', 'sheq.investigation.manage', 'sheq.capa.manage', 'sheq.capa.verify', 'sheq.risk.manage', 'sheq.inspection.manage', 'sheq.training.manage', 'sheq.fleet_safety.view', 'sheq.settings.manage', 'sheq.report.export'] },
  // Procurement team (services/procurement/procurement.service.js PROCUREMENT_* lists decide what each does).
  { code: 'PROCUREMENT_MANAGER', name: 'Procurement Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['self.profile.view'] },
  { code: 'PROCUREMENT_OFFICER', name: 'Procurement Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view'] },
  { code: 'PROCUREMENT_TRAINEE', name: 'Procurement Trainee (Intern)', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view'] },
  // Fuel team: what each does in the Fuel module comes from its fleet bundle (config/fleetPermissions.js).
  { code: 'FUEL_MANAGER', name: 'Fuel Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['self.profile.view', 'fleet.dashboard.view'] },
  { code: 'FUEL_OFFICER', name: 'Fuel Officer', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view', 'fleet.dashboard.view'] },
  { code: 'FUEL_ASSISTANT', name: 'Fuel Assistant', category: 'OPERATIONAL', system: false, hr: true, authority: false, perms: ['self.profile.view', 'fleet.dashboard.view'] },
  { code: 'DEPARTMENT_MANAGER', name: 'Department Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['self.profile.view', 'hr.dashboard.view'] },
  { code: 'EXECUTIVE_VIEWER', name: 'Executive Read-only Viewer', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms: ['self.profile.view', 'hr.dashboard.view', 'hr.employee.view', 'ict.dashboard.view', 'ict.ticket.view', 'ict.asset.view', 'finance.dashboard.view', 'treasury.dashboard.view', 'fleet.dashboard.view', 'fleet.driver.view', 'sheq.dashboard.view', 'sheq.case.view', 'sheq.fleet_safety.view', 'system.audit.view'] },
  // AUTHORITY (grant approval power via AuthorityAssignment, not module access)
  ...Object.entries(EXECUTIVE_ACCESS).map(([code, perms]) => ({ code, name: code === 'GCEO' ? 'Group Chief Executive Officer' : code === 'GCFO' ? 'Group Chief Financial Officer' : 'General Manager', category: 'OPERATIONAL', system: false, hr: false, authority: false, perms })),
  { code: 'FINANCE_MANAGER_AUTHORITY', name: 'Finance Manager Authority', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
  { code: 'GENERAL_MANAGER_AUTHORITY', name: 'General Manager Authority', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
  { code: 'GCFO_AUTHORITY', name: 'GCFO Authority', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
  { code: 'GCEO_AUTHORITY', name: 'GCEO Authority', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
  { code: 'PAYROLL_FINAL_APPROVER', name: 'Payroll Final Approver', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
  { code: 'TREASURY_FINAL_APPROVER', name: 'Treasury Final Approver', category: 'AUTHORITY', system: false, hr: false, authority: true, perms: [] },
];

// ── Access templates → roles ─────────────────────────────────────────────────
export const TEMPLATES = [
  { code: 'EMPLOYEE_SELF_SERVICE', name: 'Employee Self-Service', dashboard: 'EMPLOYEE', roles: ['EMPLOYEE_SELF_SERVICE'] },
  { code: 'DRIVER_SELF_SERVICE', name: 'Driver Self-Service', dashboard: 'DRIVER', roles: ['EMPLOYEE_SELF_SERVICE', 'DRIVER'] },
  { code: 'ICT_SUPPORT_OFFICER', name: 'ICT Support Officer', dashboard: 'ICT', roles: ['EMPLOYEE_SELF_SERVICE', 'ICT_SUPPORT'] },
  { code: 'HR_OFFICER', name: 'HR Officer', dashboard: 'HR', roles: ['EMPLOYEE_SELF_SERVICE', 'HR_OFFICER'] },
  { code: 'HR_MANAGER', name: 'HR Manager', dashboard: 'HR', roles: ['EMPLOYEE_SELF_SERVICE', 'HR_MANAGER'] },
  { code: 'FINANCE_OFFICER', name: 'Finance Officer', dashboard: 'FINANCE', roles: ['EMPLOYEE_SELF_SERVICE', 'FINANCE_OFFICER'] },
  { code: 'FINANCE_MANAGER', name: 'Finance Manager', dashboard: 'FINANCE', roles: ['EMPLOYEE_SELF_SERVICE', 'FINANCE_MANAGER'] },
  { code: 'FINANCE_ASSISTANT', name: 'Finance Assistant', dashboard: 'FINANCE', roles: ['EMPLOYEE_SELF_SERVICE', 'FINANCE_ASSISTANT'] },
  { code: 'TREASURY_OFFICER', name: 'Treasury Officer', dashboard: 'TREASURY', roles: ['EMPLOYEE_SELF_SERVICE', 'TREASURY_OFFICER'] },
  { code: 'TRANSPORT_COORDINATOR', name: 'Transport Coordinator', dashboard: 'FLEET', roles: ['EMPLOYEE_SELF_SERVICE', 'TRANSPORT_COORDINATOR'] },
  { code: 'TRANSPORT_MANAGER', name: 'Transport Manager', dashboard: 'FLEET', roles: ['EMPLOYEE_SELF_SERVICE', 'TRANSPORT_MANAGER'] },
  { code: 'OPERATIONS_MANAGER', name: 'Operations Manager', dashboard: 'FLEET', roles: ['EMPLOYEE_SELF_SERVICE', 'OPERATIONS_MANAGER'] },
  { code: 'SHEQ_OFFICER', name: 'SHEQ Officer', dashboard: 'SHEQ', roles: ['EMPLOYEE_SELF_SERVICE', 'SHEQ_OFFICER'] },
  { code: 'SHEQ_MANAGER', name: 'SHEQ Manager', dashboard: 'SHEQ', roles: ['EMPLOYEE_SELF_SERVICE', 'SHEQ_MANAGER'] },
  { code: 'MANAGEMENT_VIEWER', name: 'Management Viewer', dashboard: 'EXECUTIVE', roles: ['EMPLOYEE_SELF_SERVICE', 'DEPARTMENT_MANAGER'] },
];

// Templates HR may NOT assign (must go through ICT/User Admin or executive flow).
export const HR_FORBIDDEN_ROLE_CODES = ['SUPER_ADMIN', 'TECHNICAL_ADMIN', 'USER_ADMIN', 'SECURITY_ADMIN', 'SYSTEM_AUDITOR', 'PAYROLL_FINAL_APPROVER', 'TREASURY_FINAL_APPROVER'];

// ── Legacy enum → dynamic role code(s) ───────────────────────────────────────
export const LEGACY_ROLE_MAP = {
  SUPER_ADMIN: ['SUPER_ADMIN'],
  ICT_ADMIN: ['ICT_ADMIN'],
  ICT_TECHNICIAN: ['ICT_SUPPORT'],
  DEPARTMENT_MANAGER: ['DEPARTMENT_MANAGER'],
  EMPLOYEE: ['EMPLOYEE_SELF_SERVICE'],
  DRIVER: ['EMPLOYEE_SELF_SERVICE', 'DRIVER'],
  TRANSPORT_COORDINATOR: ['EMPLOYEE_SELF_SERVICE', 'TRANSPORT_COORDINATOR'],
  TRANSPORT_MANAGER: ['EMPLOYEE_SELF_SERVICE', 'TRANSPORT_MANAGER'],
  OPERATIONS_MANAGER: ['EMPLOYEE_SELF_SERVICE', 'OPERATIONS_MANAGER'],
  SHEQ_OFFICER: ['EMPLOYEE_SELF_SERVICE', 'SHEQ_OFFICER'],
  SHEQ_MANAGER: ['EMPLOYEE_SELF_SERVICE', 'SHEQ_MANAGER'],
  HR_MANAGER: ['HR_MANAGER'],
  FINANCE_MANAGER: ['FINANCE_MANAGER'],
  FINANCE_OFFICER: ['EMPLOYEE_SELF_SERVICE', 'FINANCE_OFFICER'],
  FINANCE_ASSISTANT: ['EMPLOYEE_SELF_SERVICE', 'FINANCE_ASSISTANT'],
  GENERAL_MANAGER: ['GENERAL_MANAGER'],
  GCFO: ['GCFO'],
  GCEO: ['GCEO'],
  TREASURY: ['TREASURY_OFFICER'],
  WORKSHOP_MANAGER: ['EMPLOYEE_SELF_SERVICE'],
};

// Legacy exec roles that should also receive a seeded ACTIVE AuthorityAssignment
// (per-company) so existing approvers keep working under the new model.
export const LEGACY_AUTHORITY_MAP = {
  GCEO: ['GCEO', 'PAYROLL_FINAL_APPROVER', 'TREASURY_FINAL_APPROVER'],
  GCFO: ['GCFO', 'PAYROLL_FINAL_APPROVER', 'TREASURY_FINAL_APPROVER'],
  GENERAL_MANAGER: ['GENERAL_MANAGER'],
  FINANCE_MANAGER: ['FINANCE_MANAGER'],
};

export default { PERMISSIONS, ROLES, TEMPLATES, HR_FORBIDDEN_ROLE_CODES, LEGACY_ROLE_MAP, LEGACY_AUTHORITY_MAP };
