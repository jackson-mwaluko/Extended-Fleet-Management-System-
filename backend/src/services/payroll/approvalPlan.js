export const STAGE_STATUS = {
  HR_REVIEW: 'PENDING_HR_REVIEW',
  FINANCE_REVIEW: 'PENDING_FINANCE_REVIEW',
  GENERAL_MANAGER_REVIEW: 'PENDING_GENERAL_MANAGER_REVIEW',
  FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
  GCFO_FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
  GCEO_FINAL_APPROVAL: 'PENDING_FINAL_APPROVAL',
};

export const STAGE_PERMISSIONS = {
  HR_REVIEW: 'payroll.hr.approve',
  FINANCE_REVIEW: 'payroll.finance.approve',
  GENERAL_MANAGER_REVIEW: 'payroll.gm.approve',
  FINAL_APPROVAL: 'payroll.final.approve',
  GCFO_FINAL_APPROVAL: 'payroll.final.approve',
  GCEO_FINAL_APPROVAL: 'payroll.final.approve',
};

export const STAGE_ROLES = {
  GCFO_FINAL_APPROVAL: 'GCFO',
  GCEO_FINAL_APPROVAL: 'GCEO',
};

export const FINAL_STAGES = {
  ANY_ONE: ['FINAL_APPROVAL'],
  GCFO_ONLY: ['GCFO_FINAL_APPROVAL'],
  GCEO_ONLY: ['GCEO_FINAL_APPROVAL'],
  GCFO_THEN_GCEO: ['GCFO_FINAL_APPROVAL', 'GCEO_FINAL_APPROVAL'],
  BOTH_REQUIRED: ['GCFO_FINAL_APPROVAL', 'GCEO_FINAL_APPROVAL'],
};

const reviewStatuses = new Set(Object.values(STAGE_STATUS));
export const approvalMode = (run, config) => run.finalApprovalMode ?? config?.approvalMode ?? 'ANY_ONE';

export function requiresApprovalRestart(run, config) {
  return !run.finalApprovalMode && approvalMode(run, config) !== 'ANY_ONE'
    && (reviewStatuses.has(run.status) || run.status === 'APPROVED');
}

export function buildStages(config) {
  const stages = [];
  if (config?.requireHrReview !== false) stages.push('HR_REVIEW');
  if (config?.requireFinanceReview !== false) stages.push('FINANCE_REVIEW');
  if (config?.requireGeneralManagerReview !== false) stages.push('GENERAL_MANAGER_REVIEW');
  return [...stages, ...FINAL_STAGES[config?.approvalMode ?? 'ANY_ONE']];
}

// Approvals are read in sequence order. Only the two unordered final steps can be open together.
export function nextApprovals(approvals, mode) {
  const pending = approvals.filter((step) => step.decision === 'PENDING');
  if (mode === 'BOTH_REQUIRED' && STAGE_ROLES[pending[0]?.stage]) return pending.filter((step) => STAGE_ROLES[step.stage]);
  return pending.slice(0, 1);
}

export function separationIssue(config, run, approvals, stage, actor) {
  const successful = approvals.filter((step) => step.decision === 'APPROVED' && step.decidedById === actor.id);
  if (STAGE_ROLES[stage] && successful.some((step) => STAGE_ROLES[step.stage])) return 'The final approvals require two different people.';
  if ((run.approvalSeparation ?? config?.enforceSeparationOfDuties) === false) return null;
  if (run.preparedById === actor.id) return 'Separation of duties: the preparer cannot review or approve this payroll.';
  if (successful.length) return 'Separation of duties: you have already acted on another stage of this payroll.';
  return null;
}

export function approvalView(run, config, approvals, actor) {
  const mode = approvalMode(run, config);
  const restartRequired = requiresApprovalRestart(run, config);
  const pending = restartRequired ? [] : nextApprovals(approvals, mode).filter((step) => STAGE_STATUS[step.stage] === run.status);
  return {
    mode,
    restartRequired,
    steps: approvals.map((step) => ({
      stage: step.stage, decision: step.decision,
      pending: pending.includes(step),
      eligible: pending.includes(step) && (!STAGE_ROLES[step.stage] || STAGE_ROLES[step.stage] === actor.role)
        && !separationIssue(config, run, approvals, step.stage, actor),
    })),
  };
}
