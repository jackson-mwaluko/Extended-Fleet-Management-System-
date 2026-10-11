import { useEffect, useState } from 'react';
import { Box, Button, Grid, Skeleton, Stack, Typography, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, AreaChart, Area, CartesianGrid, XAxis, YAxis, BarChart, Bar } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { tooltipStyle } from '../fleet/_ui.jsx';
import { Deck, Glass, Hero, SignalButton, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const PIE = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6'];
const compact = (n) => { const v = Number(n || 0); if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`; if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`; return v.toLocaleString(); };

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

export default function WorkshopDashboard() {
  const theme = useTheme();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = () => {
    setLoading(true);
    setError(false);
    api.get('/workshop/analytics', { _silent: true })
      .then((r) => setD(r.data.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const k = d?.kpis || {};
  const a = d?.alerts || {};
  const m = d?.maintenance || {};
  const status = (d?.byStatus || []).map((x) => ({ name: pretty(x.status), value: x.count }));
  const pressure = Number(a.safetyCriticalOpen || 0) + Number(a.grounded || 0) + Number(m.overdue || 0);
  const calm = Boolean(d) && pressure === 0;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');

  return (
    <Deck label="Workshop">
      <Hero
        kicker="Workshop"
        title="Workshop"
        lede={calm ? 'Jobs, parts and planned maintenance are quiet.' : 'Open jobs, safety holds and what maintenance is due.'}
        status={d && <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh workshop dashboard"
        links={[{ label: 'Open queue', onClick: () => nav('/workshop/issues') }]}
      />

      {error || (!loading && !d) ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the workshop dashboard.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : !d ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={PendingActionsIcon} tone="info" label="Open jobs" value={k.openJobs || 0} onClick={() => nav('/workshop/issues')} detail={<Hint>{k.totalJobs || 0} total</Hint>} />
            <Stat icon={WarningIcon} tone={live(a.safetyCriticalOpen, 'error')} label="Safety critical" value={a.safetyCriticalOpen || 0} onClick={() => nav('/workshop/issues')} detail={<Hint>{a.grounded || 0} grounded</Hint>} />
            <Stat icon={InventoryIcon} tone={live(a.waitingParts, 'warning')} label="Waiting for parts" value={a.waitingParts || 0} onClick={() => nav('/workshop/issues')} detail={<Hint>Parts hold</Hint>} />
            <Stat icon={TaskAltIcon} tone="info" label="Awaiting release" value={a.awaitingRelease || 0} onClick={() => nav('/workshop/issues')} detail={<Hint>Ready to sign off</Hint>} />
            <Stat icon={TimerIcon} tone="info" label="Mean repair time" value={k.mttrHours == null ? 'n/a' : `${Math.round(k.mttrHours)} h`} onClick={() => nav('/workshop/analytics')} detail={<Hint>Completed jobs</Hint>} />
            <Stat icon={PaidIcon} tone="info" label="Cost this month" currency="TZS" value={compact(k.costThisMonth)} onClick={() => nav('/workshop/analytics')} detail={<Hint>All-time TZS {compact(k.totalCost)}</Hint>} />
            <Stat icon={BuildIcon} tone={m.overdue ? 'error' : (m.due || m.dueSoon) ? 'warning' : 'info'} label="Maintenance due" value={(m.due || 0) + (m.overdue || 0)} onClick={() => nav('/workshop/maintenance-plans')} detail={<Hint>{m.overdue || 0} overdue · {m.dueSoon || 0} due soon</Hint>} />
            <Stat icon={TaskAltIcon} tone="info" label="Released jobs" value={k.releasedJobs || 0} onClick={() => nav('/workshop/analytics')} detail={<Hint>Back in service</Hint>} />
          </Box>

          <Grid container spacing={2}>
            <Grid item xs={12} lg={4}>
              <Glass sx={{ height: 390, p: 2.4, display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Job status mix</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Where open and recent jobs sit in the workflow.</Typography>
                {status.length ? (
                  <Grid container alignItems="center" sx={{ flex: 1 }}>
                    <Grid item xs={7}>
                      <Box sx={{ height: 250 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={status} dataKey="value" nameKey="name" innerRadius={56} outerRadius={88} paddingAngle={4} cornerRadius={8} stroke="none">
                              {status.map((_, i) => <Cell key={status[i].name} fill={PIE[i % PIE.length]} />)}
                            </Pie>
                            <Tooltip contentStyle={tooltipStyle} />
                          </PieChart>
                        </ResponsiveContainer>
                      </Box>
                    </Grid>
                    <Grid item xs={5}>
                      <Stack spacing={0.7}>
                        {status.slice(0, 7).map((item, i) => (
                          <Stack key={item.name} direction="row" justifyContent="space-between" alignItems="center" spacing={0.7} sx={{ p: 0.8, borderRadius: '12px', bgcolor: alpha(PIE[i % PIE.length], 0.1) }}>
                            <Stack direction="row" spacing={0.65} alignItems="center" sx={{ minWidth: 0 }}>
                              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: PIE[i % PIE.length], flexShrink: 0 }} />
                              <Typography sx={{ fontSize: 12 }} noWrap>{item.name}</Typography>
                            </Stack>
                            <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{item.value}</Typography>
                          </Stack>
                        ))}
                      </Stack>
                    </Grid>
                  </Grid>
                ) : <Typography sx={{ mt: 3, color: 'text.secondary', fontWeight: 600 }}>No jobs yet.</Typography>}
              </Glass>
            </Grid>
            <Grid item xs={12} lg={8}>
              <Glass sx={{ height: 390, p: 2.4, display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Six-month trend</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Jobs and cost movement.</Typography>
                <Box sx={{ flex: 1, minHeight: 0, mt: 1 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={d.monthTrend || []} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="wsJobs" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={theme.palette.primary.main} stopOpacity={0.28} />
                          <stop offset="100%" stopColor={theme.palette.primary.main} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={alpha(theme.palette.divider, 0.7)} vertical={false} />
                      <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                      <YAxis yAxisId="left" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                      <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => compact(v)} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                      <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => (n === 'cost' ? `TZS ${Number(v).toLocaleString()}` : v)} />
                      <Area yAxisId="left" type="monotone" dataKey="jobs" stroke={theme.palette.primary.main} fill="url(#wsJobs)" strokeWidth={2.5} dot={{ r: 2.5, strokeWidth: 0, fill: theme.palette.primary.main }} activeDot={{ r: 5 }} />
                      <Area yAxisId="right" type="monotone" dataKey="cost" stroke={theme.palette.warning.main} fillOpacity={0} strokeWidth={2.5} strokeDasharray="5 4" dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </Box>
              </Glass>
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Glass sx={{ p: 2.4 }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Operational impact</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Open jobs by how hard they hit operations.</Typography>
                <Box sx={{ height: 240, mt: 1 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(d.operationalImpact || []).map((x) => ({ name: pretty(x.impact), count: x.count }))} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={alpha(theme.palette.divider, 0.7)} vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: theme.palette.text.secondary }} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }} />
                      <Bar dataKey="count" fill={theme.palette.primary.main} radius={[8, 8, 0, 0]} maxBarSize={48} />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              </Glass>
            </Grid>
            <Grid item xs={12} md={6}>
              <Glass sx={{ p: 2.4, height: '100%' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Maintenance readiness</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>How planned maintenance is tracking.</Typography>
                <SignalButton label="Overdue" value={m.overdue || 0} severity={m.overdue ? 'critical' : 'healthy'} onClick={() => nav('/workshop/maintenance-plans')} />
                <SignalButton label="Due now" value={m.due || 0} severity={m.due ? 'warning' : 'healthy'} onClick={() => nav('/workshop/maintenance-plans')} />
                <SignalButton label="Due soon" value={m.dueSoon || 0} severity={m.dueSoon ? 'warning' : 'healthy'} onClick={() => nav('/workshop/maintenance-plans')} />
                <SignalButton label="Active plans" value={m.totalPlans || 0} severity="info" onClick={() => nav('/workshop/maintenance-plans')} />
              </Glass>
            </Grid>
          </Grid>
        </Stack>
      )}
    </Deck>
  );
}
