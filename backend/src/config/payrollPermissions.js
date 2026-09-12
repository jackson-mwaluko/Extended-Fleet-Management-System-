// Payroll permissions are CONFIDENTIAL and grant-based. They are deliberately
// NOT part of the role system in config/permissions.js: holding an admin role
// (even SUPER_ADMIN) grants NO payroll access. Access is assigned explicitly via
// PayrollAccessGrant records and checked in utils/payrollAccess.js. This enforces
// the separation of technical administration from payroll/salary/bank/statutory
// business access required by the payroll specification.

export const PAYROLL_PERMISSIONS = [
  { key: 'payroll.configure', category: 'Configuration', description: 'Configure payroll settings, periods and components' },
  { key: 'payroll.statutory.configure', category: 'Configuration', description: 'Configure statutory rules, tax bands and authorities' },
  { key: 'payroll.salary.view', category: 'Salary', description: 'View salaries and salary structures' },
  { key: 'payroll.salary.manage', category: 'Salary', description: 'Create / edit salary structures' },
  { key: 'payroll.bank.view', category: 'Bank', description: 'View employee bank accounts' },
  { key: 'payroll.bank.manage', category: 'Bank', description: 'Manage / verify employee bank accounts' },
  { key: 'payroll.identity.verify', category: 'Identity', description: 'Verify identity and approve name variations' },
  { key: 'payroll.run.create', category: 'Processing', description: 'Create payroll runs' },
  { key: 'payroll.run.import', category: 'Processing', description: 'Import payroll inputs' },
  { key: 'payroll.run.calculate', category: 'Processing', description: 'Calculate payroll' },
  { key: 'payroll.run.review', category: 'Processing', description: 'Review payroll and exceptions' },
  { key: 'payroll.driverinput.manage', category: 'Driver', description: 'Manage driver rates and trip inputs' },
  { key: 'payroll.tripinput.approve', category: 'Driver', description: 'Approve driver trip payroll inputs' },
  { key: 'payroll.hr.approve', category: 'Approval', description: 'HR review / verification of payroll' },
  { key: 'payroll.finance.approve', category: 'Approval', description: 'Finance Manager review of payroll' },
  { key: 'payroll.gm.approve', category: 'Approval', description: 'General Manager operational approval of payroll before final approval' },
  { key: 'payroll.final.approve', category: 'Approval', description: 'Final payroll approval (GCFO / GCEO)' },
  { key: 'payroll.lock', category: 'Approval', description: 'Lock payroll' },
  { key: 'payroll.reverse', category: 'Corrections', description: 'Reverse payroll' },
  { key: 'payroll.amend', category: 'Corrections', description: 'Amend / supplementary payroll' },
  { key: 'payroll.payslip.view.self', category: 'Payslip', description: 'View own payslips (implicit for employees)' },
  { key: 'payroll.payslip.view.all', category: 'Payslip', description: 'View all payslips' },
  { key: 'payroll.report.view', category: 'Reporting', description: 'View payroll reports' },
  { key: 'payroll.statutorystatement.generate', category: 'Reporting', description: 'Generate statutory statements' },
  { key: 'payroll.bankfile.generate', category: 'Payments', description: 'Generate bank payment files' },
  { key: 'payroll.journal.generate', category: 'Reporting', description: 'Generate payroll journals' },
  { key: 'payroll.payment.mark', category: 'Payments', description: 'Mark payments as submitted / paid' },
  { key: 'payroll.remittance.manage', category: 'Statutory', description: 'Manage statutory remittances' },
];

export const PAYROLL_PERMISSION_KEYS = new Set(PAYROLL_PERMISSIONS.map((p) => p.key));

export function isPayrollPermission(key) {
  return PAYROLL_PERMISSION_KEYS.has(key);
}

export default { PAYROLL_PERMISSIONS, PAYROLL_PERMISSION_KEYS, isPayrollPermission };
