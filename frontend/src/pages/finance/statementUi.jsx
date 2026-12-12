/*
 * Finance → the statement look shared by the accounting pages: a table with
 * a tinted header, uppercase section rows, lines, totals and highlighted
 * results, change pills, key-insight lists and good / watch / risk chips.
 */
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import TickIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';

export function LineLabel({ to, children }) {
  if (!to) return children;
  return <Link component={RouterLink} to={to} underline="hover" color="inherit" sx={{ fontWeight: 'inherit', '&:hover': { color: 'primary.main' } }}>{children}</Link>;
}

/** Table styling for statement-like tables, usable on any MUI Table. */
export const statementTableSx = {
  '& th': { fontSize: 11.5, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.primary.main, 0.06), borderBottom: 0, py: 1.25, whiteSpace: 'nowrap' },
  '& th:first-of-type': { borderTopLeftRadius: 10, borderBottomLeftRadius: 10 },
  '& th:last-of-type': { borderTopRightRadius: 10, borderBottomRightRadius: 10 },
  '& td': { py: 0.85, fontVariantNumeric: 'tabular-nums', borderColor: (t) => alpha(t.palette.divider, 0.45), fontSize: 14 },
};

/** A statement table: section rows, lines, totals and highlighted results. */
export function StatementTable({ columns, children, sx }) {
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={{ ...statementTableSx, ...sx }}>
        {columns && <TableHead><TableRow>{columns.map((c, i) => <TableCell key={typeof c === 'string' ? c : i} align={i ? 'right' : 'left'}>{c}</TableCell>)}</TableRow></TableHead>}
        <TableBody>{children}</TableBody>
      </Table>
    </Box>
  );
}

export const Section = ({ children, span = 5 }) => (
  <TableRow>
    <TableCell colSpan={span} sx={{ pt: 2, pb: 0.75, borderBottom: 0 }}>
      <Typography variant="caption" fontWeight={900} color="primary.main" sx={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>{children}</Typography>
    </TableCell>
  </TableRow>
);

/** Row styling: `result` is a tinted, rounded band; `total` a light band. */
export const rowSx = (kind) => (kind === 'result'
  ? { '& td': { bgcolor: (t) => alpha(t.palette.primary.main, 0.1), borderBottom: 0, py: 1.2, fontWeight: 900 }, '& td:first-of-type': { borderTopLeftRadius: 10, borderBottomLeftRadius: 10 }, '& td:last-of-type': { borderTopRightRadius: 10, borderBottomRightRadius: 10 } }
  : kind === 'total' ? { '& td': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03), fontWeight: 850 } } : undefined);

/** One line. `kind`: item | total | result. Cells after the label are right-aligned. */
export function Row({ kind = 'item', label, cells = [], to, indent }) {
  const strong = kind !== 'item';
  return (
    <TableRow sx={rowSx(kind)}>
      <TableCell sx={{ pl: indent ?? (kind === 'item' ? 3.5 : 2) }}>
        <Typography fontSize="inherit" fontWeight={strong ? 850 : 500}><LineLabel to={to}>{label}</LineLabel></Typography>
      </TableCell>
      {cells.map((c, i) => <TableCell key={i} align="right"><Box component="span" sx={{ fontWeight: strong ? 850 : 500 }}>{c}</Box></TableCell>)}
    </TableRow>
  );
}

export function ChangePill({ value, costs = false }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.disabled">—</Typography>;
  const good = value === 0 || (value > 0) !== costs;
  return (
    <Box component="span" sx={{ display: 'inline-block', px: 0.9, py: 0.2, borderRadius: '7px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: good ? 'success.dark' : 'error.main', bgcolor: (t) => alpha(good ? t.palette.success.main : t.palette.error.main, 0.1) }}>
      {`${value > 0 ? '▲ +' : value < 0 ? '▼ ' : ''}${value.toFixed(1)}%`}
    </Box>
  );
}

/** A list of plain-language findings; `warn` items get a warning icon. */
export function InsightList({ items }) {
  return (
    <Stack spacing={1}>
      {items.map((it) => {
        const { text, warn } = typeof it === 'string' ? { text: it, warn: false } : it;
        const Icon = warn ? WarnIcon : TickIcon;
        return (
          <Stack key={text} direction="row" spacing={1.25} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '10px', bgcolor: (th) => alpha(warn ? th.palette.warning.main : th.palette.text.primary, warn ? 0.08 : 0.03) }}>
            <Icon sx={{ color: warn ? 'warning.main' : 'success.main', fontSize: 20, mt: '1px' }} />
            <Typography variant="body2">{text}</Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

export const STATUS_TONE = { good: ['success', 'Good'], watch: ['warning', 'Watch'], risk: ['error', 'Risk'], none: ['info', '—'] };

/** A small coloured status chip: good | watch | risk, or any tone with a label. */
export function StatusChip({ status = 'none', tone, label }) {
  const [t, l] = STATUS_TONE[status] || STATUS_TONE.none;
  const colour = tone || t;
  return (
    <Box component="span" sx={{ display: 'inline-block', px: 1, py: 0.25, borderRadius: '7px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: `${colour}.dark`, bgcolor: (th) => alpha(th.palette[colour].main, 0.12) }}>
      {label ?? l}
    </Box>
  );
}

/** Coloured initials for a customer, supplier or account. */
export function Initials({ name = '', color = '#7c3aed', size = 32 }) {
  const text = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return (
    <Box aria-hidden sx={{ width: size, height: size, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', fontSize: size * 0.38, fontWeight: 850, color, bgcolor: alpha(color, 0.13) }}>{text}</Box>
  );
}

/** A colour from a fixed set, stable for a name. */
const SWATCH = ['#7c3aed', '#2563eb', '#0891b2', '#16a34a', '#d97706', '#e11d48', '#db2777', '#4f46e5'];
export const colourFor = (name = '') => SWATCH[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % SWATCH.length];
