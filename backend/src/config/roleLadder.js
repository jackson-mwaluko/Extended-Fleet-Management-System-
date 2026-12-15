/*
 * Every department has the same four levels: Manager, Officer, Assistant and
 * Intern. Existing roles keep their codes (they are on every account and in
 * hundreds of access checks); only their labels follow the ladder. New roles
 * act as their department's existing role for access, with limits:
 *
 *   restriction 'decide-none' — the base role's work without decisions
 *     (approve, reject, release, settings, delete …): new Officers built on a
 *     Manager role, and every Assistant.
 *   restriction 'intern' — view the department, and add notes, comments,
 *     documents and photos; their own self-service as staff.
 *   restriction null — the base role's full access (a new Manager over an
 *     existing Officer-only department, e.g. Treasury).
 *
 * The request guard in middleware/auth.js applies this; /auth/me tells the
 * apps the base role so menus and homes follow the department.
 */

/** Departments in the order the role list shows them, with their four levels. */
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

/** Roles outside the departments: leadership first, then everyone else. */
export const EXECUTIVE_ROLES = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'];
export const GENERAL_ROLES = ['DEPARTMENT_MANAGER', 'EMPLOYEE', 'DRIVER'];

/** Every role's label. Existing codes keep their meaning; their labels follow the ladder. */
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

/**
 * The roles added for the ladder: which existing role each acts as, and its limit.
 * Roles not listed here are existing roles with their own access rules.
 */
export const LADDER_ROLES = {
  TRANSPORT_ASSISTANT: { base: 'TRANSPORT_COORDINATOR', restriction: 'decide-none' },
  TRANSPORT_INTERN: { base: 'TRANSPORT_COORDINATOR', restriction: 'intern' },
  FUEL_INTERN: { base: 'FUEL_ASSISTANT', restriction: 'intern' },
  TRACKING_MANAGER: { base: 'TRACKING_OFFICER', restriction: null },
  TRACKING_ASSISTANT: { base: 'TRACKING_OFFICER', restriction: 'decide-none' },
  TRACKING_INTERN: { base: 'TRACKING_OFFICER', restriction: 'intern' },
  WORKSHOP_OFFICER: { base: 'WORKSHOP_MANAGER', restriction: 'decide-none' },
  WORKSHOP_ASSISTANT: { base: 'WORKSHOP_MANAGER', restriction: 'decide-none' },
  WORKSHOP_INTERN: { base: 'WORKSHOP_MANAGER', restriction: 'intern' },
  PROCUREMENT_ASSISTANT: { base: 'PROCUREMENT_OFFICER', restriction: 'decide-none' },
  SHEQ_ASSISTANT: { base: 'SHEQ_OFFICER', restriction: 'decide-none' },
  SHEQ_INTERN: { base: 'SHEQ_OFFICER', restriction: 'intern' },
  COMPLIANCE_ASSISTANT: { base: 'COMPLIANCE_OFFICER', restriction: 'decide-none' },
  COMPLIANCE_INTERN: { base: 'COMPLIANCE_OFFICER', restriction: 'intern' },
  FINANCE_INTERN: { base: 'FINANCE_ASSISTANT', restriction: 'intern' },
  TREASURY_MANAGER: { base: 'TREASURY', restriction: null },
  TREASURY_ASSISTANT: { base: 'TREASURY', restriction: 'decide-none' },
  TREASURY_INTERN: { base: 'TREASURY', restriction: 'intern' },
  HR_OFFICER: { base: 'HR_MANAGER', restriction: 'decide-none' },
  HR_ASSISTANT: { base: 'HR_MANAGER', restriction: 'decide-none' },
  HR_INTERN: { base: 'HR_MANAGER', restriction: 'intern' },
  ICT_ASSISTANT: { base: 'ICT_TECHNICIAN', restriction: 'decide-none' },
  ICT_INTERN: { base: 'ICT_TECHNICIAN', restriction: 'intern' },
};

/** The role a user's access is worked out with (pure). */
export const baseRoleOf = (role) => LADDER_ROLES[role]?.base || role;
/** A ladder role's limit, or null (pure). */
export const restrictionOf = (role) => LADDER_ROLES[role]?.restriction || null;

