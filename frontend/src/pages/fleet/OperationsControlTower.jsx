import { memo, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, InputAdornment, Skeleton, Stack, TextField, Typography } from '@mui/material';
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
import SearchIcon from '@mui/icons-material/Search';
import { useApiData } from '../../api/useApiData.js';
import { MORNING_BRIEF_PARAMS, prefetchRoute } from '../../utils/prefetchRoute.js';
import { InlineRowsSkeleton, useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { Deck, Eyebrow, Glass, Hero, Stat, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';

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
  const d = useDeck();
  const tone = statusColor(row.status);
  const color = d.tone(tone);
  const issues = operationalIssues(row).slice(0, 3);
  return (
    <Stack
      direction={{ xs: 'column', md: 'row' }}
      spacing={2}
      alignItems={{ md: 'center' }}
      onPointerEnter={onWarm}
      onFocus={onWarm}
      sx={{ p: 1.6, borderRadius: '18px', border: `1px solid ${d.border}`, bgcolor: d.subtle }}
    >
      <Box sx={{ minWidth: { md: 168 } }}>
        <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{row.vehicle?.registrationNumber}</Typography>
        <Typography sx={{ mt: 0.4, fontSize: d.fs(12), fontWeight: 700, color }}>{prettyStatus(row.status)}</Typography>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.6 }}>
          <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>Dispatch score</Typography>
          <Typography sx={{ fontSize: d.fs(13), fontWeight: 700, color, fontVariantNumeric: 'tabular-nums' }}>{row.score}/100</Typography>
        </Stack>
        <Box sx={{ height: 6, borderRadius: 99, bgcolor: alpha(color, 0.15), overflow: 'hidden' }}>
          <Box sx={{ width: `${Math.max(0, Math.min(100, row.score || 0))}%`, height: '100%', bgcolor: color, borderRadius: 99 }} />
        </Box>
        {issues.length ? (
          <Stack spacing={0.55} sx={{ mt: 1 }}>
            {issues.map((issue) => {
              const issueTone = ownerTone(issue.owner || issue.source);
              return (
                <Stack key={issue.code} direction="row" spacing={0.8} alignItems="flex-start">
                  <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, color: `${issueTone}.main`, flexShrink: 0 }}>{issue.owner || issue.source}</Typography>
                  <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary', lineHeight: 1.35 }}>{issue.reason}</Typography>
                </Stack>
              );
            })}
          </Stack>
        ) : (
          <Typography sx={{ mt: 1, fontSize: d.fs(13), color: 'success.main', fontWeight: 600 }}>Clear for dispatch.</Typography>
        )}
      </Box>
      <Button size="small" variant="text" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={onOpen} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap' }}>
        Open vehicle
      </Button>
    </Stack>
  );
});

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
  const d = useDeck();
  if (!items.length) {
    return (
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.75, borderRadius: '16px', bgcolor: alpha(d.tone('success'), d.dark ? 0.14 : 0.08) }}>
        <CheckCircleIcon fontSize="small" sx={{ color: 'success.main' }} />
        <Typography sx={{ fontSize: d.fs(13.5), color: 'text.secondary' }}>{empty}</Typography>
      </Stack>
    );
  }
  return (
    <Stack spacing={1}>
      {items.map((item, index) => {
        const body = (
          <>
            <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
              <Typography sx={{ fontWeight: 700 }}>{itemTitle(item)}</Typography>
              <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary' }}>{itemDetail(item)}</Typography>
              {(item.expectedArrival || item.at) && <Typography sx={{ fontSize: d.fs(12), color: 'text.disabled' }}>{new Date(item.expectedArrival || item.at).toLocaleString()}</Typography>}
            </Box>
            {item.link && <ArrowForwardIcon sx={{ color: 'text.disabled', flexShrink: 0 }} />}
          </>
        );
        const frame = { p: 1.4, borderRadius: '16px', border: `1px solid ${d.border}`, width: '100%' };
        return item.link ? (
          <ButtonBase key={item.id || index} onClick={() => navigate(item.link)} sx={{ ...d.focus, ...frame, display: 'flex', justifyContent: 'space-between', gap: 1.5, '&:hover': { bgcolor: d.subtle } }}>
            {body}
          </ButtonBase>
        ) : (
          <Stack key={item.id || index} direction="row" spacing={1.5} alignItems="center" sx={frame}>{body}</Stack>
        );
      })}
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
    <Deck label={def.label}>
      <Hero
        kicker="Control tower"
        title={def.label}
        lede={subtitle}
        actions={<Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/operations-control-tower')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>Back</Button>}
      />
      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '16px' }}>{error}</Alert>}
      <Glass sx={{ p: 2, mb: 1.75 }}>
        <TextField
          fullWidth
          size="small"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search truck, trip, status or detail…"
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '14px' } }}
        />
      </Glass>
      <Glass sx={{ p: 2 }}>
        <ItemList items={filtered} empty={search.trim() ? 'No matching records.' : def.empty} navigate={navigate} />
      </Glass>
    </Deck>
  );
}

