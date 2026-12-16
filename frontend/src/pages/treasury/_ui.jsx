/* Shared pieces of the Treasury pages. */
import { useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';

export const PAYMENT_STATUS = {
  DRAFT: { label: 'Draft', color: 'default' },
  PENDING_APPROVAL: { label: 'Awaiting release', color: 'warning' },
  APPROVED: { label: 'Released', color: 'info' },
  SUBMITTED: { label: 'Processing', color: 'info' },
  COMPLETED: { label: 'Completed', color: 'success' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
};
// The status every department shares for a payment Treasury makes.
export const OBLIGATION_STATUS = {
  AWAITING_TREASURY: { label: 'Awaiting Treasury', color: 'warning' },
  SCHEDULED: { label: 'Scheduled', color: 'info' },
  PROCESSING: { label: 'Processing', color: 'info' },
  PARTIALLY_PAID: { label: 'Partially paid', color: 'warning' },
  PAID: { label: 'Paid', color: 'success' },
  FAILED: { label: 'Failed', color: 'error' },
};
export const LINE_STATUS = { PENDING: 'To pay', PROCESSING: 'Paying', PAID: 'Paid', FAILED: 'Failed', REMOVED: 'Removed', REVERSED: 'Reversed' };
export const METHOD_LABEL = { BANK_TRANSFER: 'Bank transfer', MOBILE_MONEY: 'Mobile money', CHEQUE: 'Cheque', CASH: 'Cash', INTERNAL_TRANSFER: 'Internal transfer', OTHER: 'Other' };
export const SOURCE_LABEL = {
  PAYMENT_REQUEST: 'Payment request', SUPPLIER_BILL: 'Supplier bill', PAYROLL_NET_PAY: 'Net salaries', PAYROLL_STATUTORY: 'Statutory payment',
  SALARY_ADVANCE: 'Salary advance', STAFF_LOAN: 'Staff loan', TRIP_EXPENSE: 'Trip expense', DRIVER_EARNING: 'Driver allowance',
  FINANCE_EXPENSE: 'Expense', PETTY_CASH_TOPUP: 'Petty cash top-up', FACILITY_REPAYMENT: 'Loan repayment',
};
export const DEPARTMENT_LABEL = { COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', ICT: 'ICT', WORKSHOP: 'Workshop', PROCUREMENT: 'Procurement', FINANCE: 'Finance', HR: 'HR & Payroll', OPERATIONS: 'Operations', ADMINISTRATION: 'Administration', TREASURY: 'Treasury', GENERAL: 'General' };

export const money = (n, currency = 'TZS') => `${currency} ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const errorText = (e, fallback) => e?.response?.data?.message || fallback;

/** { TZS: 1, USD: 2 } as lines of money. */
export function Amounts({ value, size = 22, empty = '—' }) {
  const entries = Object.entries(value || {}).filter(([, v]) => Number(v) !== 0);
  if (!entries.length) return <Typography sx={{ fontSize: size, fontWeight: 900 }}>{empty}</Typography>;
  return (
    <Box>
      {entries.map(([c, v]) => <Typography key={c} sx={{ fontSize: entries.length > 1 ? size * 0.8 : size, fontWeight: 900, lineHeight: 1.25 }}>{money(v, c)}</Typography>)}
    </Box>
  );
}

export function StatusChip({ status, map = PAYMENT_STATUS }) {
  const s = map[status] || { label: status, color: 'default' };
  return <Chip size="small" color={s.color} variant={s.color === 'default' ? 'outlined' : 'filled'} label={s.label} sx={{ fontWeight: 700 }} />;
}

export function Kpi({ label, children, hint, tone = 'text.primary', onClick }) {
  return (
    <Box onClick={onClick} sx={{ p: 2, borderRadius: 3, border: 1, borderColor: 'divider', bgcolor: 'background.paper', height: '100%', cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { borderColor: tone } : {} }}>
      <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Typography>
      <Stack sx={{ mt: 0.5, color: tone }}>{children}</Stack>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Box>
  );
}

export const TRANSFER_STATUS = {
  DRAFT: { label: 'Sent back', color: 'warning' },
  PENDING_APPROVAL: { label: 'Awaiting release', color: 'warning' },
  APPROVED: { label: 'Released', color: 'info' },
  COMPLETED: { label: 'Completed', color: 'success' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
};
export const PURPOSE_LABEL = { FUNDING: 'Funding', SETTLEMENT: 'Settling a balance', SWEEP: 'Cash sweep', OTHER: 'Other' };
export const RESTRICTION_LABEL = { LIEN: 'Lien', ESCROW: 'Escrow', COURT_ORDER: 'Court order', DEPOSIT: 'Deposit', OTHER: 'Other' };
export const FACILITY_LABEL = { TERM_LOAN: 'Term loan', REVOLVING: 'Revolving facility', ASSET_FINANCE: 'Asset finance', OVERDRAFT: 'Overdraft', OTHER: 'Other' };
export const GUARANTEE_LABEL = { BID_BOND: 'Bid bond', PERFORMANCE: 'Performance guarantee', ADVANCE_PAYMENT: 'Advance payment guarantee', CUSTOMS: 'Customs bond', PAYMENT: 'Payment guarantee', OTHER: 'Other' };
export const GUARANTEE_STATUS = {
  ACTIVE: { label: 'Active', color: 'success' }, RELEASED: { label: 'Released', color: 'default' },
  EXPIRED: { label: 'Expired', color: 'default' }, CALLED: { label: 'Called', color: 'error' },
};
export const SEVERITY_COLOR = { CRITICAL: 'error', WARNING: 'warning', INFO: 'info' };
export const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** A dialog with a form, a save button and an error line. */
export function FormDialog({ title, onClose, onSubmit, busy, error, disabled, submitLabel = 'Save', maxWidth = 'sm', children }) {
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth={maxWidth} fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {children}
        </Stack>
      </DialogContent>
      {onSubmit && (
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={onSubmit} disabled={busy || disabled} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>{submitLabel}</Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

/** Asks for a reason (or a reference) and hands it back. */
export function ReasonPrompt({ title, label, confirmLabel = 'Confirm', minLength = 3, onCancel, onConfirm }) {
  const [value, setValue] = useState('');
  return (
    <FormDialog title={title} onClose={onCancel} onSubmit={() => onConfirm(value.trim())} disabled={value.trim().length < minLength} submitLabel={confirmLabel}>
      <TextField autoFocus size="small" label={label} value={value} onChange={(e) => setValue(e.target.value)} multiline minRows={2} />
    </FormDialog>
  );
}

// The design kit (components/design) under the names the Treasury pages use.
export { inkOf, TonePill, PageHero as TreasuryHero } from '../../components/design/index.jsx';
