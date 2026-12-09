// Employee numbers come from one atomic counter (see fleet/employeeReference.service.js);
// the old count()+1 version could hand two requests the same number.
import { nextEmployeeNo } from './fleet/employeeReference.service.js';

export { nextEmployeeNo };

// Default onboarding checklist — mirrors the spec. Reused when a workflow is created.
export const ONBOARDING_TASKS = [
  { key: 'INFO_COLLECTION', title: 'Employee information collection' },
  { key: 'CONTRACT_UPLOAD', title: 'Contract upload' },
  { key: 'COMPANY_EMAIL', title: 'Company email creation' },
  { key: 'ICT_ACCOUNT', title: 'ICT account creation' },
  { key: 'ASSET_REQUEST', title: 'Laptop / asset request' },
  { key: 'ID_CARD', title: 'ID card request' },
  { key: 'PAYROLL_SETUP', title: 'Payroll setup' },
  { key: 'BANK_DETAILS', title: 'Bank-details confirmation' },
  { key: 'POLICY_ACK', title: 'Policy acknowledgement' },
  { key: 'DEPARTMENT_ASSIGN', title: 'Department assignment' },
  { key: 'MANAGER_ASSIGN', title: 'Manager assignment' },
  { key: 'BIOMETRIC', title: 'Biometric attendance registration' },
  { key: 'ORIENTATION', title: 'Orientation checklist' },
];

// Default offboarding checklist — mirrors the spec.
export const OFFBOARDING_TASKS = [
  { key: 'REQUEST', title: 'Resignation / termination request' },
  { key: 'NOTICE_PERIOD', title: 'Notice period' },
  { key: 'EXIT_INTERVIEW', title: 'Exit interview' },
  { key: 'ASSET_RETURN', title: 'Asset return' },
  { key: 'ACCOUNT_DEACTIVATION', title: 'Account deactivation' },
  { key: 'PAYROLL_CLEARANCE', title: 'Payroll clearance' },
  { key: 'LOAN_CLEARANCE', title: 'Loan clearance' },
  { key: 'ADVANCE_CLEARANCE', title: 'Salary advance clearance' },
  { key: 'DEPARTMENT_CLEARANCE', title: 'Department clearance' },
  { key: 'ICT_CLEARANCE', title: 'ICT clearance' },
  { key: 'FINANCE_CLEARANCE', title: 'Finance clearance' },
  { key: 'FINAL_APPROVAL', title: 'Final approval' },
  { key: 'EXIT_DATE', title: 'Exit date confirmation' },
];

export const buildTaskSeed = (tasks) => tasks.map((t, i) => ({ ...t, sequence: i, status: 'PENDING' }));

/** Roll a workflow's status up from its task states. */
export function deriveWorkflowStatus(tasks) {
  if (!tasks.length) return 'NOT_STARTED';
  const done = (t) => t.status === 'COMPLETED' || t.status === 'SKIPPED';
  if (tasks.every(done)) return 'COMPLETED';
  if (tasks.some((t) => t.status !== 'PENDING')) return 'IN_PROGRESS';
  return 'NOT_STARTED';
}

export default { nextEmployeeNo, ONBOARDING_TASKS, OFFBOARDING_TASKS, buildTaskSeed, deriveWorkflowStatus };
