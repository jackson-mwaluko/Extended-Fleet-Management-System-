import { useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Grid, Stack, Typography, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, AreaChart, Area, CartesianGrid, XAxis, YAxis, BarChart, Bar } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { softCard, tooltipStyle } from '../fleet/_ui.jsx';
import { StatTilesSkeleton, useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { WorkshopShell } from './_ui.jsx';

const PIE = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6'];
const compact = (n) => { const v = Number(n || 0); if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`; if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`; return v.toLocaleString(); };

function Tile({ label, value, sub, icon: Icon, tone = 'primary', to, delay = 0 }) {
  const nav = useNavigate();
  return (
    <Card onClick={() => to && nav(to)} sx={{
      ...softCard, height: '100%', cursor: to ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'fleetopsFadeUp .14s ease both', animationDelay: `${Math.min(delay, 80)}ms`, transition: '.18s ease',
      ...(to && { '&:hover': { transform: 'translateY(-5px)', boxShadow: (t) => `0 24px 45px -22px ${alpha(t.palette[tone].main, 0.6)}`, borderColor: (t) => alpha(t.palette[tone].main, 0.4) } }),
    }}>
      <Box sx={{ position: 'absolute', top: -30, right: -30, width: 92, height: 92, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[tone].main, 0.1) }} />
      <CardContent sx={{ position: 'relative' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
            <Typography variant="h5" fontWeight={950} letterSpacing="-0.03em" sx={{ mt: 0.25, lineHeight: 1.05 }}>{value}</Typography>
            {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
          </Box>
          <Box sx={{ width: 42, height: 42, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.14), flexShrink: 0 }}>
            <Icon fontSize="small" />
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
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
      .then(r => setD(r.data.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const showSkeleton = useDelayedLoading(loading && !d);

  const k = d?.kpis || {}, a = d?.alerts || {}, m = d?.maintenance || {};
  const status = (d?.byStatus || []).map(x => ({ name: pretty(x.status), value: x.count }));

  return (
    <WorkshopShell
      icon={BuildIcon}
      title="Workshop Dashboard"
      subtitle="Maintenance health and job flow."
      action={<Button onClick={() => nav('/workshop/issues')} endIcon={<ArrowForwardIcon />}>Open Workshop Queue</Button>}
    >
      {error || (!loading && !d) ? (
        <Box sx={{ py: 8, textAlign: 'center' }}>
          <Typography fontWeight={800} sx={{ mb: 1 }}>Could not load the Workshop dashboard.</Typography>
          <Button variant="contained" onClick={load}>Try again</Button>
        </Box>
      ) : !d ? (
        showSkeleton ? <StatTilesSkeleton count={8} height={124} /> : null
      ) : (
      <>
      {/* KPI tiles */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><Tile label="Open Jobs" value={k.openJobs || 0} sub={`${k.totalJobs || 0} total`} icon={PendingActionsIcon} tone="warning" to="/workshop/issues" /></Grid>
        <Grid item xs={6} md={3}><Tile label="Safety Critical" value={a.safetyCriticalOpen || 0} sub={`${a.grounded || 0} grounded`} icon={WarningIcon} tone={a.safetyCriticalOpen ? 'error' : 'success'} to="/workshop/issues" delay={35} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Waiting for Parts" value={a.waitingParts || 0} icon={InventoryIcon} tone="warning" to="/workshop/issues" delay={70} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Awaiting Release" value={a.awaitingRelease || 0} icon={TaskAltIcon} tone="info" to="/workshop/issues" delay={105} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Mean Repair Time" value={k.mttrHours == null ? 'n/a' : `${Math.round(k.mttrHours)} h`} icon={TimerIcon} tone="info" to="/workshop/analytics" delay={140} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Cost This Month" value={`TZS ${compact(k.costThisMonth)}`} sub={`All-time TZS ${compact(k.totalCost)}`} icon={PaidIcon} tone="primary" to="/workshop/analytics" delay={175} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Maintenance Due" value={(m.due || 0) + (m.overdue || 0)} sub={`${m.overdue || 0} overdue · ${m.dueSoon || 0} due soon`} icon={BuildIcon} tone={m.overdue ? 'error' : 'warning'} to="/workshop/maintenance-plans" delay={210} /></Grid>
        <Grid item xs={6} md={3}><Tile label="Released Jobs" value={k.releasedJobs || 0} icon={TaskAltIcon} tone="success" to="/workshop/analytics" delay={245} /></Grid>
      </Grid>

      {/* Status mix + trend */}
      <Grid container spacing={2.5} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={4}>
          <Card sx={{ ...softCard, height: 390 }}><CardContent sx={{ height: '100%', p: 2.75 }}>
            <Typography variant="subtitle1" fontWeight={900}>Job status mix</Typography>
            <Typography variant="caption" color="text.secondary">Current workshop workflow distribution.</Typography>
            <Grid container alignItems="center" sx={{ height: 305 }}>
              <Grid item xs={7}><Box sx={{ height: 255 }}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={status} dataKey="value" nameKey="name" innerRadius={56} outerRadius={88} paddingAngle={4} cornerRadius={8} stroke="none">{status.map((_, i) => <Cell key={i} fill={PIE[i % PIE.length]} />)}</Pie><Tooltip contentStyle={tooltipStyle} /></PieChart></ResponsiveContainer></Box></Grid>
              <Grid item xs={5}><Stack spacing={0.7}>{status.slice(0, 7).map((x, i) => (
                <Stack key={x.name} direction="row" justifyContent="space-between" alignItems="center" spacing={0.7} sx={{ p: 0.8, borderRadius: 2.5, bgcolor: (th) => alpha(PIE[i % PIE.length], 0.1) }}>
                  <Stack direction="row" spacing={0.65} alignItems="center" sx={{ minWidth: 0 }}><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: PIE[i % PIE.length], flexShrink: 0 }} /><Typography variant="caption" noWrap>{x.name}</Typography></Stack>
                  <Typography variant="caption" fontWeight={900}>{x.value}</Typography>
                </Stack>
              ))}</Stack></Grid>
            </Grid>
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} lg={8}>
          <Card sx={{ ...softCard, height: 390 }}><CardContent sx={{ height: '100%', p: 2.75 }}>
            <Typography variant="subtitle1" fontWeight={900}>6-month workshop trend</Typography>
            <Typography variant="caption" color="text.secondary">Jobs and cost movement.</Typography>
            <ResponsiveContainer width="100%" height={305}>
              <AreaChart data={d.monthTrend || []} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="wsJobs" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={theme.palette.primary.main} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={theme.palette.primary.main} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="4 4" stroke={alpha(theme.palette.divider, 0.6)} vertical={false} />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                <YAxis yAxisId="left" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                <YAxis yAxisId="right" orientation="right" tickFormatter={v => compact(v)} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => n === 'cost' ? `TZS ${Number(v).toLocaleString()}` : v} />
                <Area yAxisId="left" type="monotone" dataKey="jobs" stroke={theme.palette.primary.main} fill="url(#wsJobs)" strokeWidth={2.75} dot={{ r: 2.5, strokeWidth: 0, fill: theme.palette.primary.main }} activeDot={{ r: 5 }} />
                <Area yAxisId="right" type="monotone" dataKey="cost" stroke={theme.palette.warning.main} fillOpacity={0} strokeWidth={2.75} strokeDasharray="5 4" dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent></Card>
        </Grid>
      </Grid>

      {/* Impact + readiness */}
      <Grid container spacing={2.5}>
        <Grid item xs={12} md={6}>
          <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
            <Typography variant="subtitle1" fontWeight={900}>Operational impact</Typography>
            <Typography variant="caption" color="text.secondary">Open jobs by severity of impact on operations.</Typography>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={(d.operationalImpact || []).map(x => ({ name: pretty(x.impact), count: x.count }))} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={alpha(theme.palette.divider, 0.6)} vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: theme.palette.text.secondary }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: alpha(theme.palette.error.main, 0.08) }} />
                <Bar dataKey="count" fill={alpha(theme.palette.error.main, 0.85)} radius={[8, 8, 0, 0]} maxBarSize={54} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
            <Typography variant="subtitle1" fontWeight={900}>Maintenance readiness</Typography>
            <Typography variant="caption" color="text.secondary">How planned maintenance is tracking right now.</Typography>
            <Stack spacing={1.1} sx={{ mt: 2 }}>
              {[['Overdue', m.overdue, 'error'], ['Due now', m.due, 'warning'], ['Due soon', m.dueSoon, 'info'], ['Active plans', m.totalPlans, 'success']].map(([l, val, c]) => {
                const active = Number(val || 0) > 0;
                return (
                  <Stack key={l} direction="row" justifyContent="space-between" alignItems="center" sx={{
                    p: 1.5, borderRadius: 3, border: '1px solid',
                    borderColor: (t) => active ? alpha(t.palette[c].main, 0.3) : alpha(t.palette.divider, 0.7),
                    bgcolor: (t) => active ? alpha(t.palette[c].main, 0.06) : alpha(t.palette.text.primary, 0.015),
                  }}>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: active ? `${c}.main` : 'text.disabled' }} />
                      <Typography fontWeight={700}>{l}</Typography>
                    </Stack>
                    <Chip size="small" label={val || 0} sx={{ borderRadius: 2, fontWeight: 800, minWidth: 34, bgcolor: (t) => alpha(t.palette[c].main, 0.15), color: `${c}.main` }} />
                  </Stack>
                );
              })}
            </Stack>
          </CardContent></Card>
        </Grid>
      </Grid>
      </>
      )}
    </WorkshopShell>
  );
}
