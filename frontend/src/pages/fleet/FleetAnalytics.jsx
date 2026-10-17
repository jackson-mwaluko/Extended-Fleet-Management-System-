import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Grid, Typography, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  Tabs, Tab, Skeleton, Stack, LinearProgress,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend, CartesianGrid } from 'recharts';
import SpeedRoundedIcon from '@mui/icons-material/SpeedRounded';
import AltRouteRoundedIcon from '@mui/icons-material/AltRouteRounded';
import LocalGasStationRoundedIcon from '@mui/icons-material/LocalGasStationRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import { api } from '../../api/client.js';
import { pretty, money } from './_shared.js';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#64748b'];
const riskColor = (l) => ({ HIGH: 'error', MEDIUM: 'warning', LOW: 'success' }[l] || 'default');
const scoreColor = (v) => Number(v) >= 85 ? 'success' : Number(v) >= 70 ? 'warning' : 'error';
const n = (v, d = 1) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: d });

const chipSx = (color) => {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
};
const headSx = { '& th': { fontWeight: 800, color: 'text.secondary', borderColor: (t) => alpha(t.palette.divider, 0.6) } };
const rowSx = { '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5) } };

// Themed tooltip surface for recharts — matches the soft-card look.
function ChartTooltip({ active, payload, label, formatter }) {
  const theme = useTheme();
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{
      px: 1.5, py: 1, borderRadius: 2.5, bgcolor: 'background.paper',
      border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
      boxShadow: (t) => `0 10px 30px -12px ${alpha(t.palette.common.black, 0.4)}`,
    }}>
      {label != null && <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" sx={{ mb: 0.25 }}>{label}</Typography>}
      {payload.map((p, i) => (
        <Stack key={i} direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: p.color || p.payload?.fill || theme.palette.primary.main, flexShrink: 0 }} />
          <Typography variant="body2" fontWeight={700}>{p.name}: {formatter ? formatter(p.value) : p.value}</Typography>
        </Stack>
      ))}
    </Box>
  );
}

function ChartCard({ title, height = 340, children }) {
  return (
    <Glass sx={{ height, p: 2.25, display: 'flex', flexDirection: 'column' }}>
      <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em', mb: 1 }}>{title}</Typography>
      <Box sx={{ flex: 1, minHeight: 0 }}>{children}</Box>
    </Glass>
  );
}

