/// The role ladder (mirror of backend/src/config/roleLadder.js): every
/// department has Manager, Officer, Assistant and Intern. Existing codes keep
/// their meaning; new levels act as their department role (the server refuses
/// their decisions), so the app follows that role for homes and menus.
library;

/// The roles grouped as the role picker shows them.
const roleGroups = <(String, List<String>)>[
  ('Leadership', ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER']),
  ('Transport & Operations', ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_ASSISTANT', 'TRANSPORT_INTERN']),
  ('Fuel', ['FUEL_MANAGER', 'FUEL_OFFICER', 'FUEL_ASSISTANT', 'FUEL_INTERN']),
  ('Tracking', ['TRACKING_MANAGER', 'TRACKING_OFFICER', 'TRACKING_ASSISTANT', 'TRACKING_INTERN']),
  ('Workshop', ['WORKSHOP_MANAGER', 'WORKSHOP_OFFICER', 'WORKSHOP_ASSISTANT', 'WORKSHOP_INTERN']),
  ('Procurement', ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_ASSISTANT', 'PROCUREMENT_TRAINEE']),
  ('SHEQ', ['SHEQ_MANAGER', 'SHEQ_OFFICER', 'SHEQ_ASSISTANT', 'SHEQ_INTERN']),
  ('Compliance', ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER', 'COMPLIANCE_ASSISTANT', 'COMPLIANCE_INTERN']),
  ('Finance', ['FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'FINANCE_INTERN']),
  ('Treasury', ['TREASURY_MANAGER', 'TREASURY', 'TREASURY_ASSISTANT', 'TREASURY_INTERN']),
  ('HR & Payroll', ['HR_MANAGER', 'HR_OFFICER', 'HR_ASSISTANT', 'HR_INTERN']),
  ('ICT', ['ICT_ADMIN', 'ICT_TECHNICIAN', 'ICT_ASSISTANT', 'ICT_INTERN']),
  ('General', ['DEPARTMENT_MANAGER', 'EMPLOYEE', 'DRIVER']),
];

/// Every role in picker order.
final allRoleCodes = [for (final g in roleGroups) ...g.$2];

/// English names that follow the ladder (existing codes keep their meaning).
const roleLabels = <String, String>{
  'SUPER_ADMIN': 'Super Admin', 'GCEO': 'Group CEO', 'GCFO': 'Group CFO', 'GENERAL_MANAGER': 'General Manager',
  'DEPARTMENT_MANAGER': 'Department Manager', 'EMPLOYEE': 'Employee', 'DRIVER': 'Driver',
  'TRANSPORT_MANAGER': 'Transport Manager', 'OPERATIONS_MANAGER': 'Operations Manager', 'TRANSPORT_COORDINATOR': 'Transport Officer (Coordinator)',
  'TRANSPORT_ASSISTANT': 'Transport Assistant', 'TRANSPORT_INTERN': 'Transport Intern',
  'FUEL_MANAGER': 'Fuel Manager', 'FUEL_OFFICER': 'Fuel Officer', 'FUEL_ASSISTANT': 'Fuel Assistant', 'FUEL_INTERN': 'Fuel Intern',
  'TRACKING_MANAGER': 'Tracking Manager', 'TRACKING_OFFICER': 'Tracking Officer', 'TRACKING_ASSISTANT': 'Tracking Assistant', 'TRACKING_INTERN': 'Tracking Intern',
  'WORKSHOP_MANAGER': 'Workshop Manager', 'WORKSHOP_OFFICER': 'Workshop Officer', 'WORKSHOP_ASSISTANT': 'Workshop Assistant', 'WORKSHOP_INTERN': 'Workshop Intern',
  'PROCUREMENT_MANAGER': 'Procurement Manager', 'PROCUREMENT_OFFICER': 'Procurement Officer', 'PROCUREMENT_ASSISTANT': 'Procurement Assistant', 'PROCUREMENT_TRAINEE': 'Procurement Intern',
  'SHEQ_MANAGER': 'SHEQ Manager', 'SHEQ_OFFICER': 'SHEQ Officer', 'SHEQ_ASSISTANT': 'SHEQ Assistant', 'SHEQ_INTERN': 'SHEQ Intern',
  'COMPLIANCE_MANAGER': 'Compliance Manager', 'COMPLIANCE_OFFICER': 'Compliance Officer', 'COMPLIANCE_ASSISTANT': 'Compliance Assistant', 'COMPLIANCE_INTERN': 'Compliance Intern',
  'FINANCE_MANAGER': 'Finance Manager', 'FINANCE_OFFICER': 'Finance Officer', 'FINANCE_ASSISTANT': 'Finance Assistant', 'FINANCE_INTERN': 'Finance Intern',
  'TREASURY_MANAGER': 'Treasury Manager', 'TREASURY': 'Treasury Officer', 'TREASURY_ASSISTANT': 'Treasury Assistant', 'TREASURY_INTERN': 'Treasury Intern',
  'HR_MANAGER': 'HR Manager', 'HR_OFFICER': 'HR Officer', 'HR_ASSISTANT': 'HR Assistant', 'HR_INTERN': 'HR Intern',
  'ICT_ADMIN': 'ICT Manager (Administrator)', 'ICT_TECHNICIAN': 'ICT Officer (Technician)', 'ICT_ASSISTANT': 'ICT Assistant', 'ICT_INTERN': 'ICT Intern',
};

/// New levels and the department role each works under.
const ladderBase = <String, String>{
  'TRANSPORT_ASSISTANT': 'TRANSPORT_COORDINATOR', 'TRANSPORT_INTERN': 'TRANSPORT_COORDINATOR', 'FUEL_INTERN': 'FUEL_ASSISTANT',
  'TRACKING_MANAGER': 'TRACKING_OFFICER', 'TRACKING_ASSISTANT': 'TRACKING_OFFICER', 'TRACKING_INTERN': 'TRACKING_OFFICER',
  'WORKSHOP_OFFICER': 'WORKSHOP_MANAGER', 'WORKSHOP_ASSISTANT': 'WORKSHOP_MANAGER', 'WORKSHOP_INTERN': 'WORKSHOP_MANAGER',
  'PROCUREMENT_ASSISTANT': 'PROCUREMENT_OFFICER', 'SHEQ_ASSISTANT': 'SHEQ_OFFICER', 'SHEQ_INTERN': 'SHEQ_OFFICER',
  'COMPLIANCE_ASSISTANT': 'COMPLIANCE_OFFICER', 'COMPLIANCE_INTERN': 'COMPLIANCE_OFFICER', 'FINANCE_INTERN': 'FINANCE_ASSISTANT',
  'TREASURY_MANAGER': 'TREASURY', 'TREASURY_ASSISTANT': 'TREASURY', 'TREASURY_INTERN': 'TREASURY',
  'HR_OFFICER': 'HR_MANAGER', 'HR_ASSISTANT': 'HR_MANAGER', 'HR_INTERN': 'HR_MANAGER', 'ICT_ASSISTANT': 'ICT_TECHNICIAN', 'ICT_INTERN': 'ICT_TECHNICIAN',
};

/// The role the app works with for a user's role: their department role for new levels (pure).
String workingRole(String role, {String? baseRole}) => baseRole ?? ladderBase[role] ?? role;
