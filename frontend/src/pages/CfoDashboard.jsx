import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, IconButton, Skeleton, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
} from 'recharts';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RouteRoundedIcon from '@mui/icons-material/RouteRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import TableRowsRoundedIcon from '@mui/icons-material/TableRowsRounded';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import RolePanels from '../components/dashboard/RolePanels.jsx';

/* ============================================================================
   CFO Dashboard — shared by GCFO and Finance Manager. P&L first: one header,
   one figure strip, the trend and company table, and a right rail for fleet,
   cost mix and unit economics.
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
const signed = (v) => `${v < 0 ? '−' : ''}${compact(Math.abs(v || 0))}`;
const deltaPct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

function useSeries() {
  const t = useTheme();
  return SERIES[t.palette.mode === 'dark' ? 'dark' : 'light'];
}

const usePalette = () => {
  const t = useTheme();
  const dark = t.palette.mode === 'dark';
  const border = alpha(t.palette.text.primary, dark ? 0.1 : 0.07);
  return {
    t, dark, border,
    page: dark ? t.palette.background.default : '#F5F6FA',
    subtle: alpha(t.palette.text.primary, dark ? 0.04 : 0.025),
    track: alpha(t.palette.text.primary, 0.07),
    card: {
      bgcolor: t.palette.background.paper,
      border: `1px solid ${border}`,
      borderRadius: `${t.fleetops?.radius?.md || 16}px`,
      boxShadow: t.fleetops?.shadow?.low || 'none',
    },
    focus: { '&:focus-visible': { outline: `2px solid ${alpha(t.palette.primary.main, 0.45)}`, outlineOffset: 2 } },
  };
};

const eyebrowSx = { fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'text.secondary' };

/* ------------------------------ building blocks ------------------------------ */

function Surface({ P, children, sx }) {
  return <Box sx={{ ...P.card, animation: 'cfoFadeUp .35s ease both', ...sx }}>{children}</Box>;
}

function SectionTitle({ title, subtitle, action }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} sx={{ px: 2.25, pt: 2, pb: 1.5 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 700, letterSpacing: '-.01em' }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

// Direction arrow + words, so the change never relies on colour alone.
function Delta({ value, goodWhenUp = true }) {
  if (value == null) return <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>No prior month</Typography>;
  const up = value > 0;
  const flat = value === 0;
  const good = flat ? null : up === goodWhenUp;
  const Icon = up ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      {!flat && (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', px: 0.6, height: 20, borderRadius: 999, fontWeight: 700, fontSize: 11.5,
          color: good ? 'success.main' : 'error.main', bgcolor: (t) => alpha(good ? t.palette.success.main : t.palette.error.main, 0.1) }}>
          <Icon sx={{ fontSize: 13, mr: 0.25 }} />{Math.abs(value)}%
        </Box>
      )}
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{flat ? 'Flat vs last month' : 'vs last month'}</Typography>
    </Stack>
  );
}

// One cell of the P&L strip.
function Figure({ P, label, value, currency, tone, footer, to, onNavigate, loading, accent }) {
  const clickable = !!to && !!onNavigate;
  const body = (
    <Box sx={{ p: 2.25, width: '100%', minWidth: 0 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ minWidth: 0 }}>
          {accent && <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: accent, flexShrink: 0 }} />}
          <Typography sx={eyebrowSx} noWrap>{label}</Typography>
        </Stack>
        {clickable && <ArrowOutwardRoundedIcon className="fig-go" sx={{ fontSize: 15, color: 'text.secondary', opacity: 0, transition: 'opacity .15s ease' }} />}
      </Stack>
      {loading ? <Skeleton width="55%" height={38} sx={{ mt: 1 }} /> : (
        <Stack direction="row" alignItems="baseline" spacing={0.6} sx={{ mt: 1.25 }}>
          {currency && <Typography sx={{ fontSize: 12, fontWeight: 600, color: 'text.secondary' }}>{currency}</Typography>}
          <Typography sx={{ fontSize: 26, fontWeight: 750, lineHeight: 1.1, letterSpacing: '-.02em', fontVariantNumeric: 'tabular-nums', color: tone ? `${tone}.main` : 'text.primary' }} noWrap>
            {value}
          </Typography>
        </Stack>
      )}
      <Box sx={{ mt: 1, minHeight: 20 }}>{loading ? <Skeleton width="70%" /> : footer}</Box>
    </Box>
  );
  return clickable ? (
    <ButtonBase onClick={() => onNavigate(to)} sx={{ ...P.focus, textAlign: 'left', alignItems: 'stretch', transition: 'background-color .15s ease', '&:hover': { bgcolor: P.subtle, '& .fig-go': { opacity: 1 } } }}>
      {body}
    </ButtonBase>
  ) : <Box sx={{ display: 'flex' }}>{body}</Box>;
}

