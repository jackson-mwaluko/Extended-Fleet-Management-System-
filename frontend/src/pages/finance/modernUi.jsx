/*
 * The modern Finance page kit: page header (with an optional truck banner),
 * KPI cards with a change against the previous period, value pills, preset
 * pills, filter selects with icons, and a paginated table.
 */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link as RouterLink, useInRouterContext } from 'react-router-dom';
import {
  Autocomplete, Box, Card, Chip, InputAdornment, LinearProgress, MenuItem, Pagination, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup,
  Tooltip, Typography,
} from '@mui/material';
import {
  Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip,
} from 'recharts';
import { alpha } from '@mui/material/styles';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { PRESETS, compact, fmt, fmtDate } from './_ui.jsx';
import { loadFxStatus } from './fxRates.jsx';
import { Bone, ChartShimmer, useShimmer } from '../../components/common/Shimmer.jsx';

export { ViewCurrencySelect } from './fxRates.jsx';

export const pctChange = (cur, prev) => (prev == null || cur == null || Number(prev) === 0 ? null : ((Number(cur) - Number(prev)) / Math.abs(Number(prev))) * 100);

export const cardSx = {
  borderRadius: '14px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.text.primary, 0.07),
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 6px 18px rgba(16,24,40,.04)' : 'none'),
  backgroundImage: 'none',
};

