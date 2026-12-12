/*
 * Fuel Dashboard for a chosen date range: litres, spend, average price and
 * fleet km/L against the same length of time just before; the consumption
 * trend by day, week or month; spend against the monthly fuel budget;
 * requests by status; efficiency; station performance with what is owed on
 * account; alerts; heaviest and lightest trucks; drivers; and the latest
 * fills. Panels open the tab behind them.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, Divider, Popover, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import CostIcon from '@mui/icons-material/PaymentsOutlined';
import PriceIcon from '@mui/icons-material/SellOutlined';
import RoadIcon from '@mui/icons-material/AddRoadOutlined';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import BudgetIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import RequestIcon from '@mui/icons-material/AssignmentOutlined';
import SpeedIcon from '@mui/icons-material/SpeedRounded';
import StationIcon from '@mui/icons-material/LocalGasStationRounded';
import AlertIcon from '@mui/icons-material/ReportProblemOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import ListIcon from '@mui/icons-material/FormatListBulletedRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import PendingIcon from '@mui/icons-material/ScheduleRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import CancelIcon from '@mui/icons-material/CancelRounded';
import DoneIcon from '@mui/icons-material/VerifiedRounded';
import ErrorIcon from '@mui/icons-material/ErrorRounded';
import WarnIcon from '@mui/icons-material/WarningRounded';
import { useApiData } from '../../api/useApiData.js';
import { formatPlate } from '../../components/fleet/truckPlates.js';
import { PickDate } from '../../components/common/DatePickers.jsx';
import { cardSx, pctChange } from '../finance/modernUi.jsx';
import { compact } from '../finance/_ui.jsx';
import { fmt, litres, money } from './_fuelUi.jsx';
import { ChartShimmer, OverviewShimmer } from '../../components/common/Shimmer.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { ViewCurrencySelect } from '../finance/fxRates.jsx';

/* Colours follow the theme (Settings → colour); sizes follow TYPE (Settings → text size). */
function useG() {
  const t = useTheme();
  return { main: t.palette.primary.main, dark: t.palette.primary.dark, soft: t.palette.primary.light, err: t.palette.error.main, errSoft: t.palette.error.light, on: t.palette.primary.contrastText };
}
const tickSize = (theme) => (theme.typography.fontSize * TYPE.small) / 14;

