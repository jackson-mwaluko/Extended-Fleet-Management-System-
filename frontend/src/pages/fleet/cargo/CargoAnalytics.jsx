import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, DialogContent, InputAdornment, LinearProgress, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer,
  Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import SearchIcon from '@mui/icons-material/SearchRounded';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import RequestQuoteIcon from '@mui/icons-material/RequestQuoteOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import ErrorIcon from '@mui/icons-material/ErrorRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import { MiniStat } from '../../../components/dashboard/commandUi.jsx';
import { useShipmentPoints } from './useCargoMasters.js';
import { money } from './_shared.js';

// Reference data-viz palette (validated light/dark steps) + fixed status colours.
const PALETTE = {
  light: { s1: '#2a78d6', s2: '#eb6834', grid: '#e1e0d9', axis: '#898781', pace: '#898781' },
  dark: { s1: '#3987e5', s2: '#d95926', grid: '#2c2c2a', axis: '#898781', pace: '#898781' },
};
const GOOD = '#0ca30c';
const CRITICAL = '#d03b3b';

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = (m, opts = { month: 'long', year: 'numeric' }) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString(undefined, opts);
};
const compact = (v) => (v == null ? '' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(v));
const tons = (v) => (v == null ? '—' : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} MT`);

function Panel({ title, subtitle, action, children, sx }) {
  return (
    <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: 2, minWidth: 0, ...sx }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{title}</Typography>
          {subtitle && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

function ChartTip({ active, payload, label, format, labelFormat }) {
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px', px: 1.25, py: 1, boxShadow: 3 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 700, mb: 0.5 }}>{labelFormat ? labelFormat(label) : label}</Typography>
      {payload.filter((p) => p.value != null).map((p) => (
        <Stack key={p.dataKey} direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 10, height: 3, borderRadius: '10px', bgcolor: p.color }} />
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{p.name}</Typography>
          <Typography sx={{ fontSize: 12, fontWeight: 700, ml: 'auto', pl: 1.5 }}>{format(p.value)}</Typography>
        </Stack>
      ))}
    </Box>
  );
}

function StatusLabel({ good, children }) {
  const Icon = good ? CheckCircleIcon : ErrorIcon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: good ? 'success.main' : 'error.main' }}>
      <Icon sx={{ fontSize: 16 }} />
      <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{children}</Typography>
    </Stack>
  );
}

/** Donut gauge: green = achieved, red = still to go. Centre shows % of target. */
function TargetGauge({ data, currency, canSet, onSet }) {
  const t = data.target;
  if (t.revenue == null) {
    return (
      <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ py: 4, textAlign: 'center' }}>
        <FlagIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
        <Typography sx={{ fontWeight: 700 }}>No target set for {monthLabel(data.month)}</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 280 }}>
          Set a revenue target to see how much of it offloaded shipments have reached.
        </Typography>
        {canSet && <Button variant="contained" disableElevation onClick={onSet} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>Set target</Button>}
      </Stack>
    );
  }
  const achieved = t.achieved || 0;
  const over = achieved >= t.revenue;
  const slices = over
    ? [{ name: 'Achieved', value: 1, color: GOOD }]
    : [{ name: 'Achieved', value: achieved, color: GOOD }, { name: 'Still to go', value: t.remaining, color: CRITICAL }];
  const dayNow = t.daysInMonth - t.daysLeft;
  const paceNow = (t.revenue * dayNow) / t.daysInMonth;
  const onTrack = over || achieved >= paceNow;

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
      <Box sx={{ position: 'relative', width: 190, height: 190, flexShrink: 0 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={slices} dataKey="value" innerRadius={66} outerRadius={88} startAngle={90} endAngle={-270} stroke="none" paddingAngle={over ? 0 : 1.5} isAnimationActive={false}>
              {slices.map((s) => <Cell key={s.name} fill={s.color} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          <Typography sx={{ fontSize: 30, fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1 }}>{Math.round(t.pct ?? 0)}%</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>of target</Typography>
        </Stack>
      </Box>
      <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
        <StatusLabel good={onTrack}>{over ? 'Target reached' : onTrack ? 'On track' : 'Behind pace'}</StatusLabel>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: GOOD }} />
          <Typography sx={{ fontSize: 13 }}>Achieved <b>{money(achieved, currency)}</b></Typography>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: over ? 'divider' : CRITICAL }} />
          <Typography sx={{ fontSize: 13 }}>
            {over ? <>Over target by <b>{money(achieved - t.revenue, currency)}</b></> : <>Still to go <b>{money(t.remaining, currency)}</b></>}
          </Typography>
        </Stack>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
          Target {money(t.revenue, currency)}
          {t.daysLeft > 0 && !over && t.neededPerDay != null && <> · needs {money(t.neededPerDay, currency)}/day for the {t.daysLeft} days left</>}
        </Typography>
        {canSet && <Button size="small" onClick={onSet} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700, px: 0 }}>Change target</Button>}
      </Stack>
    </Stack>
  );
}

function OfficerTable({ rows, overallPct, role }) {
  if (!rows.length) return <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 2 }}>No shipments with both loading and offloading tonnage this month.</Typography>;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={{ '& th': { fontSize: 11.5, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }, '& td': { fontSize: 13 } }}>
        <TableHead>
          <TableRow>
            <TableCell>{role} officer</TableCell>
            <TableCell align="right">Shipments</TableCell>
            <TableCell>Flagged</TableCell>
            <TableCell align="right">Avg variance</TableCell>
            <TableCell align="right">Short</TableCell>
            <TableCell>Verdict</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((o) => {
            // Flag rate well above the company average, with flags spread over 2+ partners, points at this officer.
            const suspect = o.flagged > 0 && o.flaggedPct > Math.max(overallPct * 1.5, 10) && o.flaggedWithDifferentCounterparts >= 2;
            const watch = !suspect && o.flagged > 0 && o.flaggedPct > overallPct;
            return (
              <TableRow key={o.userId || 'unknown'} hover>
                <TableCell sx={{ fontWeight: 650 }}>{o.name}</TableCell>
                <TableCell align="right">{o.shipments}</TableCell>
                <TableCell sx={{ minWidth: 130 }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <LinearProgress
                      variant="determinate"
                      value={Math.min(100, o.flaggedPct)}
                      sx={{ flex: 1, height: 6, borderRadius: '14px', bgcolor: 'action.hover', '& .MuiLinearProgress-bar': { borderRadius: '14px', bgcolor: suspect ? CRITICAL : watch ? '#ec835a' : GOOD } }}
                    />
                    <Typography sx={{ fontSize: 12, width: 64, textAlign: 'right' }}>{o.flagged} · {o.flaggedPct}%</Typography>
                  </Stack>
                </TableCell>
                <TableCell align="right">{tons(o.avgVariance)}</TableCell>
                <TableCell align="right">{tons(o.shortTonnes)}</TableCell>
                <TableCell>
                  <Tooltip title={`Flagged with ${o.flaggedWithDifferentCounterparts} different ${role === 'Loading' ? 'offloading' : 'loading'} officer(s)`}>
                    <span>
                      {suspect ? <StatusLabel good={false}>Check figures</StatusLabel>
                        : watch ? <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'warning.dark' }}>Watch</Typography>
                          : <StatusLabel good>Normal</StatusLabel>}
                    </span>
                  </Tooltip>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Box>
  );
}

export default function CargoAnalytics() {
  const theme = useTheme();
  const c = PALETTE[theme.palette.mode === 'dark' ? 'dark' : 'light'];
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canSet = can('fleet.cargo.settings');
  const { clients: clientOptions, loadingPoints, offloadingPoints } = useShipmentPoints();

  const [month, setMonth] = useState(thisMonth());
  const [client, setClient] = useState(null);
  const [loadingPoint, setLoadingPoint] = useState(null);
  const [destination, setDestination] = useState(null);
  const [truckInput, setTruckInput] = useState('');
  const [truck, setTruck] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetForm, setTargetForm] = useState({ revenueTarget: '', notes: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setTruck(truckInput.trim()), 350);
    return () => clearTimeout(id);
  }, [truckInput]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get('/fleet/cargo/analytics', {
        params: {
          month,
          ...(client?.id ? { clientId: client.id } : {}),
          ...(loadingPoint?.name ? { loadingPoint: loadingPoint.name } : {}),
          ...(destination?.name ? { offloadingPoint: destination.name } : {}),
          ...(truck ? { truckNumber: truck } : {}),
        },
        _silent: true,
      });
      setData(res.data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [month, client, loadingPoint, destination, truck]);

  useEffect(() => { load(); }, [load]);

  const filtered = !!(client || loadingPoint || destination || truck);
  const currency = data?.currency || 'USD';

  const openTarget = () => {
    setTargetForm({
      revenueTarget: data?.target?.revenue ?? '',
      notes: '',
    });
    setTargetOpen(true);
  };

  const saveTarget = async () => {
    setSaving(true);
    try {
      await api.put(`/fleet/cargo/targets/${month}`, {
        revenueTarget: Number(targetForm.revenueTarget),
        currency,
        notes: targetForm.notes || undefined,
      }, { _silent: true });
      toast.success(`Target saved for ${monthLabel(month)}`);
      setTargetOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save target');
    } finally {
      setSaving(false);
    }
  };

  const clientBars = useMemo(() => {
    const rows = data?.byClient || [];
    const top = rows.slice(0, 8);
    const rest = rows.slice(8);
    if (rest.length) top.push({ name: `Other (${rest.length})`, revenue: rest.reduce((s, r) => s + r.revenue, 0), shipments: rest.reduce((s, r) => s + r.shipments, 0) });
    return top;
  }, [data]);

  const flaggedColumns = [
    { field: 'truck', headerName: 'Truck', width: 110, renderCell: ({ value }) => <b>{value || '—'}</b> },
    { field: 'client', headerName: 'Client', width: 130, valueGetter: (v) => v || '—' },
    { field: 'shipment', headerName: 'Shipment', width: 150 },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 150 },
    { field: 'loaded', headerName: 'Loaded', width: 95, type: 'number' },
    { field: 'delivered', headerName: 'Delivered', width: 100, type: 'number' },
    {
      field: 'variance',
      headerName: 'Variance',
      width: 130,
      type: 'number',
      renderCell: ({ row }) => (
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: row.variance > 0 ? 'error.main' : 'warning.dark' }}>
          {row.variance > 0 ? '−' : '+'}{Math.abs(row.variance)} MT ({Math.abs(row.variancePct)}%)
        </Typography>
      ),
    },
    { field: 'loader', headerName: 'Loaded by', width: 160 },
    { field: 'offloader', headerName: 'Offloaded by', width: 160 },
  ];

  const axisProps = { tick: { fontSize: 11, fill: c.axis }, axisLine: { stroke: c.grid }, tickLine: false };

  return (
    <Stack spacing={1.5}>
      {/* Filters: one row above the charts */}
      <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: 1.25 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '150px 1.2fr 1fr 1fr 1fr auto' }, gap: 1, alignItems: 'center' }}>
          <TextField size="small" type="month" label="Month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} InputLabelProps={{ shrink: true }} />
          <Autocomplete
            size="small"
            options={clientOptions}
            value={client}
            onChange={(_e, v) => setClient(v)}
            getOptionLabel={(o) => o?.name || ''}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => <TextField {...params} placeholder="All customers" />}
          />
          <Autocomplete
            size="small"
            options={loadingPoints}
            value={loadingPoint}
            onChange={(_e, v) => setLoadingPoint(v)}
            getOptionLabel={(o) => o?.name || ''}
            isOptionEqualToValue={(a, b) => a.name === b.name}
            renderInput={(params) => <TextField {...params} placeholder="All loading points" />}
          />
          <Autocomplete
            size="small"
            options={offloadingPoints}
            value={destination}
            onChange={(_e, v) => setDestination(v)}
            getOptionLabel={(o) => o?.name || ''}
            isOptionEqualToValue={(a, b) => a.name === b.name}
            renderInput={(params) => <TextField {...params} placeholder="All destinations" />}
          />
          <TextField
            size="small"
            placeholder="Truck number"
            value={truckInput}
            onChange={(e) => setTruckInput(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <Button
            disabled={!filtered}
            onClick={() => { setClient(null); setLoadingPoint(null); setDestination(null); setTruckInput(''); }}
            sx={{ textTransform: 'none', fontWeight: 700 }}
          >
            Clear
          </Button>
        </Box>
      </Box>

      {failed && <Alert severity="error" action={<Button onClick={load}>Retry</Button>} sx={{ borderRadius: '12px' }}>Could not load analytics.</Alert>}

      {loading && !data ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 1.5 }}>
          {[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={280} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : data && (
        <>
          {data.otherCurrencyShipments > 0 && (
            <Alert severity="info" sx={{ borderRadius: '12px' }}>
              Revenue is shown in {currency}. {data.otherCurrencyShipments} shipment(s) billed in another currency are left out of revenue totals.
            </Alert>
          )}

          {/* KPI tiles */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(5, minmax(0, 1fr))' }, gap: 1.25, opacity: loading ? 0.6 : 1, transition: 'opacity .2s' }}>
            <MiniStat icon={PaidIcon} tone="success" label="Actual revenue" hint={`${currency} · from ${data.totals.offloads} offloads`} value={compact(data.totals.actualRevenue)} />
            <MiniStat icon={RequestQuoteIcon} label="Expected revenue" hint={`${currency} · from ${data.totals.loads} loads`} value={compact(data.totals.expectedRevenue)} />
            <MiniStat icon={UploadIcon} label="Loaded" hint={`${data.totals.loads} trucks loaded`} value={`${compact(data.totals.loadedTonnes)} MT`} />
            <MiniStat icon={DownloadIcon} label="Delivered" hint={`${data.totals.offloads} trucks offloaded`} value={`${compact(data.totals.deliveredTonnes)} MT`} />
            <MiniStat icon={ScaleIcon} tone={data.totals.flagged ? 'error' : 'success'} label="Variance flags" hint={`${tons(data.totals.varianceTonnes)} net · ${data.totals.flaggedPct}% of ${data.totals.comparedShipments}`} value={data.totals.flagged} />
          </Box>

          {/* Target + cumulative revenue */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '420px 1fr' }, gap: 1.5 }}>
            <Panel title="Monthly target" subtitle={`${monthLabel(data.month)} · actual (offloaded) revenue`}>
              <TargetGauge data={data} currency={currency} canSet={canSet} onSet={openTarget} />
            </Panel>
            <Panel title="Revenue vs target pace" subtitle="Cumulative offloaded revenue by day. The dashed line is where you need to be to hit the target.">
              <Box sx={{ height: 230 }}>
                <ResponsiveContainer>
                  <ComposedChart data={data.trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={c.grid} vertical={false} />
                    <XAxis dataKey="day" {...axisProps} interval="preserveStartEnd" />
                    <YAxis {...axisProps} tickFormatter={compact} width={48} />
                    <ChartTooltip content={<ChartTip format={(v) => money(v, currency)} labelFormat={(d) => `Day ${d}`} />} />
                    <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                    <Area type="monotone" dataKey="cumulativeRevenue" name="Actual revenue" stroke={c.s1} strokeWidth={2} fill={alpha(c.s1, 0.12)} isAnimationActive={false} />
                    {data.target.revenue != null && <Line type="linear" dataKey="targetPace" name="Target pace" stroke={c.pace} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />}
                  </ComposedChart>
                </ResponsiveContainer>
              </Box>
            </Panel>
          </Box>

          {/* Loading vs offloading trend + client revenue */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.4fr 1fr' }, gap: 1.5 }}>
            <Panel title="Loading vs offloading" subtitle="Tonnes loaded and delivered per day">
              <Box sx={{ height: 240 }}>
                <ResponsiveContainer>
                  <LineChart data={data.trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={c.grid} vertical={false} />
                    <XAxis dataKey="day" {...axisProps} interval="preserveStartEnd" />
                    <YAxis {...axisProps} tickFormatter={compact} width={44} />
                    <ChartTooltip content={<ChartTip format={tons} labelFormat={(d) => `Day ${d}`} />} />
                    <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="loadedTonnes" name="Loaded" stroke={c.s1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                    <Line type="monotone" dataKey="deliveredTonnes" name="Delivered" stroke={c.s2} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </Box>
            </Panel>
            <Panel title="Revenue by customer" subtitle={`Offloaded revenue, ${currency}`}>
              {clientBars.length ? (
                <Box sx={{ height: Math.max(160, clientBars.length * 30 + 20) }}>
                  <ResponsiveContainer>
                    <ComposedChart data={clientBars} layout="vertical" margin={{ top: 0, right: 48, left: 0, bottom: 0 }}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" {...axisProps} width={110} />
                      <ChartTooltip cursor={{ fill: alpha(c.s1, 0.06) }} content={<ChartTip format={(v) => money(v, currency)} />} />
                      <Bar dataKey="revenue" name="Revenue" fill={c.s1} barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} label={{ position: 'right', fontSize: 11, fill: c.axis, formatter: compact }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </Box>
              ) : <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 3 }}>No offloads this month.</Typography>}
            </Panel>
          </Box>

          {/* 12 months */}
          <Panel title="Last 12 months" subtitle="Offloaded revenue each month. The dashed line is that month's target.">
            <Box sx={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={data.months} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={c.grid} vertical={false} />
                  <XAxis dataKey="month" {...axisProps} tickFormatter={(m) => monthLabel(m, { month: 'short' })} />
                  <YAxis {...axisProps} tickFormatter={compact} width={48} />
                  <ChartTooltip cursor={{ fill: alpha(c.s1, 0.06) }} content={<ChartTip format={(v) => money(v, currency)} labelFormat={(m) => monthLabel(m)} />} />
                  <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="revenue" name="Actual revenue" barSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {data.months.map((m) => (
                      <Cell key={m.month} fill={m.target == null ? c.s1 : m.revenue >= m.target ? GOOD : CRITICAL} />
                    ))}
                  </Bar>
                  <Line type="stepAfter" dataKey="target" name="Target" stroke={c.pace} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </Box>
            <Stack direction="row" spacing={2} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
              <Stack direction="row" spacing={0.75} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: GOOD }} /><Typography sx={{ fontSize: 12 }}>Target reached</Typography></Stack>
              <Stack direction="row" spacing={0.75} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: CRITICAL }} /><Typography sx={{ fontSize: 12 }}>Below target</Typography></Stack>
              <Stack direction="row" spacing={0.75} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: c.s1 }} /><Typography sx={{ fontSize: 12 }}>No target set</Typography></Stack>
            </Stack>
          </Panel>

          {/* Variance by officer */}
          <Panel title="Who got the tonnage wrong?" subtitle={`Loaded tonnes minus delivered tonnes, for ${data.totals.comparedShipments} shipments offloaded this month`}>
            <Alert severity="info" icon={<InfoIcon />} sx={{ borderRadius: '12px', mb: 1.5, '& .MuiAlert-message': { fontSize: 13 } }}>
              A shipment is <b>flagged</b> when loaded and delivered tonnage differ by more than {data.thresholds.tonnes} MT or {data.thresholds.percent}%.
              One flag can't say who is wrong. Look at the pattern instead: a <b>loading officer</b> flagged with several different offloading officers probably weighed wrong at loading.
              An <b>offloading officer</b> flagged with several different loading officers probably recorded delivery wrong.
              {' '}Company average flag rate: <b>{data.totals.flaggedPct}%</b>.
            </Alert>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' }, gap: 2 }}>
              <Box>
                <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 0.5 }}>Loading officers</Typography>
                <OfficerTable rows={data.loadingOfficers} overallPct={data.totals.flaggedPct} role="Loading" />
              </Box>
              <Box>
                <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 0.5 }}>Offloading officers</Typography>
                <OfficerTable rows={data.offloadingOfficers} overallPct={data.totals.flaggedPct} role="Offloading" />
              </Box>
            </Box>
          </Panel>

          <Panel
            title="Flagged shipments"
            subtitle="Largest differences first. − means cargo short at delivery, + means more delivered than loaded."
            action={<Chip size="small" label={`${data.flaggedShipments.length} shown`} sx={{ fontWeight: 700 }} />}
          >
            <Box sx={{ height: data.flaggedShipments.length ? 420 : 140 }}>
              <DataGrid
                rows={data.flaggedShipments}
                columns={flaggedColumns}
                getRowId={(r) => r.tripId}
                disableRowSelectionOnClick
                disableColumnMenu
                density="compact"
                pageSizeOptions={[10, 25, 50]}
                initialState={{ pagination: { paginationModel: { pageSize: 10 } } }}
                localeText={{ noRowsLabel: 'No flagged shipments this month' }}
                sx={{ border: 0, '& .MuiDataGrid-columnHeaderTitle': { fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', color: 'text.secondary' } }}
              />
            </Box>
          </Panel>
        </>
      )}

      <Dialog open={targetOpen} onClose={() => !saving && setTargetOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontWeight: 800 }}>Target for {monthLabel(month)}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <TextField
              label="Revenue target"
              type="number"
              required
              autoFocus
              value={targetForm.revenueTarget}
              onChange={(e) => setTargetForm({ ...targetForm, revenueTarget: e.target.value })}
              InputProps={{ startAdornment: <InputAdornment position="start">{currency}</InputAdornment> }}
              helperText="Compared with revenue from shipments offloaded this month."
            />
            <TextField label="Notes" value={targetForm.notes} onChange={(e) => setTargetForm({ ...targetForm, notes: e.target.value })} multiline rows={2} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTargetOpen(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={saveTarget} disabled={saving || targetForm.revenueTarget === '' || Number(targetForm.revenueTarget) < 0}>
            {saving ? 'Saving…' : 'Save target'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