/** Page title with an icon tile; `banner` shows the truck on a soft gradient. */
export function PageHeader({ icon: Icon, title, subtitle, actions, banner = false, fx = true }) {
  return (
    <>
    <Box sx={{ position: 'relative', mb: 2, minHeight: banner ? { md: 72 } : undefined, display: 'flex', alignItems: 'center' }}>
      {banner && (
        <Box aria-hidden sx={{
          position: 'absolute', right: { md: 220, lg: 280 }, top: -4, bottom: -4, width: { md: 220, lg: 260 }, display: { xs: 'none', md: 'block' }, pointerEvents: 'none',
          background: (t) => `radial-gradient(ellipse at 60% 70%, ${alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.16 : 0.28)}, transparent 70%)`,
        }}
        >
          <Box component="img" src={HOWO_PICTURE} alt="" sx={{ position: 'absolute', right: 16, bottom: 0, height: 64, opacity: 0.95 }} />
        </Box>
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ width: '100%', position: 'relative' }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 44, height: 44, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><Icon sx={{ fontSize: 24 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: { xs: 19, sm: 22 }, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
            <Typography variant="body2" color="text.secondary">{subtitle}</Typography>
          </Box>
        </Stack>
        {actions && <Stack direction="row" spacing={1.25} alignItems="center">{actions}</Stack>}
      </Stack>
    </Box>
    {fx && <FxNotice />}
    </>
  );
}

/**
 * Money is recorded in TZS, USD, ZMW… and every Finance figure is converted
 * to one currency with Finance's exchange rates. This says which rates are
 * used, and warns plainly when a currency in use has none — those amounts
 * would otherwise be left out of totals without anyone noticing.
 */
/** `currency`: the currency the page is showing figures in (defaults to the reporting currency). */
export function FxNotice({ pill = false, currency }) {
  const [s, setS] = useState(null);
  const inRouter = useInRouterContext();
  useEffect(() => { let live = true; loadFxStatus().then((d) => { if (live) setS(d); }); return () => { live = false; }; }, []);
  if (!s) return null;
  const target = currency || s.reportingCurrency;
  const foreign = (s.inUse || []).filter((u) => u.currency !== target);
  if (!foreign.length && !(s.missing || []).length) return null;
  // Rates are quoted in TZS, so TZS itself has none to show; the viewing currency's own rate always matters.
  const quoted = new Set([...foreign.map((u) => u.currency), target].filter((c) => c && c !== 'TZS'));
  const rateText = (s.rates || []).filter((r) => quoted.has(r.currency)).map((r) => `1 ${r.currency} = ${fmt(r.tzsPerUnit, r.tzsPerUnit < 10 ? 4 : 2)} TZS`).join(' · ');
  const linkProps = inRouter ? { component: RouterLink, to: '/settings' } : { component: 'a', href: '/settings' };
  if ((s.missing || []).length) {
    const where = (s.inUse || []).filter((u) => s.missing.includes(u.currency));
    return (
      <Box role="alert" sx={{ mb: 2, p: 1.5, px: 2, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.4), bgcolor: (t) => alpha(t.palette.warning.main, 0.08) }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="body2" fontWeight={850}>
              No exchange rate for {s.missing.join(', ')} to {s.reportingCurrency}: those amounts are left out of the totals.
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {where.map((u) => `${u.currency}: ${u.records} record${u.records === 1 ? '' : 's'} (${u.where.join(', ')})`).join(' · ')}. Finance (GCFO or Finance Manager) sets the rates under Settings → Revenue currency.
            </Typography>
          </Box>
          <Box {...linkProps} sx={{ px: 1.5, py: 0.75, borderRadius: '8px', fontWeight: 800, fontSize: 13.5, textDecoration: 'none', whiteSpace: 'nowrap', color: 'warning.contrastText', bgcolor: 'warning.main' }}>
            Set exchange rates
          </Box>
        </Stack>
      </Box>
    );
  }
  const text = `Amounts in ${foreign.map((u) => u.currency).join(', ')} are converted to ${target} at Finance's rate on each amount's date${rateText ? `. Latest: ${rateText}` : ''}.`;
  if (pill) {
    return (
      <Stack direction="row" spacing={1} alignItems="center" sx={{ display: 'inline-flex', maxWidth: '100%', px: 1.5, py: 0.75, borderRadius: '10px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.16), bgcolor: (t) => alpha(t.palette.background.paper, 0.75), backdropFilter: 'blur(4px)' }}>
        <InfoIcon sx={{ fontSize: 17, color: 'primary.main' }} />
        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.4 }}>{text}</Typography>
      </Stack>
    );
  }
  return (
    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
      {text}
    </Typography>
  );
}

/** A change against the previous period. `goodWhenUp=false` for costs. */
export function Delta({ value, unit = '%', goodWhenUp = true, suffix = '', absolute = false }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.secondary">no earlier figure</Typography>;
  const up = value >= 0;
  const good = value === 0 || up === goodWhenUp;
  const Icon = up ? UpIcon : DownIcon;
  const text = absolute ? `${up ? '+' : ''}${fmt(value)}` : `${up ? '+' : ''}${value.toFixed(1)}${unit === 'pp' ? ' pp' : '%'}`;
  return (
    <Stack direction="row" alignItems="center" spacing={0.25} sx={{ color: good ? 'success.main' : 'error.main' }}>
      <Icon sx={{ fontSize: 15 }} />
      <Typography variant="caption" fontWeight={800}>{text}</Typography>
      {suffix && <Typography variant="caption" color="text.secondary" sx={{ pl: 0.5 }}>{suffix}</Typography>}
    </Stack>
  );
}

export function KpiCard({ icon: Icon, color, label, value, prefix, foot, tooltip, onClick, loading = false }) {
  const shimmer = useShimmer(loading);
  const clickable = onClick ? {
    role: 'link', tabIndex: 0, 'aria-label': `Open ${label}`, onClick,
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } },
  } : {};
  const card = (
    <Card {...clickable} sx={{ ...cardSx, p: 1.75, height: '100%', boxSizing: 'border-box', bgcolor: (t) => alpha(color, t.palette.mode === 'light' ? 0.045 : 0.1), borderColor: (t) => alpha(color, 0.16), ...(onClick ? { cursor: 'pointer', transition: 'border-color .15s, transform .15s', '&:hover, &:focus-visible': { borderColor: color, transform: 'translateY(-1px)', outline: 'none' } } : {}) }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.14) }}><Icon fontSize="small" /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} noWrap display="block">{label}</Typography>
          {shimmer ? (
            <><Bone w={110} h={24} sx={{ my: 0.25 }} /><Bone w={140} h={12} sx={{ mt: 0.75 }} /></>
          ) : (
            <>
              <Typography sx={{ fontSize: { xs: 18, xl: 22 }, fontWeight: 850, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.25, whiteSpace: 'nowrap' }}>
                {prefix && <Box component="span" sx={{ fontSize: '0.8em', fontWeight: 850, mr: 0.5 }}>{prefix}</Box>}{value}
              </Typography>
              <Box sx={{ mt: 0.5 }}>{foot}</Box>
            </>
          )}
        </Box>
      </Stack>
    </Card>
  );
  return tooltip ? <Tooltip title={tooltip} arrow>{card}</Tooltip> : card;
}

