/*
 * Finance → Financial overview: revenue, costs, gross profit and the key
 * per-km figures for the period (each against the same length of time just
 * before), the day-by-day trend, where the money goes, the best and costliest
 * trucks and routes, and — underneath — receivables, payables, cash and alerts.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, Grid, LinearProgress, Menu, MenuItem, Popover, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useNavigate } from 'react-router-dom';
import {
  Area, AreaChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import BarChartIcon from '@mui/icons-material/InsertChartOutlinedRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import ProfitIcon from '@mui/icons-material/ShowChartRounded';
import MarginIcon from '@mui/icons-material/TrackChangesRounded';
import TripIcon from '@mui/icons-material/DirectionsBusOutlined';
import KmIcon from '@mui/icons-material/LocalShippingOutlined';
import InvoiceIcon from '@mui/icons-material/ReceiptLongOutlined';
import FuelIcon from '@mui/icons-material/LocalGasStationOutlined';
import RevKmIcon from '@mui/icons-material/PriceChangeOutlined';
import TrophyIcon from '@mui/icons-material/EmojiEventsOutlined';
import StackIcon from '@mui/icons-material/StackedBarChartRounded';
import PinIcon from '@mui/icons-material/PlaceOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  PRESETS, TRIP_STATUS_OPTIONS, compact, downloadExport, fmt, fmtMoney, usePeriod, useTripFilters,
} from './_ui.jsx';
import {
  Delta, FilterSelect, FxNotice, KpiCard, Pill, cardSx, pctChange,
} from './modernUi.jsx';

const SEVERITY = { high: 'error', medium: 'warning', low: 'info' };
const AGEING_LABELS = { current: 'Not yet due', d1_30: '1–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90_plus: '90+ days' };
const EXPORTS = [['trips', 'Trip profitability'], ['trucks', 'Truck profitability'], ['routes', 'Route profitability'], ['monthly-fleet', 'Monthly fleet performance'], ['expenses', 'Expense report'], ['fuel', 'Fuel expense report']];

const shortDate = (d) => new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const money = (v, c) => `${c ? `${c} ` : ''}${fmt(v)}`;

/* ── Building blocks ──────────────────────────────────────────────────────── */

function Panel({ icon: Icon, title, action, children, sx }) {
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box', ...sx }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
        {Icon && <Icon sx={{ color: 'primary.main' }} />}
        <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Card>
  );
}

function MiniTable({ columns, rows, empty, onRowClick }) {
  return (
    <Table size="small" sx={{
      '& th': { fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderBottom: 0, py: 1, whiteSpace: 'nowrap' },
      '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5), py: 1.1, fontVariantNumeric: 'tabular-nums', fontSize: 13.5 },
      '& tr:last-of-type td': { borderBottom: 0 },
    }}
    >
      <TableHead><TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align}>{c.label}</TableCell>)}</TableRow></TableHead>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={r.key || r.vehicleId || i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
            {columns.map((c) => <TableCell key={c.key} align={c.align}>{c.render ? c.render(r) : r[c.key]}</TableCell>)}
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={columns.length}><Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{empty}</Typography></TableCell></TableRow>}
      </TableBody>
    </Table>
  );
}

const fmtT = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

/**
 * Offloaded trucks not on an invoice yet: revenue earned but not billed. The
 * ones waiting longest are listed by name, with what each will bill.
 */
