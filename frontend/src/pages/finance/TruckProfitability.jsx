/*
 * Finance → Truck profitability: each truck's revenue, costs by category,
 * operating contribution, per-km figures and the plan made when its trips were
 * created — against the previous period — with a by-route view. Clicking a
 * truck opens its financial statement: monthly trend, trips and every cost.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, DialogContent, FormControlLabel, Grid, IconButton, LinearProgress, MenuItem, Stack, Switch, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import BarChartIcon from '@mui/icons-material/BarChartRounded';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import PinIcon from '@mui/icons-material/PlaceOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import StatusIcon from '@mui/icons-material/HubOutlined';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import TargetIcon from '@mui/icons-material/TrackChangesRounded';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import DensityIcon from '@mui/icons-material/GridViewOutlined';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  COST_GROUPS, DataTable, KpiRow, Money, Section, TRIP_STATUS_OPTIONS, compact, downloadExport, fmt, fmtDate, fmtMoney, perKm, usePeriod, useTripFilters,
} from './_ui.jsx';
import {
  DateField, Delta, FilterSelect, KpiCard, ModernTable, PageHeader, Pill, PresetPills, cardSx, pctChange,
} from './modernUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';

function TruckStatement({ vehicleId, params, onClose }) {
  const theme = useTheme();
  const [tab, setTab] = useState(0);
  const { data, loading } = useApiData(`/finance/trucks/${vehicleId}`, { params, enabled: !!vehicleId });
  const s = data?.statement;
  const c = data?.currency;
  return (
    <Dialog open={!!vehicleId} onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center' }}>
        {data?.vehicle?.registrationNumber || 'Truck'} — financial statement
        <Box sx={{ flex: 1 }} />
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {loading && !s && <DetailShimmer />}
        {s && (
          <>
            <Grid container spacing={2}>
              <Grid item xs={12} md={5}>
                <Section title="Statement">
                  <Stack sx={{ p: 2 }} spacing={0.75}>
                    <Row label="Total revenue" value={s.revenue} c={c} bold />
                    {Object.entries(s.costs).filter(([, v]) => v).map(([g, v]) => <Row key={g} label={COST_GROUPS[g] || g} value={-v} c={c} />)}
                    <Row label="Total expenses" value={-s.totalCost} c={c} bold />
                    <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 0.75 }}><Row label="Operating contribution" value={s.contribution} c={c} bold /></Box>
                    <Typography variant="caption" color="text.secondary">
                      Revenue less operating costs. Depreciation, financing, overheads and tax are not included.
                    </Typography>
                  </Stack>
                </Section>
              </Grid>
              <Grid item xs={12} md={7}>
                <KpiRow items={[
                  { label: 'Trips', value: fmt(s.completedTrips) },
                  { label: 'Avg revenue / trip', value: compact(s.avgRevenuePerTrip) },
                  { label: 'Avg cost / trip', value: compact(s.avgCostPerTrip) },
                  { label: 'Fuel cost / km', value: s.fuelCostPerKm != null ? fmt(s.fuelCostPerKm) : '—' },
                  { label: 'Revenue / km', value: s.revenuePerKm != null ? fmt(s.revenuePerKm) : '—' },
                  { label: 'Contribution / km', value: s.contributionPerKm != null ? fmt(s.contributionPerKm) : '—' },
                ]}
                />
                <Box sx={{ height: 200 }}>
                  <ResponsiveContainer>
                    <ComposedChart data={data.months}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider} />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={50} />
                      <ChartTooltip formatter={(v) => fmtMoney(v, c)} />
                      <Legend />
                      <Bar dataKey="revenue" name="Revenue" fill={theme.palette.primary.main} />
                      <Bar dataKey="cost" name="Cost" fill={theme.palette.warning.main} />
                      <Line dataKey="contribution" name="Contribution" stroke={theme.palette.success.main} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </Box>
              </Grid>
            </Grid>
            <Section title="Month by month">
              <DataTable
                rowKey="month"
                rows={data.months}
                maxHeight={260}
                columns={[
                  { key: 'month', label: 'Month' },
                  { key: 'trips', label: 'Trips', align: 'right' },
                  { key: 'revenue', label: 'Revenue', align: 'right', render: (r) => <Money value={r.revenue} /> },
                  { key: 'fuel', label: 'Fuel', align: 'right', render: (r) => <Money value={r.fuel} /> },
                  { key: 'workshop', label: 'Workshop', align: 'right', render: (r) => <Money value={r.workshop} /> },
                  { key: 'cost', label: 'Total cost', align: 'right', render: (r) => <Money value={r.cost} /> },
                  { key: 'contribution', label: 'Contribution', align: 'right', render: (r) => <Money value={r.contribution} bold /> },
                  { key: 'costPerKm', label: 'Cost / km', align: 'right', render: (r) => perKm(r.costPerKm) },
                ]}
              />
            </Section>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 1 }}>
              <Tab label={`Trips (${data.trips.length})`} />
              <Tab label={`Cost lines (${data.costs.length})`} />
            </Tabs>
            {tab === 0 ? (
              <DataTable
                rowKey="tripId"
                rows={data.trips}
                maxHeight={320}
                columns={[
                  { key: 'tripNumber', label: 'Trip' },
                  { key: 'date', label: 'Delivered', render: (r) => fmtDate(r.date) },
                  { key: 'source', label: 'Revenue from', render: (r) => String(r.source).toLowerCase() },
                  { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                  { key: 'value', label: c, align: 'right', render: (r) => <Money value={r.value} /> },
                ]}
              />
            ) : (
              <DataTable
                rowKey="sourceId"
                rows={data.costs}
                maxHeight={320}
                columns={[
                  { key: 'date', label: 'Date', render: (r) => fmtDate(r.date) },
                  { key: 'groupLabel', label: 'Category' },
                  { key: 'label', label: 'Detail' },
                  { key: 'source', label: 'From', render: (r) => r.source.replace(/_/g, ' ').toLowerCase() },
                  { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                ]}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, c, bold }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography variant="body2" fontWeight={bold ? 800 : 400}>{label}</Typography>
      <Money value={value} currency={c} bold={bold} />
    </Stack>
  );
}

const TRUCK_THUMB = '/images/fleet-truck-howo-side.webp';

function TruckCell({ reg }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center">
      <Box sx={{ width: 52, height: 32, borderRadius: 1.5, flexShrink: 0, overflow: 'hidden', bgcolor: (t) => alpha(t.palette.text.primary, 0.04), display: 'grid', placeItems: 'center' }}>
        <Box component="img" src={TRUCK_THUMB} alt="" sx={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      </Box>
      <Typography fontWeight={850} fontSize="inherit">{reg}</Typography>
    </Stack>
  );
}

export default function TruckProfitability() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [search, setSearch] = useSearchParams();
  const { period, setPeriod, params } = usePeriod('month');
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState('truck');
  const [dense, setDense] = useState(false);
  const { filters, setFilters, params: filterParams } = useTripFilters();
  const options = useApiData('/finance/filters');
  const query = { ...params, ...filterParams, ...(showAll ? { all: 'true' } : {}) };
  const { data, loading, refreshing, error, refresh } = useApiData('/finance/trucks', { params: query });
  const routes = useApiData('/finance/routes', { params: { ...params, ...filterParams, compare: 'false' }, enabled: view === 'route' });
  const selected = search.get('vehicle');
  const c = data?.currency || '';
  const t = data?.totals || {};
  const p = data?.previous || {};
  const filtered = filters.routeId || filters.clientId || filters.driverId || filters.status;
  const colour = {
    revenue: theme.palette.success.main, cost: '#f97316', contribution: '#7c3aed', trips: theme.palette.info.main, km: '#0ea5e9', loss: theme.palette.error.main,
  };

  const truckColumns = [
    { key: 'registrationNumber', label: 'Truck', render: (r) => <TruckCell reg={r.registrationNumber} /> },
    { key: 'trips', label: 'Trips (done)', align: 'center', render: (r) => (r.totalTrips && r.totalTrips !== r.completedTrips ? `${r.completedTrips} of ${r.totalTrips}` : r.completedTrips) },
    { key: 'distanceKm', label: 'Km', align: 'right', render: (r) => fmt(r.distanceKm) },
    { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
    { key: 'fuel', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.costs.FUEL) },
    { key: 'tripExpenses', label: `Trip exp. (${c})`, align: 'right', render: (r) => fmt(r.tripExpenses) },
    {
      key: 'workshop', label: `Workshop (${c})`, align: 'right',
      render: (r) => (
        <Tooltip title={r.oilFilters > 0 || r.tyres > 0 ? `Oil & filters ${fmt(r.oilFilters)} · tyres ${fmt(r.tyres)}` : ''} arrow>
          <span>{fmt(r.costs.WORKSHOP)}</span>
        </Tooltip>
      ),
    },
    { key: 'totalCost', label: `Total cost (${c})`, align: 'right', render: (r) => fmt(r.totalCost) },
    {
      key: 'contribution', label: `Contribution (${c})`, align: 'right',
      render: (r) => <Tooltip title={r.marginPct == null ? '' : `${r.marginPct}% margin`} arrow><span><Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /></span></Tooltip>,
    },
    {
      key: 'planned', label: `Planned (${c})`, align: 'right',
      render: (r) => (r.plannedContribution == null ? '—' : (
        <Tooltip title={`${r.contribution >= r.plannedContribution ? '+' : ''}${fmt(r.contribution - r.plannedContribution)} vs plan (${r.plannedTrips} costed trips)`} arrow>
          <Typography fontSize="inherit" color={r.contribution < r.plannedContribution ? 'error.main' : 'text.primary'}>{fmt(r.plannedContribution)}</Typography>
        </Tooltip>
      )),
    },
    { key: 'perkm', label: 'Cost / Rev / km', align: 'right', render: (r) => <Tooltip title="Cost per km / revenue per km / contribution per km" arrow><span>{[r.costPerKm, r.revenuePerKm, r.contributionPerKm].map((v) => (v == null ? '—' : fmt(v, Math.abs(v) < 100 ? 1 : 0))).join(' / ')}</span></Tooltip> },
    { key: 'litresPer100Km', label: 'L/100km', align: 'right', render: (r) => perKm(r.litresPer100Km) },
  ];
  const routeColumns = [
    { key: 'label', label: 'Route', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.label}</Typography> },
    { key: 'trips', label: 'Trips', align: 'center' },
    { key: 'distanceKm', label: 'Km', align: 'right', render: (r) => fmt(r.distanceKm) },
    { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
    { key: 'fuelCost', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.fuelCost) },
    { key: 'otherCost', label: `Other (${c})`, align: 'right', render: (r) => fmt(r.otherCost) },
    { key: 'totalCost', label: `Total cost (${c})`, align: 'right', render: (r) => fmt(r.totalCost) },
    { key: 'contribution', label: `Contribution (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
    { key: 'plannedContribution', label: `Planned (${c})`, align: 'right', render: (r) => (r.plannedContribution == null ? '—' : fmt(r.plannedContribution)) },
    { key: 'perkm', label: 'Cost / Rev / km', align: 'right', render: (r) => `${perKm(r.costPerKm)} / ${perKm(r.revenuePerKm)}` },
    { key: 'litresPer100Km', label: 'L/100km', align: 'right', render: (r) => perKm(r.litresPer100Km) },
  ];

  return (
    <Deck label="Truck profitability" loading={loading && !data}>
      <PageHeader
        icon={BarChartIcon}
        title="Truck Profitability"
        subtitle="Revenue, operating costs and contribution for every truck."
        banner
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => refresh()} disabled={refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadExport(view === 'route' ? 'routes' : 'trucks', { ...params, ...filterParams }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, bgcolor: 'background.paper', whiteSpace: 'nowrap' }}>
              Export Excel
            </Button>
          </>
        )}
      />

      {/* Period, currency, idle trucks */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
        <FormControlLabel control={<Switch checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />} label={<Typography variant="body2" fontWeight={700}>Include idle trucks</Typography>} />
        <Box sx={{ flex: 1 }} />
        <Button startIcon={<BarChartIcon />} onClick={() => downloadExport('monthly-trucks', { ...params, ...filterParams }, toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Monthly by truck</Button>
        <Button startIcon={<BuildIcon />} onClick={() => downloadExport('workshop', params, toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Workshop costs</Button>
      </Stack>

      {/* Filters */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          ['vehicleId', TruckIcon, 'Truck', 'All trucks', options.data?.vehicles],
          ['routeId', PinIcon, 'Route', 'All routes', options.data?.routes],
          ['clientId', PeopleIcon, 'Customer', 'All customers', options.data?.clients],
          ['driverId', PersonIcon, 'Driver', 'All drivers', options.data?.drivers],
          ['status', StatusIcon, 'Trip status', 'All status', TRIP_STATUS_OPTIONS.map((o) => ({ id: o.value, label: o.label }))],
        ].map(([key, icon, label, all, items]) => (
          <Grid item xs={12} sm={6} md key={key}>
            <FilterSelect icon={icon} label={label} allLabel={all} value={filters[key]} items={items} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} />
          </Grid>
        ))}
      </Grid>

      {filtered && <Alert severity="info" sx={{ mb: 2 }}>With a route, customer, driver or status filter, only costs of the matching trips are counted (general truck costs are left out).</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: RevenueIcon, color: colour.revenue, label: `Revenue (${c})`, value: fmt(t.revenue), foot: <Delta value={pctChange(t.revenue, p.revenue)} /> },
          { icon: CostIcon, color: colour.cost, label: 'Operating costs', value: fmt(t.cost), foot: <Delta value={pctChange(t.cost, p.cost)} goodWhenUp={false} /> },
          { icon: BarChartIcon, color: colour.contribution, label: 'Contribution', value: fmt(t.contribution), foot: <Delta value={pctChange(t.contribution, p.contribution)} />, tooltip: 'Revenue less the trucks’ operating costs. Overheads, depreciation, finance costs and tax are not included.' },
          { icon: TruckIcon, color: colour.trips, label: 'Completed trips', value: fmt(t.trips), foot: <Delta value={p.trips == null ? null : t.trips - p.trips} absolute /> },
          { icon: TargetIcon, color: colour.km, label: 'Cost per km', value: fmt(t.costPerKm), prefix: c, foot: <Delta value={pctChange(t.costPerKm, p.costPerKm)} goodWhenUp={false} /> },
          { icon: WarnIcon, color: colour.loss, label: 'Loss-making trucks', value: fmt(t.lossMaking), foot: <Typography variant="caption" color={t.lossMaking ? 'error.main' : 'text.secondary'} fontWeight={700}>{t.fleetSize ? `${((t.lossMaking / t.fleetSize) * 100).toFixed(1)}% of fleet` : '—'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {data?.unassigned && (data.unassigned.revenue > 0 || data.unassigned.cost > 0) && (
        <Alert severity="info" sx={{ mb: 2 }}>Not linked to a truck: revenue {fmt(data.unassigned.revenue)} {c}, costs {fmt(data.unassigned.cost)} {c}.</Alert>
      )}

      {/* Table */}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.5 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1 }}>
            <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.12) }}><TruckIcon fontSize="small" /></Box>
            <Typography sx={{ fontSize: 17, fontWeight: 850 }}>{view === 'route' ? 'Route Profitability' : 'Truck Profitability'}</Typography>
          </Stack>
          <ToggleButtonGroup
            exclusive size="small" value={view} onChange={(_, v) => v && setView(v)}
            sx={{ bgcolor: (th) => alpha(th.palette.text.primary, 0.04), p: 0.5, borderRadius: '10px', '& .MuiToggleButton-root': { border: 0, borderRadius: '8px !important', textTransform: 'none', fontWeight: 800, px: 2 }, '& .Mui-selected': { bgcolor: 'primary.main !important', color: 'primary.contrastText !important' } }}
          >
            <ToggleButton value="truck"><TruckIcon fontSize="small" sx={{ mr: 1 }} />By Truck</ToggleButton>
            <ToggleButton value="route"><RouteIcon fontSize="small" sx={{ mr: 1 }} />By Route</ToggleButton>
          </ToggleButtonGroup>
          <Tooltip title={dense ? 'Comfortable rows' : 'Compact rows'}>
            <IconButton onClick={() => setDense((x) => !x)} sx={{ border: 1, borderColor: 'divider', borderRadius: '10px' }}><DensityIcon fontSize="small" /></IconButton>
          </Tooltip>
        </Stack>
        {view === 'truck' ? (
          <ModernTable
            rowKey="vehicleId"
            rows={data?.rows || []}
            columns={truckColumns}
            dense={dense}
            noun="trucks"
            onRowClick={(r) => setSearch({ vehicle: r.vehicleId })}
            empty="No truck revenue or costs in this period."
          />
        ) : (
          <>
            <ModernTable
              loading={routes.loading}
              rowKey="key"
              rows={routes.data?.rows || []}
              columns={routeColumns}
              dense={dense}
              noun="routes"
              onRowClick={() => navigate('/finance/routes')}
              empty="No delivered trips in this period."
            />
          </>
        )}
      </Card>
      {selected && <TruckStatement vehicleId={selected} params={params} onClose={() => setSearch({})} />}
    </Deck>
  );
}