export function Pill({ value, tone }) {
  return (
    <Box component="span" sx={{ px: 1.25, py: 0.4, borderRadius: '6px', fontWeight: 800, fontSize: 13, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, t.palette.mode === 'light' ? 0.14 : 0.25) }}>
      {fmt(value)}
    </Box>
  );
}

export function PresetPills({ period, setPeriod }) {
  return (
    <Stack direction="row" spacing={0.5} sx={{ p: 0.5, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04), flexWrap: 'wrap' }}>
      {Object.entries(PRESETS).map(([key, pr]) => (
        <Chip
          key={key} label={pr.label} clickable onClick={() => setPeriod((x) => ({ ...x, preset: key, from: PRESETS[key].from(), to: PRESETS[key].to() }))}
          sx={{ px: 0.75, height: 34, borderRadius: '8px', fontWeight: 700, fontSize: 14, ...(period.preset === key ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'transparent' }) }}
        />
      ))}
    </Stack>
  );
}

const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } };

/**
 * A searchable filter: type to narrow the list, × to go back to "All …".
 * `items` are { id, label }; an empty value means all.
 */
export function FilterSelect({ icon: Icon, label, allLabel, value, onChange, items }) {
  const list = items || [];
  const selected = list.find((o) => String(o.id) === String(value)) || null;
  return (
    <Autocomplete
      size="small"
      fullWidth
      options={list}
      value={selected}
      onChange={(_, o) => onChange(o ? o.id : '')}
      getOptionLabel={(o) => (o?.label == null ? '' : String(o.label))}
      isOptionEqualToValue={(o, v) => String(o.id) === String(v.id)}
      noOptionsText="No matches"
      openOnFocus
      autoHighlight
      renderOption={(props, o, { inputValue }) => {
        const text = String(o.label ?? '');
        const at = inputValue ? text.toLowerCase().indexOf(inputValue.toLowerCase()) : -1;
        return (
          <li {...props} key={o.id}>
            {at < 0 ? text : (
              <span>
                {text.slice(0, at)}
                <Box component="b" sx={{ color: 'primary.main' }}>{text.slice(at, at + inputValue.length)}</Box>
                {text.slice(at + inputValue.length)}
              </span>
            )}
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          placeholder={allLabel}
          InputLabelProps={{ ...params.InputLabelProps, shrink: true }}
          InputProps={{
            ...params.InputProps,
            startAdornment: Icon ? <InputAdornment position="start" sx={{ ml: 0.5 }}><Icon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> : params.InputProps.startAdornment,
          }}
        />
      )}
      sx={{ ...fieldSx, '& input::placeholder': { color: 'text.primary', opacity: 0.9 } }}
    />
  );
}

export function DateField({ label, value, onChange }) {
  return <TextField size="small" type="date" label={label} value={value} onChange={(e) => onChange(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ ...fieldSx, minWidth: 170 }} />;
}

/**
 * A table with sticky uppercase headers, optional row click, density and
 * client-side pagination ("Showing 1 – 10 of 42").
 */
/** `loading`: before the first rows arrive, the real header shows over shimmering rows. */
export function ModernTable({ columns, rows, rowKey = 'id', onRowClick, empty = 'Nothing to show.', dense = false, noun = 'rows', pageSizes = [5, 10, 25, 50], defaultPageSize = 10, loading: own = false }) {
  const loading = useShimmer(own);
  const [size, setSize] = useState(defaultPageSize);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  useEffect(() => { if (page > pages) setPage(1); }, [pages, page]);
  const shown = rows.slice((page - 1) * size, page * size);
  const shimmer = loading && !rows.length;
  return (
    <Box aria-busy={shimmer || undefined}>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{
          '& th': { fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.035), borderBottom: 0, py: 1.4, whiteSpace: 'nowrap' },
          '& th:first-of-type': { borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
          '& th:last-of-type': { borderTopRightRadius: 8, borderBottomRightRadius: 8 },
          '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5), py: dense ? 0.75 : 1.4, fontVariantNumeric: 'tabular-nums', fontSize: 14, whiteSpace: 'nowrap' },
        }}
        >
          <TableHead><TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align}>{c.label}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {shown.map((r, i) => (
              <TableRow key={r[rowKey] ?? i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
                {columns.map((c) => <TableCell key={c.key} align={c.align}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</TableCell>)}
              </TableRow>
            ))}
            {shimmer && Array.from({ length: Math.min(defaultPageSize, 6) }, (_, i) => (
              <TableRow key={`shimmer-${i}`}>
                {columns.map((c, k) => <TableCell key={c.key} align={c.align}><Skeleton variant="rounded" animation="wave" height={k === 0 ? 20 : 16} width={['70%', '55%', '80%', '45%', '65%'][(i + k) % 5]} sx={{ borderRadius: '8px', minWidth: 40, display: 'inline-block' }} /></TableCell>)}
              </TableRow>
            ))}
            {!rows.length && !shimmer && <TableRow><TableCell colSpan={columns.length}><Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{empty}</Typography></TableCell></TableRow>}
          </TableBody>
        </Table>
      </Box>
      {rows.length > 0 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" spacing={2} sx={{ pt: 2, px: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            Showing {(page - 1) * size + 1} – {Math.min(page * size, rows.length)} of {rows.length} {noun}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="body2" color="text.secondary">Rows per page</Typography>
            <TextField select size="small" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }} sx={{ ...fieldSx, width: 80, '& .MuiInputBase-input': { fontSize: 12 } }}>
              {pageSizes.map((n) => <MenuItem key={n} value={n} sx={{ fontSize: 13 }}>{n}</MenuItem>)}
            </TextField>
          </Stack>
          <Pagination count={pages} page={page} onChange={(_, v) => setPage(v)} color="primary" shape="circular" siblingCount={1} />
        </Stack>
      )}
    </Box>
  );
}