function UnbilledTrucks({ unbilled: u, onBill }) {
  const urgent = u.overAWeek > 0 || u.missingRate > 0;
  const value = Object.entries(u.value || {}).map(([cur, v]) => `${cur} ${fmt(v)}`).join(' + ');
  return (
    <Panel
      icon={InvoiceIcon}
      title={`Offloaded, not billed yet · ${u.trucks} truck${u.trucks === 1 ? '' : 's'}`}
      action={<Button size="small" variant="contained" color={urgent ? 'warning' : 'primary'} disableElevation onClick={onBill} sx={{ fontWeight: 800, textTransform: 'none', borderRadius: '8px' }}>Bill them</Button>}
      sx={{ mb: 2.5, borderColor: (t) => alpha(urgent ? t.palette.warning.main : t.palette.primary.main, 0.35) }}
    >
      <Typography variant="body2" sx={{ mb: 1.25 }}>
        {value ? <><b>{value}</b> to invoice · </> : null}
        {[
          `${u.customers} customer${u.customers === 1 ? '' : 's'}`,
          u.oldestDays != null ? `oldest waiting ${u.oldestDays} day${u.oldestDays === 1 ? '' : 's'}` : null,
          u.overAWeek ? `${u.overAWeek} over a week` : null,
          u.missingRate ? `${u.missingRate} need a rate` : null,
        ].filter(Boolean).join(' · ')}
      </Typography>
      <Box sx={{ overflowX: 'auto' }}>
        <MiniTable
          rows={(u.rows || []).map((r) => ({ ...r, key: r.tripId }))}
          empty="Every offloaded truck is billed."
          onRowClick={onBill}
          columns={[
            { key: 'truck', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.truck || '—'}</Typography> },
            { key: 'shipmentNumber', label: 'Shipment', render: (r) => r.shipmentNumber || r.number },
            { key: 'customer', label: 'Customer', render: (r) => r.customer || <Typography variant="caption" fontWeight={700} color="warning.main">No customer</Typography> },
            {
              key: 'offloadedTonnes', label: 'Tonnes', align: 'right',
              render: (r) => {
                if (!r.offloadedTonnes) return '—';
                const diff = r.loadedTonnes ? Math.round((r.offloadedTonnes - r.loadedTonnes) * 100) / 100 : 0;
                return <>{fmtT(r.offloadedTonnes)}{diff ? <Typography component="span" variant="caption" fontWeight={800} color={diff < 0 ? 'error.main' : 'warning.main'}> ({diff > 0 ? '+' : '−'}{fmtT(Math.abs(diff))})</Typography> : null}</>;
              },
            },
            { key: 'amount', label: 'To bill', align: 'right', render: (r) => (r.amount != null ? <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.amount)}</Typography> : <Typography variant="caption" fontWeight={800} color="error.main">Add rate</Typography>) },
            { key: 'daysWaiting', label: 'Waiting', align: 'right', render: (r) => (r.daysWaiting == null ? '—' : <Typography fontWeight={800} fontSize="inherit" color={r.daysWaiting > 30 ? 'error.main' : r.daysWaiting > 7 ? 'warning.main' : 'text.primary'}>{r.daysWaiting === 0 ? 'today' : `${r.daysWaiting} d`}</Typography>) },
          ]}
        />
      </Box>
      {u.trucks > (u.rows || []).length && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Showing the {(u.rows || []).length} waiting longest of {u.trucks}. Bill them from Receivables → Ready to bill.
        </Typography>
      )}
    </Panel>
  );
}