export default function OperationsControlTower() {
  const navigate = useNavigate();
  const { section } = useParams();
  const [showReadiness, setShowReadiness] = useState(false);
  const [readinessQuery, setReadinessQuery] = useState('');
  // Shared cache with dashboard snapshot + route prefetch (touch: 0).
  const { data, loading, refreshing, error, refresh } = useApiData('/operations/morning-brief', { params: MORNING_BRIEF_PARAMS });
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
    const raw = typeof s.color === 'function' ? s.color(value) : s.color;
    const tone = value > 0 && raw !== 'info' && raw !== 'primary' ? raw : 'info';
    return { ...s, tone, value };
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
  const holds = Number(h.workshopHold || 0) + Number(h.complianceHold || 0) + Number(h.sheqHold || 0) + Number(h.driverHold || 0);
  const activeSignals = metrics.filter((metric) => metric.value > 0 && metric.tone !== 'info').length;
  const calm = !showSkeleton && holds === 0 && activeSignals === 0;
  const headline = [
    ['Fleet', h.fleet, 'info'],
    ['On trip', h.onTrip, 'info'],
    ['Ready', h.ready, 'success'],
    ['Workshop', h.workshopHold, 'warning'],
    ['Compliance', h.complianceHold, 'error'],
    ['SHEQ', h.sheqHold, 'warning'],
    ['Driver', h.driverHold, 'info'],
  ];

  return (
    <Deck label="Operations control tower">
      <Hero
        kicker="Fleet operations"
        title="Operations control tower"
        lede={calm ? 'Trips, holds and yesterday’s changes are all quiet.' : 'Trips, holds, and what changed since yesterday.'}
        status={!showSkeleton && <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        generatedAt={data?.generatedAt}
        refreshing={refreshing}
        onRefresh={() => refresh({ ...MORNING_BRIEF_PARAMS, fresh: 1 })}
        refreshLabel="Refresh control tower"
      />

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '16px' }}>{error}</Alert>}

      {showSkeleton ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {SECTIONS.slice(0, 4).map((item) => <Skeleton key={item.slug} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <>
          <Glass sx={{ p: { xs: 2, md: 2.4 }, mb: 2 }}>
            <Eyebrow>Live position</Eyebrow>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)', lg: 'repeat(7, 1fr)' }, gap: 1.25, mt: 1.5 }}>
              {headline.map(([label, value, tone]) => (
                <PositionCell key={label} label={label} value={value || 0} tone={Number(value) > 0 ? tone : 'info'} />
              ))}
            </Box>
          </Glass>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
            {metrics.map((metric) => (
              <Stat
                key={metric.slug}
                icon={metric.icon}
                tone={metric.tone}
                label={metric.label}
                value={metric.value}
                onClick={() => navigate(`/fleet/operations-control-tower/${metric.slug}`)}
                detail={<OpenCaption />}
              />
            ))}
          </Box>

          <Glass sx={{ p: { xs: 2, md: 2.4 } }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
              <Box>
                <Typography sx={{ fontSize: 16, fontWeight: 700 }}>Dispatch readiness</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                  {(data?.readiness || []).length} vehicle{(data?.readiness || []).length === 1 ? '' : 's'}
                  {readinessQuery.trim() ? ` · ${filteredReadiness.length} match${filteredReadiness.length === 1 ? '' : 'es'}` : ''}
                </Typography>
              </Box>
              <TextField
                size="small"
                value={readinessQuery}
                onChange={(e) => setReadinessQuery(e.target.value)}
                placeholder="Search truck, status or issue…"
                sx={{ width: { xs: '100%', sm: 280 }, '& .MuiOutlinedInput-root': { borderRadius: '14px' } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              />
            </Stack>
            {!showReadiness ? (
              <InlineRowsSkeleton rows={2} />
            ) : (
              <Stack spacing={1}>
                {filteredReadiness.length
                  ? filteredReadiness.map((row, index) => (
                    <ReadinessRow
                      key={row.vehicle?.id || index}
                      row={row}
                      onWarm={() => prefetchRoute(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                      onOpen={() => navigate(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                    />
                  ))
                  : (
                    <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
                      {readinessQuery.trim() ? 'No trucks match your search.' : 'No active vehicles in this company.'}
                    </Typography>
                  )}
              </Stack>
            )}
          </Glass>
        </>
      )}
    </Deck>
  );
}

function PositionCell({ label, value, tone }) {
  const d = useDeck();
  const hot = tone !== 'info' && Number(value) > 0;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{label}</Typography>
      <Typography sx={{ mt: 0.35, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums', color: hot ? `${tone}.main` : 'text.primary' }}>{value}</Typography>
    </Box>
  );
}

function OpenCaption() {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }}>Open the list</Typography>;
}
