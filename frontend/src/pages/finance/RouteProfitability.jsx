/*
 * Finance → Route profitability: existing routes, rolled up from the trips
 * delivered on them — revenue, fuel and other costs, contribution, margin,
 * the plan made at trip creation, per-km figures and fuel consumption —
 * against the previous period, with the trend and each route's share of revenue.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, DialogContent, Grid, IconButton, LinearProgress, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PinIcon from '@mui/icons-material/PlaceOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import BarIcon from '@mui/icons-material/BarChartRounded';
import KmIcon from '@mui/icons-material/StraightenOutlined';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import {
  Area, AreaChart, Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { KpiRow, compact, downloadExport, fmt, fmtMoney, perKm, usePeriod, useTripFilters } from './_ui.jsx';
import {
  DateField, Delta, FilterSelect, KpiCard, ModernTable, PageHeader, Pill, PresetPills, cardSx, pctChange,
} from './modernUi.jsx';

const SLICE_COLOURS = ['#8b5cf6', '#3b82f6', '#22c55e', '#f59e0b', '#f472b6'];
const SERIES = { revenue: ['Revenue', '#8b5cf6'], cost: ['Costs', '#f97316'], contribution: ['Contribution', '#16a34a'] };
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });

function RouteTrend({ route, currency, onClose }) {
  const theme = useTheme();
  return (
    <Dialog open={!!route} onClose={onClose} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '24px' } }}>
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center' }}>
        {route?.label}
        <Box sx={{ flex: 1 }} />
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <KpiRow items={[
          { label: 'Trips', value: fmt(route?.trips) },
          { label: 'Avg revenue / trip', value: compact(route?.avgRevenuePerTrip) },
          { label: 'Avg cost / trip', value: compact(route?.avgCostPerTrip) },
          { label: 'L / 100 km', value: perKm(route?.litresPer100Km) },
        ]}
        />
        <Box sx={{ height: 280 }}>
          <ResponsiveContainer>
            <ComposedChart data={route?.months || []}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider} />
              <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={52} />
              <ChartTooltip formatter={(v) => fmtMoney(v, currency)} labelFormatter={monthLabel} />
              <Legend />
              <Bar dataKey="revenue" name="Revenue" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="cost" name="Cost" fill="#f97316" radius={[4, 4, 0, 0]} />
              <Line dataKey="contribution" name="Contribution" stroke="#16a34a" strokeWidth={2} />
            </ComposedChart>
          </ResponsiveContainer>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

function Panel({ icon: Icon, title, action, children }) {
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Card>
  );
}

const segmentedSx = {
  bgcolor: (t) => alpha(t.palette.text.primary, 0.04), p: 0.5, borderRadius: '10px',
  '& .MuiToggleButton-root': { border: 0, borderRadius: '8px !important', textTransform: 'none', fontWeight: 800, px: 1.75, py: 0.5 },
  '& .Mui-selected': { bgcolor: 'primary.main !important', color: 'primary.contrastText !important' },
};

export default function RouteProfitability() {
  const theme = useTheme();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('quarter');
  const { filters, setFilters, params: filterParams } = useTripFilters();
  const [focus, setFocus] = useState('revenue');
  const [sortBy, setSortBy] = useState('contribution');
  const options = useApiData('/finance/filters');
  const { data, loading, refreshing, error, refresh } = useApiData('/finance/routes', { params: { ...params, ...filterParams } });
  const [open, setOpen] = useState(null);
  const t = data?.totals || {};
  const p = data?.previous || {};
  const c = data?.currency || '';

  // A route filter narrows the table to that route only.
  const rows = useMemo(() => {
    const list = (data?.rows || []).filter((r) => !filters.routeId || r.key === filters.routeId);
    const key = { contribution: 'contribution', revenue: 'revenue', margin: 'marginPct' }[sortBy];
    return [...list].sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity)).map((r, i) => ({ ...r, rank: i + 1 }));
  }, [data, sortBy, filters.routeId]);

  // Revenue by route: the four biggest, the rest together.
  const share = useMemo(() => {
    const byRevenue = [...(data?.rows || [])].filter((r) => r.revenue > 0).sort((a, b) => b.revenue - a.revenue);
    const top = byRevenue.slice(0, 4).map((r, i) => ({ key: r.key, label: r.label, value: r.revenue, color: SLICE_COLOURS[i] }));
    const rest = byRevenue.slice(4).reduce((s, r) => s + r.revenue, 0);
    const all = rest > 0 ? [...top, { key: 'other', label: 'Other routes', value: rest, color: SLICE_COLOURS[4] }] : top;
    const total = all.reduce((s, r) => s + r.value, 0);
    return { rows: all.map((r) => ({ ...r, pct: total ? (r.value / total) * 100 : 0 })), total };
  }, [data]);

  const columns = [
    { key: 'rank', label: '#', render: (r) => <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 12.5, color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.1) }}>{r.rank}</Box> },
    { key: 'label', label: 'Route', render: (r) => <Stack><Typography fontWeight={800} fontSize="inherit">{r.label}</Typography>{r.isAdHoc && <Typography variant="caption" color="text.secondary">trips without a saved route</Typography>}</Stack> },
    { key: 'trips', label: 'Trips', align: 'center' },
    { key: 'distanceKm', label: 'Km', align: 'right', render: (r) => fmt(r.distanceKm) },
    { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
    { key: 'fuelCost', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.fuelCost) },
    { key: 'otherCost', label: `Other costs (${c})`, align: 'right', render: (r) => fmt(r.otherCost) },
    { key: 'totalCost', label: `Total cost (${c})`, align: 'right', render: (r) => fmt(r.totalCost) },
    { key: 'contribution', label: `Contribution (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
    { key: 'marginPct', label: 'Margin', align: 'right', render: (r) => (r.marginPct == null ? '—' : `${r.marginPct}%`) },
    { key: 'plannedContribution', label: `Planned (${c})`, align: 'right', render: (r) => (r.plannedContribution == null ? '—' : <Tooltip title="Contribution expected when the trips were created" arrow><span>{fmt(r.plannedContribution)}</span></Tooltip>) },
    { key: 'perkm', label: 'Rev / cost / km', align: 'right', render: (r) => `${perKm(r.revenuePerKm)} / ${perKm(r.costPerKm)}` },
    { key: 'litresPer100Km', label: 'L/100km', align: 'right', render: (r) => perKm(r.litresPer100Km) },
  ];

  return (
    <Deck label="Route profitability" loading={loading && !data}>
      <PageHeader
        icon={RouteIcon}
        title="Route Profitability"
        subtitle="How each route performs based on completed trips, revenue, costs and contribution."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => refresh()} disabled={refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('routes', { ...params, ...filterParams }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' }}>
              Export Excel
            </Button>
          </>
        )}
      />

      {/* Period and currency */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
      </Stack>

      {/* Filters */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          ['vehicleId', TruckIcon, 'Truck', 'All trucks', options.data?.vehicles],
          ['clientId', PeopleIcon, 'Customer', 'All customers', options.data?.clients],
          ['driverId', PersonIcon, 'Driver', 'All drivers', options.data?.drivers],
          ['routeId', PinIcon, 'Route', 'All routes', options.data?.routes],
        ].map(([key, icon, label, all, items]) => (
          <Grid item xs={12} sm={6} md={3} key={key}>
            <FilterSelect icon={icon} label={label} allLabel={all} value={filters[key]} items={items} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} />
          </Grid>
        ))}
      </Grid>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: PinIcon, color: theme.palette.success.main, label: 'Routes', value: fmt(t.routes), foot: <Delta value={p.routes == null ? null : t.routes - p.routes} absolute suffix="vs last period" /> },
          { icon: TruckIcon, color: '#7c3aed', label: 'Trips', value: fmt(t.trips), foot: <Delta value={pctChange(t.trips, p.trips)} /> },
          { icon: RevenueIcon, color: theme.palette.info.main, label: `Revenue (${c})`, value: fmt(t.revenue), foot: <Delta value={pctChange(t.revenue, p.revenue)} /> },
          { icon: CostIcon, color: theme.palette.error.main, label: `Costs (${c})`, value: fmt(t.cost), foot: <Delta value={pctChange(t.cost, p.cost)} goodWhenUp={false} /> },
          { icon: BarIcon, color: theme.palette.success.main, label: `Contribution (${c})`, value: fmt(t.contribution), foot: <Delta value={pctChange(t.contribution, p.contribution)} />, tooltip: 'Revenue less the trips’ operating costs. Overheads, depreciation, finance costs and tax are not included.' },
          { icon: KmIcon, color: '#7c3aed', label: 'Kilometres', value: fmt(t.km), foot: <Delta value={pctChange(t.km, p.km)} /> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Trend + revenue by route */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Panel
            icon={TrendIcon}
            title="Route Performance Trend"
            action={(
              <ToggleButtonGroup exclusive size="small" value={focus} onChange={(_, v) => v && setFocus(v)} sx={segmentedSx}>
                {Object.entries(SERIES).map(([k, [label]]) => <ToggleButton key={k} value={k}>{label}</ToggleButton>)}
              </ToggleButtonGroup>
            )}
          >
            <Box sx={{ height: 280 }}>
              <ResponsiveContainer>
                <AreaChart data={data?.trend || []} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    {Object.entries(SERIES).map(([k, [, col]]) => (
                      <linearGradient key={k} id={`route-${k}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={col} stopOpacity={0.26} />
                        <stop offset="100%" stopColor={col} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v) => fmtMoney(v, c)} labelFormatter={monthLabel} />
                  <Legend iconType="circle" />
                  {Object.entries(SERIES).map(([k, [label, col]]) => (
                    <Area
                      key={k} type="monotone" dataKey={k} name={label} stroke={col} strokeWidth={focus === k ? 3 : 1.75}
                      strokeOpacity={focus === k ? 1 : 0.45} fill={`url(#route-${k})`} fillOpacity={focus === k ? 1 : 0.35} dot={{ r: focus === k ? 4 : 2.5 }}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Panel icon={PieIcon} title="Revenue by Route">
            {share.total > 0 ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <Box sx={{ position: 'relative', width: 200, height: 200, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={share.rows} dataKey="value" nameKey="label" innerRadius={62} outerRadius={95} paddingAngle={1.5} stroke="none" startAngle={90} endAngle={-270}>
                        {share.rows.map((r) => <Cell key={r.key} fill={r.color} />)}
                      </Pie>
                      <ChartTooltip formatter={(v) => fmtMoney(v, c)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography sx={{ fontSize: 20, fontWeight: 850, lineHeight: 1.1 }}>{compact(share.total)}</Typography>
                    <Typography variant="caption" color="text.secondary">Revenue</Typography>
                  </Stack>
                </Box>
                <Stack spacing={1.3} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
                  {share.rows.map((r) => (
                    <Stack key={r.key} direction="row" alignItems="center" spacing={1.25}>
                      <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: r.color, flexShrink: 0 }} />
                      <Typography variant="body2" fontWeight={600} noWrap sx={{ flex: 1, minWidth: 0 }} title={r.label}>{r.label}</Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ width: 46, textAlign: 'right' }}>{r.pct.toFixed(1)}%</Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ width: 90, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{c} {compact(r.value)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No revenue in this period.</Typography>}
          </Panel>
        </Grid>
      </Grid>

      {/* Table */}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.25 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1 }}>
            <PinIcon sx={{ color: 'primary.main' }} />
            <Typography sx={{ fontSize: 17, fontWeight: 850 }}>Routes — best {sortBy === 'margin' ? 'margin' : sortBy} first</Typography>
          </Stack>
          <ToggleButtonGroup exclusive size="small" value={sortBy} onChange={(_, v) => v && setSortBy(v)} sx={segmentedSx}>
            <ToggleButton value="contribution">By Contribution</ToggleButton>
            <ToggleButton value="revenue">By Revenue</ToggleButton>
            <ToggleButton value="margin">By Margin</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <ModernTable rowKey="key" rows={rows} columns={columns} noun="routes" onRowClick={setOpen} empty="No delivered trips in this period." />
      </Card>
      {open && <RouteTrend route={open} currency={c} onClose={() => setOpen(null)} />}
    </Deck>
  );
}
