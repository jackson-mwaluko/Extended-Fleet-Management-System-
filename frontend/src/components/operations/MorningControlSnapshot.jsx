import {
  Alert, Box, Button, Card, CardContent, Chip, Grid, Skeleton, Stack, Typography, alpha, useTheme,
} from '@mui/material';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ReTooltip } from 'recharts';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import { useNavigate } from 'react-router-dom';
import { useApiData } from '../../api/useApiData.js';
import { useDelayedLoading } from '../common/pageLoad.jsx';
import { MORNING_BRIEF_PARAMS } from '../../utils/prefetchRoute.js';
import { MiniStatTile } from '../common/ui.jsx';

const HEADLINE_STATS = [
  { key: 'fleet', label: 'Fleet', icon: LocalShippingIcon, tone: 'neutral' },
  { key: 'onTrip', label: 'On Trip', icon: AltRouteIcon, tone: 'neutral' },
  { key: 'ready', label: 'Ready', icon: CheckCircleIcon, tone: 'success' },
  { key: 'workshopHold', label: 'Workshop Hold', icon: BuildIcon, tone: 'hold' },
  { key: 'complianceHold', label: 'Compliance Hold', icon: FactCheckIcon, tone: 'hold' },
  { key: 'sheqHold', label: 'SHEQ Hold', icon: HealthAndSafetyIcon, tone: 'hold' },
  { key: 'driverHold', label: 'Driver Hold', icon: PersonOffIcon, tone: 'hold' },
];
const toneColor = (tone, value) => (tone === 'hold' ? (value ? 'error' : 'default') : tone === 'neutral' ? 'default' : tone);

const pulse = [
  ['Deliveries Today', 'deliveriesToday', 'deliveries-today'],
  ['Border Delays', 'borderDelays', 'border-delays'],
  ['Critical Exceptions', 'criticalExceptions', 'critical-exceptions'],
  ['Fuel Exceptions', 'fuelExceptions', 'fuel-exceptions'],
  ['Workshop Releases', 'workshopReleases', 'workshop-releases'],
  ['Documents ≤30d', 'documents30', 'documents'],
  ['Changed 24h', 'changed24h', 'changes'],
];

