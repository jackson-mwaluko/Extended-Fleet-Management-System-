import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha,
} from '@mui/material';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip } from 'recharts';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RouteRoundedIcon from '@mui/icons-material/RouteRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import PercentRoundedIcon from '@mui/icons-material/PercentRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import TableRowsRoundedIcon from '@mui/icons-material/TableRowsRounded';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import RolePanels from '../components/dashboard/RolePanels.jsx';
import { Deck, Eyebrow, Glass, Hero, MixBar, Ring, Stat, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';

const SERIES = {
  light: { revenue: '#4f46e5', cost: '#f472b6' },
  dark: { revenue: '#818cf8', cost: '#fb7185' },
};

const compact = (v) => {
  const n = Number(v || 0);
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(abs >= 1e10 ? 1 : 2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(abs >= 1e7 ? 1 : 2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
  return n.toLocaleString();
};
const full = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const signed = (v) => `${v < 0 ? '−' : ''}${compact(Math.abs(v || 0))}`;
const deltaPct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

function Delta({ value, goodWhenUp = true }) {
  const { fs } = useDeck();
  if (value == null) return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }}>No prior month</Typography>;
  const up = value > 0;
  const flat = value === 0;
  const good = flat ? null : up === goodWhenUp;
  const Icon = up ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      {!flat && (
        <Box sx={{
          display: 'inline-flex', alignItems: 'center', px: 0.7, height: 22, borderRadius: 999, fontWeight: 700, fontSize: fs(12),
          color: good ? 'success.main' : 'error.main',
          bgcolor: (t) => alpha(good ? t.palette.success.main : t.palette.error.main, 0.12),
        }}
        >
          <Icon sx={{ fontSize: 14, mr: 0.2 }} />{Math.abs(value)}%
        </Box>
      )}
      <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }}>{flat ? 'Flat vs last month' : 'vs last month'}</Typography>
    </Stack>
  );
}

function Restricted({ what }) {
  const d = useDeck();
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 2.25 }}>
      <Box sx={{ width: 36, height: 36, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: d.subtle }}>
        <LockOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />
      </Box>
      <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary' }}>{what} is not enabled for your role.</Typography>
    </Stack>
  );
}

function TrendTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <Box sx={{ p: 1.25, borderRadius: '14px', bgcolor: 'background.paper', border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}`, minWidth: 190 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{label}</Typography>
      {payload.map((point) => (
        <Stack key={point.dataKey} direction="row" justifyContent="space-between" spacing={2} sx={{ mt: 0.5 }}>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{point.name}</Typography>
          <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{currency} {full(point.value)}</Typography>
        </Stack>
      ))}
      <Typography sx={{ mt: 0.75, fontSize: 12, fontWeight: 700, color: row.result >= 0 ? 'success.main' : 'error.main' }}>
        Result {row.result >= 0 ? '+' : '−'}{currency} {full(Math.abs(row.result))}
      </Typography>
    </Box>
  );
}

export default function CfoDashboard() {
  const d = useDeck();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, refreshing, refresh, error } = useApiData('/dashboard/cfo');
  const canDrill = ['GCFO', 'SUPER_ADMIN'].includes(user?.role);
  const go = canDrill ? (to) => navigate(to) : null;
  const series = SERIES[d.dark ? 'dark' : 'light'];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const currency = data?.currency || 'TZS';
  const revenueCurrency = data?.revenueCurrency || currency;
  const fleet = data?.fleet;
  const finance = data?.finance;
  const mtd = finance?.mtd;
  const prev = finance?.previous;
  const roleLabel = user?.role === 'GCFO' ? 'Group CFO' : user?.role === 'FINANCE_MANAGER' ? 'Finance Manager' : 'Finance';
  const profit = (mtd?.result ?? 0) >= 0;
  const financeLoading = loading || finance === undefined;
  const firstName = user?.firstName;
  const summary = !mtd
    ? 'Fleet, trips and the operating result, in one place.'
    : `Operating ${profit ? 'profit' : 'loss'} of ${currency} ${compact(Math.abs(mtd.result))} this month, on ${revenueCurrency} ${compact(mtd.revenue)} revenue.`;

  return (
    <Deck label="Finance command">
      <Hero
        kicker={`${roleLabel}  ·  Costs & margin${data?.period?.label ? `  ·  ${data.period.label}` : ''}`}
        title={`${greeting}${firstName ? `, ${firstName}` : ''}`}
        lede={summary}
        status={mtd ? <StatusPill label={profit ? 'In profit' : 'In loss'} tone={profit ? 'success' : 'error'} /> : null}
        meta={data?.scope?.label}
        generatedAt={data?.generatedAt}
        refreshing={refreshing}
        onRefresh={() => refresh({ fresh: 1 })}
        refreshLabel="Refresh CFO dashboard"
        actions={(
          <>
            <Button variant="contained" disableElevation size="small" startIcon={<BarChartRoundedIcon />} onClick={() => navigate('/financials')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>
              Financials
            </Button>
            <Button variant="outlined" size="small" startIcon={<AddCircleOutlineRoundedIcon />} onClick={() => navigate('/report')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, borderColor: d.border, color: 'text.primary' }}>
              Report an issue
            </Button>
          </>
        )}
      />

      {error && !data && <Glass sx={{ p: 2.25, mb: 2 }}><Typography color="error.main">{error}</Typography></Glass>}

      {finance === null ? <Glass sx={{ mb: 2 }}><Restricted what="Fleet finance" /></Glass> : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
          <Stat icon={PaymentsRoundedIcon} tone="info" label="Revenue · month" currency={revenueCurrency} value={compact(mtd?.revenue)} loading={financeLoading} onClick={go && (() => go('/fleet/finance'))} detail={mtd && <Delta value={deltaPct(mtd.revenue, prev?.revenue)} />} />
          <Stat icon={AccountBalanceWalletRoundedIcon} tone="warning" label="Operating cost" currency={currency} value={compact(mtd?.cost)} loading={financeLoading} onClick={go && (() => go('/fleet/finance'))} detail={mtd && <Delta value={deltaPct(mtd.cost, prev?.cost)} goodWhenUp={false} />} />
          <Stat icon={TrendingUpRoundedIcon} tone={profit ? 'success' : 'error'} label="Operating result" currency={currency} value={signed(mtd?.result)} loading={financeLoading} detail={mtd && <Delta value={deltaPct(mtd.result, prev?.result)} />} />
          <Stat icon={PercentRoundedIcon} tone={profit ? 'success' : 'error'} label="Margin" value={`${mtd?.marginPercent ?? 0}%`} loading={financeLoading} detail={mtd && <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{profit ? 'Profit' : 'Loss'} · year margin {finance?.ytd?.marginPercent ?? 0}%</Typography>} />
        </Box>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.4fr) minmax(300px, 0.8fr)' }, gap: 1.75, alignItems: 'start', mb: 2 }}>
        <Stack spacing={1.75}>
          {finance !== null && (financeLoading ? <Skeleton variant="rounded" height={340} sx={{ borderRadius: '22px' }} /> : <TrendCard trend={finance.trend} currency={currency} series={series} />)}
          {data?.companies?.length > 0
            ? <CompanyTable rows={data.companies} currency={currency} showFleet={fleet !== null} series={series} />
            : !loading && <QuickLinks onNavigate={go} />}
        </Stack>
        <Stack spacing={1.75}>
          <FleetCard fleet={fleet} loading={loading} onNavigate={go} />
          {finance !== null && (financeLoading
            ? <Skeleton variant="rounded" height={220} sx={{ borderRadius: '22px' }} />
            : <CostCard breakdown={mtd.breakdown} total={mtd.cost} currency={currency} onNavigate={go} color={series.cost} />)}
          {finance !== null && !financeLoading && <UnitCard finance={finance} currency={currency} revenueCurrency={revenueCurrency} />}
        </Stack>
      </Box>

      {finance?.note && <Typography sx={{ display: 'block', mb: 2.5, textAlign: 'center', fontSize: d.fs(12), color: 'text.secondary' }}>{finance.note}</Typography>}
      <RolePanels />
    </Deck>
  );
}

function TrendCard({ trend, currency, series }) {
  const d = useDeck();
  const [view, setView] = useState('chart');
  return (
    <Glass>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ px: 2.25, pt: 2, pb: 1 }}>
        <Box>
          <Typography sx={{ fontWeight: 700 }}>Revenue against cost</Typography>
          <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>Last 6 months of trip billing and direct operating cost</Typography>
        </Box>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, next) => next && setView(next)} aria-label="Chart or table">
          <ToggleButton value="chart" aria-label="Chart view"><BarChartRoundedIcon sx={{ fontSize: 18 }} /></ToggleButton>
          <ToggleButton value="table" aria-label="Table view"><TableRowsRoundedIcon sx={{ fontSize: 18 }} /></ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Box sx={{ px: 2.25, pb: 2 }}>
        <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
          {[['Revenue', series.revenue], ['Operating cost', series.cost]].map(([name, color]) => (
            <Stack key={name} direction="row" spacing={0.7} alignItems="center">
              <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: color }} />
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', fontWeight: 700 }}>{name}</Typography>
            </Stack>
          ))}
        </Stack>
        {view === 'chart' ? (
          <Box sx={{ height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} barGap={4} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke={d.border} />
                <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: d.t.palette.text.secondary, fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} width={46} tick={{ fill: d.t.palette.text.secondary, fontSize: 12 }} tickFormatter={compact} />
                <RTooltip cursor={{ fill: d.subtle }} content={<TrendTooltip currency={currency} />} />
                <Bar dataKey="revenue" name="Revenue" fill={series.revenue} radius={[8, 8, 0, 0]} maxBarSize={22} />
                <Bar dataKey="cost" name="Operating cost" fill={series.cost} radius={[8, 8, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Month', 'Revenue', 'Cost', 'Result'].map((heading, index) => <TableCell key={heading} align={index ? 'right' : 'left'}>{heading}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {trend.map((row) => (
                <TableRow key={row.key}>
                  <TableCell>{row.month}</TableCell>
                  <TableCell align="right">{full(row.revenue)}</TableCell>
                  <TableCell align="right">{full(row.cost)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: row.result >= 0 ? 'success.main' : 'error.main' }}>{full(row.result)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Box>
    </Glass>
  );
}

function FleetCard({ fleet, loading, onNavigate }) {
  const d = useDeck();
  if (fleet === null) return <Glass><Restricted what="Fleet visibility" /></Glass>;
  const parts = fleet ? [
    { key: 'available', label: 'Available', value: fleet.available, color: d.tone('success') },
    { key: 'inTransit', label: 'In transit', value: fleet.inTransit, color: d.tone('info') },
    { key: 'underMaintenance', label: 'Maintenance', value: fleet.underMaintenance, color: d.tone('warning') },
  ] : [];
  const other = fleet ? Math.max(0, fleet.totalTrucks - parts.reduce((sum, part) => sum + part.value, 0)) : 0;
  if (other) parts.push({ key: 'other', label: 'Other', value: other, color: d.t.palette.grey[500] });
  const open = (to) => () => onNavigate?.(to);
  return (
    <Glass sx={{ p: 2.25 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Box>
          <Typography sx={{ fontWeight: 700 }}>Fleet earning the revenue</Typography>
          <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>Trucks, trips and utilisation</Typography>
        </Box>
        <LocalShippingRoundedIcon sx={{ color: 'text.disabled' }} />
      </Stack>
      {loading || !fleet ? <Skeleton height={120} /> : (
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Ring value={fleet.utilisationPercent} size={92} caption="used" />
            <Box sx={{ flex: 1 }}>
              <ButtonBase onClick={open('/fleet/vehicles')} disabled={!onNavigate} sx={{ ...d.focus, display: 'block', textAlign: 'left', borderRadius: '12px', width: '100%' }}>
                <Eyebrow>Trucks</Eyebrow>
                <Typography sx={{ fontSize: d.fs(28), fontWeight: 700, letterSpacing: '-0.04em' }}>{full(fleet.totalTrucks)}</Typography>
              </ButtonBase>
              <Box sx={{ mt: 1 }}><MixBar parts={parts} empty="No trucks in service" /></Box>
            </Box>
          </Stack>
          <ButtonBase onClick={open('/fleet/trips')} disabled={!onNavigate} sx={{ ...d.focus, display: 'block', textAlign: 'left', borderRadius: '16px', p: 1.4, bgcolor: d.subtle, width: '100%' }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <RouteRoundedIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
              <Typography sx={{ flex: 1, fontWeight: 700 }}>Active trips</Typography>
              <Typography sx={{ fontSize: d.fs(20), fontWeight: 700 }}>{full(fleet.activeTrips)}</Typography>
            </Stack>
            <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
              <Mini label="Delayed" value={fleet.delayedTrips} warn={!!fleet.delayedTrips} />
              <Mini label="At border" value={fleet.atBorder} />
              <Mini label="Utilised" value={`${fleet.utilisationPercent}%`} />
            </Stack>
          </ButtonBase>
        </Stack>
      )}
    </Glass>
  );
}

function Mini({ label, value, warn }) {
  const { fs } = useDeck();
  return (
    <Box>
      <Typography sx={{ fontSize: fs(10), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
      <Typography sx={{ fontWeight: 700, color: warn ? 'warning.main' : 'text.primary' }}>{value}</Typography>
    </Box>
  );
}

function CostCard({ breakdown, total, currency, onNavigate, color }) {
  const d = useDeck();
  const max = Math.max(1, ...(breakdown || []).map((row) => row.value));
  return (
    <Glass>
      <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
        <Typography sx={{ fontWeight: 700 }}>Where the money goes</Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>This month · {currency} {compact(total)}</Typography>
      </Box>
      <Box sx={{ px: 1.25, pb: 1.5 }}>
        {!breakdown?.length ? <Typography sx={{ px: 1, py: 2, color: 'text.secondary', textAlign: 'center' }}>No operating cost recorded this month.</Typography> : breakdown.map((row) => {
          const share = total ? Math.round((row.value / total) * 100) : 0;
          const body = (
            <Box sx={{ width: '100%' }}>
              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.6 }}>
                <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>{row.name}</Typography>
                <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>{compact(row.value)} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>· {share}%</Box></Typography>
              </Stack>
              <Box sx={{ height: 8, borderRadius: 99, bgcolor: d.track }}>
                <Box sx={{ height: '100%', width: `${Math.max(3, (row.value / max) * 100)}%`, borderRadius: 99, bgcolor: color }} />
              </Box>
            </Box>
          );
          return onNavigate && row.to
            ? <ButtonBase key={row.key} onClick={() => onNavigate(row.to)} sx={{ ...d.focus, display: 'block', width: '100%', textAlign: 'left', borderRadius: '12px', px: 1, py: 1, '&:hover': { bgcolor: d.subtle } }}>{body}</ButtonBase>
            : <Box key={row.key} sx={{ px: 1, py: 1 }}>{body}</Box>;
        })}
      </Box>
    </Glass>
  );
}

function UnitCard({ finance, currency, revenueCurrency = currency }) {
  const d = useDeck();
  const cells = [
    ['Year revenue', `${revenueCurrency} ${compact(finance.ytd.revenue)}`],
    ['Year cost', compact(finance.ytd.cost)],
    ['Year result', signed(finance.ytd.result)],
    ['Year margin', `${finance.ytd.marginPercent}%`],
    ['Per truck revenue', `${revenueCurrency} ${compact(finance.perTruck.revenue)}`],
    ['Per truck cost', compact(finance.perTruck.cost)],
  ];
  return (
    <Glass sx={{ p: 2.25 }}>
      <Typography sx={{ fontWeight: 700 }}>Year to date</Typography>
      <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary', mb: 1.5 }}>{revenueCurrency === currency ? `All figures in ${currency}` : `Revenue in ${revenueCurrency} · costs in ${currency}`}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25 }}>
        {cells.map(([label, value]) => (
          <Box key={label} sx={{ p: 1.25, borderRadius: '14px', bgcolor: d.subtle }}>
            <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
            <Typography sx={{ mt: 0.3, fontWeight: 700, fontSize: d.fs(16), fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
    </Glass>
  );
}

function CompanyTable({ rows, currency, showFleet, series }) {
  const d = useDeck();
  const max = Math.max(1, ...rows.map((row) => Math.max(row.revenue, row.cost)));
  return (
    <Glass>
      <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
        <Typography sx={{ fontWeight: 700 }}>Company performance</Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>This month, largest revenue first · {currency}</Typography>
      </Box>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Company</TableCell>
              {showFleet && <TableCell align="right">Trucks</TableCell>}
              {showFleet && <TableCell align="right">Trips</TableCell>}
              <TableCell>Revenue vs cost</TableCell>
              <TableCell align="right">Result</TableCell>
              <TableCell align="right">Margin</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.company.id} hover>
                <TableCell sx={{ fontWeight: 700 }}>{row.company.shortName}</TableCell>
                {showFleet && <TableCell align="right">{row.trucks}</TableCell>}
                {showFleet && <TableCell align="right">{row.activeTrips}</TableCell>}
                <TableCell sx={{ minWidth: 140 }}>
                  <Stack spacing="3px">
                    <Box sx={{ height: 6, width: `${Math.max(2, (row.revenue / max) * 100)}%`, bgcolor: series.revenue, borderRadius: 99 }} />
                    <Box sx={{ height: 6, width: `${Math.max(2, (row.cost / max) * 100)}%`, bgcolor: series.cost, borderRadius: 99 }} />
                  </Stack>
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, color: row.result >= 0 ? 'success.main' : 'error.main' }}>{signed(row.result)}</TableCell>
                <TableCell align="right">{row.marginPercent}%</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Glass>
  );
}

function QuickLinks({ onNavigate }) {
  const d = useDeck();
  const links = [
    ['Fleet finance', 'Trip billing, earnings and expenses', '/fleet/finance'],
    ['Fuel', 'Fuel transactions and spend', '/fuel?tab=costs'],
    ['Fines', 'Company-responsible fines', '/fleet/fines'],
    ['Fleet analytics', 'Utilisation and profitability', '/fleet/analytics'],
  ];
  return (
    <Glass>
      <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
        <Typography sx={{ fontWeight: 700 }}>Jump in</Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>The registers behind these figures</Typography>
      </Box>
      {links.map(([title, sub, to]) => (
        <ButtonBase key={to} disabled={!onNavigate} onClick={() => onNavigate?.(to)} sx={{ ...d.focus, width: '100%', justifyContent: 'space-between', px: 2.25, py: 1.4, textAlign: 'left', '&:hover': { bgcolor: d.subtle } }}>
          <Box>
            <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
            <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>{sub}</Typography>
          </Box>
          <ChevronRightRoundedIcon sx={{ color: 'text.disabled' }} />
        </ButtonBase>
      ))}
    </Glass>
  );
}
