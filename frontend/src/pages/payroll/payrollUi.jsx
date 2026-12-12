/*
 * Small payroll-only pieces on top of the shared HR kit (components/hr/hrUi.jsx):
 * an empty state with a title, tab and dialog looks, a label/amount row, a
 * status pill for the common payroll statuses and a safe month label.
 *
 * Every text size is a plain number from the shared TYPE scale, so it follows
 * the person's Text size setting.
 */
import { Box, Stack, Typography } from '@mui/material';
import InboxIcon from '@mui/icons-material/InboxOutlined';
import { HR, IconTile, Pill } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';

/** Tabs: no capitals, bold, scaled. */
export const tabsSx = {
  px: 1.5, borderBottom: '1px solid', borderColor: 'divider',
  '& .MuiTab-root': { textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, minHeight: 52 },
  '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' },
};

/** Rounded dialog paper and a scaled title. */
export const dialogPaper = { sx: { borderRadius: '16px' } };
export const dialogTitleSx = { fontSize: TYPE.section, fontWeight: 900 };

/** Label for a FormControlLabel / Switch, scaled. */
export const labelProps = { typography: { sx: { fontSize: TYPE.body } } };

/** A quiet line of help text. */
export const Note = ({ children, sx }) => <Typography color="text.secondary" sx={{ fontSize: TYPE.small, ...sx }}>{children}</Typography>;

/** A small uppercase heading inside a card or dialog. */
export const SubHead = ({ children, sx }) => (
  <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, color: 'primary.main', textTransform: 'uppercase', letterSpacing: '0.05em', mt: 1.5, mb: 0.5, ...sx }}>{children}</Typography>
);

/** "Label ............ 1,000" */
export function AmountRow({ label, value, strong, format = (v) => Number(v || 0).toLocaleString() }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.4 }}>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: strong ? 800 : 500 }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: strong ? 850 : 600, fontVariantNumeric: 'tabular-nums' }}>{format(value)}</Typography>
    </Stack>
  );
}

/** An empty list: icon tile, title and a line under it. */
export function PayEmpty({ icon = InboxIcon, title, subtitle, action }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 5, px: 2, textAlign: 'center' }}>
      <IconTile icon={icon} color={HR.grey} size={46} />
      <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{title}</Typography>
      {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, maxWidth: 440 }}>{subtitle}</Typography>}
      {action && <Box sx={{ pt: 1 }}>{action}</Box>}
    </Stack>
  );
}

/** A person: name and the employee number under it. */
export function Person({ name, sub }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{name || '—'}</Typography>
      {sub && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{sub}</Typography>}
    </Box>
  );
}

const TONE = {
  ACTIVE: 'success', APPROVED: 'success', VERIFIED: 'success', PAID: 'success', COMPLETED: 'success', IN_EFFECT: 'success', REPAID: 'success', CLOSED: 'info',
  PENDING: 'warning', UNVERIFIED: 'warning', REVIEW_REQUIRED: 'warning', SUBMITTED: 'warning', RECOVERING: 'warning', DISBURSED: 'primary', REPAYING: 'primary',
  REJECTED: 'error', CANCELLED: 'error', REVERSED: 'error', BLOCKING: 'error', CRITICAL: 'error', HIGH_RISK: 'error', WARNING: 'warning', REVOKED: 'error',
};
/** The tone for a status code. */
export const toneOf = (status) => TONE[String(status || '').toUpperCase()] || 'info';
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** A tinted status pill; the text defaults to the status in words. */
export const StatusPill = ({ status, tone, children }) => <Pill tone={tone || toneOf(status)}>{children ?? words(status)}</Pill>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/**
 * "2026-01" → "Jan 2026" (or "January 2026" with long). Any other code falls
 * back to `fallback` (the period's name) or the code itself — never "Invalid Date".
 */
export function periodLabel(code, { long = false, year = true, fallback } = {}) {
  const m = String(code || '').match(/^(\d{4})-(\d{2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return fallback || (code ? String(code) : '—');
  const name = (long ? LONG : MONTHS)[Number(m[2]) - 1];
  return year ? `${name} ${m[1]}` : name;
}

/** A date as "05 Jan 2026", or '—' when missing or unreadable. */
export function dayText(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
