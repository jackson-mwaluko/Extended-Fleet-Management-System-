// Treasury permissions are CONFIDENTIAL and grant-based. Exactly like Payroll
// (config/payrollPermissions.js) they are deliberately NOT part of the role
// system in config/permissions.js: holding an admin role — even SUPER_ADMIN by
// role alone — confers NO treasury access. Access is assigned explicitly via
// TreasuryAccessGrant records and checked in utils/treasuryAccess.js.
//
// This enforces the separation required by the Treasury specification:
//   technical administration  ≠  treasury operational access
//   finance review            ≠  payment approval
//   bank-account access       ≠  cash-position access
//   payroll payment access    ≠  payment execution
// A single user may hold several permissions (and several roles) — authority is
// the union of their active grants, never their role rank.
//
// NOTE: SUPER_ADMIN is treated as all-access in utils/treasuryAccess.js because
// the platform owner explicitly requires "super admin sees all". Every other
// role starts with nothing until granted.

export const TREASURY_PERMISSIONS = [
  { key: 'treasury.dashboard.view', category: 'Dashboard', description: 'View the treasury dashboard' },

  { key: 'treasury.bankaccount.view', category: 'Bank Accounts', description: 'View company bank accounts (masked)' },
  { key: 'treasury.bankaccount.manage', category: 'Bank Accounts', description: 'Create / edit company bank accounts' },
  { key: 'treasury.bankbalance.view', category: 'Bank Accounts', description: 'View bank balances' },
  { key: 'treasury.cashposition.view', category: 'Cash', description: 'View daily cash position' },

  { key: 'treasury.payment.create', category: 'Payments', description: 'Create payment requests' },
  { key: 'treasury.payment.edit', category: 'Payments', description: 'Edit draft/returned payment requests' },
  { key: 'treasury.payment.submit', category: 'Payments', description: 'Submit payment requests for approval' },
  { key: 'treasury.payment.finance.review', category: 'Approval', description: 'Finance Manager review of payments' },
  { key: 'treasury.payment.gm.approve', category: 'Approval', description: 'General Manager approval of payments' },
  { key: 'treasury.payment.final.approve', category: 'Approval', description: 'Final approval (GCFO / GCEO)' },
  { key: 'treasury.payment.emergency.approve', category: 'Approval', description: 'Fast-approve small emergency payments up to the configured limit' },
  { key: 'treasury.payment.reject', category: 'Approval', description: 'Reject a payment request' },
  { key: 'treasury.payment.return', category: 'Approval', description: 'Return a payment request for correction' },
  { key: 'treasury.payment.reverse', category: 'Payments', description: 'Request / record a payment reversal' },
  { key: 'treasury.payment.cancel', category: 'Payments', description: 'Cancel a payment request' },
  { key: 'treasury.payment.execute', category: 'Execution', description: 'Execute / process payments' },
  { key: 'treasury.payment.markpaid', category: 'Execution', description: 'Mark payments paid / partially paid' },
  { key: 'treasury.payment.prepare', category: 'Execution', description: 'Prepare payments (Treasury Officer)' },
  { key: 'treasury.payment.verify', category: 'Execution', description: 'Verify prepared payments (Treasurer / Manager)' },
  { key: 'treasury.payment.supportingdocument.view', category: 'Documents', description: 'View supporting documents' },
  { key: 'treasury.payment.supportingdocument.manage', category: 'Documents', description: 'Upload / manage supporting documents' },

  { key: 'treasury.beneficiary.view', category: 'Beneficiaries', description: 'View beneficiaries (bank details masked)' },
  { key: 'treasury.beneficiary.manage', category: 'Beneficiaries', description: 'Create / edit / verify beneficiaries' },

  { key: 'treasury.payroll.receive', category: 'Payroll', description: 'Receive payroll into treasury (totals only)' },
  { key: 'treasury.payroll.pay', category: 'Payroll', description: 'Pay payroll batches' },
  { key: 'treasury.payroll.salary.view', category: 'Payroll', description: 'Drill into individual employee salary detail' },

  { key: 'treasury.paymentbatch.create', category: 'Batches', description: 'Create payment batches' },
  { key: 'treasury.paymentbatch.approve', category: 'Batches', description: 'Approve payment batches' },
  { key: 'treasury.bankfile.generate', category: 'Batches', description: 'Generate bank payment files' },

  { key: 'treasury.bankstatement.import', category: 'Reconciliation', description: 'Import bank statements' },
  { key: 'treasury.reconciliation.manage', category: 'Reconciliation', description: 'Manage bank reconciliation' },

  { key: 'treasury.cashflow.view', category: 'Cash Flow', description: 'View cash-flow forecasts' },
  { key: 'treasury.cashflow.manage', category: 'Cash Flow', description: 'Manage cash-flow forecasts' },
  { key: 'treasury.pettycash.manage', category: 'Petty Cash', description: 'Manage petty cash' },
  { key: 'treasury.advance.manage', category: 'Advances', description: 'Manage cash advances' },

  { key: 'treasury.report.view', category: 'Reporting', description: 'View treasury reports' },
  { key: 'treasury.report.export', category: 'Reporting', description: 'Export treasury reports (PDF / Excel / CSV)' },
  { key: 'treasury.audit.view', category: 'Audit', description: 'View treasury audit logs' },
  { key: 'treasury.configuration.manage', category: 'Configuration', description: 'Manage treasury configuration & approval rules' },
];

export const TREASURY_PERMISSION_KEYS = new Set(TREASURY_PERMISSIONS.map((p) => p.key));

export function isTreasuryPermission(key) {
  return TREASURY_PERMISSION_KEYS.has(key);
}

export default { TREASURY_PERMISSIONS, TREASURY_PERMISSION_KEYS, isTreasuryPermission };
