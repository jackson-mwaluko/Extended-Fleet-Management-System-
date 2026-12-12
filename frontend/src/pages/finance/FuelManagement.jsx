/*
 * Finance → Fuel: built on Fleet's fuel requests, transactions and trip fuel
 * points. Consumption and cost by truck, fuel transactions with payment
 * method and reconciliation, consumption profiles, and the trip fuel
 * calculator that sets a trip's fuel allocation.
 *
 *   Expected base = distance × L/100 km ÷ 100
 *   With reserve  = base × (1 + reserve %)
 *   To allocate   = with reserve − fuel already in the tank
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import {
  Alert, Box, Button, Card, Checkbox, Chip, Grid, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import PriceIcon from '@mui/icons-material/SellOutlined';
import KmIcon from '@mui/icons-material/SpeedOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import CalcIcon from '@mui/icons-material/CalculateOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import VoucherIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import StatementIcon from '@mui/icons-material/DescriptionOutlined';
import DepotIcon from '@mui/icons-material/PropaneTankOutlined';
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Legend, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { CardsTab, DepotsTab, StatementsTab, VouchersTab } from './FuelIntegrations.jsx';
import {
  FormDialog, KpiRow, Section, compact, downloadExport, errorText, fmt, fmtDate, perKm, usePeriod,
} from './_ui.jsx';
import {
  DateField, Delta, FilterSelect, KpiCard, ModernTable, PageHeader, Pill, PresetPills, cardSx, pctChange,
} from './modernUi.jsx';
import { DetailShimmer, KpiShimmer } from '../../components/common/Shimmer.jsx';

const VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
const FUEL_MANAGE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const METHOD = { FUEL_CARD: 'Fuel card', VOUCHER: 'Voucher', CASH: 'Cash', DEPOT: 'Company depot', ACCOUNT: 'Supplier account' };
const METHOD_COLOURS = { FUEL_CARD: '#8b5cf6', VOUCHER: '#3b82f6', CASH: '#22c55e', DEPOT: '#f59e0b', ACCOUNT: '#f472b6' };

function FuelPanel({ icon: Icon, title, children }) {
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Typography fontWeight={850} sx={{ fontSize: 16 }}>{title}</Typography>
      </Stack>
      {children}
    </Card>
  );
}
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();

function TripCalculator({ trips, canManage }) {
  const { toast } = useToast();
  const [tripId, setTripId] = useState('');
  const [available, setAvailable] = useState('');
  const [loadState, setLoadState] = useState('LOADED');
  const params = tripId ? { ...(available !== '' ? { availableLitres: available } : {}), loadState } : null;
  const { data: plan, loading, refresh } = useApiData(tripId ? `/finance/fuel/trips/${tripId}` : '/finance/fuel/trips/none', { params, enabled: !!tripId });
  const r = plan?.requirement;
  const apply = async (litres) => {
    try {
      const { data } = await api.post(`/finance/fuel/trips/${tripId}/allocate`, litres != null ? { litres } : { availableLitres: Number(available || 0), loadState }, { _silent: true });
      toast.success(`Fuel allocation set to ${fmt(data.data.fuelAllocationLitres)} L`);
      refresh();
    } catch (e) { toast.error(errorText(e, 'Could not set the allocation')); }
  };
  return (
    <Section title="Trip fuel requirement">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }}>
        <TextField select size="small" label="Trip" value={tripId} onChange={(e) => setTripId(e.target.value)} sx={{ minWidth: 220 }}>
          {trips.map((t) => <MenuItem key={t.id} value={t.id}>{t.number}</MenuItem>)}
        </TextField>
        <TextField size="small" type="number" label="Fuel already in the tank (L)" value={available} onChange={(e) => setAvailable(e.target.value)} />
        <TextField select size="small" label="Load" value={loadState} onChange={(e) => setLoadState(e.target.value)} sx={{ minWidth: 130 }}>
          <MenuItem value="LOADED">Loaded</MenuItem>
          <MenuItem value="EMPTY">Empty</MenuItem>
        </TextField>
      </Stack>
      {loading && !plan && <DetailShimmer />}
      {plan && (
        <Box sx={{ px: 2, pb: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {[plan.vehicle?.registrationNumber, plan.route?.name, plan.context?.operation?.toLowerCase(), `${fmt(plan.distanceKm)} km`].filter(Boolean).join(' · ')}
            {' · '}
            {plan.profile ? `Profile “${plan.profile.name}”: ${plan.profile.litresPer100Km} L/100 km` : plan.fallback ? `No profile; ${plan.fallback.litresPer100Km} L/100 km from the ${plan.fallback.source === 'ROUTE_STANDARD' ? 'route standard' : 'truck'}` : 'No consumption rate'}
          </Typography>
          {r?.reason && <Alert severity="warning" sx={{ mb: 1.5 }}>{r.reason === 'NO_DISTANCE' ? 'The trip has no distance: set the route or trip distance first.' : 'No consumption rate: add a fuel profile or the truck’s km per litre.'}</Alert>}
          {r?.exceedsTank && <Alert severity="info" sx={{ mb: 1.5 }}>The trip needs more than one tank ({fmt(r.tankCapacityL)} L): plan refuelling at the trip fuel points.</Alert>}
          <KpiRow items={[
            { label: 'Expected base fuel', value: r?.base != null ? `${fmt(r.base)} L` : '—', hint: 'distance × L/100km ÷ 100' },
            { label: 'With reserve', value: r?.withReserve != null ? `${fmt(r.withReserve)} L` : '—', hint: `+${plan.reservePct}%` },
            { label: 'Fuel to allocate', value: r?.toAllocate != null ? `${fmt(r.toAllocate)} L` : '—', hint: `less ${fmt(r?.available || 0)} L in the tank`, tone: 'primary.main' },
            { label: 'Currently allocated', value: plan.trip.fuelAllocationLitres != null ? `${fmt(plan.trip.fuelAllocationLitres)} L` : '—' },
            { label: 'Issued so far', value: `${fmt(plan.issuedLitres)} L`, hint: `${compact(plan.issuedCost)} ${plan.currency}` },
            { label: 'Variance', value: plan.variance ? `${plan.variance.litres > 0 ? '+' : ''}${fmt(plan.variance.litres)} L` : '—', tone: plan.variance?.litres > 0 ? 'error.main' : undefined },
          ]}
          />
          {canManage && r?.toAllocate != null && (
            <Button variant="contained" onClick={() => apply(null)}>Set trip allocation to {fmt(r.toAllocate)} L</Button>
          )}
        </Box>
      )}
    </Section>
  );
}

/**
 * `embedded`: shown inside the Fuel module (/fuel), which has its own header
 * and its own Cards / Vouchers / Statements / Depots tabs; the override props
 * carry the module's Fleet fuel permissions.
 */