/** A card with an icon title, an optional hint and an optional action. */
export function Panel({ icon: Icon, title, hint, action, children, sx, loading = false }) {
  const shimmer = useShimmer(loading);
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box', ...sx }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5, minHeight: 32 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
        {action}
      </Stack>
      {shimmer ? <ChartShimmer h={200} /> : children}
    </Card>
  );
}

/** Filter pills with a count each: items are [key, label, tone, count]. */
export function CountPills({ items, value, onChange }) {
  return (
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
      {items.map(([key, label, tone, n]) => {
        const on = value === key;
        return (
          <Chip
            key={key}
            clickable
            onClick={() => onChange(key)}
            label={(
              <Stack direction="row" spacing={0.75} alignItems="center">
                <span>{label}</span>
                <Box component="span" sx={{ minWidth: 20, px: 0.6, borderRadius: '6px', fontSize: 12, fontWeight: 800, textAlign: 'center', bgcolor: on ? 'rgba(255,255,255,.25)' : (th) => alpha(th.palette[tone].main, n && key !== 'all' ? 0.16 : 0.08), color: on ? 'inherit' : n && key !== 'all' ? `${tone}.main` : 'text.secondary' }}>{n ?? 0}</Box>
              </Stack>
            )}
            sx={{ height: 32, borderRadius: '8px', fontWeight: 700, ...(on ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }) }}
          />
        );
      })}
    </Stack>
  );
}

