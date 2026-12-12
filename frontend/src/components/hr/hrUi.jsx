/*
 * The HR & Payroll look, shared by every HR, leave, attendance, advance and
 * payroll page: a page header with an icon tile, tinted figure cards, panels
 * with an icon title, status pills, a statement-style table look and
 * auto-fitting grids.
 *
 * Every text size is a plain number from the shared TYPE scale, so the theme
 * multiplies it by the person's Text size setting. Never pass a size as a
 * string ('14px') and never leave a Typography at MUI's default body size.
 */
import {
  Box, ButtonBase, Card, Stack, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { TYPE } from '../../theme/typeScale.js';

/** The HR palette. */
export const HR = { primary: '#7c3aed', green: '#16a34a', orange: '#f59e0b', red: '#e11d48', grey: '#94a3b8', blue: '#2563eb', teal: '#0891b2', staff: '#60a5fa' };
/** Big figures in cards. */
export const FIGURE = 22;

export const hrCard = {
  borderRadius: '16px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 6px 18px rgba(16,24,40,.04)' : 'none'),
};
export const hrPanel = { ...hrCard, p: 2.25, height: '100%', boxSizing: 'border-box' };

/** Auto-fitting grid: as many columns of at least `min` px as fit, so nothing is squeezed or cut short. */
export const fit = (min, gap = 2) => ({ display: 'grid', gap, mb: 2, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` });

/** A rounded action button look (use on MUI Button). */
export const hrButtonSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' };

/** Field look for TextField / Select on HR pages. */
export const hrFieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper', fontSize: TYPE.body },
  '& .MuiInputBase-input': { fontSize: TYPE.body },
  '& .MuiInputLabel-root': { fontSize: TYPE.body },
};

/** A coloured icon tile. */
export function IconTile({ icon: Icon, color = HR.primary, size = 34 }) {
  return (
    <Box sx={{ width: size, height: size, flexShrink: 0, borderRadius: `${Math.round(size * 0.3)}px`, display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13) }}>
      <Icon sx={{ fontSize: Math.round(size * 0.55) }} />
    </Box>
  );
}

/**
 * The page header: icon tile, title, one line under it and actions on the
 * right (wrapping under on narrow screens).
 */
export function HrPageHeader({ icon, title, subtitle, actions, color = HR.primary }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        {icon && <IconTile icon={icon} color={color} size={46} />}
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
          {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.lede, mt: 0.25 }}>{subtitle}</Typography>}
        </Box>
      </Stack>
      {actions && <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ rowGap: 1 }}>{actions}</Stack>}
    </Stack>
  );
}

/** A change against before, as a tinted pill with an arrow. */
export function Change({ value, suffix }) {
  if (value == null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ display: 'inline-flex', flexWrap: 'wrap' }}>
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ px: 0.75, py: 0.2, borderRadius: '7px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: TYPE.small }} />
        <Typography sx={{ fontSize: TYPE.small, fontWeight: 800 }}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      </Stack>
      {suffix && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{suffix}</Typography>}
    </Stack>
  );
}

/** A small progress ring with the percentage in the middle. */
export function Ring({ value, color, size = 52 }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(color, 0.15)} strokeWidth={5} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <Typography sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontWeight: 850, fontSize: TYPE.tiny }}>{`${v.toFixed(1)}%`}</Typography>
    </Box>
  );
}

/**
 * A figure card: icon tile and label on top, the figure, then whatever is
 * passed as children (a caption, a Change pill). `ring` sits on the right.
 * Clickable when `onClick` is given.
 */
export function Kpi({ icon, color = HR.primary, label, value, children, ring, onClick, ariaLabel }) {
  return (
    <Card
      component={onClick ? ButtonBase : 'div'}
      onClick={onClick}
      aria-label={onClick ? (ariaLabel || `Open ${typeof label === 'string' ? label : ''}`.trim()) : undefined}
      sx={{
        ...hrCard, p: 1.75, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 1.25, width: '100%', boxSizing: 'border-box', minHeight: 100,
        bgcolor: (t) => alpha(color, t.palette.mode === 'light' ? 0.045 : 0.1), borderColor: alpha(color, 0.16),
        transition: 'border-color .15s, transform .15s', '&:hover': onClick ? { borderColor: color, transform: 'translateY(-1px)' } : undefined,
      }}
    >
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
          <IconTile icon={icon} color={color} />
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 750, lineHeight: 1.25 }}>{label}</Typography>
        </Stack>
        <Typography sx={{ fontSize: FIGURE, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>{value}</Typography>
        {children && <Box sx={{ mt: 0.5 }}>{children}</Box>}
      </Box>
      {ring}
    </Card>
  );
}

/** Caption under a figure. */
export const Foot = ({ children, color = 'text.secondary', strong = false }) => (
  <Typography color={color} sx={{ fontSize: TYPE.small, fontWeight: strong ? 800 : 500 }}>{children}</Typography>
);

/** A panel heading: icon tile, title, a line under it and an action on the right. */
export function PanelTitle({ icon, title, subtitle, action }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 1.75 }}>
      {icon && <IconTile icon={icon} color="#7c3aed" size={32} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section, lineHeight: 1.3 }}>{title}</Typography>
        {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

/** A rounded card with a PanelTitle. */
export function HrPanel({ icon, title, subtitle, action, children, sx }) {
  return (
    <Card sx={{ ...hrPanel, ...sx }}>
      {title && <PanelTitle icon={icon} title={title} subtitle={subtitle} action={action} />}
      {children}
    </Card>
  );
}

/** "View All →" style link button. */
export const ViewAll = ({ onClick, label = 'View All' }) => (
  <ButtonBase onClick={onClick} sx={{ gap: 0.4, color: 'primary.main', fontWeight: 800, fontSize: TYPE.small, borderRadius: '8px', px: 1, py: 0.5, flexShrink: 0, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08) } }}>{label} <ArrowIcon sx={{ fontSize: TYPE.body }} /></ButtonBase>
);

/** A small coloured status pill. `tone` is a palette name: success, warning, error, info, primary. */
export function Pill({ tone = 'info', children, sx }) {
  return (
    <Box component="span" sx={{ display: 'inline-block', px: 1, py: 0.25, borderRadius: '7px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone]?.main || t.palette.info.main, 0.12), ...sx }}>
      {children}
    </Box>
  );
}

export const Dot = ({ color }) => <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: color, flexShrink: 0 }} />;

/** Centred, quiet text for an empty card or list. */
export const Empty = ({ children }) => <Typography color="text.secondary" sx={{ fontSize: TYPE.body, py: 3, textAlign: 'center' }}>{children}</Typography>;

/** A donut with a figure and caption in the middle. `parts`: [{ value, color }]. */
export function Donut({ parts, centre, caption, size = 140 }) {
  const data = parts.filter((p) => p.value > 0);
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data.length ? data : [{ value: 1, color: alpha(HR.grey, 0.25) }]} dataKey="value" innerRadius="72%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="none" paddingAngle={data.length > 1 ? 2 : 0} isAnimationActive={false}>
            {(data.length ? data : [{ color: alpha(HR.grey, 0.25) }]).map((p, i) => <Cell key={i} fill={p.color} />)}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <Box>
          <Typography sx={{ fontSize: TYPE.section + 4, fontWeight: 900, lineHeight: 1.1 }}>{centre}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 650 }}>{caption}</Typography>
        </Box>
      </Box>
    </Box>
  );
}

/**
 * Table look for any MUI Table (sx={hrTableSx}): tinted rounded header with
 * small uppercase labels, quiet row lines, tabular numbers, scaled sizes.
 */
export const hrTableSx = {
  '& th': { fontSize: TYPE.tiny, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.primary.main, 0.06), borderBottom: 0, py: 1.1, whiteSpace: 'nowrap' },
  '& th:first-of-type': { borderTopLeftRadius: 10, borderBottomLeftRadius: 10 },
  '& th:last-of-type': { borderTopRightRadius: 10, borderBottomRightRadius: 10 },
  '& td': { fontSize: TYPE.body, py: 1, fontVariantNumeric: 'tabular-nums', borderColor: (t) => alpha(t.palette.divider, 0.6) },
  '& tbody tr:hover td': { bgcolor: (t) => alpha(t.palette.primary.main, 0.025) },
};

/** DataGrid look (sx on DataGrid). */
export const hrGridSx = {
  border: 0, fontSize: TYPE.body,
  '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader': { bgcolor: (t) => alpha(t.palette.primary.main, 0.06) },
  '& .MuiDataGrid-columnHeaderTitle': { fontSize: TYPE.tiny, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary' },
  '& .MuiDataGrid-cell': { borderColor: (t) => alpha(t.palette.divider, 0.6) },
  '& .MuiDataGrid-footerContainer': { fontSize: TYPE.small },
};
