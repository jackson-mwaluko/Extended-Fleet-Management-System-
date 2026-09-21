import { memo, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, Skeleton, Grid, InputAdornment, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { useApiData } from '../../api/useApiData.js';
import { MORNING_BRIEF_PARAMS, prefetchRoute } from '../../utils/prefetchRoute.js';
import { InlineRowsSkeleton, useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { PageHero } from './_ui.jsx';

const prettyStatus = (s) => String(s || 'UNKNOWN').replace(/_/g, ' ');
const statusColor = (s) => s === 'READY' ? 'success' : s === 'WARNING' ? 'warning' : 'error';
const isIctIssue = (x) => /ICT/i.test(`${x?.owner || ''} ${x?.source || ''}`);
const operationalIssues = (row) => [...(row.blockers || []), ...(row.warnings || [])].filter((x) => !isIctIssue(x));
const ownerTone = (owner) => {
  const key = String(owner || '').toUpperCase();
  if (key.includes('COMPLIANCE')) return 'warning';
  if (key.includes('WORKSHOP')) return 'info';
  if (key.includes('SHEQ')) return 'error';
  if (key.includes('DRIVER') || key.includes('HR')) return 'secondary';
  return 'primary';
};

const SECTIONS = [
  {
    slug: 'deliveries-today',
    label: 'Deliveries Today',
    empty: 'No deliveries expected today.',
    icon: LocalShippingIcon,
    color: 'info',
    items: (d) => d?.deliveriesToday || [],
  },
  {
    slug: 'border-delays',
    label: 'Border Delays',
    empty: 'No current border delays.',
    icon: LocationOnIcon,
    color: (n) => (n ? 'warning' : 'success'),
    items: (d) => d?.borderDelays || [],
  },
  {
    slug: 'critical-exceptions',
    label: 'Critical Exceptions',
    empty: 'No critical exceptions.',
    icon: WarningIcon,
    color: (n) => (n ? 'error' : 'success'),
    items: (d) => d?.criticalExceptions || [],
  },
  {
    slug: 'fuel-exceptions',
    label: 'Fuel Exceptions',
    empty: 'No fuel exceptions.',
    icon: LocalGasStationIcon,
    color: (n) => (n ? 'warning' : 'success'),
    items: (d) => (d?.fuelExceptions || []).map((x) => ({
      id: x.tripId || x.id,
      title: x.tripNumber || x.number || 'Fuel exception',
      detail: `${x.deviationPercent ?? '—'}% deviation · ${x.basis ? prettyStatus(x.basis) : 'Review'}`,
      link: x.tripId ? `/fleet/trips/${x.tripId}/updates` : '/fleet/analytics',
    })),
  },
  {
    slug: 'workshop-releases',
    label: 'Workshop Releases',
    empty: 'No vehicles awaiting Workshop release.',
    icon: BuildIcon,
    color: 'info',
    items: (d) => (d?.workshopReleases || []).map((x) => ({
      id: x.id,
      title: x.jobNumber,
      detail: `${x.status || ''}${x.safetyCritical ? ' · Safety critical' : ''}`.trim(),
      link: x.link || '/workshop/issues',
    })),
  },
  {
    slug: 'documents',
    label: 'Documents ≤30d',
    empty: 'No compliance documents inside the 30-day window.',
    icon: FactCheckIcon,
    color: (n) => (n ? 'warning' : 'success'),
    items: (d) => (d?.documents30 || []).map((x) => ({
      id: x.id,
      title: prettyStatus(x.typeCode || x.kind || 'Document'),
      detail: `${x.daysRemaining} day(s) remaining`,
      link: x.vehicleId ? `/fleet/vehicles/${x.vehicleId}/360` : '/compliance',
    })),
  },
  {
    slug: 'changes',
    label: 'Changed 24h',
    empty: 'No operational changes in the last 24 hours.',
    icon: HistoryIcon,
    color: 'primary',
    items: (d) => (d?.changedSinceYesterday || []).map((x) => ({
      id: x.id,
      title: x.title,
      detail: x.detail,
      at: x.at,
    })),
  },
];

const sectionBySlug = Object.fromEntries(SECTIONS.map((s) => [s.slug, s]));

const ReadinessRow = memo(function ReadinessRow({ row, onOpen, onWarm }) {
  const tone = statusColor(row.status);
  const issues = operationalIssues(row).slice(0, 3);
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} onPointerEnter={onWarm} onFocus={onWarm} sx={{
      p: 2, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette[tone].main, 0.18),
      bgcolor: (t) => alpha(t.palette[tone].main, tone === 'success' ? 0.04 : 0.06),
    }}>
      <Box sx={{ minWidth: 168 }}>
        <Typography fontWeight={800} letterSpacing="-0.02em">{row.vehicle?.registrationNumber}</Typography>
        <Chip size="small" label={prettyStatus(row.status)} sx={{ mt: 0.6, height: 22, fontWeight: 700, bgcolor: (t) => alpha(t.palette[tone].main, 0.16), color: `${tone}.main` }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.5 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>Dispatch score</Typography>
          <Typography variant="caption" fontWeight={800} color={`${tone}.main`}>{row.score}/100</Typography>
        </Stack>
        <LinearProgress variant="determinate" value={row.score || 0} color={tone} sx={{ height: 7, borderRadius: 5, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }} />
        {issues.length ? (
          <Stack spacing={0.6} sx={{ mt: 1 }}>
            {issues.map((x) => (
              <Stack key={x.code} direction="row" spacing={0.8} alignItems="flex-start">
                <Chip size="small" label={x.owner || x.source} sx={{ height: 20, fontWeight: 700, bgcolor: (t) => alpha(t.palette[ownerTone(x.owner || x.source)].main, 0.12), color: `${ownerTone(x.owner || x.source)}.main` }} />
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.35 }}>{x.reason}</Typography>
              </Stack>
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" color="success.main" sx={{ mt: 1 }}>Clear for dispatch.</Typography>
        )}
      </Box>
      <Button size="small" variant="outlined" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={onOpen} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap' }}>
        Open vehicle
      </Button>
    </Stack>
  );
});

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const SmallMetric = ({ label, value, icon: Icon, color = 'primary', onClick }) => (
  <Card
    onClick={onClick}
    onKeyDown={(e) => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}
    role={onClick ? 'link' : undefined}
    tabIndex={onClick ? 0 : undefined}
    sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'fleetopsFadeUp .5s ease both', transition: '.22s ease',
      ...(onClick && { '&:hover': { transform: 'translateY(-4px)', boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette[color].main, 0.6)}`, borderColor: (t) => alpha(t.palette[color].main, 0.4) } }),
    }}
  >
    <Box sx={{ position: 'absolute', top: -30, right: -30, width: 84, height: 84, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
    <CardContent sx={{ position: 'relative', p: 2.25 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
          <Typography variant="h5" fontWeight={950} letterSpacing="-0.02em" sx={{ mt: 0.25, lineHeight: 1.1 }}>{value}</Typography>
        </Box>
        <Box sx={{ width: 42, height: 42, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}><Icon fontSize="small" /></Box>
      </Stack>
    </CardContent>
  </Card>
);

function itemTitle(x) {
  return x.number || x.title || x.jobNumber || 'Operational item';
}

function itemDetail(x) {
  return x.route || x.detail || prettyStatus(x.status) || '';
}

function itemSearchText(x) {
  return [itemTitle(x), itemDetail(x), x.module, x.number, x.jobNumber, x.status, x.route].filter(Boolean).join(' ').toLowerCase();
}

function ItemList({ items, empty, navigate }) {
  if (!items.length) {
    return (
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3), bgcolor: (t) => alpha(t.palette.success.main, 0.07) }}>
        <CheckCircleIcon fontSize="small" sx={{ color: 'success.main' }} />
        <Typography variant="body2" color="text.secondary">{empty}</Typography>
      </Stack>
    );
  }
  return (
    <Stack spacing={1}>
      {items.map((x, i) => (
        <Stack
          key={x.id || i}
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          alignItems={{ sm: 'center' }}
          onClick={() => { if (x.link) navigate(x.link); }}
          sx={{
            p: 1.4, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6),
            bgcolor: (t) => alpha(t.palette.text.primary, 0.015), transition: '.18s ease',
            cursor: x.link ? 'pointer' : 'default',
            '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.3) },
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={800}>{itemTitle(x)}</Typography>
            <Typography variant="body2" color="text.secondary">{itemDetail(x)}</Typography>
            {(x.expectedArrival || x.at) && <Typography variant="caption" color="text.disabled">{new Date(x.expectedArrival || x.at).toLocaleString()}</Typography>}
          </Box>
          {x.link && (
            <Button size="small" endIcon={<ArrowForwardIcon />} onClick={(e) => { e.stopPropagation(); navigate(x.link); }} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>
              Open
            </Button>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

function ControlTowerList({ section, data, error, navigate }) {
  const [search, setSearch] = useState('');
  const def = sectionBySlug[section];
  const items = useMemo(() => (def ? def.items(data) : []), [def, data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((x) => itemSearchText(x).includes(q));
  }, [items, search]);
  useEffect(() => { setSearch(''); }, [section]);
  if (!def) return <Navigate to="/fleet/operations-control-tower" replace />;
  const subtitle = search.trim() && items.length
    ? `${filtered.length} of ${items.length} record${items.length === 1 ? '' : 's'}`
    : `${items.length} record${items.length === 1 ? '' : 's'}`;
  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .14s ease both' }}>
      <PageHero
        title={def.label}
        subtitle={subtitle}
        icon={def.icon}
        action={<Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/operations-control-tower')}>Control Tower</Button>}
      />
      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{error}</Alert>}
      <Card sx={{ ...softCard, mb: 2 }}><CardContent sx={{ py: 2.25, px: 2.5 }}>
        <TextField
          fullWidth
          size="small"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search truck, trip, status or detail…"
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
        />
      </CardContent></Card>
      <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.5 }}>
        <ItemList items={filtered} empty={search.trim() ? 'No matching records.' : def.empty} navigate={navigate} />
      </CardContent></Card>
    </Box>
  );
}

export default function OperationsControlTower() {
  const navigate = useNavigate();
  const { section } = useParams();
  const [showReadiness, setShowReadiness] = useState(false);
  const [readinessQuery, setReadinessQuery] = useState('');
  // Shared cache with dashboard snapshot + route prefetch (touch: 0).
  const { data, loading, error } = useApiData('/operations/morning-brief', { params: MORNING_BRIEF_PARAMS });
  useEffect(() => {
    if (!data) { setShowReadiness(false); return undefined; }
    const rows = data.readiness?.length || 0;
    if (rows <= 12) { setShowReadiness(true); return undefined; }
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(() => setShowReadiness(true), { timeout: 180 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setShowReadiness(true), 0);
    return () => window.clearTimeout(id);
  }, [data]);
  const showSkeleton = useDelayedLoading(loading && !data);
  const metrics = useMemo(() => SECTIONS.map((s) => {
    const value = s.items(data).length;
    const color = typeof s.color === 'function' ? s.color(value) : s.color;
    return { ...s, color, value };
  }), [data]);
  const filteredReadiness = useMemo(() => {
    const rows = data?.readiness || [];
    const q = readinessQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const reg = String(row.vehicle?.registrationNumber || '').toLowerCase();
      const status = String(row.status || '').replace(/_/g, ' ').toLowerCase();
      const issueText = operationalIssues(row).map((x) => `${x.owner || ''} ${x.reason || ''}`).join(' ').toLowerCase();
      return reg.includes(q) || status.includes(q) || issueText.includes(q);
    });
  }, [data, readinessQuery]);

  if (section) return <ControlTowerList section={section} data={data} error={error} navigate={navigate} />;

  const h = data?.headline || {};
  const headline = [['Fleet', h.fleet], ['On Trip', h.onTrip], ['Ready', h.ready], ['Workshop Hold', h.workshopHold], ['Compliance Hold', h.complianceHold], ['SHEQ Hold', h.sheqHold], ['Driver Hold', h.driverHold]];

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .14s ease both' }}>
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 220, height: 220, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <Box sx={{ position: 'absolute', bottom: -80, left: '40%', width: 180, height: 180, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.08) }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction="row" spacing={1.75} alignItems="center">
            <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)' }}><InsightsIcon /></Box>
            <Box>
              <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">Operations Control Tower</Typography>
              <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 760 }}>Trips, holds, and changes since yesterday.</Typography>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{error}</Alert>}

      {showSkeleton ? (
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          {SECTIONS.slice(0, 4).map((s) => (
            <Grid item xs={6} md={3} key={s.slug}><Skeleton variant="rounded" height={100} sx={{ borderRadius: 3 }} animation="wave" /></Grid>
          ))}
        </Grid>
      ) : (
      <>
      <Card sx={{ ...softCard, mb: 2.5, background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.08)}, ${alpha(t.palette.secondary.main, 0.06)})` }}><CardContent sx={{ p: 2.5 }}>
        <Typography variant="overline" color="text.secondary" fontWeight={800} letterSpacing="0.1em">LIVE OPERATING POSITION</Typography>
        <Stack direction="row" spacing={0.9} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {headline.map(([label, value]) => {
            const isReady = label === 'Ready';
            const isHold = label.includes('Hold') && value;
            const tone = isReady ? 'success' : isHold ? 'warning' : null;
            return <Chip key={label} label={`${value || 0} ${label}`} sx={{ fontWeight: 800, borderRadius: 2, ...(tone ? { bgcolor: (t) => alpha(t.palette[tone].main, 0.15), color: `${tone}.main` } : { bgcolor: (t) => alpha(t.palette.text.primary, 0.06), color: 'text.secondary' }) }} />;
          })}
        </Stack>
      </CardContent></Card>

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        {metrics.map((m) => (
          <Grid item xs={6} md={3} key={m.slug}>
            <SmallMetric label={m.label} value={m.value} icon={m.icon} color={m.color} onClick={() => navigate(`/fleet/operations-control-tower/${m.slug}`)} />
          </Grid>
        ))}
      </Grid>

      <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.5 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
          <Box>
            <Typography variant="h6" fontWeight={850} letterSpacing="-0.02em">Vehicle dispatch readiness</Typography>
            <Typography variant="caption" color="text.secondary">
              {(data?.readiness || []).length} vehicle{(data?.readiness || []).length === 1 ? '' : 's'}
              {readinessQuery.trim() ? ` · ${filteredReadiness.length} match${filteredReadiness.length === 1 ? '' : 'es'}` : ''}
            </Typography>
          </Box>
          <TextField
            size="small"
            value={readinessQuery}
            onChange={(e) => setReadinessQuery(e.target.value)}
            placeholder="Search truck, status or issue…"
            sx={{ width: { xs: '100%', sm: 280 }, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
        </Stack>
        {!showReadiness ? (
          <InlineRowsSkeleton rows={2} />
        ) : (
          <Stack spacing={1.25}>
            {filteredReadiness.length
              ? filteredReadiness.map((row, i) => (
                <ReadinessRow
                  key={row.vehicle?.id || i}
                  row={row}
                  onWarm={() => prefetchRoute(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                  onOpen={() => navigate(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                />
              ))
              : (
                <Typography variant="body2" color="text.secondary">
                  {readinessQuery.trim() ? 'No trucks match your search.' : 'No active vehicles in this company.'}
                </Typography>
              )}
          </Stack>
        )}
      </CardContent></Card>
      </>
      )}
    </Box>
  );
}
