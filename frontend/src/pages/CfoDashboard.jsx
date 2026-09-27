import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Card, CardContent, Chip, Grid, IconButton, Skeleton, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
} from 'recharts';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RouteRoundedIcon from '@mui/icons-material/RouteRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import TableRowsRoundedIcon from '@mui/icons-material/TableRowsRounded';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import RolePanels from '../components/dashboard/RolePanels.jsx';

/* ============================================================================
   CFO Dashboard — shared by GCFO and Finance Manager. Fleet size, trips in
   progress and the management operating P&L for the companies in scope.
   ========================================================================== */

// Validated categorical slots 1 & 2 (blue / orange), stepped per mode.
const SERIES = {
  light: { revenue: '#2a78d6', cost: '#eb6834' },
  dark: { revenue: '#3987e5', cost: '#d95926' },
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
const deltaPct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

function useSeries() {
  const t = useTheme();
  return SERIES[t.palette.mode === 'dark' ? 'dark' : 'light'];
}

/* ------------------------------ building blocks ------------------------------ */

function Surface({ children, sx, ...rest }) {
  return (
    <Card sx={{ height: '100%', borderRadius: 4, boxShadow: 'none', border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.08)}`, ...sx }} {...rest}>
      {children}
    </Card>
  );
}

function SectionTitle({ title, subtitle, action }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} sx={{ mb: 2 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="subtitle1" fontWeight={800} sx={{ lineHeight: 1.3 }}>{title}</Typography>
        {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

// Direction arrow + words, so the change never relies on colour alone.
function Delta({ value, goodWhenUp = true, suffix = 'vs last month' }) {
  if (value == null) return <Typography variant="caption" color="text.secondary">No prior month to compare</Typography>;
  const up = value > 0;
  const flat = value === 0;
  const good = flat ? null : up === goodWhenUp;
  const Icon = up ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      {!flat && (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', px: 0.6, py: 0.1, borderRadius: 1.5, fontWeight: 800, fontSize: 12,
          color: good ? 'success.main' : 'error.main', bgcolor: (t) => alpha(good ? t.palette.success.main : t.palette.error.main, 0.1) }}>
          <Icon sx={{ fontSize: 14, mr: 0.25 }} />{Math.abs(value)}%
        </Box>
      )}
      <Typography variant="caption" color="text.secondary">{flat ? 'Flat ' : ''}{suffix}</Typography>
    </Stack>
  );
}

function KpiTile({ label, icon: Icon, tone = 'primary', value, prefix, footer, to, onNavigate, loading }) {
  const clickable = !!to && !!onNavigate;
  const body = (
    <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 }, width: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 0.6, textTransform: 'uppercase' }}>{label}</Typography>
        <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.1) }}>
          <Icon fontSize="small" />
        </Box>
      </Stack>
      {loading ? <Skeleton width="60%" height={44} /> : (
        <Stack direction="row" alignItems="baseline" spacing={0.75}>
          {prefix && <Typography variant="body2" fontWeight={700} color="text.secondary">{prefix}</Typography>}
          <Typography sx={{ fontSize: 32, fontWeight: 850, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        </Stack>
      )}
      <Box sx={{ mt: 1.25, minHeight: 22 }}>{loading ? <Skeleton width="80%" /> : footer}</Box>
    </CardContent>
  );
  return (
    <Surface sx={{ transition: 'transform .15s, box-shadow .15s', ...(clickable && { '&:hover': { transform: 'translateY(-2px)', boxShadow: (t) => `0 10px 28px ${alpha(t.palette.text.primary, 0.08)}` } }) }}>
      {clickable ? <ButtonBase onClick={() => onNavigate(to)} sx={{ width: '100%', height: '100%', textAlign: 'left', alignItems: 'stretch', borderRadius: 4 }}>{body}</ButtonBase> : body}
    </Surface>
  );
}

function Restricted({ what }) {
  return (
    <Surface>
      <CardContent sx={{ p: 2.5, height: '100%', display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <LockOutlinedIcon color="disabled" />
        <Typography variant="body2" color="text.secondary">{what} is not enabled for your role in the leadership access matrix.</Typography>
      </CardContent>
    </Surface>
  );
}

// Fleet status is a state split, so it uses the reserved status tones and
// always carries a text label alongside each swatch.
function FleetSplit({ fleet }) {
  const parts = [
    { key: 'available', label: 'Available', value: fleet.available, tone: 'success' },
    { key: 'inTransit', label: 'In transit', value: fleet.inTransit, tone: 'info' },
    { key: 'underMaintenance', label: 'Maintenance', value: fleet.underMaintenance, tone: 'warning' },
  ];
  const other = Math.max(0, fleet.totalTrucks - parts.reduce((t, p) => t + p.value, 0));
  if (other) parts.push({ key: 'other', label: 'Other', value: other, tone: 'grey' });
  const total = fleet.totalTrucks || 1;
  return (
    <Box>
      <Stack direction="row" sx={{ height: 8, borderRadius: 99, overflow: 'hidden', gap: '2px', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <Tooltip key={p.key} title={`${p.label}: ${p.value}`}>
            <Box sx={{ width: `${(p.value / total) * 100}%`, bgcolor: (t) => (p.tone === 'grey' ? t.palette.grey[500] : t.palette[p.tone].main) }} />
          </Tooltip>
        ))}
      </Stack>
      <Stack direction="row" spacing={1.5} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
        {parts.map((p) => (
          <Stack key={p.key} direction="row" spacing={0.5} alignItems="center">
            <Box sx={{ width: 8, height: 8, borderRadius: 99, bgcolor: (t) => (p.tone === 'grey' ? t.palette.grey[500] : t.palette[p.tone].main) }} />
            <Typography variant="caption" color="text.secondary">{p.label} <b>{p.value}</b></Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

/* --------------------------------- charts --------------------------------- */

function TrendTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: 'background.paper', boxShadow: 6, border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}`, minWidth: 190 }}>
      <Typography variant="caption" fontWeight={800}>{label}</Typography>
      {payload.map((p) => (
        <Stack key={p.dataKey} direction="row" justifyContent="space-between" spacing={2} alignItems="center" sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: 0.75, bgcolor: p.color }} />
            <Typography variant="caption" color="text.secondary">{p.name}</Typography>
          </Stack>
          <Typography variant="caption" fontWeight={700}>{currency} {full(p.value)}</Typography>
        </Stack>
      ))}
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.75, pt: 0.75, borderTop: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}` }}>
        <Typography variant="caption" color="text.secondary">Operating result</Typography>
        <Typography variant="caption" fontWeight={800} color={row.result >= 0 ? 'success.main' : 'error.main'}>{row.result >= 0 ? '+' : '−'}{currency} {full(Math.abs(row.result))}</Typography>
      </Stack>
    </Box>
  );
}

function RevenueCostTrend({ trend, currency }) {
  const theme = useTheme();
  const series = useSeries();
  const [view, setView] = useState('chart');
  const muted = theme.palette.text.secondary;
  return (
    <Surface>
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <SectionTitle
          title="Revenue vs operating cost"
          subtitle="Last 6 months · trip billing against direct fleet, workshop and compliance cost"
          action={(
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} aria-label="Chart or table">
              <ToggleButton value="chart" aria-label="Chart view"><BarChartRoundedIcon fontSize="small" /></ToggleButton>
              <ToggleButton value="table" aria-label="Table view"><TableRowsRoundedIcon fontSize="small" /></ToggleButton>
            </ToggleButtonGroup>
          )}
        />
        <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
          {[['Revenue', series.revenue], ['Operating cost', series.cost]].map(([name, color]) => (
            <Stack key={name} direction="row" spacing={0.75} alignItems="center">
              <Box sx={{ width: 10, height: 10, borderRadius: 0.75, bgcolor: color }} />
              <Typography variant="caption" color="text.secondary" fontWeight={600}>{name}</Typography>
            </Stack>
          ))}
        </Stack>
        {view === 'chart' ? (
          <Box sx={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} barGap={2} barCategoryGap="28%" margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.07)} />
                <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: muted, fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} width={48} tick={{ fill: muted, fontSize: 12 }} tickFormatter={compact} />
                <RTooltip cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} content={<TrendTooltip currency={currency} />} />
                <Bar dataKey="revenue" name="Revenue" fill={series.revenue} radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="cost" name="Operating cost" fill={series.cost} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Month</TableCell>
                  <TableCell align="right">Revenue ({currency})</TableCell>
                  <TableCell align="right">Cost ({currency})</TableCell>
                  <TableCell align="right">Result ({currency})</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {trend.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell>{r.month}</TableCell>
                    <TableCell align="right">{full(r.revenue)}</TableCell>
                    <TableCell align="right">{full(r.cost)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: r.result >= 0 ? 'success.main' : 'error.main' }}>{full(r.result)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </CardContent>
    </Surface>
  );
}

function CostBreakdown({ breakdown, total, currency, onNavigate }) {
  const series = useSeries();
  const max = Math.max(1, ...breakdown.map((b) => b.value));
  return (
    <Surface>
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <SectionTitle title="Where the money goes" subtitle={`Month to date · ${currency} ${compact(total)} total`} />
        {breakdown.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No operating cost recorded this month.</Typography>
        ) : (
          <Stack spacing={1.75}>
            {breakdown.map((b) => {
              const share = total ? Math.round((b.value / total) * 100) : 0;
              const row = (
                <Box sx={{ width: '100%' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.5 }}>
                    <Typography variant="body2" fontWeight={650}>{b.name}</Typography>
                    <Typography variant="body2" fontWeight={750} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {compact(b.value)} <Typography component="span" variant="caption" color="text.secondary">· {share}%</Typography>
                    </Typography>
                  </Stack>
                  <Tooltip title={`${currency} ${full(b.value)} · ${b.module}`} placement="top">
                    <Box sx={{ height: 8, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
                      <Box sx={{ height: '100%', width: `${Math.max(2, (b.value / max) * 100)}%`, borderRadius: 99, bgcolor: series.cost }} />
                    </Box>
                  </Tooltip>
                </Box>
              );
              return onNavigate && b.to
                ? <ButtonBase key={b.key} onClick={() => onNavigate(b.to)} sx={{ display: 'block', textAlign: 'left', borderRadius: 1.5 }}>{row}</ButtonBase>
                : <Box key={b.key}>{row}</Box>;
            })}
          </Stack>
        )}
      </CardContent>
    </Surface>
  );
}

function ResultCard({ finance, currency }) {
  const { mtd, previous, ytd, perTruck } = finance;
  const profit = mtd.result >= 0;
  const Icon = profit ? TrendingUpRoundedIcon : TrendingDownRoundedIcon;
  return (
    <Surface sx={{ background: (t) => `linear-gradient(145deg, ${alpha(t.palette[profit ? 'success' : 'error'].main, 0.08)}, transparent 60%)` }}>
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 0.6, textTransform: 'uppercase' }}>Operating result · MTD</Typography>
          <Chip size="small" icon={<Icon />} label={profit ? 'Profit' : 'Loss'} color={profit ? 'success' : 'error'} variant="outlined" sx={{ fontWeight: 700 }} />
        </Stack>
        <Stack direction="row" alignItems="baseline" spacing={0.75} sx={{ mt: 1.5 }}>
          <Typography variant="body2" fontWeight={700} color="text.secondary">{currency}</Typography>
          <Typography sx={{ fontSize: 36, fontWeight: 850, lineHeight: 1.1, color: profit ? 'success.main' : 'error.main', fontVariantNumeric: 'tabular-nums' }}>
            {profit ? '' : '−'}{compact(Math.abs(mtd.result))}
          </Typography>
        </Stack>
        <Box sx={{ mt: 1 }}><Delta value={deltaPct(mtd.result, previous?.result)} /></Box>

        <Grid container spacing={1.5} sx={{ mt: 1.5 }}>
          {[
            ['Margin', `${mtd.marginPercent}%`],
            ['YTD result', `${ytd.result < 0 ? '−' : ''}${compact(Math.abs(ytd.result))}`],
            ['Revenue / truck', compact(perTruck.revenue)],
            ['Cost / truck', compact(perTruck.cost)],
          ].map(([label, value]) => (
            <Grid item xs={6} key={label}>
              <Box sx={{ p: 1.25, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
                <Typography variant="subtitle1" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Box>
            </Grid>
          ))}
        </Grid>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          YTD revenue {currency} {compact(ytd.revenue)} · cost {compact(ytd.cost)} · margin {ytd.marginPercent}%
        </Typography>
      </CardContent>
    </Surface>
  );
}

function CompanyTable({ rows, currency, showFleet }) {
  const series = useSeries();
  const max = Math.max(1, ...rows.map((r) => Math.max(r.revenue, r.cost)));
  return (
    <Surface>
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 1 } }}>
        <SectionTitle title="Company performance" subtitle="Month to date, sorted by revenue" />
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={{ '& td, & th': { borderColor: (t) => alpha(t.palette.text.primary, 0.06) } }}>
            <TableHead>
              <TableRow>
                <TableCell>Company</TableCell>
                {showFleet && <TableCell align="right">Trucks</TableCell>}
                {showFleet && <TableCell align="right">Active trips</TableCell>}
                <TableCell sx={{ minWidth: 200 }}>Revenue vs cost ({currency})</TableCell>
                <TableCell align="right">Result</TableCell>
                <TableCell align="right">Margin</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.company.id} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box sx={{ width: 6, height: 22, borderRadius: 99, bgcolor: r.company.brandPrimary || 'primary.main' }} />
                      <Typography variant="body2" fontWeight={700} noWrap>{r.company.shortName}</Typography>
                    </Stack>
                  </TableCell>
                  {showFleet && <TableCell align="right">{r.trucks}</TableCell>}
                  {showFleet && <TableCell align="right">{r.activeTrips}</TableCell>}
                  <TableCell>
                    <Tooltip title={`Revenue ${currency} ${full(r.revenue)} · Cost ${currency} ${full(r.cost)}`}>
                      <Stack spacing="2px">
                        <Box sx={{ height: 6, width: `${Math.max(1, (r.revenue / max) * 100)}%`, bgcolor: series.revenue, borderRadius: 99 }} />
                        <Box sx={{ height: 6, width: `${Math.max(1, (r.cost / max) * 100)}%`, bgcolor: series.cost, borderRadius: 99 }} />
                      </Stack>
                    </Tooltip>
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 750, color: r.result >= 0 ? 'success.main' : 'error.main', whiteSpace: 'nowrap' }}>
                    {r.result < 0 ? '−' : ''}{compact(Math.abs(r.result))}
                  </TableCell>
                  <TableCell align="right">{r.marginPercent}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </CardContent>
    </Surface>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default function CfoDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, refreshing, refresh, error } = useApiData('/dashboard/cfo');
  // Finance Managers see the figures read-only; fleet drill-down screens are
  // governed by the leadership matrix, which only GCFO and Super Admin carry.
  const canDrill = ['GCFO', 'SUPER_ADMIN'].includes(user?.role);
  const go = canDrill ? (to) => navigate(to) : null;

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const currency = data?.currency || 'TZS';
  const fleet = data?.fleet;
  const finance = data?.finance;
  const mtd = finance?.mtd;
  const prev = finance?.previous;
  const roleLabel = user?.role === 'GCFO' ? 'Group CFO' : user?.role === 'FINANCE_MANAGER' ? 'Finance Manager' : 'Finance';

  return (
    <Box>
      {/* Hero */}
      <Card sx={{ mb: 3, borderRadius: 5, border: 0, color: '#fff', position: 'relative', overflow: 'hidden',
        background: (t) => `linear-gradient(115deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 55%, ${alpha(t.palette.secondary.main, 0.9)} 130%)` }}>
        <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.5,
          background: 'radial-gradient(600px 200px at 85% -20%, rgba(255,255,255,.28), transparent 60%), radial-gradient(400px 180px at 30% 130%, rgba(255,255,255,.14), transparent 60%)' }} />
        <CardContent sx={{ p: { xs: 2.5, md: 3.5 }, position: 'relative' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2.5}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
                <Chip size="small" label={roleLabel} sx={{ bgcolor: 'rgba(255,255,255,.18)', color: '#fff', fontWeight: 700 }} />
                {data?.scope && <Chip size="small" icon={<ApartmentRoundedIcon sx={{ color: '#fff !important' }} />} label={data.scope.label} sx={{ bgcolor: 'rgba(255,255,255,.12)', color: '#fff', fontWeight: 600 }} />}
                {data?.period && <Chip size="small" label={data.period.label} sx={{ bgcolor: 'rgba(255,255,255,.12)', color: '#fff', fontWeight: 600 }} />}
              </Stack>
              <Typography variant="h4" fontWeight={850} sx={{ fontSize: { xs: 26, md: 32 }, letterSpacing: -0.5 }}>{greeting}, {user?.firstName}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.5, maxWidth: 620 }}>
                Your fleet, trips and operating P&amp;L at a glance. Figures follow the company selected in the top bar.
              </Typography>
            </Box>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Button variant="contained" startIcon={<BarChartRoundedIcon />} onClick={() => navigate('/financials')}
                sx={{ bgcolor: '#fff', color: 'primary.main', borderRadius: 2.5, fontWeight: 800, whiteSpace: 'nowrap', '&:hover': { bgcolor: 'rgba(255,255,255,.9)' } }}>Financials</Button>
              <Button variant="outlined" color="inherit" startIcon={<AddCircleOutlineRoundedIcon />} onClick={() => navigate('/report')}
                sx={{ borderColor: 'rgba(255,255,255,.5)', borderRadius: 2.5, fontWeight: 700, whiteSpace: 'nowrap' }}>Report an issue</Button>
              <Tooltip title={data?.generatedAt ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Refresh'}>
                <span>
                  <IconButton onClick={() => refresh({ fresh: 1 })} disabled={refreshing} sx={{ color: '#fff', bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.24)' } }}>
                    <RefreshRoundedIcon sx={{ animation: refreshing ? 'cfo-spin 1s linear infinite' : 'none', '@keyframes cfo-spin': { to: { transform: 'rotate(360deg)' } } }} />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {error && !data && (
        <Surface sx={{ mb: 3 }}><CardContent><Typography color="error.main" variant="body2">{error}</Typography></CardContent></Surface>
      )}

      {/* Headline KPIs */}
      <Grid container spacing={2.5} sx={{ mb: 2.5 }}>
        <Grid item xs={12} sm={6} lg={3}>
          {fleet === null ? <Restricted what="Fleet visibility" /> : (
            <KpiTile loading={loading} label="Total trucks" icon={LocalShippingRoundedIcon} tone="primary" value={full(fleet?.totalTrucks)}
              to="/fleet/vehicles" onNavigate={go} footer={fleet && <FleetSplit fleet={fleet} />} />
          )}
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          {fleet === null ? <Restricted what="Trip visibility" /> : (
            <KpiTile loading={loading} label="Active trips" icon={RouteRoundedIcon} tone="info" value={full(fleet?.activeTrips)}
              to="/fleet/trips" onNavigate={go}
              footer={fleet && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Chip size="small" variant="outlined" color={fleet.delayedTrips ? 'warning' : 'default'} label={`${fleet.delayedTrips} delayed`} />
                  <Chip size="small" variant="outlined" label={`${fleet.atBorder} at border`} />
                  <Chip size="small" variant="outlined" label={`${fleet.utilisationPercent}% utilised`} />
                </Stack>
              )} />
          )}
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          {finance === null ? <Restricted what="Fleet finance" /> : (
            <KpiTile loading={loading} label="Revenue · MTD" icon={PaymentsRoundedIcon} tone="success" prefix={currency} value={compact(mtd?.revenue)}
              to="/fleet/finance" onNavigate={go} footer={mtd && <Delta value={deltaPct(mtd.revenue, prev?.revenue)} goodWhenUp />} />
          )}
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          {finance === null ? <Restricted what="Fleet finance" /> : (
            <KpiTile loading={loading} label="Operating cost · MTD" icon={ReceiptLongRoundedIcon} tone="warning" prefix={currency} value={compact(mtd?.cost)}
              to="/fleet/finance" onNavigate={go} footer={mtd && <Delta value={deltaPct(mtd.cost, prev?.cost)} goodWhenUp={false} />} />
          )}
        </Grid>
      </Grid>

      {/* P&L detail */}
      {finance !== null && (
        <Grid container spacing={2.5} sx={{ mb: 2.5 }}>
          <Grid item xs={12} lg={8}>
            {loading || !finance ? <Skeleton variant="rounded" height={380} sx={{ borderRadius: 4 }} /> : <RevenueCostTrend trend={finance.trend} currency={currency} />}
          </Grid>
          <Grid item xs={12} md={6} lg={4}>
            {loading || !finance ? <Skeleton variant="rounded" height={380} sx={{ borderRadius: 4 }} /> : <ResultCard finance={finance} currency={currency} />}
          </Grid>
          <Grid item xs={12} md={6} lg={4}>
            {loading || !finance ? <Skeleton variant="rounded" height={300} sx={{ borderRadius: 4 }} /> : <CostBreakdown breakdown={mtd.breakdown} total={mtd.cost} currency={currency} onNavigate={go} />}
          </Grid>
          <Grid item xs={12} lg={8}>
            {data?.companies?.length > 0 ? <CompanyTable rows={data.companies} currency={currency} showFleet={fleet !== null} /> : (
              <Surface>
                <CardContent sx={{ p: 2.5 }}>
                  <SectionTitle title="Quick links" subtitle="Jump to the registers behind these figures" />
                  <Grid container spacing={1.5}>
                    {[
                      ['Fleet finance', 'Trip billing, earnings and expenses', '/fleet/finance'],
                      ['Fuel', 'Fuel transactions and spend', '/fleet/fuel'],
                      ['Fines', 'Company-responsible fines', '/fleet/fines'],
                      ['Fleet analytics', 'Utilisation and profitability', '/fleet/analytics'],
                    ].map(([title, sub, to]) => (
                      <Grid item xs={12} sm={6} key={to}>
                        <ButtonBase disabled={!go} onClick={() => go?.(to)} sx={{ width: '100%', justifyContent: 'space-between', textAlign: 'left', p: 1.5, borderRadius: 2.5, border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.08)}`, opacity: go ? 1 : 0.6 }}>
                          <Box>
                            <Typography variant="body2" fontWeight={750}>{title}</Typography>
                            <Typography variant="caption" color="text.secondary">{sub}</Typography>
                          </Box>
                          <ChevronRightRoundedIcon color="action" />
                        </ButtonBase>
                      </Grid>
                    ))}
                  </Grid>
                </CardContent>
              </Surface>
            )}
          </Grid>
        </Grid>
      )}

      {finance?.note && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 3 }}>{finance.note}</Typography>
      )}

      {/* The personal action queue (My Desk) stays available below the financials. */}
      <RolePanels />
    </Box>
  );
}
