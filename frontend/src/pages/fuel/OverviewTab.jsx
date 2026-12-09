/*
 * Fuel dashboard: four headline cards (fuel, cost, trucks fuelled, open
 * requests) against the same days of last month, the daily consumption trend,
 * fuel by route, the latest fuel requests and quick actions. A slim strip
 * above the charts lists what needs attention (trucks to prepare, loaded with
 * no fuel, loss cases, station credit, low depots), each opening its tab.
 */
import { useState } from 'react';
import {
  Alert, Box, ButtonBase, Card, Chip, CircularProgress, Grid, LinearProgress, MenuItem, Select, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import CostIcon from '@mui/icons-material/PaymentsOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import BoltIcon from '@mui/icons-material/BoltRounded';
import VoucherIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import { useApiData } from '../../api/useApiData.js';
import { formatPlate } from '../../components/fleet/truckPlates.js';
import { cardSx, pctChange } from '../finance/modernUi.jsx';
import { compact } from '../finance/_ui.jsx';
import { Tag, fmt, litres, money } from './_fuelUi.jsx';

const ROUTE_COLOURS = ['#4f46e5', '#3b82f6', '#06b6d4', '#22c55e', '#f59e0b', '#94a3b8'];
export const REQUEST_STATUS = {
  REQUESTED: ['Pending', 'info'],
  APPROVED: ['Approved', 'success'],
  ISSUED: ['Issued', 'primary'],
  REJECTED: ['Rejected', 'error'],
  RECONCILED: ['Reconciled', 'secondary'],
};
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const when = (d) => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "↑ +6.2% vs last month" in a soft pill; `goodWhenUp` decides the colour. */
function ChangePill({ value, goodWhenUp = true }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.secondary">no figure for last month yet</Typography>;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up === goodWhenUp ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ display: 'inline-flex', px: 1, py: 0.25, borderRadius: '8px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
      <Icon sx={{ fontSize: 14 }} />
      <Typography variant="caption" fontWeight={800}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>vs last month</Typography>
    </Stack>
  );
}