/* ── Dates ─────────────────────────────────────────────────────────────── */
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export function presetRange(key, today = new Date()) {
  const y = today.getFullYear(); const m = today.getMonth();
  if (key === 'lastMonth') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  if (key === 'last30') return { from: ymd(addDays(today, -29)), to: ymd(today) };
  if (key === 'last90') return { from: ymd(addDays(today, -89)), to: ymd(today) };
  if (key === 'year') return { from: `${y}-01-01`, to: ymd(today) };
  return { from: ymd(new Date(y, m, 1)), to: ymd(today) };
}
const PRESETS = [['month', 'This month'], ['lastMonth', 'Last month'], ['last30', 'Last 30 days'], ['last90', 'Last 90 days'], ['year', 'This year']];
const longDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const bucketLabel = (key, g, long = false) => {
  if (g === 'monthly') return new Date(`${key}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: long ? 'numeric' : '2-digit' });
  if (g === 'weekly') return `${long ? 'Week of ' : ''}${shortDay(key)}`;
  return long ? longDay(key) : shortDay(key);
};
const when = (d) => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const withCents = (v) => fmt(v, Math.round(Number(v || 0) * 100) % 100 ? 2 : 0);
const plate = (p) => (p ? formatPlate(p) : '—');

/* ── Layout ───────────────────────────────────────────────────────────────
   Rows respond to the width the dashboard actually has (container queries),
   so an open side menu or a narrow window both reflow the cards. */
const cq = (w) => `@container (min-width: ${w}px)`;
const rowBase = { display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)', '& > *': { minWidth: 0 } };
const rowSx = {
  // one row on anything wider than a phone; the cards shrink to fit
  kpis: { ...rowBase, [cq(640)]: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' } },
  wideFirst: { ...rowBase, [cq(640)]: { gridTemplateColumns: '5fr 4fr 3fr' } },
  wideLast: { ...rowBase, [cq(640)]: { gridTemplateColumns: '4fr 5fr 3fr' } },
  wideLast6: { ...rowBase, [cq(640)]: { gridTemplateColumns: '3fr 3fr 6fr' } },
};

/* ── Pieces ────────────────────────────────────────────────────────────── */
function Change({ value, goodWhenUp = true }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.secondary" display="block">no earlier figure</Typography>;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up === goodWhenUp ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" alignItems="center" sx={{ flexWrap: 'wrap', columnGap: 0.75, rowGap: 0.25 }}>
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ display: 'inline-flex', px: 0.75, py: 0.15, borderRadius: '6px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: TYPE.small }} />
        <Typography variant="caption" fontWeight={800}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>vs previous period</Typography>
    </Stack>
  );
}

function Kpi({ icon: Icon, label, value, change, note, onClick }) {
  const G = useG();
  return (
    <Card component={onClick ? ButtonBase : 'div'} onClick={onClick} sx={{ ...cardSx, p: 0, height: '100%', width: '100%', minWidth: 0, boxSizing: 'border-box', display: 'block', textAlign: 'left', containerType: 'inline-size' }}>
     <Box sx={{ p: 2.25, gap: 2, height: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', '@container (max-width: 300px)': { p: 1.5, gap: 1.25 }, '@container (max-width: 220px)': { '& > .kpi-icon': { display: 'none' } } }}>
      <Box className="kpi-icon" sx={{ width: 54, height: 54, flexShrink: 0, '@container (max-width: 300px)': { width: 40, height: 40, '& svg': { fontSize: 22 } }, borderRadius: '50%', display: 'grid', placeItems: 'center', color: G.dark, bgcolor: alpha(G.main, 0.12) }}><Icon sx={{ fontSize: 26 }} /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={650} sx={{ lineHeight: 1.3 }}>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.25, my: 0.25, whiteSpace: 'nowrap', '@container (max-width: 340px)': { fontSize: TYPE.figure - 6 }, '@container (max-width: 260px)': { fontSize: TYPE.section } }}>{value}</Typography>
        {change}
        {note}
      </Box>
     </Box>
    </Card>
  );
}

function Panel({ icon: Icon, title, action, children, sx }) {
  const G = useG();
  return (
    <Card sx={{ ...cardSx, p: { xs: 1.75, sm: 2.25 }, height: '100%', minWidth: 0, boxSizing: 'border-box', ...sx }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.75, minHeight: 34, columnGap: 1.25 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ flex: '1 1 auto', minWidth: 0 }}>
          {Icon && <Icon sx={{ color: G.dark, fontSize: 24, flexShrink: 0 }} />}
          <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section, lineHeight: 1.3 }}>{title}</Typography>
        </Stack>
        {action}
      </Stack>
      {children}
    </Card>
  );
}
const ViewAll = ({ onClick, label = 'View all' }) => (onClick ? <Button size="small" onClick={onClick} sx={{ color: 'primary.dark', fontWeight: 800, textTransform: 'none' }}>{label}</Button> : null);

const headSx = { fontWeight: 800, fontSize: TYPE.small, py: 0.9, borderColor: 'divider', whiteSpace: 'nowrap', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) };
const cellSx = { py: 0.9, borderColor: 'divider', fontSize: TYPE.body, fontVariantNumeric: 'tabular-nums' };
function MiniTable({ head, rows, empty, align = [] }) {
  if (!rows.length) return <Typography variant="body2" color="text.secondary">{empty}</Typography>;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead><TableRow>{head.map((h, i) => <TableCell key={h} align={align[i] || 'left'} sx={{ ...headSx, ...(i === 0 ? { borderTopLeftRadius: '6px', borderBottomLeftRadius: '6px' } : {}), ...(i === head.length - 1 ? { borderTopRightRadius: '6px', borderBottomRightRadius: '6px' } : {}) }}>{h}</TableCell>)}</TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} hover={!!r.onClick} onClick={r.onClick} sx={r.onClick ? { cursor: 'pointer' } : undefined}>
              {r.cells.map((c, i) => <TableCell key={i} align={align[i] || 'left'} sx={{ ...cellSx, ...(i === 0 ? { fontWeight: 650 } : {}) }}>{c}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

/* ── Panels ────────────────────────────────────────────────────────────── */
function TrendTip({ active, payload, granularity }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <Box sx={{ px: 1.5, py: 0.75, borderRadius: '8px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 6px 18px rgba(16,24,40,.12)', textAlign: 'center' }}>
      <Typography variant="caption" fontWeight={700} display="block">{bucketLabel(p.key, granularity, true)}</Typography>
      <Typography variant="body2" fontWeight={900}>{litres(p.litres)}</Typography>
    </Box>
  );
}

function TrendChart({ points, granularity }) {
  const theme = useTheme();
  const G = useG();
  const data = points.map((p) => ({ ...p, label: bucketLabel(p.key, granularity) }));
  return (
    <Box sx={{ height: 230 }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 10, right: 8, left: -6, bottom: 0 }}>
          <defs>
            <linearGradient id="fuelDashFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={G.main} stopOpacity={0.3} />
              <stop offset="100%" stopColor={G.main} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={20} tick={{ fontSize: tickSize(theme), fill: theme.palette.text.secondary }} />
          <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={(v) => compact(v)} tick={{ fontSize: tickSize(theme), fill: theme.palette.text.secondary }} />
          <ChartTooltip content={<TrendTip granularity={granularity} />} cursor={{ stroke: alpha(G.main, 0.4), strokeDasharray: '4 4' }} />
          <Area type="monotone" dataKey="litres" stroke={G.main} strokeWidth={2.5} fill="url(#fuelDashFill)" dot={data.length <= 31 ? { r: 3, fill: G.main, strokeWidth: 0 } : false} activeDot={{ r: 6 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </Box>
  );
}

function BudgetPanel({ budget, currency, onSetup }) {
  const G = useG();
  if (!budget) {
    return (
      <Stack spacing={1.5} alignItems="flex-start">
        <Typography variant="body2" color="text.secondary">No monthly fuel budget is set. Set one to see spend against it here.</Typography>
        {onSetup && <Button variant="outlined" size="small" onClick={onSetup} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, color: G.dark, borderColor: alpha(G.main, 0.5) }}>Set fuel budget</Button>}
      </Stack>
    );
  }
  if (budget.missingRate) return <Typography variant="body2" color="warning.main">{`The budget is in ${budget.missingRate} and there is no exchange rate to ${currency}. Finance sets rates under Settings.`}</Typography>;
  const used = Math.max(0, budget.usedPct || 0);
  const over = used > 100;
  const usedColour = over ? G.err : G.dark;
  const slices = [{ k: 'used', v: Math.min(used, 100), c: usedColour }, { k: 'left', v: Math.max(0, 100 - used), c: alpha(G.soft, 0.7) }];
  const legend = [
    ['Allocated budget', budget.allocated, G.dark],
    ['Actual expenditure', budget.spent, over ? G.err : G.main],
    [budget.remaining < 0 ? 'Over budget by' : 'Remaining balance', Math.abs(budget.remaining), budget.remaining < 0 ? G.errSoft : G.soft],
  ];
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
      <Box sx={{ width: 150, height: 150, position: 'relative', flexShrink: 0 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={slices} dataKey="v" innerRadius={50} outerRadius={72} startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false}>
              {slices.map((s) => <Cell key={s.k} fill={s.c} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', pointerEvents: 'none' }}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: TYPE.figure, lineHeight: 1, color: over ? 'error.main' : 'text.primary' }}>{`${Math.round(used)}%`}</Typography>
            <Typography variant="caption" color="text.secondary">Used</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={1.25} sx={{ minWidth: 0 }}>
        {legend.map(([label, v, c]) => (
          <Stack key={label} direction="row" spacing={1} alignItems="flex-start">
            <Box sx={{ width: 12, height: 12, mt: 0.5, borderRadius: '3px', bgcolor: c, flexShrink: 0 }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
              <Typography variant="body2" fontWeight={850} sx={{ fontVariantNumeric: 'tabular-nums' }}>{`${currency} ${fmt(v)}`}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

const REQUEST_ROWS = [
  ['pending', 'Pending', PendingIcon, 'warning'],
  ['approved', 'Approved', CheckIcon, 'success'],
  ['rejected', 'Rejected', CancelIcon, 'error'],
  ['fulfilled', 'Fulfilled', DoneIcon, 'info'],
];
function RequestsPanel({ requests, onOpen }) {
  return (
    <Stack spacing={1}>
      {REQUEST_ROWS.map(([k, label, Icon, tone]) => (
        <ButtonBase key={k} onClick={onOpen} disabled={!onOpen} aria-label={`${label} requests: ${requests[k]}`} sx={{ justifyContent: 'flex-start', gap: 1.25, px: 1.5, py: 1.1, borderRadius: '8px', bgcolor: (t) => alpha(t.palette[tone].main, 0.1), '&:hover': { bgcolor: (t) => alpha(t.palette[tone].main, 0.16) } }}>
          <Icon sx={{ fontSize: 20, color: `${tone}.main` }} />
          <Typography variant="body2" fontWeight={650} sx={{ flex: 1, textAlign: 'left' }}>{label}</Typography>
          <Typography fontWeight={900} sx={{ color: `${tone}.dark`, fontVariantNumeric: 'tabular-nums' }}>{fmt(requests[k])}</Typography>
        </ButtonBase>
      ))}
    </Stack>
  );
}

function EfficiencyPanel({ eff, currency }) {
  const G = useG();
  const cols = [
    [RoadIcon, eff.kmPerL == null ? '—' : `${fmt(eff.kmPerL, 2)} km/L`, 'Average efficiency'],
    [CostIcon, eff.costPerKm == null ? '—' : `${currency} ${fmt(eff.costPerKm, 1)}`, 'Cost per kilometre'],
    [TruckIcon, eff.range ? `${fmt(eff.range.min, 2)} – ${fmt(eff.range.max, 2)} km/L` : '—', 'Per truck (range)'],
  ];
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} divider={<Divider orientation="vertical" flexItem />} spacing={1.5}>
        {cols.map(([Icon, v, label]) => (
          <Stack key={label} alignItems="center" spacing={0.75} sx={{ flex: 1, textAlign: 'center', py: 0.5 }}>
            <Icon sx={{ fontSize: 30, color: G.main }} />
            <Typography sx={{ fontWeight: 900, fontSize: TYPE.section, whiteSpace: 'nowrap' }}>{v}</Typography>
            <Typography variant="caption" color="text.secondary">{label}</Typography>
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
        {eff.trips ? `From ${fmt(eff.trips)} finished trip${eff.trips === 1 ? '' : 's'} in the period.` : 'Efficiency shows once trips with fuel are finished in the period.'}
      </Typography>
    </>
  );
}

const ALERT_TITLE = { EXCESSIVE: 'Excessive consumption', DUPLICATE: 'Duplicate refuelling', UNUSUAL: 'Unusual fill' };
function AlertsPanel({ alerts }) {
  if (!alerts.length) return <Typography variant="body2" color="text.secondary">No fuel alerts in this period.</Typography>;
  return (
    <Stack spacing={1}>
      {alerts.slice(0, 4).map((a) => {
        const tone = a.severity === 'error' ? 'error' : 'warning';
        const Icon = tone === 'error' ? ErrorIcon : WarnIcon;
        return (
          <Stack key={`${a.type}-${a.vehicleId}`} direction="row" spacing={1.25} alignItems="center" sx={{ px: 1.25, py: 0.9, borderRadius: '8px', bgcolor: (t) => alpha(t.palette[tone].main, 0.1) }}>
            <Icon sx={{ fontSize: 20, color: `${tone}.main` }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={800} noWrap>{`${ALERT_TITLE[a.type]} – ${plate(a.truck)}`}</Typography>
              <Typography variant="caption" color="text.secondary" display="block" noWrap title={a.detail}>{`(${a.detail})`}</Typography>
            </Box>
            <Typography fontWeight={900} sx={{ color: `${tone}.dark` }}>{a.count}</Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

function TruckBand({ title, truck, tone }) {
  return (
    <Box sx={{ px: 2, py: 1.5, borderRadius: '10px', bgcolor: (t) => alpha(t.palette[tone].main, 0.1) }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
        <TruckIcon sx={{ fontSize: 20, color: `${tone}.main` }} />
        <Typography variant="body2" fontWeight={800} sx={{ color: `${tone}.dark` }}>{title}</Typography>
      </Stack>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline">
        <Typography sx={{ fontWeight: 900, fontSize: TYPE.section }}>{truck ? plate(truck.truck) : '—'}</Typography>
        <Typography sx={{ fontWeight: 900, fontSize: TYPE.section, fontVariantNumeric: 'tabular-nums' }}>{truck ? litres(truck.litres) : ''}</Typography>
      </Stack>
    </Box>
  );
}

const TX_STATUS = { COMPLETED: ['Completed', 'success'], RECONCILED: ['Reconciled', 'info'] };

/* ── Page ──────────────────────────────────────────────────────────────── */
function RangeButton({ range, setRange }) {
  const G = useG();
  const [el, setEl] = useState(null);
  const [draft, setDraft] = useState(range);
  const open = (e) => { setDraft(range); setEl(e.currentTarget); };
  return (
    <>
      <Button variant="outlined" color="inherit" startIcon={<CalendarIcon sx={{ color: G.dark }} />} endIcon={<ExpandIcon />} onClick={open} aria-label="Date range"
        sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, borderColor: 'divider', bgcolor: 'background.paper', whiteSpace: 'nowrap', px: 1.75, py: 1 }}>
        {`${longDay(range.from)} – ${longDay(range.to)}`}
      </Button>
      <Popover open={!!el} anchorEl={el} onClose={() => setEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }} slotProps={{ paper: { sx: { borderRadius: '12px', mt: 0.5 } } }}>
        <Stack spacing={1.5} sx={{ p: 2, width: 300 }}>
          <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
            {PRESETS.map(([k, label]) => <Chip key={k} label={label} size="small" clickable onClick={() => { setRange(presetRange(k)); setEl(null); }} sx={{ borderRadius: '6px', fontWeight: 700 }} />)}
          </Stack>
          <PickDate label="From" size="small" value={draft.from} maxDate={draft.to} onChange={(v) => setDraft((d) => ({ ...d, from: v }))} required />
          <PickDate label="To" size="small" value={draft.to} minDate={draft.from} onChange={(v) => setDraft((d) => ({ ...d, to: v }))} required />
          <Button variant="contained" disabled={!draft.from || !draft.to} onClick={() => { setRange(draft); setEl(null); }} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, bgcolor: G.main, '&:hover': { bgcolor: G.dark } }}>Apply</Button>
        </Stack>
      </Popover>
    </>
  );
}

export default function OverviewTab({ go, can = () => true }) {
  const G = useG();
  const [range, setRange] = useState(() => presetRange('month'));
  const [granularity, setGranularity] = useState('daily');
  const [currency, setCurrency] = useState('');
  const res = useApiData('/fleet/fuel-module/insights', { params: { ...range, granularity, ...(currency ? { currency } : {}) } });
  const d = res.data;
  const open = (key) => (can(key) ? () => go(key) : undefined);

  const header = (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: G.dark, bgcolor: alpha(G.main, 0.12) }}><GasIcon sx={{ fontSize: 30 }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Fuel Dashboard</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Overview of fuel consumption, expenditure and performance</Typography>
        </Box>
      </Stack>
      <Stack direction="row" alignItems="center" sx={{ gap: 1.25, '& > *': { flex: { xs: '1 1 0', md: '0 0 auto' }, minWidth: 0 } }}>
        <ViewCurrencySelect emptyLabel={res.data?.currency && !currency ? res.data.currency : 'Company'} label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 130, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
        <RangeButton range={range} setRange={setRange} />
      </Stack>
    </Stack>
  );

  if (res.error) return <Box>{header}<Alert severity="error">{res.error}</Alert></Box>;
  if (!d) return <Box>{header}<OverviewShimmer /></Box>;

  const ccy = d.currency;
  const t = d.totals; const p = d.previous;
  const unconverted = Object.entries(t.unconverted || {});

  return (
    <Box>
      {header}
      <Box sx={{ containerType: 'inline-size', display: 'grid', gap: 2 }}>
        {/* Headline figures */}
        <Box sx={rowSx.kpis}>
          <Kpi icon={GasIcon} label="Total Fuel (Litres)" value={litres(t.litres)} change={<Change value={pctChange(t.litres, p.litres)} goodWhenUp={false} />} onClick={open('costs')} />
          <Kpi icon={CostIcon} label="Total Expenditure" value={`${ccy} ${withCents(t.cost)}`} change={<Change value={pctChange(t.cost, p.cost)} goodWhenUp={false} />} onClick={open('costs')}
            note={unconverted.length > 0 && <Typography variant="caption" color="warning.main" display="block">{`Not included (no rate): ${unconverted.map(([c, a]) => money(a, c)).join(' · ')}`}</Typography>} />
          <Kpi icon={PriceIcon} label="Average Price per Litre" value={t.avgPrice == null ? '—' : `${ccy} ${fmt(t.avgPrice)}`} change={<Change value={pctChange(t.avgPrice, p.avgPrice)} goodWhenUp={false} />} onClick={open('prices')} />
          <Kpi icon={RoadIcon} label="Fleet Fuel Efficiency" value={t.kmPerL == null ? '—' : `${fmt(t.kmPerL, 2)} Km/L`} change={<Change value={pctChange(t.kmPerL, p.kmPerL)} />} onClick={open('efficiency')} />
        </Box>

        {/* Trend, budget, requests */}
        <Box sx={rowSx.wideFirst}>
          <Panel icon={TrendIcon} title="Fuel Consumption Trend" action={(
            <ToggleButtonGroup size="small" exclusive value={granularity} onChange={(_, v) => v && setGranularity(v)} aria-label="Trend by"
              sx={{ flexShrink: 0, '& .MuiToggleButton-root': { px: 1.1, py: 0.4, textTransform: 'none', fontWeight: 700, borderRadius: '8px' }, '& .Mui-selected': { bgcolor: `${G.main} !important`, color: `${G.on} !important` } }}>
              <ToggleButton value="daily">Daily</ToggleButton>
              <ToggleButton value="weekly">Weekly</ToggleButton>
              <ToggleButton value="monthly">Monthly</ToggleButton>
            </ToggleButtonGroup>
          )}
          >
            {res.loading ? <ChartShimmer /> : <TrendChart points={d.trend} granularity={d.granularity} />}
          </Panel>
          <Panel icon={BudgetIcon} title="Fuel Budget" action={d.budget && <ViewAll onClick={open('settings')} label="Change" />}>
            <BudgetPanel budget={d.budget} currency={ccy} onSetup={open('settings')} />
          </Panel>
          <Panel icon={RequestIcon} title="Fuel Requests">
            <RequestsPanel requests={d.requests} onOpen={open('requests')} />
          </Panel>
        </Box>

        {/* Efficiency, stations, alerts */}
        <Box sx={rowSx.wideLast}>
          <Panel icon={SpeedIcon} title="Fuel Efficiency Overview" action={<ViewAll onClick={open('efficiency')} />}>
            <EfficiencyPanel eff={d.efficiency} currency={ccy} />
          </Panel>
          <Panel icon={StationIcon} title="Petrol Stations Performance" action={<ViewAll onClick={open('stations')} />}>
            <MiniTable
              head={['Petrol Station', 'Litres (L)', `Expenditure (${ccy})`, `Outstanding (${ccy})`]} align={['left', 'right', 'right', 'right']}
              empty="No fills at stations in this period."
              rows={d.stations.map((s) => ({ key: s.key, onClick: open('stations'), cells: [s.name, fmt(s.litres), fmt(s.spend), s.outstanding == null ? '—' : fmt(s.outstanding)] }))}
            />
          </Panel>
          <Panel icon={AlertIcon} title="Fuel Alerts" action={d.alertCount > 0 && <ViewAll onClick={open('efficiency')} />}>
            <AlertsPanel alerts={d.alerts} />
          </Panel>
        </Box>

        {/* Trucks, drivers, latest fills */}
        <Box sx={rowSx.wideLast6}>
          <Panel icon={TruckIcon} title="Vehicle Performance (Consumption)">
            <Stack spacing={1.5}>
              <TruckBand title="Highest Consumption" truck={d.vehicles.highest} tone="success" />
              <TruckBand title="Lowest Consumption" truck={d.vehicles.lowest} tone="error" />
            </Stack>
          </Panel>
          <Panel icon={PersonIcon} title="Driver Performance">
            <MiniTable
              head={['Driver', 'Litres (L)', 'Km/L']} align={['left', 'right', 'right']}
              empty="No driver fills in this period."
              rows={d.drivers.map((r) => ({ key: r.id, onClick: open('efficiency'), cells: [r.name, fmt(r.litres), r.kmPerL == null ? '—' : fmt(r.kmPerL, 2)] }))}
            />
          </Panel>
          <Panel icon={ListIcon} title="Recent Fuel Transactions" action={<ViewAll onClick={open('costs')} />}>
            <MiniTable
              head={['Date & Time', 'Vehicle', 'Driver', 'Station', 'Litres (L)', 'Amount', 'Status']} align={['left', 'left', 'left', 'left', 'right', 'right', 'left']}
              empty="No fuel issued in this period."
              rows={d.recent.map((r) => {
                const [label, tone] = TX_STATUS[r.status] || [r.status, 'success'];
                return {
                  key: r.id,
                  cells: [
                    <Typography key="w" variant="body2" color="text.secondary" noWrap>{when(r.filledAt)}</Typography>,
                    <Typography key="v" variant="body2" fontWeight={800} noWrap>{plate(r.truck)}</Typography>,
                    r.driver || '—', r.station || '—', fmt(r.litres),
                    <Typography key="a" variant="body2" noWrap>{r.currency === ccy ? fmt(r.amount) : `${fmt(r.amount)} ${r.currency}`}</Typography>,
                    <Box key="s" component="span" sx={{ px: 1, py: 0.3, borderRadius: '6px', fontSize: TYPE.small, fontWeight: 800, color: `${tone}.dark`, bgcolor: (th) => alpha(th.palette[tone].main, 0.14), whiteSpace: 'nowrap' }}>{label}</Box>,
                  ],
                };
              })}
            />
          </Panel>
        </Box>
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
        {`${fmt(t.fills)} fill${t.fills === 1 ? '' : 's'} from ${longDay(d.period.from)} to ${longDay(d.period.to)}, compared with ${longDay(d.period.previousFrom)} – ${longDay(d.period.previousTo)}. Amounts in ${ccy}.`}
      </Typography>
    </Box>
  );
}