export default function FleetAnalytics() {
  const navigate = useNavigate();
  const theme = useTheme();
  const [tab, setTab] = useState(0);
  const [kpi, setKpi] = useState(null);
  const [profit, setProfit] = useState(null);
  const [maint, setMaint] = useState([]);
  const [intel, setIntel] = useState(null);
  const [loading, setLoading] = useState(true);

  const gridStroke = alpha(theme.palette.divider, 0.5);
  const axisTick = { fill: theme.palette.text.secondary, fontSize: 12 };

  useEffect(() => {
    Promise.all([
      api.get('/fleet/analytics/dashboard').then((r) => r.data.data).catch(() => null),
      api.get('/fleet/analytics/profitability').then((r) => r.data.data).catch(() => null),
      api.get('/fleet/analytics/maintenance').then((r) => r.data.data).catch(() => []),
      api.get('/fleet/connected/intelligence').then((r) => r.data.data).catch(() => null),
    ]).then(([k, p, m, i]) => { setKpi(k); setProfit(p); setMaint(m || []); setIntel(i); }).finally(() => setLoading(false));
  }, []);

  const statusData = useMemo(() => Object.entries(kpi?.vehiclesByStatus || {}).map(([name, value]) => ({ name: pretty(name), value })), [kpi]);
  const costData = kpi ? [
    { name: 'Fuel', value: Number(kpi.fuel.spend) },
    { name: 'Earnings', value: Number(kpi.driverEarnings) },
    { name: 'Expenses', value: Number(kpi.tripExpenses) },
    { name: 'Fines', value: Number(kpi.fines) },
  ] : [];

  const fuelFlags = intel?.summary?.fuelAnomalies ?? 0;
  const maintenanceDue = intel?.summary?.maintenanceDue ?? maint.filter((item) => item.dueNow).length;
  const calm = fuelFlags === 0 && maintenanceDue === 0;

  if (loading) {
    return (
      <Deck label="Fleet intelligence">
        <Hero kicker="Fleet operations" title="Fleet intelligence" lede="Utilisation, routes, fuel and maintenance in one view." />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      </Deck>
    );
  }

  const tabSx = {
    px: 0.5, minHeight: 44,
    '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 44, borderRadius: '12px' },
    '& .MuiTabs-indicator': { height: 3, borderRadius: 3 },
  };

  return (
    <Deck label="Fleet intelligence">
      <Hero
        kicker="Fleet operations"
        title="Fleet intelligence"
        lede={calm ? 'Utilisation, routes, fuel and maintenance are quiet.' : 'Utilisation, routes, fuel and maintenance in one view.'}
        status={<StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
      />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Stat icon={SpeedRoundedIcon} tone="info" label="Fleet utilisation" value={`${kpi?.utilisationPercent ?? 0}%`} onClick={() => navigate('/fleet/vehicles')} detail={<Hint>{kpi?.vehicles ?? 0} vehicles</Hint>} />
        <Stat icon={AltRouteRoundedIcon} tone="info" label="Routes analysed" value={intel?.summary?.routesAnalysed ?? 0} detail={<Hint>{intel?.lookbackDays || 180}-day window</Hint>} />
        <Stat icon={LocalGasStationRoundedIcon} tone={fuelFlags ? 'warning' : 'info'} label="Fuel anomalies" value={fuelFlags} onClick={() => setTab(2)} detail={<Hint>Evidence-based variance flags</Hint>} />
        <Stat icon={BuildRoundedIcon} tone={maintenanceDue ? 'warning' : 'info'} label="Maintenance due" value={maintenanceDue} onClick={() => setTab(4)} detail={<Hint>Predictive service attention</Hint>} />
      </Box>

      <Glass sx={{ mb: 2, px: 1 }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={tabSx}>
          <Tab label="Overview" /><Tab label="Route performance" /><Tab label={`Fuel anomalies (${fuelFlags})`} /><Tab label="Profitability" /><Tab label={`Maintenance (${maintenanceDue} due)`} /><Tab label="Driver performance" />
        </Tabs>
      </Glass>

      {tab === 0 && <>
        <Grid container spacing={2.5}>
          <Grid item xs={12} md={5}>
            <ChartCard title="Fleet status">
              {statusData.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={92} paddingAngle={3} cornerRadius={6} stroke="none">
                      {statusData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                    </Pie>
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              ) : <Typography sx={{ color: 'text.secondary', fontWeight: 600 }}>No vehicles in this company.</Typography>}
            </ChartCard>
          </Grid>
          <Grid item xs={12} md={7}>
            <ChartCard title="Operating cost breakdown">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={costData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={gridStroke} />
                  <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                  <YAxis tick={{ ...axisTick, fontSize: 11 }} width={70} tickLine={false} axisLine={false} tickFormatter={(v) => n(v, 0)} />
                  <Tooltip cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }} content={<ChartTooltip formatter={(v) => money(v)} />} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={64}>{costData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </Grid>
        </Grid>
        <Glass sx={{ mt: 2, p: 2.4 }}>
          <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Today&apos;s brief</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.25, mt: 1.5 }}>
            {[
              ['Deliveries today', intel?.summary?.deliveriesToday || 0, 'text.primary'],
              ['Overdue trips', intel?.summary?.overdueTrips || 0, (intel?.summary?.overdueTrips || 0) ? 'error.main' : 'success.main'],
              ['Fuel exceptions', intel?.summary?.fuelAnomalies || 0, 'text.primary'],
              ['Drivers scored', intel?.summary?.driversScored || 0, 'text.primary'],
            ].map(([label, val, color]) => (
              <Box key={label} sx={{ p: 1.5, borderRadius: '16px', bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
                <Typography sx={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
                <Typography sx={{ mt: 0.4, fontSize: 24, fontWeight: 700, letterSpacing: '-0.03em', color }}>{val}</Typography>
              </Box>
            ))}
          </Box>
        </Glass>
      </>}

      {tab === 1 && <Glass sx={{ p: 2.4 }}>
        <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">Route performance</Typography>
        <Box sx={{ overflowX: 'auto', mt: 1.5 }}><Table size="small"><TableHead><TableRow sx={headSx}><TableCell>Route</TableCell><TableCell>Trips</TableCell><TableCell>Distance</TableCell><TableCell>Avg km/L</TableCell><TableCell>Fuel variance</TableCell><TableCell>Avg duration</TableCell><TableCell>Delay rate</TableCell></TableRow></TableHead><TableBody>
          {(intel?.routePerformance || []).map((r) => <TableRow key={r.routeId} hover onClick={() => navigate('/fleet/routes')} sx={{ cursor: 'pointer', ...rowSx }}><TableCell><Typography fontWeight={800}>{r.routeName}</Typography><Typography variant="caption" color="text.secondary">{r.origin || '—'} → {r.destination || '—'} · {pretty(r.operation)}</Typography></TableCell><TableCell>{r.trips}</TableCell><TableCell>{n(r.distanceKm, 0)} km</TableCell><TableCell>{r.avgKmPerLitre == null ? '—' : `${n(r.avgKmPerLitre, 2)} km/L`}</TableCell><TableCell><Chip size="small" label={r.fuelVariancePercent == null ? '—' : `${r.fuelVariancePercent > 0 ? '+' : ''}${r.fuelVariancePercent}%`} sx={chipSx(r.fuelVariancePercent != null && r.fuelVariancePercent > 10 ? 'warning' : 'default')} /></TableCell><TableCell>{r.avgDurationHours == null ? '—' : `${n(r.avgDurationHours, 1)} h`}</TableCell><TableCell><Chip size="small" label={`${r.delayRatePercent}%`} sx={chipSx(r.delayRatePercent > 20 ? 'warning' : 'success')} /></TableCell></TableRow>)}
          {!(intel?.routePerformance || []).length && <TableRow><TableCell colSpan={7}>No completed route history yet.</TableCell></TableRow>}
        </TableBody></Table></Box>
      </Glass>}

      {tab === 2 && <Glass sx={{ p: 2.4 }}>
        <Box sx={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow sx={headSx}><TableCell>Trip</TableCell><TableCell>Route</TableCell><TableCell>Distance</TableCell><TableCell>Actual</TableCell><TableCell>Allocated</TableCell><TableCell>Efficiency</TableCell><TableCell>Variance</TableCell><TableCell>Basis</TableCell></TableRow></TableHead><TableBody>
          {(intel?.fuelAnomalies || []).map((r) => <TableRow key={r.tripId} hover sx={{ cursor: 'pointer', ...rowSx }} onClick={() => navigate(`/fleet/trips/${r.tripId}/updates`)}><TableCell><Typography fontWeight={850}>{r.tripNumber}</Typography></TableCell><TableCell>{r.routeName}</TableCell><TableCell>{n(r.distanceKm, 0)} km</TableCell><TableCell>{n(r.actualLitres, 0)} L</TableCell><TableCell>{r.allocatedLitres == null ? '—' : `${n(r.allocatedLitres, 0)} L`}</TableCell><TableCell>{n(r.actualKmPerLitre, 2)} km/L</TableCell><TableCell><Chip size="small" label={`+${n(r.deviationPercent, 1)}%`} sx={chipSx(r.deviationPercent >= 25 ? 'error' : 'warning')} /></TableCell><TableCell>{pretty(r.basis)}</TableCell></TableRow>)}
          {!(intel?.fuelAnomalies || []).length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 2 }}>No material fuel anomalies detected from the available history.</Typography></TableCell></TableRow>}
        </TableBody></Table></Box>
      </Glass>}

      {tab === 3 && <Glass sx={{ p: 2.4 }}>
        {profit?.totals && <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
          {[['Revenue', money(profit.totals.revenue, profit.totals.currency), 'primary'], ['Cost', money(profit.totals.cost, profit.totals.currency), 'default'], ['Margin', money(profit.totals.margin, profit.totals.currency), profit.totals.margin >= 0 ? 'success' : 'error']].map(([k, v, c]) => (
            <Box key={k} sx={{ px: 2, py: 1.25, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{k}</Typography>
              <Typography variant="subtitle1" fontWeight={900} color={c === 'default' ? 'text.primary' : `${c}.main`}>{v}</Typography>
            </Box>
          ))}
        </Stack>}
        <Box sx={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow sx={headSx}><TableCell>Trip</TableCell><TableCell>Distance</TableCell><TableCell>Revenue</TableCell><TableCell>Cost</TableCell><TableCell>Margin</TableCell><TableCell>Cost/km</TableCell></TableRow></TableHead><TableBody>
          {(profit?.trips || []).map((t) => <TableRow key={t.tripId} hover onClick={() => navigate('/fleet/trips')} sx={{ cursor: 'pointer', ...rowSx }}><TableCell>{t.number}</TableCell><TableCell>{t.distanceKm} km</TableCell><TableCell>{money(t.revenue, t.currency)}</TableCell><TableCell>{money(t.costs.total, t.currency)}</TableCell><TableCell><Chip size="small" label={`${money(t.margin, t.currency)} (${t.marginPercent}%)`} sx={chipSx(t.profitable ? 'success' : 'error')} /></TableCell><TableCell>{money(t.costPerKm, t.currency)}</TableCell></TableRow>)}
          {!(profit?.trips || []).length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No completed trips with billing yet. Set trip revenue to see profitability.</Typography></TableCell></TableRow>}
        </TableBody></Table></Box>
      </Glass>}

      {tab === 4 && <Glass sx={{ overflow: 'hidden' }}><Box sx={{ overflowX: 'auto' }}><Table size="small">
        <TableHead><TableRow sx={headSx}><TableCell>Vehicle</TableCell><TableCell>Risk</TableCell><TableCell>Score</TableCell><TableCell>Km to service</TableCell><TableCell>Days to service</TableCell><TableCell>Open issues</TableCell></TableRow></TableHead>
        <TableBody>{(intel?.maintenanceForecast?.length ? intel.maintenanceForecast : maint).map((m) => <TableRow key={m.vehicleId} hover onClick={() => navigate(`/fleet/vehicles/${m.vehicleId}/360`)} sx={{ cursor: 'pointer', ...rowSx, ...(m.dueNow ? { bgcolor: (t) => alpha(t.palette.warning.main, 0.06) } : {}) }}><TableCell>{m.registrationNumber}</TableCell><TableCell><Chip size="small" label={m.level} sx={chipSx(riskColor(m.level))} /></TableCell><TableCell sx={{ width: 150 }}><Stack direction="row" spacing={1} alignItems="center"><LinearProgress variant="determinate" value={m.score} color={riskColor(m.level) === 'default' ? 'primary' : riskColor(m.level)} sx={{ height: 8, borderRadius: 4, flex: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }} /><Typography variant="caption" fontWeight={700}>{m.score}</Typography></Stack></TableCell><TableCell>{m.kmRemaining == null ? '—' : n(m.kmRemaining, 0)}</TableCell><TableCell>{m.daysRemaining == null ? '—' : m.daysRemaining}</TableCell><TableCell>{m.openIssues}{m.hasCritical && <Chip size="small" label="critical" sx={{ ...chipSx('error'), ml: 0.5 }} />}</TableCell></TableRow>)}
          {!(intel?.maintenanceForecast?.length || maint.length) && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>Add service schedules and Workshop issues to power predictive maintenance.</Typography></TableCell></TableRow>}
        </TableBody></Table></Box></Glass>}

      {tab === 5 && <Glass sx={{ p: 2.4 }}>
        <Box sx={{ overflowX: 'auto' }}><Table size="small"><TableHead><TableRow sx={headSx}><TableCell>Driver</TableCell><TableCell>Score</TableCell><TableCell>Coverage</TableCell><TableCell>Safety /40</TableCell><TableCell>Fuel /20</TableCell><TableCell>Trips /20</TableCell><TableCell>Compliance /10</TableCell><TableCell>Docs /10</TableCell><TableCell>Evidence</TableCell></TableRow></TableHead><TableBody>
          {(intel?.driverScores || []).map((d) => <TableRow key={d.driverId} hover onClick={() => navigate(`/fleet/drivers/${d.driverId}/360`)} sx={{ cursor: 'pointer', ...rowSx }}><TableCell><Typography fontWeight={850}>{d.name}</Typography></TableCell><TableCell><Chip size="small" label={`${d.score}/100`} sx={chipSx(scoreColor(d.score))} /></TableCell><TableCell>{d.dataCoveragePercent}%</TableCell><TableCell>{d.components.safety}</TableCell><TableCell>{d.components.fuel}</TableCell><TableCell>{d.components.tripCompletion}</TableCell><TableCell>{d.components.compliance}</TableCell><TableCell>{d.components.documentation}</TableCell><TableCell><Typography variant="caption">{d.evidence.completedTrips}/{d.evidence.terminalTrips} completed · {d.evidence.safetySamples} safety reviews · {d.evidence.totalViolations} violations</Typography></TableCell></TableRow>)}
          {!(intel?.driverScores || []).length && <TableRow><TableCell colSpan={9}>No driver data available.</TableCell></TableRow>}
        </TableBody></Table></Box>
      </Glass>}
    </Deck>
  );
}

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}