/** Segmented section switch: tabs are [key, label, Icon]. */
export function SegmentTabs({ tabs, value, onChange }) {
  return (
    <ToggleButtonGroup exclusive value={value} onChange={(_, v) => v && onChange(v)} sx={{ mb: 2, p: 0.5, borderRadius: '10px', bgcolor: (th) => alpha(th.palette.text.primary, 0.04), flexWrap: 'wrap', '& .MuiToggleButton-root': { border: 0, borderRadius: '8px !important', textTransform: 'none', fontWeight: 700, px: 1.75, py: 0.75, gap: 0.75 }, '& .Mui-selected': { bgcolor: 'background.paper !important', color: 'primary.main', boxShadow: '0 1px 3px rgba(16,24,40,.12)' } }}>
      {tabs.map(([key, label, Icon]) => <ToggleButton key={key} value={key}>{Icon && <Icon fontSize="small" />}{label}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

export const AGEING_BANDS = [
  ['current', 'Not yet due', '#22c55e'],
  ['d1_30', '1–30 days overdue', '#facc15'],
  ['d31_60', '31–60 days overdue', '#f97316'],
  ['d61_90', '61–90 days overdue', '#ef4444'],
  ['d90_plus', '90+ days overdue', '#991b1b'],
];

/** Ageing of open balances as a donut with a legend (current … 90+ days). */
export function AgeingDonut({ ageing = {}, currency, centreLabel = 'outstanding' }) {
  const rows = AGEING_BANDS.map(([key, label, color]) => ({ key, label, color, amount: ageing[key] || 0 }));
  const filled = rows.filter((a) => a.amount > 0);
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
      <Box sx={{ width: 170, height: 170, flexShrink: 0, position: 'relative' }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={filled.length ? filled : [{ key: 'none', amount: 1, color: '#e5e7eb' }]} dataKey="amount" nameKey="label" innerRadius={52} outerRadius={80} paddingAngle={filled.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
              {(filled.length ? filled : [{ key: 'none', color: alpha('#94a3b8', 0.25) }]).map((a) => <Cell key={a.key} fill={a.color} />)}
            </Pie>
            {filled.length > 0 && <ChartTooltip formatter={(v) => `${currency} ${fmt(v)}`} />}
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontWeight: 850, fontSize: 18 }}>{compact(ageing.total)}</Typography>
            <Typography variant="caption" color="text.secondary">{centreLabel}</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={1} sx={{ flex: 1, width: '100%' }}>
        {rows.map((a) => (
          <Stack key={a.key} direction="row" alignItems="center" spacing={1}>
            <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: a.color, flexShrink: 0 }} />
            <Typography variant="body2" sx={{ flex: 1 }}>{a.label}</Typography>
            <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{compact(a.amount)}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ width: 36, textAlign: 'right' }}>{ageing.total ? `${((a.amount / ageing.total) * 100).toFixed(0)}%` : '—'}</Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

/** A due date, with "n days late" under it when `late` is set. */
export function DueDate({ date, daysLate = 0, late = false }) {
  return (
    <Stack spacing={0.4} alignItems="flex-start">
      <Typography fontSize="inherit">{fmtDate(date)}</Typography>
      {late && daysLate > 0 && (
        <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: '6px', fontWeight: 800, fontSize: 12, color: daysLate > 30 ? 'error.dark' : 'warning.dark', bgcolor: (t) => alpha(t.palette[daysLate > 30 ? 'error' : 'warning'].main, 0.14) }}>
          {daysLate} day{daysLate === 1 ? '' : 's'} late
        </Box>
      )}
    </Stack>
  );
}

/** A thin progress bar with a caption on the right. */
export function ProgressCell({ pct, caption, color, minWidth = 130 }) {
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth }}>
      <LinearProgress variant="determinate" value={v} color={color || (v >= 100 ? 'success' : 'primary')} sx={{ flex: 1, height: 6, borderRadius: '6px' }} />
      <Typography variant="caption" fontWeight={700} sx={{ minWidth: 34, textAlign: 'right' }}>{caption ?? `${v.toFixed(0)}%`}</Typography>
    </Stack>
  );
}

export const monthLabel = (p) => new Date(`${p}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
export const pageFieldSx = fieldSx;

/** The page's main action buttons. */
export const actionButtonSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' };
export const iconButtonSx = { ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 };

/** One colour per cost category, used across the Finance pages. */
export const GROUP_COLOUR = {
  FUEL: '#8b5cf6', DRIVER: '#3b82f6', BORDER: '#22c55e', LOADING: '#14b8a6', WORKSHOP: '#eab308',
  COMPLIANCE: '#f97316', FINES: '#ef4444', ADMINISTRATION: '#ec4899', PROCUREMENT: '#64748b', OTHER: '#94a3b8',
};