function Restricted({ what, P, sx }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ p: 2.25, ...sx }}>
      <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', bgcolor: P.subtle, flexShrink: 0 }}>
        <LockOutlinedIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
      </Box>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{what} is not enabled for your role in the leadership access matrix.</Typography>
    </Stack>
  );
}

function MiniStat({ label, value, tone }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ ...eyebrowSx, fontSize: 9.5 }} noWrap>{label}</Typography>
      <Typography sx={{ fontSize: 15, fontWeight: 700, mt: 0.25, fontVariantNumeric: 'tabular-nums', color: tone ? `${tone}.main` : 'text.primary' }} noWrap>{value}</Typography>
    </Box>
  );
}

/* ---------------------------------- rail ---------------------------------- */

// Fleet status is a state split, so it uses the reserved status tones and
// always carries a text label alongside each swatch.
function FleetCard({ P, fleet, loading, onNavigate }) {
  if (fleet === null) return <Surface P={P}><Restricted P={P} what="Fleet visibility" /></Surface>;
  const parts = fleet ? [
    { key: 'available', label: 'Available', value: fleet.available, tone: 'success' },
    { key: 'inTransit', label: 'In transit', value: fleet.inTransit, tone: 'info' },
    { key: 'underMaintenance', label: 'Maintenance', value: fleet.underMaintenance, tone: 'warning' },
  ] : [];
  const other = fleet ? Math.max(0, fleet.totalTrucks - parts.reduce((t, p) => t + p.value, 0)) : 0;
  if (other) parts.push({ key: 'other', label: 'Other', value: other, tone: 'grey' });
  const total = fleet?.totalTrucks || 1;
  const toneColor = (t, tone) => (tone === 'grey' ? t.palette.grey[500] : t.palette[tone].main);
  const link = (to, children) => (onNavigate
    ? <ButtonBase onClick={() => onNavigate(to)} sx={{ ...P.focus, display: 'block', textAlign: 'left', borderRadius: '10px', p: 1, m: -1, '&:hover': { bgcolor: P.subtle } }}>{children}</ButtonBase>
    : <Box>{children}</Box>);

  return (
    <Surface P={P}>
      <SectionTitle title="Fleet & trips" subtitle="Assets generating the revenue" />
      <Box sx={{ px: 2.25, pb: 2.25 }}>
        {loading || !fleet ? <Stack spacing={1.5}><Skeleton height={30} /><Skeleton height={20} /><Skeleton height={40} /></Stack> : (
          <Stack spacing={2.25}>
            {link('/fleet/vehicles', (
              <>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <LocalShippingRoundedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, flex: 1 }}>Total trucks</Typography>
                  <Typography sx={{ fontSize: 18, fontWeight: 750, fontVariantNumeric: 'tabular-nums' }}>{full(fleet.totalTrucks)}</Typography>
                </Stack>
                <Stack direction="row" sx={{ height: 6, mt: 1.25, borderRadius: 99, overflow: 'hidden', gap: '2px', bgcolor: P.track }}>
                  {parts.filter((p) => p.value > 0).map((p) => (
                    <Tooltip key={p.key} title={`${p.label}: ${p.value}`}>
                      <Box sx={{ width: `${(p.value / total) * 100}%`, bgcolor: (t) => toneColor(t, p.tone) }} />
                    </Tooltip>
                  ))}
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                  {parts.map((p) => (
                    <Stack key={p.key} direction="row" spacing={0.6} alignItems="center">
                      <Box sx={{ width: 7, height: 7, borderRadius: 99, bgcolor: (t) => toneColor(t, p.tone) }} />
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{p.label} <Box component="b" sx={{ color: 'text.primary' }}>{p.value}</Box></Typography>
                    </Stack>
                  ))}
                </Stack>
              </>
            ))}
            <Box sx={{ borderTop: `1px solid ${P.border}` }} />
            {link('/fleet/trips', (
              <>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <RouteRoundedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, flex: 1 }}>Active trips</Typography>
                  <Typography sx={{ fontSize: 18, fontWeight: 750, fontVariantNumeric: 'tabular-nums' }}>{full(fleet.activeTrips)}</Typography>
                </Stack>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1.5, mt: 1.25 }}>
                  <MiniStat label="Delayed" value={fleet.delayedTrips} tone={fleet.delayedTrips ? 'warning' : undefined} />
                  <MiniStat label="At border" value={fleet.atBorder} />
                  <MiniStat label="Utilised" value={`${fleet.utilisationPercent}%`} />
                </Box>
              </>
            ))}
          </Stack>
        )}
      </Box>
    </Surface>
  );
}