/** Whole amounts without decimals; anything with cents shows them, so a converted total is never silently rounded. */
const withCents = (v) => fmt(v, Math.round(Number(v || 0) * 100) % 100 ? 2 : 0);

export default function FuelManagement({ embedded = false, canManageOverride = null, canVerifyOverride = null }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const role = user?.role;
  const [tab, setTab] = useState(0);
  const [recon, setRecon] = useState('false');
  const [picked, setPicked] = useState([]);
  const [noteFor, setNoteFor] = useState(null);
  const [profile, setProfile] = useState(null);
  const { period, setPeriod, params } = usePeriod('month');
  const [vehicleId, setVehicleId] = useState('');
  const summary = useApiData('/finance/fuel', { params: { ...params, reconciled: recon || undefined, ...(vehicleId ? { vehicleId } : {}) } });
  const profiles = useApiData('/finance/fuel/profiles', { params: { all: 'true' } });
  const options = useApiData('/finance/filters');
  const lookups = useApiData('/finance/lookups');
  const s = summary.data;
  const c = s?.currency;
  const canManage = canManageOverride ?? FUEL_MANAGE.includes(role);
  const canVerify = canVerifyOverride ?? VERIFY.includes(role);

  const reconcile = async (ids, note) => {
    try {
      await api.post('/finance/fuel/reconcile', { ids, note }, { _silent: true });
      toast.success(`${ids.length} fuel transaction(s) reconciled`);
      setPicked([]);
      summary.refresh();
    } catch (e) {
      if (!note && e.response?.status === 400) setNoteFor(ids); else toast.error(errorText(e, 'Could not reconcile'));
    }
  };
  const saveProfile = async (v) => {
    const body = { ...v, isActive: v.isActive !== false };
    if (v.id) await api.patch(`/finance/fuel/profiles/${v.id}`, body, { _silent: true });
    else await api.post('/finance/fuel/profiles', body, { _silent: true });
    toast.success('Fuel profile saved');
    profiles.refresh();
  };

  const theme = useTheme();
  const t = s?.totals || {};
  const pv = s?.previous || {};
  const tickLabel = (b) => (s?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);
  const methods = (s?.byMethod || []).map((m) => ({ ...m, label: METHOD[m.method] || 'Not stated', color: METHOD_COLOURS[m.method] || '#94a3b8' }));
  const methodTotal = methods.reduce((x, m) => x + m.cost, 0);
  const TABS = [
    ['By truck', GasIcon], ['Transactions', ReceiptIcon], ['Trip requirement', CalcIcon], [`Profiles (${profiles.data?.length ?? 0})`, TuneIcon],
    ...(embedded ? [] : [['Cards', CardIcon], ['Vouchers', VoucherIcon], ['Statements', StatementIcon], ['Depots', DepotIcon]]),
  ];

  // Inside the Fuel module the page frame (Deck) is already there.
  const Wrap = embedded ? Box : Deck;

  return (
    <Wrap label="Fuel">
      {embedded ? (
        <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ mb: 2 }}>
          <Tooltip title="Refresh"><IconButton onClick={() => { summary.refresh(); profiles.refresh(); }} disabled={summary.refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
          <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('fuel', { ...params, ...(vehicleId ? { vehicleId } : {}) }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' }}>Fuel expense report</Button>
        </Stack>
      ) : (
      <PageHeader
        icon={GasIcon}
        title="Fuel"
        subtitle="Fuel requirement, allocation, consumption, cost and reconciliation on top of Fleet’s fuel records."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => { summary.refresh(); profiles.refresh(); }} disabled={summary.refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('fuel', { ...params, ...(vehicleId ? { vehicleId } : {}) }, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' }}>Fuel expense report</Button>
          </>
        )}
      />
      )}

      {/* Period, currency, truck */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2.5 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 140, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
        <Box sx={{ minWidth: 220 }}>
          <FilterSelect icon={TruckIcon} label="Truck" allLabel="All trucks" value={vehicleId} items={options.data?.vehicles} onChange={setVehicleId} />
        </Box>
      </Stack>

      {summary.error && <Alert severity="error" sx={{ mb: 2 }}>{summary.error}</Alert>}
      {/* KPIs */}
      {summary.loading && !s ? <Box sx={{ mb: 2.5 }}><KpiShimmer n={6} /></Box> : (
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: GasIcon, color: '#f59e0b', label: 'Litres issued', value: fmt(t.litres), foot: <Delta value={pctChange(t.litres, pv.litres)} goodWhenUp={false} suffix={t.additionalLitres ? `${fmt(t.additionalLitres)} L additional` : ''} /> },
          { icon: CostIcon, color: theme.palette.error.main, label: `Fuel cost (${c})`, value: withCents(t.cost), foot: <Delta value={pctChange(t.cost, pv.cost)} goodWhenUp={false} /> },
          { icon: PriceIcon, color: '#7c3aed', label: 'Average price / L', value: fmt(t.pricePerLitre, 2), prefix: c, foot: <Delta value={pctChange(t.pricePerLitre, pv.pricePerLitre)} goodWhenUp={false} /> },
          { icon: KmIcon, color: theme.palette.info.main, label: 'Fleet consumption', value: t.litresPer100Km != null ? `${t.litresPer100Km}` : '—', foot: <Typography variant="caption" color="text.secondary">L/100 km over {fmt(t.km)} km</Typography> },
          { icon: ReceiptIcon, color: theme.palette.success.main, label: 'Fills', value: fmt(t.transactions), foot: <Delta value={pv.transactions == null ? null : t.transactions - pv.transactions} absolute suffix={`${fmt(t.trucks)} trucks`} /> },
          { icon: WarnIcon, color: theme.palette.warning.main, label: 'Not yet reconciled', value: fmt(t.unreconciled), foot: <Typography variant="caption" fontWeight={700} color={t.unreconciled ? 'warning.main' : 'success.main'}>{t.transactions ? `${(((t.transactions - t.unreconciled) / t.transactions) * 100).toFixed(0)}% matched` : '—'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>
      )}

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <FuelPanel icon={TrendIcon} title="Litres & Fuel Cost">
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer>
                <ComposedChart data={s?.series?.points || []} margin={{ left: 0, right: 0, top: 8 }}>
                  <defs>
                    <linearGradient id="fuel-cost" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.26} /><stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.02} /></linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis yAxisId="l" tickFormatter={compact} tick={{ fontSize: 12 }} width={48} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="c" orientation="right" tickFormatter={compact} tick={{ fontSize: 12 }} width={52} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v, name) => (name === 'Litres' ? `${fmt(v)} L` : `${c} ${fmt(v)}`)} labelFormatter={tickLabel} />
                  <Legend iconType="circle" />
                  <Bar yAxisId="l" dataKey="litres" name="Litres" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={22} />
                  <Area yAxisId="c" type="monotone" dataKey="cost" name="Cost" stroke="#8b5cf6" strokeWidth={2.5} fill="url(#fuel-cost)" />
                </ComposedChart>
              </ResponsiveContainer>
            </Box>
          </FuelPanel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <FuelPanel icon={PieIcon} title="How Fuel Is Paid">
            {methodTotal > 0 ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <Box sx={{ position: 'relative', width: 190, height: 190, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={methods} dataKey="cost" nameKey="label" innerRadius={58} outerRadius={90} paddingAngle={1.5} stroke="none" startAngle={90} endAngle={-270}>
                        {methods.map((m) => <Cell key={m.method} fill={m.color} />)}
                      </Pie>
                      <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography sx={{ fontSize: 19, fontWeight: 850, lineHeight: 1.1 }}>{compact(methodTotal)}</Typography>
                    <Typography variant="caption" color="text.secondary">Fuel cost</Typography>
                  </Stack>
                </Box>
                <Stack spacing={1.2} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
                  {methods.map((m) => (
                    <Stack key={m.method} direction="row" alignItems="center" spacing={1.25}>
                      <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: m.color, flexShrink: 0 }} />
                      <Typography variant="body2" fontWeight={600} sx={{ flex: 1 }}>{m.label}</Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ width: 70, textAlign: 'right' }}>{fmt(m.litres)} L</Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ width: 72, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{compact(m.cost)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No fuel issued in this period.</Typography>}
          </FuelPanel>
        </Grid>
      </Grid>

      {/* Sections */}
      <Box sx={{ mb: 2, overflowX: 'auto' }}>
        <ToggleButtonGroup
          exclusive size="small" value={tab} onChange={(_, v) => v != null && setTab(v)}
          sx={{ bgcolor: (th) => alpha(th.palette.text.primary, 0.04), p: 0.5, borderRadius: '10px', flexWrap: 'nowrap', '& .MuiToggleButton-root': { border: 0, borderRadius: '8px !important', textTransform: 'none', fontWeight: 800, px: 1.75, whiteSpace: 'nowrap' }, '& .Mui-selected': { bgcolor: 'primary.main !important', color: 'primary.contrastText !important' } }}
        >
          {TABS.map(([label, Icon], i) => <ToggleButton key={label} value={i}><Icon fontSize="small" sx={{ mr: 0.75 }} />{label}</ToggleButton>)}
        </ToggleButtonGroup>
      </Box>

      {tab === 0 && (
        <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.25 } }}>
          <Typography sx={{ fontSize: 17, fontWeight: 850, mb: 2 }}>Fuel consumption and cost by truck</Typography>
          <ModernTable
            loading={summary.loading}
            rowKey="registrationNumber"
            rows={s?.trucks || []}
            noun="trucks"
            empty="No fuel issued in this period."
            columns={[
              { key: 'registrationNumber', label: 'Truck', render: (r) => <Typography fontWeight={850} fontSize="inherit">{r.registrationNumber}</Typography> },
              { key: 'trips', label: 'Trips', align: 'center' },
              { key: 'km', label: 'Km', align: 'right', render: (r) => fmt(r.km) },
              { key: 'allocated', label: 'Allocated L', align: 'right', render: (r) => fmt(r.allocated) },
              { key: 'litres', label: 'Issued L', align: 'right', render: (r) => fmt(r.litres) },
              { key: 'varianceLitres', label: 'Variance L', align: 'right', render: (r) => (r.varianceLitres == null ? '—' : <Box component="span" sx={{ px: 1, py: 0.3, borderRadius: '6px', fontWeight: 800, color: r.varianceLitres > 0 ? 'error.dark' : 'success.dark', bgcolor: (th) => alpha(r.varianceLitres > 0 ? th.palette.error.main : th.palette.success.main, 0.14) }}>{r.varianceLitres > 0 ? '+' : ''}{fmt(r.varianceLitres)}</Box>) },
              { key: 'litresPer100Km', label: 'L/100km', align: 'right', render: (r) => <Tooltip title={r.standardLitresPer100Km ? `Standard ${r.standardLitresPer100Km} L/100km` : ''} arrow><Typography fontSize="inherit" color={r.standardLitresPer100Km && r.litresPer100Km > r.standardLitresPer100Km * 1.05 ? 'error.main' : 'text.primary'}>{perKm(r.litresPer100Km)}{r.standardLitresPer100Km ? <Typography component="span" variant="caption" color="text.secondary"> / std {r.standardLitresPer100Km}</Typography> : null}</Typography></Tooltip> },
              { key: 'cost', label: `Cost (${c})`, align: 'right', render: (r) => <Pill value={r.cost} tone="warning" /> },
              { key: 'costPerKm', label: 'Fuel / km', align: 'right', render: (r) => perKm(r.costPerKm) },
              { key: 'unreconciled', label: 'Unmatched', align: 'center', render: (r) => (r.unreconciled ? <Chip size="small" color="warning" label={r.unreconciled} /> : '—') },
            ]}
          />
        </Card>
      )}

      {tab === 1 && (
        <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.25 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 850, flex: 1 }}>Fuel transactions</Typography>
            <TextField select size="small" label="Show" value={recon} onChange={(e) => { setRecon(e.target.value); setPicked([]); }} sx={{ minWidth: 160, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}>
              <MenuItem value="false">Not reconciled</MenuItem>
              <MenuItem value="true">Reconciled</MenuItem>
              <MenuItem value="">All</MenuItem>
            </TextField>
            {canVerify && picked.length > 0 && <Button variant="contained" onClick={() => reconcile(picked)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>Reconcile {picked.length}</Button>}
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>Fuel is recorded by Fleet (fuel requests → issue). Reconcile each transaction against its receipt, voucher or fuel-card statement.</Typography>
          <ModernTable
            loading={summary.loading}
            rows={s?.transactions || []}
            noun="transactions"
            empty="No transactions."
            columns={[
              ...(canVerify ? [{ key: 'pick', label: '', render: (r) => (!r.reconciled ? <Checkbox size="small" checked={picked.includes(r.id)} onChange={() => setPicked((x) => (x.includes(r.id) ? x.filter((y) => y !== r.id) : [...x, r.id]))} /> : null) }] : []),
              { key: 'filledAt', label: 'Date', render: (r) => fmtDate(r.filledAt) },
              { key: 'vehicle', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.vehicle || '—'}</Typography> },
              { key: 'trip', label: 'Trip' },
              { key: 'driver', label: 'Driver' },
              { key: 'stationName', label: 'Station / supplier', render: (r) => r.stationName || r.supplierName || '—' },
              { key: 'paymentMethod', label: 'Paid by', render: (r) => (r.paymentMethod ? <Chip size="small" variant="outlined" label={METHOD[r.paymentMethod]} sx={{ borderRadius: '6px', borderColor: METHOD_COLOURS[r.paymentMethod], color: METHOD_COLOURS[r.paymentMethod], fontWeight: 700 }} /> : '—') },
              { key: 'evidence', label: 'Evidence', render: (r) => (r.hasEvidence ? (r.voucherNumber ? `Voucher ${r.voucherNumber}` : 'Receipt') : <Typography variant="caption" color="error.main">none</Typography>) },
              { key: 'litres', label: 'Litres', align: 'right', render: (r) => fmt(r.litres, 1) },
              { key: 'totalAmount', label: 'Amount', align: 'right', render: (r) => `${fmt(r.totalAmount)} ${r.currency}` },
              { key: 'flags', label: '', render: (r) => <Stack direction="row" spacing={0.5}>{r.isAdditional && <Chip size="small" color="warning" label="additional" />}{r.reconciled && <Chip size="small" color="success" variant="outlined" label="reconciled" />}</Stack> },
            ]}
          />
        </Card>
      )}

      {tab === 2 && <TripCalculator trips={lookups.data?.trips || []} canManage={canManage} />}

      {tab === 4 && <CardsTab vehicles={options.data?.vehicles || []} canManage={canManage} />}
      {tab === 5 && <VouchersTab vehicles={options.data?.vehicles || []} trips={lookups.data?.trips || []} canManage={canManage} />}
      {tab === 6 && <StatementsTab vehicles={options.data?.vehicles || []} canVerify={canVerify} />}
      {tab === 7 && <DepotsTab vehicles={options.data?.vehicles || []} trips={lookups.data?.trips || []} canManage={canManage} />}
      {tab === 3 && (
        <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2.25 } }}>
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 850, flex: 1 }}>Consumption profiles</Typography>
            {canManage && <Button startIcon={<AddIcon />} variant="contained" onClick={() => setProfile({ reservePct: 10, operation: '', loadState: '' })} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>New profile</Button>}
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>The most specific active profile wins: truck, then route, then local/transit, loaded/empty and fuel type. Without one, the truck’s km per litre (or the route standard) is used, with the Fleet reserve %.</Typography>
          <ModernTable
            loading={profiles.loading}
            rows={profiles.data || []}
            noun="profiles"
            onRowClick={canManage ? (r) => setProfile({ ...r, litresPer100Km: Number(r.litresPer100Km), reservePct: Number(r.reservePct), tankCapacityL: r.tankCapacityL == null ? '' : Number(r.tankCapacityL), vehicleId: r.vehicleId || '', routeId: r.routeId || '', operation: r.operation || '', loadState: r.loadState || '', fuelType: r.fuelType || '' }) : undefined}
            empty="No profiles yet."
            columns={[
              { key: 'name', label: 'Profile', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.name}</Typography> },
              { key: 'applies', label: 'Applies to', render: (r) => [r.vehicle, r.route, pretty(r.operation), pretty(r.loadState), pretty(r.fuelType)].filter(Boolean).join(' · ') || 'Everything' },
              { key: 'litresPer100Km', label: 'L/100km', align: 'right', render: (r) => Number(r.litresPer100Km) },
              { key: 'reservePct', label: 'Reserve', align: 'right', render: (r) => `${Number(r.reservePct)}%` },
              { key: 'tankCapacityL', label: 'Tank L', align: 'right', render: (r) => (r.tankCapacityL ? fmt(r.tankCapacityL) : '—') },
              { key: 'isActive', label: '', render: (r) => (r.isActive ? <Chip size="small" color="success" variant="outlined" label="active" /> : <Chip size="small" variant="outlined" label="off" />) },
            ]}
          />
        </Card>
      )}

      <FormDialog
        open={!!profile}
        title={profile?.id ? 'Edit fuel profile' : 'New fuel profile'}
        initial={profile || {}}
        fields={[
          { name: 'name', label: 'Name', required: true },
          { name: 'litresPer100Km', label: 'Consumption (L / 100 km)', type: 'number', required: true, xs: 4 },
          { name: 'reservePct', label: 'Reserve %', type: 'number', xs: 4 },
          { name: 'tankCapacityL', label: 'Tank capacity (L)', type: 'number', xs: 4 },
          { name: 'vehicleId', label: 'Truck', type: 'select', options: (options.data?.vehicles || []).map((v) => ({ value: v.id, label: v.label })), xs: 6 },
          { name: 'routeId', label: 'Route', type: 'select', options: (options.data?.routes || []).map((v) => ({ value: v.id, label: v.label })), xs: 6 },
          { name: 'operation', label: 'Local / transit', type: 'select', options: [{ value: 'LOCAL', label: 'Local' }, { value: 'TRANSIT', label: 'Transit' }], xs: 4 },
          { name: 'loadState', label: 'Load', type: 'select', options: [{ value: 'LOADED', label: 'Loaded' }, { value: 'EMPTY', label: 'Empty' }], xs: 4 },
          { name: 'fuelType', label: 'Fuel type', type: 'select', options: ['DIESEL', 'PETROL', 'GAS'].map((f) => ({ value: f, label: f.toLowerCase() })), xs: 4 },
          ...(profile?.id ? [{ name: 'isActive', label: 'Active', type: 'switch' }] : []),
        ]}
        onClose={() => setProfile(null)}
        onSubmit={saveProfile}
      />
      <FormDialog
        open={!!noteFor}
        title="How were these verified?"
        intro="Some transactions have no receipt or voucher. Say how they were checked (e.g. fuel-card statement line)."
        fields={[{ name: 'note', label: 'Note', type: 'textarea', required: true }]}
        submitLabel="Reconcile"
        onClose={() => setNoteFor(null)}
        onSubmit={(v) => reconcile(noteFor, v.note)}
      />
    </Wrap>
  );
}
