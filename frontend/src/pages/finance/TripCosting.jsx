/*
 * Finance → Trip profitability: every existing trip's revenue, fuel and other
 * approved costs, operating contribution, per-km figures, budget variance,
 * expense status and financial reconciliation — against the previous period —
 * with quick filters, the trend, the cost mix and the full breakdown of one
 * trip a click away. Built on Trip records; no separate trip financial record.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, DialogContent, Grid, IconButton, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import VarianceIcon from '@mui/icons-material/RuleOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import PinIcon from '@mui/icons-material/PlaceOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import StatusIcon from '@mui/icons-material/HubOutlined';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import BarIcon from '@mui/icons-material/BarChartRounded';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import KmIcon from '@mui/icons-material/StraightenOutlined';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import DensityIcon from '@mui/icons-material/GridViewOutlined';
import {
  Area, AreaChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  COST_GROUPS, DataTable, KpiRow, Money, ReconChip, Section, TRIP_STATUS_OPTIONS, compact, downloadExport, fmt, fmtDate, perKm, usePeriod, useTripFilters,
} from './_ui.jsx';
import {
  DateField, Delta, FilterSelect, KpiCard, ModernTable, PageHeader, Pill, PresetPills, cardSx, pctChange,
} from './modernUi.jsx';
import { ReconcilePanel } from './Reconciliation.jsx';
import { ApprovalsList } from '../../components/approvals/ApprovalChain.jsx';
import TripEstimate from './TripEstimate.jsx';
import MileageRelease from './MileageRelease.jsx';
import { RatesToApprove } from '../../components/fleet/RateApproval.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';

function VarianceChip({ row }) {
  if (row.noBudget) return <Chip size="small" variant="outlined" label="No budget" />;
  if (row.variancePct == null) return '—';
  return <Chip size="small" color={row.overBudget ? 'error' : row.variance > 0 ? 'warning' : 'success'} label={`${row.variance > 0 ? '+' : ''}${row.variancePct}%`} />;
}

function ExpenseStatus({ row }) {
  const bits = [];
  if (row.pendingCount) bits.push(<Chip key="p" size="small" color="warning" label={`${row.pendingCount} pending`} />);
  if (row.missingReceipts) bits.push(<Chip key="r" size="small" color="error" variant="outlined" label={`${row.missingReceipts} no receipt`} />);
  if (row.unreconciledFuel) bits.push(<Chip key="f" size="small" variant="outlined" label={`${row.unreconciledFuel} fuel unmatched`} />);
  return bits.length ? <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>{bits}</Stack> : <Typography variant="caption" color="success.main">All approved</Typography>;
}

const STATUS = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();

export function TripDetail({ tripId, currency, onClose, onChanged }) {
  const [tab, setTab] = useState(0);
  const { data, loading, refresh } = useApiData(`/finance/trips/${tripId}`, { params: currency ? { currency } : null, enabled: !!tripId });
  const c = data?.currency;
  const fuel = data?.fuel;
  return (
    <Dialog open={!!tripId} onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center', gap: 1 }}>
        Trip {data?.number || ''}
        {data && <ReconChip status={data.reconciliation?.status} changed={data.reconciliation?.changedSince} />}
        <Box sx={{ flex: 1 }} />
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {loading && !data && <DetailShimmer />}
        {data && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {[data.route, data.vehicle, data.driver, data.customer, STATUS(data.status)].filter(Boolean).join(' · ')}
              {data.distanceKm ? ` · ${fmt(data.distanceKm)} km (${({ ODOMETER: 'odometer', GPS: 'GPS' })[data.distanceSource] || 'planned'})` : ''}
            </Typography>
            <KpiRow items={[
              { label: `Revenue (${c})`, value: data.revenue ? compact(data.revenue) : '—', hint: `from ${STATUS(data.revenueSource)}${data.invoiceNumber ? ` · ${data.invoiceNumber}` : ''}` },
              { label: 'Fuel cost', value: compact(data.fuelCost), hint: `${fmt(data.fuelLitres)} L · ${perKm(data.fuelCostPerKm)}/km` },
              { label: 'Other costs', value: compact(data.otherCost) },
              { label: 'Total trip cost', value: compact(data.totalCost), hint: data.pendingAmount ? `+ ${compact(data.pendingAmount)} pending` : 'approved only' },
              { label: 'Operating contribution', value: data.contribution == null ? '—' : compact(data.contribution), tone: data.contribution < 0 ? 'error.main' : 'success.main', hint: data.marginPct != null ? `${data.marginPct}% margin` : 'no revenue yet' },
              { label: 'Cost / Revenue per km', value: `${perKm(data.costPerKm)} / ${perKm(data.revenuePerKm)}` },
            ]}
            />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -1, mb: 1.5 }}>
              Operating contribution is revenue less this trip&apos;s operating costs. It is not company net profit: overheads, depreciation, finance costs and tax are not included.
            </Typography>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 1.5 }}>
              <Tab label="Costs vs budget" />
              <Tab label={`Fuel (${fmt(data.fuelLitres)} L)`} />
              <Tab label={`Expenses (${data.expenses?.length || 0})`} />
              <Tab label="Reconciliation" />
              <Tab label="Planned at creation" />
            </Tabs>

            {tab === 0 && (
              <>
                <Section title="By category">
                  <DataTable
                    rowKey="group"
                    rows={data.varianceRows || []}
                    empty="No budget and no costs yet."
                    columns={[
                      { key: 'group', label: 'Category', render: (r) => COST_GROUPS[r.group] || r.group },
                      { key: 'budget', label: 'Budget', align: 'right', render: (r) => <Money value={r.budget} /> },
                      { key: 'actual', label: 'Actual (approved)', align: 'right', render: (r) => <Money value={r.actual} /> },
                      { key: 'variance', label: 'Variance', align: 'right', render: (r) => <Money value={r.variance} tone={r.over ? 'error.main' : r.variance < 0 ? 'success.main' : 'text.primary'} bold={r.over} /> },
                    ]}
                  />
                </Section>
                <Grid container spacing={2}>
                  <Grid item xs={12} md={6}>
                    <Section title="Approved costs">
                      <DataTable
                        rowKey="sourceId"
                        rows={data.actualLines}
                        maxHeight={300}
                        empty="No approved costs yet."
                        columns={[
                          { key: 'date', label: 'Date', render: (r) => fmtDate(r.date) },
                          { key: 'label', label: 'Item', render: (r) => <><Typography fontSize="inherit">{r.label}</Typography><Typography variant="caption" color="text.secondary">{r.groupLabel} · {STATUS(r.source)}</Typography></> },
                          { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                        ]}
                      />
                    </Section>
                  </Grid>
                  <Grid item xs={12} md={6}>
                    <Section title="Pending approval (not counted)">
                      <DataTable
                        rowKey="sourceId"
                        rows={data.pendingLines}
                        maxHeight={300}
                        empty="Nothing pending."
                        columns={[
                          { key: 'label', label: 'Item', render: (r) => <><Typography fontSize="inherit">{r.label}</Typography><Typography variant="caption" color="text.secondary">{r.groupLabel} · {STATUS(r.status)}</Typography></> },
                          { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                        ]}
                      />
                    </Section>
                  </Grid>
                </Grid>
                {(data.pendingLines || []).some((l) => l.source === 'TRIP_EXPENSE') && (
                  <Section title="Approval chain (pending expenses)">
                    <Box sx={{ p: 1.5 }}>
                      <ApprovalsList tripId={tripId} title={null} onChanged={() => { refresh(); onChanged?.(); }} />
                    </Box>
                  </Section>
                )}
                <Section title="Budget lines">
                  <DataTable
                    rows={data.budgetLines}
                    maxHeight={240}
                    empty="No budget: set the fuel allocation (Fuel tab) or add planned charges in the trip plan."
                    columns={[
                      { key: 'label', label: 'Item', render: (r) => <><Typography fontSize="inherit">{r.label}</Typography><Typography variant="caption" color="text.secondary">{COST_GROUPS[r.group]}</Typography></> },
                      { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                    ]}
                  />
                </Section>
              </>
            )}

            {tab === 1 && fuel && (
              <>
                <KpiRow items={[
                  { label: 'Planned distance', value: `${fmt(fuel.distanceKm)} km`, hint: fuel.actualDistanceKm ? `${fmt(fuel.actualDistanceKm)} km by odometer` : 'no odometer reading yet' },
                  { label: 'Consumption', value: fuel.profile ? `${fuel.profile.litresPer100Km} L/100km` : fuel.fallback ? `${fuel.fallback.litresPer100Km} L/100km` : '—', hint: fuel.profile ? fuel.profile.name : fuel.fallback ? 'from truck / route standard' : 'no profile' },
                  { label: 'Expected (with reserve)', value: fuel.requirement.withReserve != null ? `${fmt(fuel.requirement.withReserve)} L` : '—', hint: `${fuel.reservePct}% reserve` },
                  { label: 'Allocated', value: fuel.trip.fuelAllocationLitres != null ? `${fmt(fuel.trip.fuelAllocationLitres)} L` : '—' },
                  { label: 'Issued', value: `${fmt(fuel.issuedLitres)} L`, hint: fuel.additionalLitres ? `${fmt(fuel.additionalLitres)} L additional` : undefined },
                  { label: 'Variance', value: fuel.variance ? `${fuel.variance.litres > 0 ? '+' : ''}${fmt(fuel.variance.litres)} L` : '—', tone: fuel.variance?.litres > 0 ? 'error.main' : undefined, hint: fuel.variance ? `${fuel.variance.pct}% vs ${fuel.variance.basis === 'ACTUAL_DISTANCE' ? 'actual distance' : 'plan'}` : undefined },
                ]}
                />
                <Section title="Fuel transactions">
                  <DataTable
                    rows={fuel.transactions || []}
                    empty="No fuel issued on this trip yet."
                    columns={[
                      { key: 'filledAt', label: 'Date', render: (r) => fmtDate(r.filledAt) },
                      { key: 'stationName', label: 'Station' },
                      { key: 'paymentMethod', label: 'Paid by', render: (r) => STATUS(r.paymentMethod) || '—' },
                      { key: 'litres', label: 'Litres', align: 'right', render: (r) => fmt(r.litres, 1) },
                      { key: 'totalAmount', label: 'Amount', align: 'right', render: (r) => <Money value={r.totalAmount} currency={r.currency} /> },
                      { key: 'flags', label: '', render: (r) => <Stack direction="row" spacing={0.5}>{r.isAdditional && <Chip size="small" label="additional" color="warning" />}{r.reconciled ? <Chip size="small" label="reconciled" color="success" variant="outlined" /> : <Chip size="small" label="unmatched" variant="outlined" />}</Stack> },
                    ]}
                  />
                </Section>
                {fuel.fuelPoints?.length > 0 && (
                  <Section title="Planned fuel points (from the trip plan)">
                    <DataTable rows={fuel.fuelPoints} columns={[{ key: 'sequence', label: '#' }, { key: 'locationName', label: 'Place' }, { key: 'stationName', label: 'Station' }, { key: 'expectedLitres', label: 'Litres', align: 'right', render: (r) => fmt(r.expectedLitres) }]} />
                  </Section>
                )}
              </>
            )}

            {tab === 2 && (
              <Section title="Trip expenses and their approval history">
                <DataTable
                  rows={data.expenses || []}
                  empty="No trip expenses recorded."
                  columns={[
                    { key: 'date', label: 'Date', render: (r) => fmtDate(r.expenseDate || r.createdAt) },
                    { key: 'category', label: 'Category', render: (r) => STATUS(r.categoryCode || r.category) },
                    { key: 'description', label: 'Description', render: (r) => <Stack><span>{r.description || '—'}</span>{r.payee && <Typography variant="caption" color="text.secondary">to {r.payee}{r.paymentMethod ? ` · ${STATUS(r.paymentMethod)}` : ''}</Typography>}</Stack> },
                    { key: 'receipt', label: 'Receipt', render: (r) => (r.receiptKey ? '✓' : <Typography variant="caption" color="error.main">missing</Typography>) },
                    { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={STATUS(r.status)} /> },
                    { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} currency={r.currency} /> },
                    { key: 'history', label: 'History', render: (r) => <Typography variant="caption" color="text.secondary">{(r.history || []).map((h) => `${fmtDate(h.createdAt)} ${STATUS(h.action)}${h.toStatus && h.action === 'TRANSITION' ? ` → ${STATUS(h.toStatus)}` : ''}${h.note ? ` (${h.note})` : ''}`).join(' · ') || '—'}</Typography> },
                  ]}
                />
              </Section>
            )}

            {tab === 3 && <ReconcilePanel row={data} onDone={() => { refresh(); onChanged?.(); }} />}
            {tab === 4 && <TripEstimate tripId={data.tripId} actual={{ totalCost: data.totalCost, contribution: data.contribution }} onChanged={() => { refresh(); onChanged?.(); }} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const QUICK = [
  ['all', 'All trips', 'primary'],
  ['over', 'Over budget', 'error'],
  ['loss', 'Loss-making', 'error'],
  ['pending', 'Pending expenses', 'warning'],
  ['documents', 'Missing documents', 'warning'],
  ['unreconciled', 'Not reconciled', 'info'],
];
const MIX_COLOURS = { FUEL: '#8b5cf6', DRIVER: '#3b82f6', BORDER: '#22c55e', LOADING: '#14b8a6', WORKSHOP: '#facc15', FINES: '#ef4444' };

function TripPanel({ icon: Icon, title, action, children }) {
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

export default function TripCosting() {
  const theme = useTheme();
  const { toast } = useToast();
  const [search, setSearch] = useSearchParams();
  const { period, setPeriod, params } = usePeriod('month');
  const { filters, setFilters, params: filterParams } = useTripFilters();
  const [filter, setFilter] = useState('all');
  const [dense, setDense] = useState(false);
  const options = useApiData('/finance/filters');
  const query = { ...params, ...filterParams, ...(filter !== 'all' ? { filter } : {}) };
  const { data, loading, refreshing, error, refresh } = useApiData('/finance/trips', { params: query });
  const t = data?.totals || {};
  const p = data?.previous || {};
  const counts = data?.counts || {};
  const c = data?.currency || '';
  const selected = search.get('trip');
  const tickLabel = (b) => (data?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);

  const mix = useMemo(() => {
    const rows = (data?.costMix || []).map((m) => ({ ...m, color: MIX_COLOURS[m.group] || '#f472b6' }));
    const named = rows.filter((r) => MIX_COLOURS[r.group]);
    const other = rows.filter((r) => !MIX_COLOURS[r.group]).reduce((s, r) => s + r.amount, 0);
    const all = other > 0 ? [...named, { group: 'OTHER', label: 'Other', amount: other, color: '#f472b6' }] : named;
    const total = all.reduce((s, r) => s + r.amount, 0);
    return { rows: all.map((r) => ({ ...r, pct: total ? (r.amount / total) * 100 : 0 })), total };
  }, [data]);

  const columns = [
    {
      key: 'number', label: 'Trip',
      render: (r) => (
        <Stack spacing={0.25}>
          <Typography fontWeight={850} fontSize="inherit">{r.number}</Typography>
          <Typography variant="caption" color="text.secondary">{fmtDate(r.date)} · {STATUS(r.status)}</Typography>
        </Stack>
      ),
    },
    { key: 'vehicle', label: 'Truck / driver', render: (r) => <Stack spacing={0.25}><Typography fontWeight={700} fontSize="inherit">{r.vehicle || '—'}</Typography><Typography variant="caption" color="text.secondary">{r.driver || ''}</Typography></Stack> },
    { key: 'route', label: 'Route / customer', render: (r) => <Stack spacing={0.25}><span>{r.route || '—'}</span><Typography variant="caption" color="text.secondary">{r.customer || ''}</Typography></Stack> },
    { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
    { key: 'fuelCost', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.fuelCost) },
    { key: 'otherCost', label: `Other (${c})`, align: 'right', render: (r) => fmt(r.otherCost) },
    {
      key: 'contribution', label: `Contribution (${c})`, align: 'right',
      render: (r) => (r.contribution == null ? '—' : (
        <Stack alignItems="flex-end" spacing={0.25}>
          <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} />
          {r.marginPct != null && <Typography variant="caption" color="text.secondary">{r.marginPct}%</Typography>}
        </Stack>
      )),
    },
    {
      key: 'planned', label: `Planned (${c})`, align: 'right',
      render: (r) => (r.estimate ? (
        <Tooltip title={`Planned cost ${fmt(r.estimate.totalCost)} when the trip was created`} arrow>
          <Typography fontSize="inherit" color={r.contribution != null && r.estimate.contribution != null && r.contribution < r.estimate.contribution ? 'error.main' : 'text.primary'}>{fmt(r.estimate.contribution)}</Typography>
        </Tooltip>
      ) : <Typography variant="caption" color="text.secondary">not costed</Typography>),
    },
    { key: 'perkm', label: 'Cost / Rev / km', align: 'right', render: (r) => `${perKm(r.costPerKm)} / ${perKm(r.revenuePerKm)}` },
    { key: 'variance', label: 'Vs budget', align: 'center', render: (r) => <VarianceChip row={r} /> },
    { key: 'expenses', label: 'Expenses', render: (r) => <ExpenseStatus row={r} /> },
    { key: 'recon', label: 'Reconciliation', render: (r) => <ReconChip status={r.reconciliation?.status} changed={r.reconciliation?.changedSince} /> },
  ];

  return (
    <Deck label="Trip profitability" loading={loading && !data}>
      <PageHeader
        icon={RouteIcon}
        title="Trip Profitability"
        subtitle="Revenue, fuel and approved trip costs, operating contribution and reconciliation for every trip."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => refresh()} disabled={refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<VarianceIcon />} onClick={() => downloadExport('variance', { ...params, ...filterParams }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, bgcolor: 'background.paper', whiteSpace: 'nowrap' }}>Variance report</Button>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('trips', { ...params, ...filterParams }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' }}>Export Excel</Button>
          </>
        )}
      />

      {/* Loaded trucks waiting for the driver's mileage (opened from the "Release mileage" notice). */}
      <MileageRelease focus={search.get('tab') === 'mileage'} />
      <RatesToApprove />

      {/* Period and currency */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
      </Stack>

      {/* Filters */}
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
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

      {/* Quick filters with counts */}
      <Stack direction="row" spacing={1} sx={{ mb: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        {QUICK.map(([key, label, tone]) => {
          const on = filter === key;
          const n = counts[key];
          return (
            <Chip
              key={key}
              clickable
              onClick={() => setFilter(key)}
              label={(
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <span>{label}</span>
                  {n != null && (
                    <Box component="span" sx={{ minWidth: 20, px: 0.6, borderRadius: '6px', fontSize: 12, fontWeight: 800, textAlign: 'center', bgcolor: on ? 'rgba(255,255,255,.25)' : (th) => alpha(th.palette[tone].main, n && key !== 'all' ? 0.16 : 0.08), color: on ? 'inherit' : n && key !== 'all' ? `${tone}.main` : 'text.secondary' }}>{n}</Box>
                  )}
                </Stack>
              )}
              sx={{ height: 34, borderRadius: '8px', fontWeight: 700, ...(on ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }) }}
            />
          );
        })}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {data?.workshopAllocation === 'DISTANCE' && <Alert severity="info" sx={{ mb: 2 }}>General truck maintenance is being spread over trips by distance (Finance settings).</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: TruckIcon, color: '#7c3aed', label: 'Trips', value: fmt(t.trips), foot: <Delta value={p.trips == null ? null : t.trips - p.trips} absolute suffix={`${fmt(t.delivered)} delivered`} /> },
          { icon: RevenueIcon, color: theme.palette.success.main, label: `Revenue (${c})`, value: fmt(t.revenue), foot: <Delta value={pctChange(t.revenue, p.revenue)} /> },
          { icon: CostIcon, color: '#f97316', label: `Total trip cost (${c})`, value: fmt(t.actual), foot: <Delta value={pctChange(t.actual, p.actual)} goodWhenUp={false} suffix={t.pending ? `+${compact(t.pending)} pending` : ''} />, tooltip: 'Approved costs only. Expenses still awaiting approval are shown separately as pending.' },
          { icon: BarIcon, color: '#16a34a', label: `Contribution (${c})`, value: fmt(t.contribution), foot: <Delta value={pctChange(t.contribution, p.contribution)} suffix={t.marginPct != null ? `${t.marginPct}% margin` : ''} />, tooltip: 'Revenue less the trips’ operating costs. Overheads, depreciation, finance costs and tax are not included.' },
          { icon: WarnIcon, color: theme.palette.error.main, label: 'Over budget', value: fmt(t.overBudget), foot: <Typography variant="caption" color={t.variance > 0 ? 'error.main' : 'success.main'} fontWeight={700}>{t.budget ? `${t.variance > 0 ? '+' : ''}${compact(t.variance)} vs budget` : 'no budgets set'}</Typography> },
          { icon: KmIcon, color: theme.palette.info.main, label: 'Cost / Rev per km', value: `${perKm(t.costPerKm)} / ${perKm(t.revenuePerKm)}`, foot: <Delta value={pctChange(t.costPerKm, p.costPerKm)} goodWhenUp={false} suffix="cost/km" /> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <TripPanel icon={TrendIcon} title="Revenue, Cost & Contribution">
            <Box sx={{ height: 280 }}>
              <ResponsiveContainer>
                <AreaChart data={data?.series?.points || []} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    {[['revenue', '#8b5cf6'], ['cost', '#f97316'], ['contribution', '#16a34a']].map(([k, col]) => (
                      <linearGradient key={k} id={`trip-${k}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={col} stopOpacity={0.26} />
                        <stop offset="100%" stopColor={col} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} labelFormatter={tickLabel} />
                  <Legend iconType="circle" />
                  <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#8b5cf6" strokeWidth={2.5} fill="url(#trip-revenue)" />
                  <Area type="monotone" dataKey="cost" name="Trip cost" stroke="#f97316" strokeWidth={2.5} fill="url(#trip-cost)" />
                  <Area type="monotone" dataKey="contribution" name="Contribution" stroke="#16a34a" strokeWidth={2.5} fill="url(#trip-contribution)" />
                  <Area type="monotone" dataKey="budget" name="Budget" stroke={theme.palette.text.secondary} strokeDasharray="5 4" strokeWidth={1.5} fill="none" />
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </TripPanel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <TripPanel icon={PieIcon} title="Where Trip Money Goes">
            {mix.total > 0 ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <Box sx={{ position: 'relative', width: 200, height: 200, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={mix.rows} dataKey="amount" nameKey="label" innerRadius={62} outerRadius={95} paddingAngle={1.5} stroke="none" startAngle={90} endAngle={-270}>
                        {mix.rows.map((r) => <Cell key={r.group} fill={r.color} />)}
                      </Pie>
                      <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography sx={{ fontSize: 20, fontWeight: 850, lineHeight: 1.1 }}>{compact(mix.total)}</Typography>
                    <Typography variant="caption" color="text.secondary">Trip cost</Typography>
                  </Stack>
                </Box>
                <Stack spacing={1.2} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
                  {mix.rows.map((r) => (
                    <Stack key={r.group} direction="row" alignItems="center" spacing={1.25}>
                      <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: r.color, flexShrink: 0 }} />
                      <Typography variant="body2" fontWeight={600} noWrap sx={{ flex: 1, minWidth: 0 }} title={r.label}>{r.label}</Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ width: 46, textAlign: 'right' }}>{r.pct.toFixed(1)}%</Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ width: 84, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{compact(r.amount)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No approved trip costs in this period.</Typography>}
          </TripPanel>
        </Grid>
      </Grid>

      {/* Trips table */}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.25 } }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 2 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.12) }}><RouteIcon fontSize="small" /></Box>
          <Typography sx={{ fontSize: 17, fontWeight: 850, flex: 1 }}>{QUICK.find(([k]) => k === filter)?.[1] || 'Trips'}</Typography>
          <Tooltip title={dense ? 'Comfortable rows' : 'Compact rows'}>
            <IconButton onClick={() => setDense((x) => !x)} sx={{ border: 1, borderColor: 'divider', borderRadius: '10px' }}><DensityIcon fontSize="small" /></IconButton>
          </Tooltip>
        </Stack>
        <ModernTable
          rowKey="tripId"
          rows={data?.rows || []}
          columns={columns}
          dense={dense}
          noun="trips"
          onRowClick={(r) => setSearch({ trip: r.tripId })}
          empty={filter === 'all' ? 'No trips in this period.' : 'No trips match this filter.'}
        />
      </Card>
      {selected && <TripDetail tripId={selected} currency={period.currency} onClose={() => setSearch({})} onChanged={() => refresh()} />}
    </Deck>
  );
}