function CostBreakdown({ P, breakdown, total, currency, onNavigate }) {
  const series = useSeries();
  const max = Math.max(1, ...breakdown.map((b) => b.value));
  return (
    <Surface P={P}>
      <SectionTitle title="Where the money goes" subtitle={`Month to date · ${currency} ${compact(total)} total`} />
      <Box sx={{ px: 1.25, pb: 1.5 }}>
        {breakdown.length === 0 ? (
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', py: 3, textAlign: 'center' }}>No operating cost recorded this month.</Typography>
        ) : breakdown.map((b) => {
          const share = total ? Math.round((b.value / total) * 100) : 0;
          const row = (
            <Box sx={{ width: '100%' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.6 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }} noWrap>{b.name}</Typography>
                <Typography sx={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums', flexShrink: 0, ml: 1 }}>
                  {compact(b.value)} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>· {share}%</Box>
                </Typography>
              </Stack>
              <Tooltip title={`${currency} ${full(b.value)} · ${b.module}`} placement="top">
                <Box sx={{ height: 6, borderRadius: 99, bgcolor: P.track }}>
                  <Box sx={{ height: '100%', width: `${Math.max(2, (b.value / max) * 100)}%`, borderRadius: 99, bgcolor: series.cost }} />
                </Box>
              </Tooltip>
            </Box>
          );
          return onNavigate && b.to
            ? <ButtonBase key={b.key} onClick={() => onNavigate(b.to)} sx={{ ...P.focus, display: 'block', width: '100%', textAlign: 'left', borderRadius: '10px', px: 1, py: 1, '&:hover': { bgcolor: P.subtle } }}>{row}</ButtonBase>
            : <Box key={b.key} sx={{ px: 1, py: 1 }}>{row}</Box>;
        })}
      </Box>
    </Surface>
  );
}

function UnitEconomics({ P, finance, currency }) {
  const { ytd, perTruck } = finance;
  return (
    <Surface P={P}>
      <SectionTitle title="Year to date & unit economics" subtitle={`All figures in ${currency}`} />
      <Box sx={{ px: 2.25, pb: 2.25, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', rowGap: 2, columnGap: 2 }}>
        <MiniStat label="YTD revenue" value={compact(ytd.revenue)} />
        <MiniStat label="YTD cost" value={compact(ytd.cost)} />
        <MiniStat label="YTD result" value={signed(ytd.result)} tone={ytd.result >= 0 ? 'success' : 'error'} />
        <MiniStat label="YTD margin" value={`${ytd.marginPercent}%`} />
        <MiniStat label="Revenue / truck" value={compact(perTruck.revenue)} />
        <MiniStat label="Cost / truck" value={compact(perTruck.cost)} />
      </Box>
    </Surface>
  );
}

/* --------------------------------- charts --------------------------------- */

function TrendTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <Box sx={{ p: 1.25, borderRadius: '10px', bgcolor: 'background.paper', boxShadow: (t) => t.fleetops?.shadow?.medium || 6, border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}`, minWidth: 190 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{label}</Typography>
      {payload.map((p) => (
        <Stack key={p.dataKey} direction="row" justifyContent="space-between" spacing={2} alignItems="center" sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: p.color }} />
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{p.name}</Typography>
          </Stack>
          <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{currency} {full(p.value)}</Typography>
        </Stack>
      ))}
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.75, pt: 0.75, borderTop: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}` }}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Operating result</Typography>
        <Typography sx={{ fontSize: 12, fontWeight: 750, color: row.result >= 0 ? 'success.main' : 'error.main' }}>{row.result >= 0 ? '+' : '−'}{currency} {full(Math.abs(row.result))}</Typography>
      </Stack>
    </Box>
  );
}

