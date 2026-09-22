/** Operational investigation steps shown in the UI — no approval gate. */
export const INVESTIGATION_STEPS = [
  { value: 'DRAFT', label: 'Not started', description: 'Investigation opened — work not begun yet' },
  { value: 'IN_PROGRESS', label: 'Investigating', description: 'Gathering facts, causes, witnesses and evidence' },
  { value: 'CLOSED', label: 'Complete', description: 'Investigation finished and recorded on the case' },
];

const LEGACY_APPROVAL = new Set(['PENDING_APPROVAL', 'APPROVED', 'REJECTED']);

/** Map old approval statuses to the step shown in the dropdown. */
export function investigationUiStatus(status) {
  if (LEGACY_APPROVAL.has(status)) return 'IN_PROGRESS';
  return status;
}

export function investigationStepLabel(status) {
  const ui = investigationUiStatus(status);
  return INVESTIGATION_STEPS.find((s) => s.value === ui)?.label || status;
}