function Ageing({ data, currency }) {
  if (!data?.total) return <Typography variant="body2" color="text.secondary">Nothing outstanding.</Typography>;
  return (
    <Stack spacing={1.1}>
      {Object.entries(AGEING_LABELS).map(([k, label]) => (
        <Box key={k}>
          <Stack direction="row" justifyContent="space-between"><Typography variant="body2">{label}</Typography><Typography variant="body2" fontWeight={700}>{fmtMoney(data[k], currency)}</Typography></Stack>
          <LinearProgress variant="determinate" value={data.total ? (data[k] / data.total) * 100 : 0} color={k === 'current' ? 'success' : k === 'd1_30' ? 'warning' : 'error'} sx={{ height: 6, borderRadius: 3, mt: 0.4 }} />
        </Box>
      ))}
    </Stack>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function FinanceDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('month');
  const { filters, setFilters, params: filterParams } = useTripFilters();
  const [mode, setMode] = useState('trend');
  const [rangeEl, setRangeEl] = useState(null);
  const [exportEl, setExportEl] = useState(null);
  const [allAlerts, setAllAlerts] = useState(false);
  const options = useApiData('/finance/filters');
  const { data, loading, error } = useApiData('/finance/dashboard', { params: { ...params, ...filterParams } });
  const c = data?.currency || '';
  const k = data?.kpis || {};
  const p = data?.previous || {};

  const palette = {
    revenue: theme.palette.success.main,
    cost: theme.palette.error.main,
    profit: '#7c3aed',
    margin: theme.palette.info.main,
    trips: '#7c3aed',
    km: theme.palette.info.main,
    fuel: theme.palette.warning.main,
    revKm: '#7c3aed',
  };
  const chartColors = { revenue: '#8b5cf6', cost: '#f97316', profit: '#16a34a' };

  // Trend or running total, labelled by day (or month).
  const series = useMemo(() => {
    const pts = data?.series?.points || [];
    if (mode === 'trend') return pts;
    let r = 0; let co = 0;
    return pts.map((x) => { r += x.revenue; co += x.cost; return { ...x, revenue: r, cost: co, profit: r - co }; });
  }, [data, mode]);
  const tickLabel = (b) => (data?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);

  // Cost breakdown: the four biggest drivers, the rest together.
  const breakdown = useMemo(() => {
    const mix = data?.costMix || [];
    const get = (g) => mix.find((m) => m.group === g)?.amount || 0;
    const named = [
      { key: 'FUEL', label: 'Fuel', amount: get('FUEL'), color: '#8b5cf6' },
      { key: 'DRIVER', label: 'Driver & allowances', amount: get('DRIVER'), color: '#3b82f6' },
      { key: 'BORDER', label: 'Tolls, weighbridges & border', amount: get('BORDER'), color: '#22c55e' },
      { key: 'WORKSHOP', label: 'Maintenance', amount: get('WORKSHOP'), color: '#facc15' },
    ];
    const other = mix.filter((m) => !named.some((n) => n.key === m.group)).reduce((s, m) => s + m.amount, 0);
    const all = [...named, { key: 'OTHER', label: 'Other costs', amount: other, color: '#f472b6' }];
    const total = all.reduce((s, x) => s + x.amount, 0);
    return { rows: all.map((x) => ({ ...x, pct: total ? (x.amount / total) * 100 : 0 })), total };
  }, [data]);

  const pickPreset = (preset) => preset && setPeriod((x) => ({ ...x, preset, from: PRESETS[preset].from(), to: PRESETS[preset].to() }));
  const filterDefs = [
    ['vehicleId', 'Truck', 'All trucks', options.data?.vehicles],
    ['routeId', 'Route', 'All routes', options.data?.routes],
    ['clientId', 'Customer', 'All customers', options.data?.clients],
    ['driverId', 'Driver', 'All drivers', options.data?.drivers],
    ['status', 'Trip status', 'All status', TRIP_STATUS_OPTIONS.map((o) => ({ id: o.value, label: o.label }))],
  ];
  const alerts = data?.alerts || [];

  return (
    <Deck label="Financial overview">
      {/* Header */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2.5 }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><BarChartIcon sx={{ fontSize: 24 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: { xs: 19, sm: 22 }, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>Financial Overview</Typography>
            <Typography variant="body2" color="text.secondary">Revenue, costs, profitability and key financial metrics across your fleet.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1.25}>
          <Button
            variant="outlined" color="inherit" startIcon={<CalendarIcon />} endIcon={<ExpandIcon />} onClick={(e) => setRangeEl(e.currentTarget)}
            sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, borderColor: 'divider', bgcolor: 'background.paper', whiteSpace: 'nowrap' }}
          >
            {shortDate(period.from)} – {shortDate(period.to)}
          </Button>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={(e) => setExportEl(e.currentTarget)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, bgcolor: 'background.paper', whiteSpace: 'nowrap' }}>Export Report</Button>
        </Stack>
      </Stack>
      <Popover open={!!rangeEl} anchorEl={rangeEl} onClose={() => setRangeEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Stack spacing={1.5} sx={{ p: 2, width: 260 }}>
          <TextField size="small" type="date" label="From" value={period.from} onChange={(e) => setPeriod((x) => ({ ...x, preset: null, from: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={period.to} onChange={(e) => setPeriod((x) => ({ ...x, preset: null, to: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <ViewCurrencySelect emptyLabel="Company currency" label="Show figures in" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} />
          <Button variant="contained" onClick={() => setRangeEl(null)}>Apply</Button>
        </Stack>
      </Popover>
      <Menu anchorEl={exportEl} open={!!exportEl} onClose={() => setExportEl(null)}>
        {EXPORTS.map(([kind, label]) => <MenuItem key={kind} onClick={() => { setExportEl(null); downloadExport(kind, { ...params, ...filterParams }, toast); }}>{label} (Excel)</MenuItem>)}
      </Menu>

      {/* Presets and filters */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
        {Object.entries(PRESETS).map(([key, pr]) => (
          <Chip
            key={key} label={pr.label} clickable onClick={() => pickPreset(key)}
            sx={{ px: 0.75, height: 34, borderRadius: '8px', fontWeight: 700, fontSize: 14, ...(period.preset === key ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }) }}
          />
        ))}
      </Stack>
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {filterDefs.map(([key, label, all, items]) => (
          <Grid item xs={12} sm={6} md key={key}>
            <FilterSelect label={label} allLabel={all} value={filters[key]} items={items} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} />
          </Grid>
        ))}
      </Grid>

      <FxNotice />
      {data?.unbilled?.trucks > 0 && <UnbilledTrucks unbilled={data.unbilled} onBill={() => navigate('/finance/receivables?tab=ready')} />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <LinearProgress sx={{ mb: 2, borderRadius: 1 }} />}
      {data && Object.keys(data.unconverted || {}).length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Some amounts have no exchange rate to {c} and are left out: {Object.entries(data.unconverted).map(([cc, v]) => `${cc} ${fmt(v)}`).join(', ')}.
        </Alert>
      )}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: RevenueIcon, color: palette.revenue, label: `Revenue (${c})`, value: fmt(k.revenue), foot: <Delta value={pctChange(k.revenue, p.revenue)} suffix="vs last period" /> },
          { icon: CostIcon, color: palette.cost, label: `Total Costs (${c})`, value: fmt(k.operatingCost), foot: <Delta value={pctChange(k.operatingCost, p.operatingCost)} goodWhenUp={false} /> },
          { icon: ProfitIcon, color: palette.profit, label: 'Gross Profit', value: fmt(k.contribution), foot: <Delta value={pctChange(k.contribution, p.contribution)} />, tooltip: 'Revenue less operating costs (fuel, driver, tolls, maintenance and other trip costs). Overheads, depreciation, finance costs and tax are not included.' },
          { icon: MarginIcon, color: palette.margin, label: 'Profit Margin', value: k.marginPct != null ? `${k.marginPct}%` : '—', foot: <Delta value={k.marginPct != null && p.marginPct != null ? k.marginPct - p.marginPct : null} unit="pp" /> },
          { icon: TripIcon, color: palette.trips, label: 'Active Trips', value: fmt(k.activeTrips), foot: <Typography variant="caption" color="text.secondary">{fmt(k.completedTrips)} delivered</Typography> },
          {
            icon: KmIcon, color: palette.km, label: 'Cost per KM', value: fmt(k.costPerKm), prefix: c,
            tooltip: k.costDistanceKm ? `Trip costs over ${fmt(k.costDistanceKm)} km on ${fmt(k.costTrips)} trip(s): actual km when recorded, otherwise the planned or route distance` : undefined,
            foot: k.costPerKm != null
              ? (p.costPerKm != null ? <Delta value={pctChange(k.costPerKm, p.costPerKm)} goodWhenUp={false} /> : <Typography variant="caption" color="text.secondary">over {fmt(k.costDistanceKm)} km</Typography>)
              : <Typography variant="caption" color="text.secondary">{k.costTrips ? 'no distance: set the route km' : 'no trip costs yet'}</Typography>,
          },
          { icon: FuelIcon, color: palette.fuel, label: 'Fuel Cost', value: fmt(k.fuelCost), prefix: c, foot: <Typography variant="caption" color="text.secondary">{k.fuelSharePct != null ? `${k.fuelSharePct}% of total cost` : '—'}</Typography> },
          {
            icon: RevKmIcon, color: palette.revKm, label: 'Revenue per KM', value: fmt(k.revenuePerKm), prefix: c,
            foot: k.revenuePerKm != null
              ? <Delta value={pctChange(k.revenuePerKm, p.revenuePerKm)} />
              : <Typography variant="caption" color="text.secondary">{!k.completedTrips ? 'shows once a trip is offloaded' : !k.revenue ? 'delivered trips have no rate yet' : 'no distance on delivered trips'}</Typography>,
          },
        ].map((kpi) => <Grid item xs={6} sm={4} md={3} xl={1.5} key={kpi.label}><KpiCard {...kpi} /></Grid>)}
      </Grid>

      {/* Trend + breakdown */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Panel
            icon={StackIcon}
            title="Revenue, Cost & Profit Trend"
            action={(
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 2, borderRadius: '8px' }, '& .Mui-selected': { bgcolor: 'primary.main !important', color: 'primary.contrastText !important' } }}>
                <ToggleButton value="trend">Trend</ToggleButton>
                <ToggleButton value="cumulative">Cumulative</ToggleButton>
              </ToggleButtonGroup>
            )}
          >
            <Box sx={{ height: 300 }}>
              <ResponsiveContainer>
                <AreaChart data={series} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    {Object.entries(chartColors).map(([key, col]) => (
                      <linearGradient key={key} id={`fin-${key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={col} stopOpacity={0.28} />
                        <stop offset="100%" stopColor={col} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(v) => money(v, c)} labelFormatter={tickLabel} />
                  <Legend iconType="circle" />
                  <Area type="monotone" dataKey="revenue" name="Revenue" stroke={chartColors.revenue} strokeWidth={2.5} fill="url(#fin-revenue)" dot={series.length <= 31 ? { r: 3 } : false} />
                  <Area type="monotone" dataKey="cost" name="Total Cost" stroke={chartColors.cost} strokeWidth={2.5} fill="url(#fin-cost)" dot={series.length <= 31 ? { r: 3 } : false} />
                  <Area type="monotone" dataKey="profit" name="Gross Profit" stroke={chartColors.profit} strokeWidth={2.5} fill="url(#fin-profit)" dot={series.length <= 31 ? { r: 3 } : false} />
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Panel icon={StackIcon} title="Cost Breakdown">
            {breakdown.total > 0 ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
                <Box sx={{ position: 'relative', width: { xs: 220, sm: 180, xl: 200 }, height: { xs: 220, sm: 180, xl: 200 }, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={breakdown.rows.filter((r) => r.amount > 0)} dataKey="amount" nameKey="label" innerRadius="64%" outerRadius="96%" paddingAngle={1.5} stroke="none" startAngle={90} endAngle={-270}>
                        {breakdown.rows.filter((r) => r.amount > 0).map((r) => <Cell key={r.key} fill={r.color} />)}
                      </Pie>
                      <Tooltip formatter={(v) => money(v, c)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography sx={{ fontSize: 22, fontWeight: 850, lineHeight: 1.1 }}>{compact(breakdown.total)}</Typography>
                    <Typography variant="caption" color="text.secondary">Total Cost</Typography>
                  </Stack>
                </Box>
                {/* Label wraps; percentage and amount size to their text so nothing is cut at larger text sizes. */}
                <Box sx={{ flex: 1, minWidth: 0, width: '100%', display: 'grid', gridTemplateColumns: '12px minmax(0, 1fr) auto auto', columnGap: 1.25, rowGap: 1.4, alignItems: 'center' }}>
                  {breakdown.rows.map((r) => (
                    <Box key={r.key} sx={{ display: 'contents' }}>
                      <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: r.color }} />
                      <Typography variant="body2" fontWeight={600} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{r.label}</Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{r.pct.toFixed(1)}%</Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{c} {compact(r.amount)}</Typography>
                    </Box>
                  ))}
                </Box>
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No costs recorded in this period.</Typography>}
          </Panel>
        </Grid>
      </Grid>

      {/* Trucks and routes */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={6}>
          <Panel icon={TrophyIcon} title="Most Profitable Trucks" action={<Button size="small" onClick={() => navigate('/finance/trucks')}>View All</Button>}>
            <MiniTable
              rows={data?.topTrucks || []}
              empty="No trips in this period."
              onRowClick={(r) => navigate(`/finance/trucks?vehicle=${r.vehicleId}`)}
              columns={[
                { key: 'registrationNumber', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.registrationNumber}</Typography> },
                { key: 'completedTrips', label: 'Trips', align: 'right' },
                { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
                { key: 'totalCost', label: `Cost (${c})`, align: 'right', render: (r) => fmt(r.totalCost) },
                { key: 'contribution', label: `Profit (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
                { key: 'marginPct', label: 'Margin', align: 'right', render: (r) => (r.marginPct == null ? '—' : `${r.marginPct}%`) },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={StackIcon} title="Highest Cost Trucks" action={<Button size="small" onClick={() => navigate('/finance/trucks')}>View All</Button>}>
            <MiniTable
              rows={data?.costliestTrucks || []}
              empty="No costs in this period."
              onRowClick={(r) => navigate(`/finance/trucks?vehicle=${r.vehicleId}`)}
              columns={[
                { key: 'registrationNumber', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.registrationNumber}</Typography> },
                { key: 'fuel', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.costs.FUEL) },
                { key: 'maintenance', label: `Maintenance (${c})`, align: 'right', render: (r) => fmt(r.costs.WORKSHOP) },
                { key: 'totalCost', label: `Total Cost (${c})`, align: 'right', render: (r) => <Pill value={r.totalCost} tone="error" /> },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={PinIcon} title="Most Profitable Routes" action={<Button size="small" onClick={() => navigate('/finance/routes')}>View All</Button>}>
            <MiniTable
              rows={data?.topRoutes || []}
              empty="No delivered trips in this period."
              onRowClick={() => navigate('/finance/routes')}
              columns={[
                { key: 'label', label: 'Route', render: (r) => <Typography fontWeight={700} fontSize="inherit">{r.label}</Typography> },
                { key: 'trips', label: 'Trips', align: 'right' },
                { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
                { key: 'contribution', label: `Profit (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
                { key: 'marginPct', label: 'Margin', align: 'right', render: (r) => (r.marginPct == null ? '—' : `${r.marginPct}%`) },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={WarnIcon} title="Highest-Cost Routes" action={<Button size="small" onClick={() => navigate('/finance/routes')}>View All</Button>}>
            <MiniTable
              rows={data?.costliestRoutes || []}
              empty="No delivered trips in this period."
              onRowClick={() => navigate('/finance/routes')}
              columns={[
                { key: 'label', label: 'Route', render: (r) => <Typography fontWeight={700} fontSize="inherit">{r.label}</Typography> },
                { key: 'fuelCost', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.fuelCost) },
                { key: 'otherCost', label: `Other Costs (${c})`, align: 'right', render: (r) => fmt(r.otherCost) },
                { key: 'totalCost', label: `Total Cost (${c})`, align: 'right', render: (r) => <Pill value={r.totalCost} tone="error" /> },
              ]}
            />
          </Panel>
        </Grid>
      </Grid>

      {/* Cash position and alerts */}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6} lg={3}>
          <Panel title="Receivables ageing" action={<Button size="small" onClick={() => navigate('/finance/receivables')}>Open</Button>}>
            <Typography variant="caption" color="text.secondary">Customers owe {fmtMoney(k.receivable, c)}{k.overdueReceivable ? ` · ${fmtMoney(k.overdueReceivable, c)} overdue` : ''}</Typography>
            <Box sx={{ mt: 1.5 }}><Ageing data={data?.receivableAgeing} currency={c} /></Box>
          </Panel>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Panel title="Payables ageing" action={<Button size="small" onClick={() => navigate('/finance/payables')}>Open</Button>}>
            <Typography variant="caption" color="text.secondary">Owed to suppliers {fmtMoney(k.payable, c)}</Typography>
            <Box sx={{ mt: 1.5 }}><Ageing data={data?.payableAgeing} currency={c} /></Box>
          </Panel>
        </Grid>
        <Grid item xs={12} md={6} lg={2}>
          <Panel title="Cash & bank" action={<Button size="small" onClick={() => navigate('/finance/cash')}>Open</Button>}>
            {data?.accounts?.length ? (
              <Stack spacing={1}>
                {data.accounts.map((a) => (
                  <Stack key={a.id} direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2" noWrap>{a.name}</Typography>
                    <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{compact(a.balance)} {a.currency}</Typography>
                  </Stack>
                ))}
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No accounts set up yet.</Typography>}
          </Panel>
        </Grid>
        <Grid item xs={12} md={6} lg={4}>
          <Panel title={`Alerts (${alerts.length})`} action={alerts.length > 5 && <Button size="small" onClick={() => setAllAlerts((x) => !x)}>{allAlerts ? 'Show fewer' : 'View all'}</Button>}>
            {alerts.length ? (
              <Stack spacing={1}>
                {(allAlerts ? alerts : alerts.slice(0, 5)).map((a, i) => {
                  const go = a.tripId ? `/finance/trips?trip=${a.tripId}` : a.invoiceId ? '/finance/receivables' : a.billId ? '/finance/payables' : a.vehicleId ? `/finance/trucks?vehicle=${a.vehicleId}` : null;
                  return (
                    <ButtonBase key={`${a.type}-${i}`} disabled={!go} onClick={() => go && navigate(go)} sx={{ display: 'block', textAlign: 'left', borderRadius: '8px' }}>
                      <Alert severity={SEVERITY[a.severity]} sx={{ py: 0.25 }}>
                        <Typography variant="body2" fontWeight={700}>{a.title}</Typography>
                        <Typography variant="caption">{a.detail}</Typography>
                      </Alert>
                    </ButtonBase>
                  );
                })}
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No alerts. Budgets, receipts and payments are in order.</Typography>}
          </Panel>
        </Grid>
      </Grid>
    </Deck>
  );
}