function RevenueCostTrend({ P, trend, currency }) {
  const theme = useTheme();
  const series = useSeries();
  const [view, setView] = useState('chart');
  const muted = theme.palette.text.secondary;
  return (
    <Surface P={P}>
      <SectionTitle
        title="Revenue vs operating cost"
        subtitle="Last 6 months · trip billing against direct fleet, workshop and compliance cost"
        action={(
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} aria-label="Chart or table"
            sx={{ flexShrink: 0, '& .MuiToggleButton-root': { border: `1px solid ${P.border}`, px: 0.9, py: 0.4, borderRadius: '8px' } }}>
            <ToggleButton value="chart" aria-label="Chart view"><BarChartRoundedIcon sx={{ fontSize: 17 }} /></ToggleButton>
            <ToggleButton value="table" aria-label="Table view"><TableRowsRoundedIcon sx={{ fontSize: 17 }} /></ToggleButton>
          </ToggleButtonGroup>
        )}
      />
      <Box sx={{ px: 2.25, pb: 2 }}>
        <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
          {[['Revenue', series.revenue], ['Operating cost', series.cost]].map(([name, color]) => (
            <Stack key={name} direction="row" spacing={0.75} alignItems="center">
              <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: color }} />
              <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>{name}</Typography>
            </Stack>
          ))}
        </Stack>
        {view === 'chart' ? (
          <Box sx={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} barGap={3} barCategoryGap="30%" margin={{ top: 8, right: 4, left: -6, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={P.border} />
                <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: muted, fontSize: 11.5 }} />
                <YAxis axisLine={false} tickLine={false} width={44} tick={{ fill: muted, fontSize: 11.5 }} tickFormatter={compact} />
                <RTooltip cursor={{ fill: P.subtle }} content={<TrendTooltip currency={currency} />} />
                <Bar dataKey="revenue" name="Revenue" fill={series.revenue} radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar dataKey="cost" name="Operating cost" fill={series.cost} radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ '& td, & th': { borderColor: P.border, fontSize: 12.5 }, '& th': { ...eyebrowSx, fontSize: 10 } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Month</TableCell>
                  <TableCell align="right">Revenue</TableCell>
                  <TableCell align="right">Cost</TableCell>
                  <TableCell align="right">Result</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {trend.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell>{r.month}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{full(r.revenue)}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{full(r.cost)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: r.result >= 0 ? 'success.main' : 'error.main' }}>{full(r.result)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Box>
    </Surface>
  );
}

function CompanyTable({ P, rows, currency, showFleet }) {
  const series = useSeries();
  const max = Math.max(1, ...rows.map((r) => Math.max(r.revenue, r.cost)));
  return (
    <Surface P={P} sx={{ overflow: 'hidden' }}>
      <SectionTitle title="Company performance" subtitle={`Month to date, sorted by revenue · ${currency}`} />
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{
          '& td, & th': { borderColor: P.border, fontSize: 12.5, py: 1.25 },
          '& th': { ...eyebrowSx, fontSize: 10, bgcolor: P.subtle, py: 1 },
          '& td:first-of-type, & th:first-of-type': { pl: 2.25 },
          '& td:last-of-type, & th:last-of-type': { pr: 2.25 },
          '& tbody tr:last-of-type td': { borderBottom: 0 },
        }}>
          <TableHead>
            <TableRow>
              <TableCell>Company</TableCell>
              {showFleet && <TableCell align="right">Trucks</TableCell>}
              {showFleet && <TableCell align="right">Trips</TableCell>}
              <TableCell sx={{ minWidth: 180 }}>Revenue vs cost</TableCell>
              <TableCell align="right">Result</TableCell>
              <TableCell align="right">Margin</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.company.id} hover>
                <TableCell>
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <Box sx={{ width: 4, height: 20, borderRadius: 99, bgcolor: r.company.brandPrimary || 'primary.main', flexShrink: 0 }} />
                    <Typography sx={{ fontSize: 13, fontWeight: 700 }} noWrap>{r.company.shortName}</Typography>
                  </Stack>
                </TableCell>
                {showFleet && <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.trucks}</TableCell>}
                {showFleet && <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.activeTrips}</TableCell>}
                <TableCell>
                  <Tooltip title={`Revenue ${currency} ${full(r.revenue)} · Cost ${currency} ${full(r.cost)}`}>
                    <Stack spacing="3px">
                      <Box sx={{ height: 5, width: `${Math.max(1, (r.revenue / max) * 100)}%`, bgcolor: series.revenue, borderRadius: 99 }} />
                      <Box sx={{ height: 5, width: `${Math.max(1, (r.cost / max) * 100)}%`, bgcolor: series.cost, borderRadius: 99 }} />
                    </Stack>
                  </Tooltip>
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, color: r.result >= 0 ? 'success.main' : 'error.main', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {signed(r.result)}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.marginPercent}%</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Surface>
  );
}

