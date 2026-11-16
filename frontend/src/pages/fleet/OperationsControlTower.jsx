import { memo, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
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
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import CellTowerIcon from '@mui/icons-material/CellTowerOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import { useApiData } from '../../api/useApiData.js';
import { MORNING_BRIEF_PARAMS, prefetchRoute } from '../../utils/prefetchRoute.js';
import { InlineRowsSkeleton, useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { Deck, Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';

const prettyStatus = (s) => String(s || 'UNKNOWN').replace(/_/g, ' ');
const READY_HEX = { READY: '#16a34a', WARNING: '#f59e0b' };
const readyHex = (s) => READY_HEX[s] || '#dc2626';
const isIctIssue = (x) => /ICT/i.test(`${x?.owner || ''} ${x?.source || ''}`);
const operationalIssues = (row) => [...(row.blockers || []), ...(row.warnings || [])].filter((x) => !isIctIssue(x));
/** Who has to clear an issue, as a colour. */
const ownerHex = (owner) => {
  const key = String(owner || '').toUpperCase();
  if (key.includes('COMPLIANCE')) return '#d97706';
  if (key.includes('WORKSHOP')) return '#ea580c';
  if (key.includes('SHEQ')) return '#dc2626';
  if (key.includes('DRIVER') || key.includes('HR')) return '#7c3aed';
  return '#4f46e5';
};

const SECTIONS = [
  {
    slug: 'deliveries-today',
    hex: '#0891b2',
    label: 'Deliveries Today',
    hint: 'Trips due to offload today',
    empty: 'No deliveries expected today.',
    icon: LocalShippingIcon,
    color: 'info',
    items: (d) => d?.deliveriesToday || [],
  },
  {
    slug: 'border-delays',
    hex: '#d97706',
    label: 'Border Delays',
    hint: 'Trucks held at a border',
    empty: 'No current border delays.',
    icon: LocationOnIcon,
    color: (n) => (n ? 'warning' : 'success'),
    items: (d) => d?.borderDelays || [],
  },
  {
    slug: 'critical-exceptions',
    hex: '#dc2626',
    label: 'Critical Exceptions',
    hint: 'Problems that stop a truck',
    empty: 'No critical exceptions.',
    icon: WarningIcon,
    color: (n) => (n ? 'error' : 'success'),
    items: (d) => d?.criticalExceptions || [],
  },
  {
    slug: 'fuel-exceptions',
    hex: '#f59e0b',
    label: 'Fuel Exceptions',
    hint: 'Fuel used off the plan',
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
    hex: '#ea580c',
    label: 'Workshop Releases',
    hint: 'Trucks waiting to leave the workshop',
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
    hex: '#7c3aed',
    label: 'Documents ≤30d',
    hint: 'Documents expiring within 30 days',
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
    hex: '#4f46e5',
    label: 'Changed 24h',
    hint: 'What changed since yesterday',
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

/** The reasons holding trucks back, most common first: { reason, owner, count }. */
export function holdReasons(rows) {
  const by = new Map();
  for (const row of rows) {
    for (const issue of operationalIssues(row)) {
      const key = issue.reason || issue.code;
      if (!key) continue;
      const entry = by.get(key) || { reason: key, owner: issue.owner || issue.source, count: 0 };
      entry.count += 1;
      by.set(key, entry);
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

/** Who must act on a truck, counted: [[owner, n], …]. */
const ownersOf = (issues) => {
  const by = new Map();
  for (const i of issues) { const o = i.owner || i.source || 'Fleet'; by.set(o, (by.get(o) || 0) + 1); }
  return [...by.entries()];
};

const ReadinessRow = memo(function ReadinessRow({ row, onOpen, onWarm }) {
  const colour = readyHex(row.status);
  const issues = operationalIssues(row);
  const score = Math.max(0, Math.min(100, row.score || 0));
  return (
    <Tooltip
      placement="top-start"
      title={issues.length ? <Box sx={{ py: 0.25 }}>{issues.map((i) => <Box key={i.code || i.reason} sx={{ fontSize: 12, lineHeight: 1.45 }}><b>{i.owner || i.source}:</b> {i.reason}</Box>)}</Box> : 'Clear for dispatch'}
    >
      <Box
        component="tr" tabIndex={0} onClick={onOpen} onPointerEnter={onWarm} onFocus={onWarm}
        onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
        sx={{ cursor: 'pointer', '&:hover': { bgcolor: alpha(colour, 0.04) }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}
      >
        <td style={{ width: 52 }}>
          <Box sx={{ position: 'relative', width: 34, height: 34, borderRadius: '50%', background: `conic-gradient(${colour} ${score * 3.6}deg, ${alpha(colour, 0.14)} 0deg)` }}>
            <Box sx={{ position: 'absolute', inset: 3, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center' }}>
              <Typography sx={{ fontSize: 11, fontWeight: 900, color: colour, fontVariantNumeric: 'tabular-nums' }}>{row.score ?? '—'}</Typography>
            </Box>
          </Box>
        </td>
        <td>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 30, height: 20, objectFit: 'contain' }} />
            <Typography sx={{ fontWeight: 850, fontSize: 13.5 }} noWrap>{row.vehicle?.registrationNumber}</Typography>
          </Stack>
        </td>
        <td><SoftPill label={prettyStatus(row.status).toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} color={colour} /></td>
        <td>
          <Stack direction="row" spacing={0.4}>
            {ownersOf(issues).map(([owner, n]) => (
              <Box key={owner} component="span" sx={{ px: 0.7, py: 0.1, borderRadius: '6px', fontSize: 10.5, fontWeight: 800, whiteSpace: 'nowrap', color: ownerHex(owner), bgcolor: alpha(ownerHex(owner), 0.12) }}>{owner}{n > 1 ? ` ×${n}` : ''}</Box>
            ))}
            {!issues.length && <Box component="span" sx={{ fontSize: 12, fontWeight: 750, color: '#16a34a' }}>None</Box>}
          </Stack>
        </td>
        <td style={{ maxWidth: 0, width: '45%' }}>
          {issues.length
            ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{issues[0].reason}{issues.length > 1 && <Box component="span" sx={{ fontWeight: 800, color: 'text.primary' }}> +{issues.length - 1} more</Box>}</Typography>
            : <Typography sx={{ fontSize: 12.5, color: '#16a34a', fontWeight: 700 }}>Clear for dispatch</Typography>}
        </td>
        <td style={{ width: 28 }}><ChevronRightIcon sx={{ color: 'text.disabled', display: 'block' }} /></td>
      </Box>
    </Tooltip>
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
        const frame = { p: 1.4, borderRadius: '14px', border: `1px solid ${d.border}`, width: '100%', bgcolor: 'background.paper' };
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
      <PageTitle icon={def.icon} title={def.label} lede={`${def.hint} · ${subtitle}`}>
        <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/operations-control-tower')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>Control tower</Button>
      </PageTitle>
      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '16px' }}>{error}</Alert>}
      <Glass sx={{ p: 2 }}>
        <TextField
          fullWidth
          size="small"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search truck, trip, status or detail…"
          sx={{ mb: 1.5 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }}
        />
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
  const [readyFilter, setReadyFilter] = useState('ALL');
  const [reasonFilter, setReasonFilter] = useState('');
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
    const rows = (data?.readiness || [])
      .filter((row) => (readyFilter === 'ALL' ? true : readyFilter === 'BLOCKED' ? !['READY', 'WARNING'].includes(row.status) : row.status === readyFilter))
      .filter((row) => !reasonFilter || operationalIssues(row).some((i) => (i.reason || i.code) === reasonFilter));
    const q = readinessQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const reg = String(row.vehicle?.registrationNumber || '').toLowerCase();
      const status = String(row.status || '').replace(/_/g, ' ').toLowerCase();
      const issueText = operationalIssues(row).map((x) => `${x.owner || ''} ${x.reason || ''}`).join(' ').toLowerCase();
      return reg.includes(q) || status.includes(q) || issueText.includes(q);
    });
  }, [data, readinessQuery, readyFilter, reasonFilter]);
  const reasons = useMemo(() => holdReasons(data?.readiness || []), [data]);

  if (section) return <ControlTowerList section={section} data={data} error={error} navigate={navigate} />;

  const h = data?.headline || {};
  const holds = Number(h.workshopHold || 0) + Number(h.complianceHold || 0) + Number(h.sheqHold || 0) + Number(h.driverHold || 0);
  const activeSignals = metrics.filter((metric) => metric.value > 0 && metric.tone !== 'info').length;
  const calm = !showSkeleton && holds === 0 && activeSignals === 0;
  const fleet = Number(h.fleet || 0);
  const onTrip = Number(h.onTrip || 0);
  const ready = Number(h.ready || 0);
  const holdParts = [
    ['Workshop', Number(h.workshopHold || 0), '#ea580c'],
    ['Compliance', Number(h.complianceHold || 0), '#d97706'],
    ['SHEQ', Number(h.sheqHold || 0), '#dc2626'],
    ['Driver', Number(h.driverHold || 0), '#7c3aed'],
  ];
  // The ring: on a trip, ready, held — and whatever is left is neither yet.
  const ringParts = [['On a trip', onTrip, '#2563eb'], ['Ready', ready, '#16a34a'], ['On hold', holds, '#f59e0b']];
  const ringTotal = Math.max(fleet, ringParts.reduce((sum, [, v]) => sum + v, 0), 1);
  let turn = 0;
  const ring = `conic-gradient(${ringParts.map(([, v, c]) => { const from = turn; turn += (v / ringTotal) * 360; return `${c} ${from}deg ${turn}deg`; }).join(', ')}, ${alpha('#94a3b8', 0.18)} ${turn}deg 360deg)`;
  const readinessRows = data?.readiness || [];
  const readyCounts = {
    ALL: readinessRows.length,
    READY: readinessRows.filter((r) => r.status === 'READY').length,
    WARNING: readinessRows.filter((r) => r.status === 'WARNING').length,
    BLOCKED: readinessRows.filter((r) => !['READY', 'WARNING'].includes(r.status)).length,
  };
  const updated = data?.generatedAt ? new Date(data.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <Deck label="Operations control tower">
      <PageTitle icon={CellTowerIcon} title="Operations Control Tower" lede={calm ? 'Trips, holds and yesterday’s changes are all quiet.' : 'Trips, holds, and what changed since yesterday.'}>
        {!showSkeleton && <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        {updated && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Updated {updated}</Typography>}
        <Tooltip title="Refresh"><span><IconButton aria-label="Refresh control tower" onClick={() => refresh({ ...MORNING_BRIEF_PARAMS, fresh: 1 })} disabled={refreshing} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
      </PageTitle>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '16px' }}>{error}</Alert>}

      {showSkeleton ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.25 }}>
          {SECTIONS.slice(0, 4).map((item) => <Skeleton key={item.slug} variant="rounded" height={86} sx={{ borderRadius: '16px' }} />)}
        </Box>
      ) : (
        <>
          {/* ── Live position: the fleet as a ring, the holds beside it ── */}
          <Glass sx={{ p: { xs: 1.75, md: 2.25 }, mb: 1.75 }}>
            <Box sx={{ display: 'grid', gap: { xs: 2, md: 3 }, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: 'auto minmax(0, 1fr) minmax(0, 1.2fr)' } }}>
              <Box sx={{ position: 'relative', width: 150, height: 150, mx: { xs: 'auto', md: 0 }, borderRadius: '50%', background: ring }} role="img" aria-label={`${fleet} trucks: ${onTrip} on a trip, ${ready} ready, ${holds} on hold`}>
                <Box sx={{ position: 'absolute', inset: 16, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                  <Box>
                    <Typography sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1 }}>{fleet}</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>trucks</Typography>
                  </Box>
                </Box>
              </Box>
              <Stack spacing={1}>
                <Typography sx={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase', color: 'text.secondary' }}>Live position</Typography>
                {ringParts.map(([label, value, colour]) => (
                  <Stack key={label} direction="row" alignItems="center" spacing={1}>
                    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: colour, flexShrink: 0 }} />
                    <Typography sx={{ fontSize: 13.5, flex: 1 }}>{label}</Typography>
                    <Typography sx={{ fontSize: 20, fontWeight: 900, color: value ? colour : 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
                  </Stack>
                ))}
              </Stack>
              <Box sx={{ p: 1.5, borderRadius: '16px', bgcolor: alpha('#f59e0b', 0.05), border: '1px solid', borderColor: alpha('#f59e0b', 0.18) }}>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 850 }}>Why trucks are held</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{holds} hold{holds === 1 ? '' : 's'}</Typography>
                </Stack>
                <Stack spacing={0.9}>
                  {holdParts.map(([label, value, colour]) => (
                    <Box key={label}>
                      <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{label}</Typography><Typography sx={{ fontSize: 12.5, fontWeight: 850, color: value ? colour : 'text.secondary' }}>{value}</Typography></Stack>
                      <Box sx={{ mt: 0.35, height: 6, borderRadius: 99, bgcolor: alpha(colour, 0.12), overflow: 'hidden' }}>
                        <Box sx={{ width: `${holds ? (value / Math.max(...holdParts.map(([, v]) => v), 1)) * 100 : 0}%`, height: '100%', bgcolor: colour, borderRadius: 99, transition: 'width .5s ease' }} />
                      </Box>
                    </Box>
                  ))}
                </Stack>
              </Box>
            </Box>
          </Glass>

          {/* ── Lists to open ── */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))', xl: 'repeat(7, minmax(0, 1fr))' }, gap: 1.25, mb: 1.75 }}>
            {metrics.map((metric) => (
              <FigureTile
                key={metric.slug}
                icon={metric.icon}
                color={metric.value ? metric.hex : '#94a3b8'}
                label={metric.label}
                value={metric.value}
                hint={metric.hint}
                onClick={() => navigate(`/fleet/operations-control-tower/${metric.slug}`)}
              />
            ))}
          </Box>

          <Glass sx={{ p: { xs: 1.75, md: 2 } }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Box>
                <Typography sx={{ fontSize: 15, fontWeight: 850 }}>Dispatch readiness</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                  {filteredReadiness.length} of {readinessRows.length} truck{readinessRows.length === 1 ? '' : 's'} · score out of 100 · hover a truck for every reason
                </Typography>
              </Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Stack direction="row" spacing={0.5} role="group" aria-label="Readiness">
                  {[['ALL', 'All', '#4f46e5'], ['READY', 'Ready', '#16a34a'], ['WARNING', 'Warning', '#f59e0b'], ['BLOCKED', 'Blocked', '#dc2626']].map(([key, label, colour]) => {
                    const on = readyFilter === key;
                    return (
                      <ButtonBase key={key} onClick={() => setReadyFilter(key)} aria-pressed={on}
                        sx={{ px: 1.2, py: 0.7, borderRadius: '10px', fontSize: 12.5, fontWeight: 750, border: '1px solid', borderColor: on ? colour : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? colour : 'background.paper', gap: 0.5 }}>
                        {label} <Box component="span" sx={{ opacity: 0.75 }}>{readyCounts[key]}</Box>
                      </ButtonBase>
                    );
                  })}
                </Stack>
                <TextField
                  size="small"
                  value={readinessQuery}
                  onChange={(e) => setReadinessQuery(e.target.value)}
                  placeholder="Search truck, status or issue…"
                  sx={{ width: { xs: '100%', sm: 240 } }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }}
                />
              </Stack>
            </Stack>
            {!showReadiness ? (
              <InlineRowsSkeleton rows={2} />
            ) : (
              <>
                {reasons.length > 0 && (
                  <Box sx={{ mb: 1.5, p: 1.25, borderRadius: '14px', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : alpha(t.palette.text.primary, 0.03)), border: '1px solid', borderColor: 'divider' }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.9 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 850 }}>What is holding the fleet</Typography>
                      {reasonFilter && <Button size="small" onClick={() => setReasonFilter('')} sx={{ textTransform: 'none', fontWeight: 750, py: 0 }}>Show every reason</Button>}
                    </Stack>
                    <Box sx={{ display: 'grid', gap: 0.6, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0, 1fr))' } }}>
                      {reasons.slice(0, 9).map((r) => {
                        const hex = ownerHex(r.owner);
                        const on = reasonFilter === r.reason;
                        const share = readinessRows.length ? (r.count / readinessRows.length) * 100 : 0;
                        return (
                          <ButtonBase key={r.reason} onClick={() => setReasonFilter(on ? '' : r.reason)} aria-pressed={on}
                            sx={{ justifyContent: 'flex-start', gap: 1, p: 0.9, borderRadius: '10px', textAlign: 'left', position: 'relative', overflow: 'hidden', border: '1.5px solid', borderColor: on ? hex : 'transparent', bgcolor: 'background.paper' }}>
                            {/* How much of the fleet this reason touches, as a faint fill. */}
                            <Box aria-hidden sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${share}%`, bgcolor: alpha(hex, 0.08) }} />
                            <Typography sx={{ position: 'relative', fontSize: 15, fontWeight: 900, color: hex, minWidth: 28, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.count}</Typography>
                            <Box sx={{ position: 'relative', minWidth: 0 }}>
                              <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3 }} noWrap title={r.reason}>{r.reason}</Typography>
                              <Typography sx={{ fontSize: 11, color: hex, fontWeight: 800 }}>{r.owner}</Typography>
                            </Box>
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                )}
                {filteredReadiness.length ? (
                  <Box sx={{ overflowX: 'auto', maxHeight: 640, overflowY: 'auto' }}>
                    <Box component="table" sx={{
                      width: '100%', minWidth: 760, borderCollapse: 'collapse',
                      '& th': { position: 'sticky', top: 0, zIndex: 1, textAlign: 'left', fontSize: 12, fontWeight: 800, color: 'text.secondary', px: 1, py: 0.9, whiteSpace: 'nowrap', borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
                      '& td': { px: 1, py: 0.7, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle' },
                    }}
                    >
                      <thead><tr><th>Score</th><th>Truck</th><th>State</th><th>Who must act</th><th>First reason</th><th aria-label="Open" /></tr></thead>
                      <tbody>
                        {filteredReadiness.map((row, index) => (
                          <ReadinessRow
                            key={row.vehicle?.id || index}
                            row={row}
                            onWarm={() => prefetchRoute(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                            onOpen={() => navigate(`/fleet/vehicles/${row.vehicle?.id}/360`)}
                          />
                        ))}
                      </tbody>
                    </Box>
                  </Box>
                ) : (
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
                    {readinessQuery.trim() || readyFilter !== 'ALL' || reasonFilter ? 'No trucks match.' : 'No active vehicles in this company.'}
                  </Typography>
                )}
              </>
            )}
          </Glass>
        </>
      )}
    </Deck>
  );
}