function FleetDonut({ headline, onSliceClick }) {
  const theme = useTheme();
  const fleet = headline.fleet || 0;
  const ready = headline.ready || 0;
  const onTrip = headline.onTrip || 0;
  const holds = (headline.workshopHold || 0) + (headline.complianceHold || 0) + (headline.sheqHold || 0) + (headline.driverHold || 0);
  const other = Math.max(0, fleet - ready - onTrip - holds);
  const data = [
    { name: 'Ready', value: ready, color: theme.palette.success.main },
    { name: 'On Trip', value: onTrip, color: theme.palette.info.main },
    { name: 'On Hold', value: holds, color: theme.palette.error.main },
    { name: 'Other', value: other, color: theme.palette.grey[400] },
  ].filter((d) => d.value > 0);

  if (!fleet || !data.length) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ height: 168, color: 'text.secondary' }}>
        <Typography variant="body2">No active fleet data yet.</Typography>
      </Stack>
    );
  }

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
      <Box sx={{ position: 'relative', width: 168, height: 168, flexShrink: 0 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="94%"
              paddingAngle={data.length > 1 ? 3 : 0}
              stroke="none"
              onClick={onSliceClick}
              style={{ cursor: 'pointer' }}
            >
              {data.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
            <ReTooltip formatter={(v, n) => [`${v} vehicle${v === 1 ? '' : 's'}`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
          <Box sx={{ textAlign: 'center' }}>
            <Typography variant="h5" fontWeight={900} lineHeight={1}>{fleet}</Typography>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Fleet</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={0.75} sx={{ flex: 1, width: '100%' }}>
        {data.map((d) => (
          <Stack key={d.name} direction="row" alignItems="center" spacing={1} onClick={onSliceClick} sx={{ cursor: 'pointer', p: 0.5, borderRadius: 1.5, '&:hover': { bgcolor: alpha(d.color, 0.08) } }}>
            <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: d.color, flexShrink: 0 }} />
            <Typography variant="caption" sx={{ flex: 1 }} color="text.secondary">{d.name}</Typography>
            <Typography variant="caption" fontWeight={800}>{d.value}</Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

export default function MorningControlSnapshot({ compact = false }) {
  const nav = useNavigate();
  const theme = useTheme();
  const { data, loading, error: apiError } = useApiData('/operations/morning-brief', { params: MORNING_BRIEF_PARAMS });
  const showSkeleton = useDelayedLoading(loading && !data);
  const denied = apiError && /forbidden|not authorized|permission/i.test(apiError);
  const error = denied ? '' : apiError;
  if (denied) return null;
  if (!data && !showSkeleton) return error ? <Alert severity="info" sx={{ mb: 2.5, borderRadius: 3 }}>{error}</Alert> : null;
  if (showSkeleton) {
    return (
      <Card sx={{ mb: 2.5, borderRadius: 4, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ px: 2.4, py: 1.75, bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
          <Typography variant="h6" fontWeight={900}>Operations Control Tower</Typography>
        </Box>
        <CardContent><Skeleton variant="rounded" height={96} animation="wave" /></CardContent>
      </Card>
    );
  }
  if (!data) return error ? <Alert severity="info" sx={{ mb: 2.5, borderRadius: 3 }}>{error}</Alert> : null;
  const h = data.headline || {}, p = data.pulse || {};
  const attention = (h.workshopHold || 0) + (h.complianceHold || 0) + (h.sheqHold || 0) + (h.driverHold || 0) + (p.criticalExceptions || 0) + (p.borderDelays || 0);
  const openTower = () => nav('/fleet/operations-control-tower');

  return (
    <Card sx={{ mb: 2.5, overflow: 'hidden', borderRadius: 4, border: '1px solid', borderColor: 'divider', boxShadow: (t) => t.fleetops?.shadow?.medium }}>
      <Box sx={{
        px: 2.4, py: 1.75, position: 'relative', overflow: 'hidden', color: 'primary.contrastText',
        background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark}, ${t.palette.primary.main} 65%, ${t.palette.secondary.main})`,
      }}>
        <Box sx={{ position: 'absolute', top: -46, right: -20, width: 160, height: 160, borderRadius: '50%', bgcolor: alpha(theme.palette.common.white, 0.12) }} />
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={1} sx={{ position: 'relative' }}>
          <Stack direction="row" spacing={1.4} alignItems="center">
            <Box sx={{ width: 40, height: 40, borderRadius: 2.4, display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.common.white, 0.2), backdropFilter: 'blur(6px)' }}>
              <LocalShippingIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">Operations Control Tower</Typography>
              <Typography variant="body2" sx={{ opacity: 0.86 }}>Trips, holds, and exceptions.</Typography>
            </Box>
          </Stack>
          <Button size="small" variant="contained" color="inherit" endIcon={<ArrowForwardIcon />} onClick={openTower} sx={{ color: 'primary.main', fontWeight: 700, borderRadius: 2.5, whiteSpace: 'nowrap' }}>
            Open Control Tower
          </Button>
        </Stack>
      </Box>

      <CardContent sx={{ p: 2.4 }}>
        <Grid container spacing={2.5}>
          <Grid item xs={12} md={7}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))', gap: 1.1 }}>
              {HEADLINE_STATS.map((s) => (
                <MiniStatTile key={s.key} label={s.label} value={h[s.key]} icon={s.icon} color={toneColor(s.tone, h[s.key])} onClick={openTower} />
              ))}
            </Box>
          </Grid>
          <Grid item xs={12} md={5}>
            <FleetDonut headline={h} onSliceClick={openTower} />
          </Grid>
        </Grid>

        {!compact && (
          <Stack direction="row" flexWrap="wrap" gap={0.8} sx={{ mt: 2 }}>
            {pulse.map(([label, key, slug]) => (
              <Chip
                key={key}
                size="small"
                color={(key === 'criticalExceptions' || key === 'borderDelays') && p[key] ? 'error' : p[key] ? 'warning' : 'default'}
                variant={p[key] ? 'filled' : 'outlined'}
                label={`${label} ${p[key] || 0}`}
                onClick={() => nav(`/fleet/operations-control-tower/${slug}`)}
                sx={{ cursor: 'pointer', fontWeight: 700, borderRadius: 2 }}
              />
            ))}
          </Stack>
        )}

        <Alert severity={attention ? 'warning' : 'success'} sx={{ mt: 1.75, borderRadius: 3, fontWeight: 600, alignItems: 'center' }}>
          {attention ? `${attention} item${attention === 1 ? '' : 's'} need attention.` : 'No operational holds or critical exceptions.'}
        </Alert>
      </CardContent>
    </Card>
  );
}
