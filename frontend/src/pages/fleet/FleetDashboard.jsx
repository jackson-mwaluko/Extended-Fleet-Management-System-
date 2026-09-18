import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Grid, Card, CardContent, Typography, Skeleton, Stack, Chip, LinearProgress } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import DashboardIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScannerOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { StatCard } from '../../components/common/ui.jsx';
import { pageSx, PageHero, softCard } from './_ui.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';

const COLORS = ['#6366f1', '#34d399', '#fbbf24', '#fb7185', '#a78bfa', '#22d3ee'];

export default function FleetDashboard() {
  const navigate = useNavigate();
  const { data, loading } = useApiData('/fleet/dashboard');
  const [tcCapacity, setTcCapacity] = useState([]);

  useEffect(() => {
    api.get('/fleet/coordinators/capacity', { _silent: true })
      .then((capacity) => setTcCapacity(capacity.data?.data || []))
      .catch(() => setTcCapacity([]));
  }, []);

  const go = (path) => () => navigate(path);

  if (loading) {
    return (
      <Box sx={pageSx}>
        <PageHero title="Fleet Dashboard" icon={DashboardIcon} />
        <Grid container spacing={2}>{[0, 1, 2, 3].map((i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={116} sx={{ borderRadius: 4 }} /></Grid>)}</Grid>
      </Box>
    );
  }

  const v = data?.vehicles || {};
  const t = data?.trips || {};
  const d = data?.drivers || {};
  const a = data?.alerts || {};
  const fleetMix = [
    { name: 'Available', value: v.available || 0 },
    { name: 'In transit', value: v.inTransit || 0 },
    { name: 'Maintenance', value: v.underMaintenance || 0 },
    { name: 'Retired', value: v.retired || 0 },
  ].filter((x) => x.value > 0);

  const totalFleet = Math.max(0, Number(v.total || 0));
  const utilizationPct = totalFleet ? Math.round((Number(v.inTransit || 0) / totalFleet) * 100) : 0;
  const availabilityPct = totalFleet ? Math.round((Number(v.available || 0) / totalFleet) * 100) : 0;
  const delayedPct = Number(t.active || 0) ? Math.round((Number(t.delayed || 0) / Math.max(1, Number(t.active || 0))) * 100) : 0;
  const assignedPermanent = tcCapacity.reduce((sum, row) => sum + Number(row.assigned || 0), 0);
  const unallocatedTrucks = Math.max(0, totalFleet - assignedPermanent);
  const tcPressureCount = tcCapacity.filter((row) => Number(row.remaining || 0) <= 0 || Number(row.utilizationPct ?? ((row.assigned || 0) / Math.max(1, row.max || 1) * 100)) >= 80).length;

  const quickLinks = (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      <Button size="small" startIcon={<DashboardIcon fontSize="small" />} endIcon={<ArrowForwardIcon fontSize="small" />} onPointerEnter={() => prefetchRoute('/fleet/control-centre')} onClick={() => navigate('/fleet/control-centre')}>Control centre</Button>
      <Button size="small" startIcon={<QrCodeScannerIcon fontSize="small" />} endIcon={<ArrowForwardIcon fontSize="small" />} onPointerEnter={() => prefetchRoute('/fleet/qr-scanner')} onClick={() => navigate('/fleet/qr-scanner')}>Scan QR</Button>
      <Button size="small" startIcon={<AssessmentIcon fontSize="small" />} endIcon={<ArrowForwardIcon fontSize="small" />} onPointerEnter={() => prefetchRoute('/fleet/reports')} onClick={() => navigate('/fleet/reports')}>Reports</Button>
    </Stack>
  );

  return (
    <Box sx={pageSx}>
      <PageHero title="Fleet Dashboard" icon={DashboardIcon} action={quickLinks} />

      <Grid container spacing={2}>
        <Grid item xs={6} md={3}><StatCard icon={LocalShippingIcon} color="primary" label="Total trucks" value={v.total ?? 0} hint={`${v.available ?? 0} available`} to="/fleet/vehicles" onClick={go('/fleet/vehicles')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={RouteIcon} color="info" label="Active trips" value={t.active ?? 0} hint={`${t.offered ?? 0} offered`} to="/fleet/trips" onClick={go('/fleet/trips')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={PersonIcon} color="secondary" label="Drivers on trip" value={d.onTrip ?? 0} hint={`${d.available ?? 0} available`} to="/fleet/drivers" onClick={go('/fleet/drivers')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={TaskAltIcon} color="success" label="Completed trips" value={t.completed ?? 0} hint={`${t.delayed ?? 0} delayed`} to="/fleet/trips" onClick={go('/fleet/trips')} /></Grid>
      </Grid>

      <Card sx={{ ...softCard, mt: 2.5 }}>
        <CardContent sx={{ p: 2.75 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1} sx={{ mb: 2 }}>
            <Typography variant="subtitle1" fontWeight={900}>Fleet health pulse</Typography>
            <Chip
              size="small"
              sx={{
                borderRadius: 2, fontWeight: 700,
                bgcolor: (th) => alpha(th.palette[tcPressureCount ? 'warning' : 'success'].main, 0.14),
                color: tcPressureCount ? 'warning.main' : 'success.main',
              }}
              label={`${tcPressureCount} TC${tcPressureCount === 1 ? '' : 's'} near/full capacity`}
            />
          </Stack>
          <Grid container spacing={1.75}>
            <Grid item xs={12} sm={6} lg={3}><HealthMeter label="Fleet utilization" value={utilizationPct} detail={`${v.inTransit || 0} in transit`} tone={utilizationPct >= 85 ? 'warning' : 'primary'} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><HealthMeter label="Ready / available" value={availabilityPct} detail={`${v.available || 0} ready`} tone={availabilityPct < 20 && totalFleet ? 'warning' : 'success'} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><HealthMeter label="Trip delay rate" value={delayedPct} detail={`${t.delayed || 0} delayed`} tone={delayedPct >= 20 ? 'error' : delayedPct ? 'warning' : 'success'} /></Grid>
            <Grid item xs={12} sm={6} lg={3}>
              <SoftTile>
                <Typography variant="caption" color="text.secondary">Trucks without permanent TC</Typography>
                <Stack direction="row" alignItems="baseline" spacing={0.6} sx={{ mt: 0.5 }}>
                  <Typography variant="h4" fontWeight={950} letterSpacing="-0.03em">{unallocatedTrucks}</Typography>
                  <Typography variant="caption" color="text.secondary">of {totalFleet}</Typography>
                </Stack>
                <Typography variant="caption" color={unallocatedTrucks ? 'warning.main' : 'success.main'}>
                  {unallocatedTrucks ? 'Allocate before dispatch pressure' : 'All trucks assigned'}
                </Typography>
              </SoftTile>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <Grid container spacing={2.5} sx={{ mt: 0.25 }}>
        <Grid item xs={12} md={5}>
          <Card
            onClick={() => navigate('/fleet/vehicles')}
            sx={{
              ...softCard, height: 360, cursor: 'pointer', transition: '.22s ease',
              '&:hover': { transform: 'translateY(-4px)', boxShadow: (th) => `0 22px 40px -20px ${alpha(th.palette.primary.main, 0.5)}` },
            }}
          >
            <CardContent sx={{ height: '100%', p: 2.75 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle1" fontWeight={900}>Fleet availability</Typography>
                <Chip size="small" icon={<LocalShippingIcon />} label={`${v.total || 0} trucks`} sx={{ borderRadius: 2, fontWeight: 700 }} />
              </Stack>
              {fleetMix.length ? (
                <Grid container alignItems="center" sx={{ height: 280 }}>
                  <Grid item xs={7}>
                    <Box sx={{ height: 250 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={fleetMix} dataKey="value" nameKey="name" innerRadius={56} outerRadius={88} paddingAngle={4} cornerRadius={8} stroke="none">
                            {fleetMix.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                          </Pie>
                          <Tooltip contentStyle={{ borderRadius: 14, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' }} />
                        </PieChart>
                      </ResponsiveContainer>
                    </Box>
                  </Grid>
                  <Grid item xs={5}>
                    <Stack spacing={0.75}>
                      {fleetMix.map((x, i) => (
                        <Stack key={x.name} direction="row" alignItems="center" justifyContent="space-between" spacing={0.7} sx={{ p: 0.9, borderRadius: 2.5, bgcolor: (th) => alpha(COLORS[i % COLORS.length], 0.1) }}>
                          <Stack direction="row" alignItems="center" spacing={0.7} sx={{ minWidth: 0 }}>
                            <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: COLORS[i % COLORS.length], flexShrink: 0 }} />
                            <Typography variant="caption" noWrap>{x.name}</Typography>
                          </Stack>
                          <Typography variant="caption" fontWeight={900}>{x.value}</Typography>
                        </Stack>
                      ))}
                    </Stack>
                  </Grid>
                </Grid>
              ) : <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>No trucks yet.</Typography>}
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={7}>
          <Card sx={{ ...softCard, height: 360 }}>
            <CardContent sx={{ p: 2.75 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle1" fontWeight={900}>Attention needed</Typography>
                <Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: (th) => alpha(th.palette.text.primary, 0.06) }}>
                  <BuildIcon color="action" />
                </Box>
              </Stack>
              <Stack spacing={1.25} sx={{ mt: 2.25 }}>
                <AlertRow label="Safety inspections blocked" value={a.safetyBlocked} color="error" onClick={() => navigate('/compliance')} />
                <AlertRow label="New emergency reports" value={a.emergenciesNew} color="warning" onClick={() => navigate('/fleet/emergencies')} />
                <AlertRow label="Licences expiring ≤30 days" value={a.expiringDocs} color="warning" onClick={() => navigate('/compliance')} />
                <AlertRow label="Trips delayed" value={t.delayed} color="warning" onClick={() => navigate('/fleet/trips')} />
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Card sx={{ ...softCard, mt: 2.5 }}>
        <CardContent sx={{ p: 2.75 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1.5}>
            <Typography variant="subtitle1" fontWeight={900}>TC workload pressure</Typography>
            <Button size="small" variant="contained" disableElevation onClick={() => navigate('/fleet/handovers')} endIcon={<ArrowForwardIcon />} sx={{ borderRadius: 2.5, fontWeight: 700, px: 2 }}>Balance assignments</Button>
          </Stack>
          {tcCapacity.length ? (
            <Grid container spacing={1.75} sx={{ mt: 0.5 }}>
              {[...tcCapacity].sort((a, b) => (b.utilizationPct || 0) - (a.utilizationPct || 0)).slice(0, 6).map((row) => {
                const pct = Math.min(100, Number(row.utilizationPct ?? ((row.assigned || 0) / Math.max(1, row.max || 1) * 100)));
                const pressure = row.remaining <= 0 ? 'error' : pct >= 80 ? 'warning' : 'success';
                return (
                  <Grid item xs={12} sm={6} lg={4} key={row.id}>
                    <SoftTile hover>
                      <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="center">
                        <Box sx={{ minWidth: 0 }}>
                          <Typography fontWeight={900} noWrap>{row.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{row.truckLimitSource || 'GLOBAL'}</Typography>
                        </Box>
                        <Chip size="small" sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (th) => alpha(th.palette[pressure].main, 0.15), color: `${pressure}.main` }} label={`${row.remaining ?? 0} left`} />
                      </Stack>
                      <Stack direction="row" justifyContent="space-between" sx={{ mt: 1.5, mb: 0.6 }}>
                        <Typography variant="caption" color="text.secondary">Assigned</Typography>
                        <Typography variant="caption" fontWeight={900}>{row.assigned || 0} / {row.max || 0}</Typography>
                      </Stack>
                      <LinearProgress variant="determinate" value={pct} color={pressure} sx={{ height: 9, borderRadius: 6, bgcolor: (th) => alpha(th.palette[pressure].main, 0.12) }} />
                    </SoftTile>
                  </Grid>
                );
              })}
            </Grid>
          ) : <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No TC capacity data yet.</Typography>}
        </CardContent>
      </Card>
    </Box>
  );
}

function SoftTile({ children, hover = false }) {
  return (
    <Box sx={{
      p: 1.9, borderRadius: 3.5, height: '100%',
      border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
      bgcolor: (t) => alpha(t.palette.text.primary, 0.015),
      transition: '.2s ease',
      ...(hover && { '&:hover': { transform: 'translateY(-2px)', boxShadow: (t) => `0 14px 28px -18px ${alpha(t.palette.common.black, 0.3)}` } }),
    }}
    >
      {children}
    </Box>
  );
}

function HealthMeter({ label, value, detail, tone = 'primary' }) {
  const pct = Math.max(0, Math.min(100, Number(value || 0)));
  return (
    <SoftTile>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="caption" fontWeight={900} color={`${tone}.main`}>{pct}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={pct} color={tone} sx={{ height: 9, borderRadius: 6, my: 1.1, bgcolor: (th) => alpha(th.palette[tone].main, 0.12) }} />
      <Typography variant="caption" color="text.secondary">{detail}</Typography>
    </SoftTile>
  );
}

function AlertRow({ label, value, color, onClick }) {
  const n = Number(value || 0);
  const active = n > 0;
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      onClick={onClick}
      sx={{
        p: 1.6, borderRadius: 3, border: '1px solid',
        borderColor: (t) => active ? alpha(t.palette[color].main, 0.3) : alpha(t.palette.divider, 0.7),
        bgcolor: (t) => active ? alpha(t.palette[color].main, 0.06) : alpha(t.palette.text.primary, 0.015),
        cursor: 'pointer', transition: '.2s ease',
        '&:hover': { transform: 'translateX(5px)', boxShadow: (t) => `0 12px 24px -16px ${alpha(t.palette[color].main, 0.6)}`, borderColor: `${color}.main` },
      }}
    >
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: active ? `${color}.main` : 'text.disabled', flexShrink: 0 }} />
        <Typography variant="body2" fontWeight={700}>{label}</Typography>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center">
        <Chip size="small" label={n} sx={{ borderRadius: 2, fontWeight: 800, minWidth: 34, bgcolor: (t) => active ? alpha(t.palette[color].main, 0.15) : alpha(t.palette.text.primary, 0.06), color: active ? `${color}.main` : 'text.secondary' }} />
        <ArrowForwardIcon fontSize="small" color="action" />
      </Stack>
    </Stack>
  );
}