/** Each role's level and department (pure). */
export function roleLevel(role) {
  for (const d of DEPARTMENTS) {
    if (d.manager.includes(role)) return { department: d.key, level: 'MANAGER' };
    if (d.officer === role) return { department: d.key, level: 'OFFICER' };
    if (d.assistant === role) return { department: d.key, level: 'ASSISTANT' };
    if (d.intern === role) return { department: d.key, level: 'INTERN' };
  }
  return { department: null, level: EXECUTIVE_ROLES.includes(role) ? 'EXECUTIVE' : null };
}

/* ── What a limited role may do ──────────────────────────────────────────── */

// Words in a request path that mean a decision. Checked on whole path words.
const DECISION_WORDS = new Set([
  'approve', 'approved', 'approval', 'decide', 'decision', 'reject', 'release', 'authorize', 'authorise', 'authorization',
  'override', 'final', 'finalize', 'finalise', 'disburse', 'settings', 'setting', 'config', 'configure', 'configuration',
  'lock', 'unlock', 'void', 'waive', 'close', 'reopen', 'cancel', 'reverse', 'signoff', 'award', 'permissions', 'roles', 'chains',
  'escalate', 'recall', 'pay', 'payments', 'bulk', 'import', 'purge', 'archive', 'restore',
]);
// Paths every member of staff uses for themselves (sign in, their own leave, pay, attendance, chat …).
const SELF_SERVICE = [
  /^\/api\/auth\//, /^\/api\/preferences\//, /^\/api\/notifications/, /^\/api\/notes/, /^\/api\/chat/, /^\/api\/i18n\//,
  /^\/api\/ai\//, /^\/api\/push/, /^\/api\/attendance\/punch/, /^\/api\/attendance\/me/, /^\/api\/leave\/requests\/?$/,
  /^\/api\/leave\/requests\/[^/]+\/(submit|cancel|attachments?)$/, /^\/api\/advances\/?$/, /^\/api\/advances\/[^/]+\/submit$/,
  /^\/api\/loans\/?$/, /^\/api\/loans\/[^/]+\/submit$/, /^\/api\/issues/, /^\/api\/report/, /^\/api\/profile/, /^\/api\/users\/me/,
  /^\/api\/procurement\/requests\/?$/, /^\/api\/sync/,
];
// What an Intern may add: notes, comments, documents and photos.
const INTERN_WORDS = new Set(['comment', 'comments', 'note', 'notes', 'document', 'documents', 'attachment', 'attachments', 'photo', 'photos', 'upload', 'uploads', 'evidence', 'messages']);
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

const words = (path) => String(path || '').split('?')[0].toLowerCase().split(/[/_.-]+/).filter(Boolean);

/**
 * Why a limited role may not make this request, or null when it may (pure).
 * Reads are always allowed (the base role's checks still apply); so is the
 * person's own self-service.
 */
export function ladderRefusal(role, method, path) {
  const restriction = restrictionOf(role);
  if (!restriction || READS.has(String(method).toUpperCase())) return null;
  const clean = String(path || '').split('?')[0];
  if (SELF_SERVICE.some((re) => re.test(clean))) return null;
  const w = words(clean);
  const label = ROLE_LABELS[role] || role;
  if (String(method).toUpperCase() === 'DELETE' || w.some((x) => DECISION_WORDS.has(x))) {
    return `${label}s cannot approve, decide, delete or change settings. Ask your manager.`;
  }
  if (restriction === 'intern' && !w.some((x) => INTERN_WORDS.has(x))) {
    return `${label}s can view, and add notes, comments, documents and photos. Ask an officer to make this change.`;
  }
  return null;
}

/* ── Permission lists for a limited role ─────────────────────────────────── */

// A permission that decides something (approve, release, settings …), by any segment of its key.
const DECISION_PERMISSION = /(^|\.)(approve|decide|authorize|authority|release|override|settings|configure|config|disburse|final|lock|close|reopen|cancel|retire|delete|verify|offer|waive)(\.|$)/;
// What an Intern keeps: views, their own self-service, and asking or recording.
const INTERN_PERMISSION = /(^self\.|\.self\.|\.(view|viewlive|create|request|submit|apply|report|explain)$)/;

/** A permission list cut down to what a limited role may do (pure). */
export function limitPermissions(permissions, restriction) {
  const list = [...new Set(permissions || [])].filter((p) => p !== '*');
  if (restriction === 'decide-none') return list.filter((p) => !DECISION_PERMISSION.test(p));
  if (restriction === 'intern') return list.filter((p) => INTERN_PERMISSION.test(p) && !DECISION_PERMISSION.test(p));
  return [...new Set(permissions || [])];
}