function QuickLinks({ P, onNavigate }) {
  return (
    <Surface P={P} sx={{ overflow: 'hidden' }}>
      <SectionTitle title="Quick links" subtitle="Jump to the registers behind these figures" />
      <Stack divider={<Box sx={{ borderTop: `1px solid ${P.border}` }} />} sx={{ borderTop: `1px solid ${P.border}` }}>
        {[
          ['Fleet finance', 'Trip billing, earnings and expenses', '/fleet/finance'],
          ['Fuel', 'Fuel transactions and spend', '/fleet/fuel'],
          ['Fines', 'Company-responsible fines', '/fleet/fines'],
          ['Fleet analytics', 'Utilisation and profitability', '/fleet/analytics'],
        ].map(([title, sub, to]) => (
          <ButtonBase key={to} disabled={!onNavigate} onClick={() => onNavigate?.(to)}
            sx={{ ...P.focus, width: '100%', justifyContent: 'space-between', textAlign: 'left', px: 2.25, py: 1.5, opacity: onNavigate ? 1 : 0.6, '&:hover': { bgcolor: P.subtle } }}>
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{title}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{sub}</Typography>
            </Box>
            <ChevronRightRoundedIcon sx={{ fontSize: 20, color: 'text.disabled' }} />
          </ButtonBase>
        ))}
      </Stack>
    </Surface>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default function CfoDashboard() {
  const P = usePalette();
  const series = useSeries();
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
  const profit = (mtd?.result ?? 0) >= 0;
  const financeLoading = loading || finance === undefined;

  const summary = !mtd
    ? 'Your fleet, trips and operating P&L at a glance.'
    : `Operating ${profit ? 'profit' : 'loss'} of ${currency} ${compact(Math.abs(mtd.result))} month to date on ${currency} ${compact(mtd.revenue)} revenue.`;

  return (
    <Box sx={{
      bgcolor: P.page, minHeight: '100%',
      mx: { xs: -2, md: -3 }, mt: { xs: -2, md: -3 }, p: { xs: 2, md: 3 },
      '@keyframes cfoFadeUp': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
      '@keyframes cfoSpin': { to: { transform: 'rotate(360deg)' } },
    }}>
      <Box sx={{ maxWidth: 1600, mx: 'auto' }}>
        {/* Header */}
        <Surface P={P} sx={{ mb: 2 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2} sx={{ px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.5 } }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={eyebrowSx}>
                {[roleLabel, data?.scope?.label, data?.period?.label].filter(Boolean).join('  ·  ')}
              </Typography>
              <Typography sx={{ mt: 0.5, fontSize: 22, fontWeight: 750, letterSpacing: '-.02em', lineHeight: 1.2 }}>
                {greeting}{user?.firstName ? `, ${user.firstName}` : ''}
              </Typography>
              <Typography sx={{ mt: 0.5, fontSize: 12.5, color: 'text.secondary' }}>
                {summary} Figures follow the company selected in the top bar.
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
              <Button variant="contained" disableElevation size="small" startIcon={<BarChartRoundedIcon />} onClick={() => navigate('/financials')}
                sx={{ textTransform: 'none', borderRadius: 999, fontWeight: 700, px: 2, height: 34, whiteSpace: 'nowrap' }}>Financials</Button>
              <Button variant="outlined" size="small" startIcon={<AddCircleOutlineRoundedIcon />} onClick={() => navigate('/report')}
                sx={{ textTransform: 'none', borderRadius: 999, fontWeight: 600, px: 2, height: 34, whiteSpace: 'nowrap', borderColor: P.border, color: 'text.primary' }}>Report an issue</Button>
              <Tooltip title={data?.generatedAt ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Refresh'}>
                <span>
                  <IconButton aria-label="Refresh CFO dashboard" onClick={() => refresh({ fresh: 1 })} disabled={refreshing} sx={{ width: 34, height: 34, border: `1px solid ${P.border}` }}>
                    <RefreshRoundedIcon sx={{ fontSize: 17, animation: refreshing ? 'cfoSpin 1s linear infinite' : 'none' }} />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          </Stack>
        </Surface>

        {error && !data && (
          <Surface P={P} sx={{ mb: 2, p: 2.25 }}><Typography color="error.main" sx={{ fontSize: 13 }}>{error}</Typography></Surface>
        )}

        {/* P&L strip — the four numbers a CFO reads first */}
        <Surface P={P} sx={{ mb: 2, overflow: 'hidden' }}>
          {finance === null ? <Restricted P={P} what="Fleet finance" /> : (
            <Box sx={{
              display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' },
              '& > *': { borderColor: `${P.border} !important`, borderStyle: 'solid', borderWidth: 0 },
              '& > *:not(:last-child)': { borderRightWidth: { lg: 1 } },
              '& > *:nth-child(odd)': { borderRightWidth: { xs: 1 } },
              '& > *:nth-child(-n+2)': { borderBottomWidth: { xs: 1, lg: 0 } },
            }}>
              <Figure P={P} loading={financeLoading} label="Revenue · MTD" accent={series.revenue} currency={currency} value={compact(mtd?.revenue)}
                to="/fleet/finance" onNavigate={go} footer={mtd && <Delta value={deltaPct(mtd.revenue, prev?.revenue)} goodWhenUp />} />
              <Figure P={P} loading={financeLoading} label="Operating cost · MTD" accent={series.cost} currency={currency} value={compact(mtd?.cost)}
                to="/fleet/finance" onNavigate={go} footer={mtd && <Delta value={deltaPct(mtd.cost, prev?.cost)} goodWhenUp={false} />} />
              <Figure P={P} loading={financeLoading} label="Operating result · MTD" currency={currency} value={signed(mtd?.result)} tone={profit ? 'success' : 'error'}
                footer={mtd && <Delta value={deltaPct(mtd.result, prev?.result)} />} />
              <Figure P={P} loading={financeLoading} label="Margin · MTD" value={`${mtd?.marginPercent ?? 0}%`} tone={profit ? undefined : 'error'}
                footer={mtd && (
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>
                    {profit ? 'Profit' : 'Loss'} · YTD margin {finance?.ytd?.marginPercent ?? 0}%
                  </Typography>
                )} />
            </Box>
          )}
        </Surface>

        {/* Main grid */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 360px' }, gap: 2, alignItems: 'start', mb: 2 }}>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
            {finance !== null && (financeLoading
              ? <Skeleton variant="rounded" height={330} sx={{ borderRadius: '16px' }} />
              : <RevenueCostTrend P={P} trend={finance.trend} currency={currency} />)}
            {data?.companies?.length > 0
              ? <CompanyTable P={P} rows={data.companies} currency={currency} showFleet={fleet !== null} />
              : !loading && <QuickLinks P={P} onNavigate={go} />}
          </Stack>

          <Stack spacing={2}>
            <FleetCard P={P} fleet={fleet} loading={loading} onNavigate={go} />
            {finance !== null && (financeLoading
              ? <Skeleton variant="rounded" height={240} sx={{ borderRadius: '16px' }} />
              : <CostBreakdown P={P} breakdown={mtd.breakdown} total={mtd.cost} currency={currency} onNavigate={go} />)}
            {finance !== null && !financeLoading && <UnitEconomics P={P} finance={finance} currency={currency} />}
          </Stack>
        </Box>

        {finance?.note && (
          <Typography sx={{ display: 'block', mb: 3, fontSize: 11.5, color: 'text.secondary', textAlign: 'center' }}>{finance.note}</Typography>
        )}

        {/* The personal action queue (My Desk) stays available below the financials. */}
        <RolePanels />
      </Box>
    </Box>
  );
}
