/*
 * A driver's status period, at a glance: "On leave · until 25 Nov · 5 days left",
 * "Suspended · no end date", "Terminated · permanent". Overdue temporary
 * statuses say so (the hourly sweep returns them to Available).
 */
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';

export const STATUS_LOOK = {
  ON_LEAVE: ['On leave', '#2563eb'],
  SUSPENDED: ['Suspended', '#dc2626'],
  MEDICAL_RESTRICTION: ['Medical restriction', '#d97706'],
  LICENCE_EXPIRED: ['Licence expired', '#dc2626'],
  TERMINATED: ['Terminated', '#475569'],
  INACTIVE: ['Inactive', '#475569'],
};
const short = (v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

/** The words for a period. Exported for the tests. */
export function periodText(p) {
  if (!p) return '';
  const [label] = STATUS_LOOK[p.status] || [String(p.status || '').replace(/_/g, ' ').toLowerCase()];
  if (p.permanent) return `${label} · permanent`;
  if (!p.until) return p.status === 'LICENCE_EXPIRED' ? `${label} · until a new licence is recorded` : `${label} · no end date`;
  if (p.overdue) return `${label} · ended ${short(p.until)}`;
  const left = p.daysLeft <= 0 ? 'ends today' : `${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left`;
  return `${label} · until ${short(p.until)} · ${left}`;
}

/** A period from a driver list row's open restriction ({ newStatus, effectiveTo, … }). */
export function periodFromRestriction(r, now = new Date()) {
  if (!r) return null;
  const until = r.effectiveTo ? new Date(r.effectiveTo) : null;
  const daysLeft = until ? Math.ceil((until.getTime() - now.getTime()) / 864e5) : null;
  return { status: r.newStatus, reason: r.reason, until: until ? until.toISOString() : null, permanent: ['TERMINATED', 'INACTIVE'].includes(r.newStatus), daysLeft, overdue: daysLeft != null && daysLeft < 0 };
}

export default function DriverPeriod({ period, sx }) {
  if (!period) return null;
  const [, colour] = STATUS_LOOK[period.status] || ['', '#64748b'];
  return (
    <Box component="span" title={period.reason || undefined}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: colour, bgcolor: alpha(colour, 0.1), whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', ...sx }}>
      {periodText(period)}
    </Box>
  );
}
