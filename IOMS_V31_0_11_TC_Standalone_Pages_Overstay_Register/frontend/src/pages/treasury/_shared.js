export const money = (n, ccy = 'TZS') => `${ccy} ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const STATUS_COLOR = {
  DRAFT: 'default', SUBMITTED: 'info',
  PENDING_FINANCE_MANAGER: 'warning', PENDING_GENERAL_MANAGER: 'warning', PENDING_FINAL_APPROVAL: 'warning',
  RETURNED_BY_FINANCE: 'secondary', RETURNED_BY_GM: 'secondary', RETURNED_BY_FINAL_APPROVER: 'secondary', RETURNED: 'secondary',
  APPROVED: 'success', SENT_TO_TREASURY: 'info', IN_TREASURY_REVIEW: 'info',
  PAYMENT_PREPARED: 'warning', PENDING_TREASURY_VERIFICATION: 'warning', READY_FOR_PAYMENT: 'primary',
  PROCESSING_PAYMENT: 'info', PARTIALLY_PAID: 'warning', PAID: 'success',
  PAYMENT_FAILED: 'error', REJECTED: 'error', CANCELLED: 'default',
  REVERSAL_REQUESTED: 'warning', REVERSED: 'error', CLOSED: 'default',
};

export const PRIORITY_COLOR = { LOW: 'default', NORMAL: 'info', HIGH: 'warning', URGENT: 'error', CRITICAL: 'error' };

export const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// The set of statuses that make up the treasury payment queue.
export const QUEUE_STATUSES = ['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT'];
export const APPROVAL_STATUSES = ['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL'];