/** A headline card: icon tile, label, big figure, and whatever goes under it. */
function DashCard({ icon: Icon, color, label, value, children, aside, onClick }) {
  return (
    <Card
      component={onClick ? ButtonBase : 'div'}
      onClick={onClick}
      sx={{
        ...cardSx, p: 2.25, height: '100%', width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'flex-start', textAlign: 'left', position: 'relative', overflow: 'hidden',
        background: (t) => `radial-gradient(120% 90% at 100% 100%, ${alpha(color, t.palette.mode === 'light' ? 0.12 : 0.2)} 0%, transparent 55%), ${t.palette.background.paper}`,
      }}
    >
      <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="body2" color="text.secondary" fontWeight={650} noWrap>{label}</Typography>
          <Typography sx={{ fontSize: { xs: 24, xl: 28 }, fontWeight: 900, letterSpacing: '-0.025em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2, whiteSpace: 'nowrap' }}>{value}</Typography>
          <Box sx={{ mt: 0.75 }}>{children}</Box>
        </Box>
      </Stack>
      {aside}
    </Card>
  );
}

/** Share of active trucks that took fuel this month, as a ring. */
function Ring({ value, color }) {
  return (
    <Box sx={{ position: 'relative', width: 76, height: 76, flexShrink: 0, ml: 1 }}>
      <CircularProgress variant="determinate" value={100} size={76} thickness={5} sx={{ color: (t) => alpha(t.palette.text.primary, 0.08), position: 'absolute' }} />
      <CircularProgress variant="determinate" value={Math.min(100, value || 0)} size={76} thickness={5} sx={{ color, '& circle': { strokeLinecap: 'round' } }} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography fontWeight={900} sx={{ fontSize: 16 }}>{`${Math.round(value || 0)}%`}</Typography>
      </Box>
    </Box>
  );
}

function SectionTitle({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5, minHeight: 36 }}>
      <Typography sx={{ flex: 1, fontWeight: 850, fontSize: 17 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

function TrendChart({ trend }) {
  const theme = useTheme();
  const points = trend.points.map((p) => ({ ...p, label: dayLabel(p.date) }));
  const last = points[points.length - 1];
  const stroke = theme.palette.primary.main;
  return (
    <Box sx={{ height: 260, position: 'relative' }}>
      {last && (
        <Chip size="small" label={litres(last.litres)} sx={{ position: 'absolute', right: 0, top: -6, zIndex: 1, fontWeight: 800, color: '#fff', bgcolor: stroke }} />
      )}
      <ResponsiveContainer>
        <AreaChart data={points} margin={{ top: 18, right: 12, left: -8, bottom: 0 }}>
          <defs>
            <linearGradient id="fuelTrendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.28} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} tick={{ fontSize: 12, fill: theme.palette.text.secondary }} />
          <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => compact(v)} tick={{ fontSize: 12, fill: theme.palette.text.secondary }} />
          <ChartTooltip formatter={(v) => [litres(v), 'Fuel']} labelFormatter={(l) => l} />
          <Area type="monotone" dataKey="litres" stroke={stroke} strokeWidth={2.5} fill="url(#fuelTrendFill)" dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </Box>
  );
}

function RouteDonut({ slices, total }) {
  const filled = slices.filter((s) => s.litres > 0);
  return (
    <Stack direction={{ xs: 'column', sm: 'row', md: 'column', xl: 'row' }} spacing={2.5} alignItems="center">
      <Box sx={{ width: 190, height: 190, flexShrink: 0, position: 'relative' }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={filled.length ? filled : [{ key: 'none', litres: 1 }]} dataKey="litres" nameKey="name" innerRadius={62} outerRadius={92} paddingAngle={filled.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
              {(filled.length ? filled : [{ key: 'none' }]).map((s, i) => <Cell key={s.key} fill={filled.length ? ROUTE_COLOURS[i % ROUTE_COLOURS.length] : alpha('#94a3b8', 0.25)} />)}
            </Pie>
            {filled.length > 0 && <ChartTooltip formatter={(v) => litres(v)} />}
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 20 }}>{litres(total)}</Typography>
            <Typography variant="caption" color="text.secondary">Total</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={1.25} sx={{ flex: 1, width: '100%' }}>
        {!filled.length && <Typography variant="body2" color="text.secondary">No fuel issued yet this month.</Typography>}
        {filled.map((s, i) => (
          <Stack key={s.key} direction="row" alignItems="center" spacing={1.25}>
            <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: ROUTE_COLOURS[i % ROUTE_COLOURS.length], flexShrink: 0 }} />
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap title={s.name}>{s.name}</Typography>
            <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{`${Math.round(s.pct)}%`}</Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

function PlateChip({ plate }) {
  if (!plate) return <Typography variant="body2" color="text.secondary">—</Typography>;
  return (
    <Box component="span" sx={{ display: 'inline-block', px: 1.25, py: 0.25, borderRadius: '8px', fontSize: 13, fontWeight: 800, letterSpacing: '0.02em', whiteSpace: 'nowrap', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.15), bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
      {formatPlate(plate)}
    </Box>
  );
}

function RecentRequests({ rows }) {
  const head = { fontWeight: 800, color: 'text.secondary', fontSize: 13, py: 1, borderColor: 'divider', whiteSpace: 'nowrap' };
  const cell = { py: 1, borderColor: 'divider', fontSize: 14 };
  if (!rows.length) return <Typography variant="body2" color="text.secondary">No fuel requests yet.</Typography>;
  return (
    <Box sx={{ overflowX: 'auto', mx: -1 }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            {['Trip', 'Truck', 'Driver', 'Route', 'Litres', 'Status', 'Date'].map((h) => <TableCell key={h} sx={head}>{h}</TableCell>)}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => {
            const [statusLabel, tone] = REQUEST_STATUS[r.status] || [r.status, 'secondary'];
            return (
              <TableRow key={r.id} hover>
                <TableCell sx={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.trip || '—'}</TableCell>
                <TableCell sx={cell}><PlateChip plate={r.truck} /></TableCell>
                <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{r.driver || '—'}</TableCell>
                <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{r.route || '—'}</TableCell>
                <TableCell sx={{ ...cell, fontVariantNumeric: 'tabular-nums' }}>{r.litres == null ? '—' : fmt(r.litres)}</TableCell>
                <TableCell sx={cell}>
                  <Stack direction="row" spacing={0.5}><Tag tone={tone}>{statusLabel}</Tag>{r.isEmergency && <Tag tone="error">Emergency</Tag>}</Stack>
                </TableCell>
                <TableCell sx={{ ...cell, whiteSpace: 'nowrap', color: 'text.secondary' }}>{when(r.createdAt)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Box>
  );
}

function QuickAction({ icon: Icon, color, label, onClick }) {
  return (
    <ButtonBase onClick={onClick} sx={{ ...cardSx, width: '100%', height: '100%', minHeight: 104, p: 1.5, flexDirection: 'column', gap: 1, bgcolor: 'background.paper', transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 8px 22px rgba(16,24,40,.08)' } }}>
      <Icon sx={{ fontSize: 30, color }} />
      <Typography variant="body2" fontWeight={800} textAlign="center" sx={{ lineHeight: 1.25 }}>{label}</Typography>
    </ButtonBase>
  );
}

/** What needs someone's attention now, from the overview figures; each opens its tab. */
function attentionItems(o) {
  if (!o) return [];
  return [
    ['prep', 'trucks to prepare fuel for', o.prep?.toPrepare, 'warning'],
    ['loaded', 'loaded with no fuel', o.loadedNoFuel?.noFuel, 'error'],
    ['loss', 'open fuel loss cases', o.loss?.openCount, 'warning'],
    ['loss', 'loss cases ready for HR', o.loss?.readyForHrCount, 'secondary'],
    ['stations', 'stations near their credit limit', o.creditAlerts?.length, 'error'],
    ['depots', 'depots below 20%', o.lowDepots?.length, 'error'],
  ].filter(([, , n]) => n > 0);
}

export default function OverviewTab({ go, can = () => true }) {
  const theme = useTheme();
  const [days, setDays] = useState(30);
  const dash = useApiData('/fleet/fuel-module/dashboard', { params: { days } });
  const over = useApiData('/fleet/fuel-module/overview');
  const d = dash.data;
  if (dash.error) return <Alert severity="error">{dash.error}</Alert>;
  if (!d) return <LinearProgress sx={{ borderRadius: 1 }} />;

  const ccy = d.currency;
  const unconverted = Object.entries(d.month.unconverted || {});
  const attention = attentionItems(over.data).filter(([key]) => can(key));
  const open = (key) => (can(key) ? () => go(key) : undefined);
  const actions = [
    ['requests', 'New fuel request', GasIcon, theme.palette.primary.main],
    ['prep', 'Issue fuel', TruckIcon, '#3b82f6'],
    ['loss', 'Report fuel loss', WarnIcon, theme.palette.error.main],
    ['vouchers', 'Add voucher', VoucherIcon, theme.palette.success.main],
  ].filter(([key]) => can(key));

  return (
    <Stack spacing={2.5}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} lg={3}>
          <DashCard icon={GasIcon} color="#6366f1" label="Total fuel (this month)" value={litres(d.month.litres)}>
            <ChangePill value={pctChange(d.month.litres, d.previous.litres)} />
          </DashCard>
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          <DashCard icon={CostIcon} color="#3b82f6" label="Fuel cost (this month)" value={`${ccy} ${fmt(d.month.cost)}`}>
            <ChangePill value={pctChange(d.month.cost, d.previous.cost)} goodWhenUp={false} />
            {unconverted.length > 0 && (
              <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 0.5 }}>
                {`Not included (no rate): ${unconverted.map(([c, a]) => money(a, c)).join(' · ')}`}
              </Typography>
            )}
          </DashCard>
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          <DashCard icon={TruckIcon} color="#22c55e" label="Trucks fuelled" value={fmt(d.trucks.fuelled)} aside={<Ring value={d.trucks.pct} color={theme.palette.success.main} />}>
            <Typography variant="body2" color="text.secondary">{`of ${fmt(d.trucks.active)} active trucks`}</Typography>
          </DashCard>
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          <DashCard icon={WarnIcon} color="#ef4444" label="Open requests & issues" value={fmt(d.requests.open)} onClick={open('requests')}>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>{`${fmt(d.requests.requested)} to approve · ${fmt(d.requests.approved)} to issue`}</Typography>
            <ChangePill value={pctChange(d.requests.raised, d.requests.raisedBefore)} goodWhenUp={false} />
          </DashCard>
        </Grid>
      </Grid>

      {attention.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Typography variant="body2" fontWeight={800} sx={{ mr: 0.5 }}>Needs attention</Typography>
          {attention.map(([key, text, n, tone]) => (
            <Chip
              key={text}
              clickable
              onClick={() => go(key)}
              label={<><Box component="span" sx={{ fontWeight: 900, mr: 0.5 }}>{fmt(n)}</Box>{text}</>}
              sx={{ borderRadius: '8px', fontWeight: 650, color: `${tone}.dark`, bgcolor: alpha(theme.palette[tone].main, 0.1), '&:hover': { bgcolor: alpha(theme.palette[tone].main, 0.18) } }}
            />
          ))}
        </Stack>
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} md={7} lg={8}>
          <Card sx={{ ...cardSx, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
            <SectionTitle action={(
              <Select size="small" value={days} onChange={(e) => setDays(e.target.value)} sx={{ borderRadius: '10px', fontSize: 14, minWidth: 140 }} inputProps={{ 'aria-label': 'Trend period' }}>
                <MenuItem value={7}>Last 7 days</MenuItem>
                <MenuItem value={30}>Last 30 days</MenuItem>
                <MenuItem value={90}>Last 90 days</MenuItem>
              </Select>
            )}
            >
              Fuel consumption trend
            </SectionTitle>
            {dash.loading ? <LinearProgress sx={{ borderRadius: 1 }} /> : <TrendChart trend={d.trend} />}
          </Card>
        </Grid>
        <Grid item xs={12} md={5} lg={4}>
          <Card sx={{ ...cardSx, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
            <SectionTitle action={<Typography variant="caption" color="text.secondary">this month</Typography>}>Fuel by route</SectionTitle>
            <RouteDonut slices={d.byRoute} total={d.month.litres} />
          </Card>
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} lg={actions.length ? 8 : 12}>
          <Card sx={{ ...cardSx, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
            <SectionTitle action={can('requests') && (
              <ButtonBase onClick={() => go('requests')} sx={{ gap: 0.5, color: 'primary.main', fontWeight: 800, fontSize: 14, borderRadius: '6px', px: 0.5 }}>
                View all <ArrowIcon sx={{ fontSize: 17 }} />
              </ButtonBase>
            )}
            >
              Recent fuel requests
            </SectionTitle>
            <RecentRequests rows={d.recent} />
          </Card>
        </Grid>
        {actions.length > 0 && (
          <Grid item xs={12} lg={4}>
            <Card sx={{
              ...cardSx, p: 2.5, height: '100%', boxSizing: 'border-box',
              background: (t) => `linear-gradient(160deg, ${alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.06 : 0.14)}, ${alpha('#a855f7', t.palette.mode === 'light' ? 0.08 : 0.12)})`,
            }}
            >
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, minHeight: 36 }}>
                <BoltIcon sx={{ color: 'primary.main' }} />
                <Typography sx={{ fontWeight: 850, fontSize: 17 }}>Quick actions</Typography>
              </Stack>
              <Grid container spacing={1.5}>
                {actions.map(([key, label, Icon, color]) => (
                  <Grid item xs={6} key={key}><QuickAction icon={Icon} color={color} label={label} onClick={() => go(key)} /></Grid>
                ))}
              </Grid>
            </Card>
          </Grid>
        )}
      </Grid>
      {d.month.fills > 0 && (
        <Typography variant="caption" color="text.secondary">
          {`${fmt(d.month.fills)} fills this month. Changes compare with the same days of last month.`}
        </Typography>
      )}
    </Stack>
  );
}
