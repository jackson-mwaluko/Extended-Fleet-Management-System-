/*
 * Compliance → Full Compliance: every truck as the combination it runs in —
 * truck, hooked trailer and driver — with its combined status and whether it
 * could go on a local or a transit trip today.
 *
 * Top: five figures (combinations, fully compliant, expiring, not compliant,
 * incomplete setup); the overall readiness gauge; local and transit readiness;
 * which kind of asset is holding combinations back. Below: the combinations,
 * filterable, with a tab each for local readiness, transit readiness (what
 * blocks each one) and coming expiries.
 *
 * Reads GET /fleet/compliance/combinations. The verdicts are the same ones
 * dispatch applies; this page only presents them.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Pagination, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedUserOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import CancelIcon from '@mui/icons-material/HighlightOffOutlined';
import SyncProblemIcon from '@mui/icons-material/SyncProblemOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Cancel';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import HelpIcon from '@mui/icons-material/HelpOutline';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/Refresh';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import { api } from '../../api/client.js';
import { Glass } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { ColumnPicker, DRIVER_AVATAR } from './TruckComplianceBoard.jsx';
import { useTableColumns } from '../../utils/tableColumns.js';

const fmt = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const GREEN = '#16a34a';
const AMBER = '#f59e0b';
const RED = '#dc2626';
const VIOLET = '#6366f1';

export const STATUS_LOOK = {
  COMPLIANT: { label: 'Fully Compliant', color: GREEN, icon: CheckCircleIcon },
  EXPIRING: { label: 'Expiring Soon', color: AMBER, icon: WarningIcon },
  NOT_COMPLIANT: { label: 'Not Compliant', color: RED, icon: ErrorIcon },
  INCOMPLETE: { label: 'Incomplete Setup', color: VIOLET, icon: HelpIcon },
};
const OPERATION_LOOK = {
  TRANSIT: { label: 'Transit', color: '#2563eb' },
  LOCAL: { label: 'Local', color: GREEN },
  NONE: { label: 'Not ready', color: RED },
};

/** Narrow the combinations to a search, a status, an operation and a coordinator. */
export function filterCombinations(rows = [], { search = '', status = '', operation = '', coordinator = '' } = {}) {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => {
    if (status && r.status !== status) return false;
    if (operation === 'LOCAL' && !r.local?.eligible) return false;
    if (operation === 'TRANSIT' && !r.transit?.eligible) return false;
    if (operation === 'NONE' && (r.local?.eligible || r.transit?.eligible)) return false;
    if (coordinator && r.coordinatorName !== coordinator) return false;
    if (q && ![r.truck?.registrationNumber, r.trailer?.registrationNumber, r.driver?.name, r.coordinatorName].some((v) => String(v || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

/** The combinations as CSV, the way the table shows them. */
export function combinationsCsv(rows = []) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Truck', 'Trailer', 'Driver', 'Transport Coordinator', 'Status', 'Readiness %', 'Local ready', 'Transit ready', 'Issues', 'Next expiry'];
  const lines = rows.map((r) => [
    r.truck?.registrationNumber, r.trailer?.registrationNumber || '', r.driver?.name || '', r.coordinatorName || '',
    STATUS_LOOK[r.status]?.label || r.status, r.readiness, r.local?.eligible ? 'Yes' : 'No', r.transit?.eligible ? 'Yes' : 'No',
    (r.issues || []).map((i) => i.text).join('; '), r.nextExpiryDate ? new Date(r.nextExpiryDate).toISOString().slice(0, 10) : '',
  ].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\n');
}

function Kpi({ icon: Icon, color, label, value, percent, hint }) {
  return (
    <Glass sx={{ px: 1.75, py: 1.4, display: 'flex', alignItems: 'center', gap: 1.4, minWidth: 0 }}>
      <Box sx={{ width: 46, height: 46, borderRadius: 2.75, display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}>
        <Icon sx={{ fontSize: 25 }} />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.05 }}>{value}</Typography>
        <Tooltip title={hint || ''}><Typography sx={{ fontSize: 12.5, fontWeight: 650, color: 'text.secondary' }} noWrap>{label}</Typography></Tooltip>
      </Box>
      {percent != null && <Box sx={{ px: 0.9, py: 0.3, borderRadius: 1.5, fontSize: 12.5, fontWeight: 800, color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}>{percent}%</Box>}
    </Glass>
  );
}

/** A half-circle gauge, drawn with SVG: no chart library. */
function Gauge({ percent = 0, color = GREEN, size = 220 }) {
  const r = 80; const len = Math.PI * r;
  return (
    <Box sx={{ position: 'relative', width: size, maxWidth: '100%' }}>
      <svg viewBox="0 0 200 112" width="100%" role="img" aria-label={`${percent}% fully compliant`}>
        <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke="#e5e7eb" strokeWidth="18" strokeLinecap="round" />
        <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke={color} strokeWidth="18" strokeLinecap="round" strokeDasharray={`${(Math.max(0, Math.min(100, percent)) / 100) * len} ${len}`} />
      </svg>
      <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 4, textAlign: 'center' }}>
        <Typography sx={{ fontSize: 34, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em' }}>{percent}%</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600 }}>Full compliance readiness</Typography>
      </Box>
    </Box>
  );
}

function Ring({ percent = 0, color, label, ready, total }) {
  return (
    <Stack alignItems="center" spacing={1}>
      <Box sx={{ position: 'relative', width: 128, height: 128, borderRadius: '50%', background: `conic-gradient(${color} 0deg ${percent * 3.6}deg, #e5e7eb ${percent * 3.6}deg 360deg)` }}>
        <Box sx={{ position: 'absolute', inset: 13, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1 }}>{percent}%</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', fontWeight: 650 }}>{label}</Typography>
          </Box>
        </Box>
      </Box>
      <Typography sx={{ fontSize: 14 }}><b>{ready}</b> <Box component="span" sx={{ color: 'text.secondary' }}>/ {total} ready</Box></Typography>
    </Stack>
  );
}

function StatusBadge({ status }) {
  const s = STATUS_LOOK[status] || STATUS_LOOK.INCOMPLETE;
  const Icon = s.icon;
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ display: 'inline-flex', px: 1.1, py: 0.45, borderRadius: 2, fontWeight: 800, fontSize: 12.5, whiteSpace: 'nowrap', color: s.color, bgcolor: alpha(s.color, 0.1), border: '1px solid', borderColor: alpha(s.color, 0.25) }}>
      <Icon sx={{ fontSize: 16 }} /><span>{s.label}</span>
    </Stack>
  );
}

function Readiness({ value }) {
  const color = value >= 100 ? GREEN : value >= 85 ? AMBER : RED;
  return <Box sx={{ display: 'inline-block', minWidth: 50, textAlign: 'center', px: 1, py: 0.35, borderRadius: 1.5, fontSize: 13, fontWeight: 850, color, bgcolor: alpha(color, 0.13) }}>{value}%</Box>;
}

function Verdict({ result }) {
  if (!result) return <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" spacing={0.6} alignItems="center">
        {result.eligible ? <CheckCircleIcon sx={{ fontSize: 17, color: GREEN }} /> : <ErrorIcon sx={{ fontSize: 17, color: RED }} />}
        <Typography sx={{ fontSize: 13, fontWeight: 800, color: result.eligible ? GREEN : RED }}>{result.eligible ? 'Ready' : 'Blocked'}</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{result.passed}/{result.total} pass</Typography>
      </Stack>
      {!result.eligible && result.blockers?.[0] && (
        <Typography sx={{ fontSize: 12, color: RED, maxWidth: 340 }} noWrap title={result.blockers.join('\n')}>
          {result.blockers[0]}{result.blockers.length > 1 ? ` · +${result.blockers.length - 1} more` : ''}
        </Typography>
      )}
    </Box>
  );
}

const TABS = [
  { key: 'overview', label: 'Overview', icon: DashboardIcon },
  { key: 'local', label: 'Local Readiness', icon: PlaceIcon },
  { key: 'transit', label: 'Transit Readiness', icon: PublicIcon },
  { key: 'expiries', label: 'Expiries', icon: EventIcon },
];

/** The table's columns, for the column picker; what the row is cannot be hidden. */
export const COMBINATION_COLUMNS = [
  { key: 'identity', label: 'Truck', group: 'Details', locked: true },
  { key: 'trailer', label: 'Trailer', group: 'Details' },
  { key: 'driver', label: 'Driver', group: 'Details' },
  { key: 'coordinator', label: 'Transport Coordinator', group: 'Details' },
  { key: 'operation', label: 'Operation', group: 'Status' },
  { key: 'status', label: 'Compliance Status', group: 'Status' },
  { key: 'readiness', label: 'Readiness', group: 'Status' },
  { key: 'issues', label: 'Issues', group: 'Status' },
  { key: 'nextExpiry', label: 'Next Expiry', group: 'Status' },
];

/**
 * @param onOpenTruck   (id) → the truck's compliance page
 * @param onOpenTrailer (id) → the trailer's compliance page
 * @param onOpenDriver  (id) → the driver's compliance page
 * @param version       changes when the Compliance page reloads, so this re-reads
 */
export default function FullComplianceBoard({ onOpenTruck, onOpenTrailer, onOpenDriver, version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('overview');
  const [filters, setFilters] = useState({ search: '', status: '', operation: '', coordinator: '' });
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [menu, setMenu] = useState(null);
  const { hidden, setHidden, status: columnsStatus } = useTableColumns('compliance.combinations');
  const on = (key) => !hidden.has(key);

  const load = (fresh = false) => {
    setBusy(true); setError('');
    return api.get('/fleet/compliance/combinations', { params: fresh ? { fresh: 1 } : {}, _silent: true })
      .then((r) => setData(r.data?.data || null))
      .catch((e) => setError(e?.response?.data?.message || 'Could not load the combinations.'))
      .finally(() => setBusy(false));
  };
  useEffect(() => { load(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => data?.rows || [], [data]);
  const coordinators = useMemo(() => [...new Set(rows.map((r) => r.coordinatorName).filter(Boolean))].sort(), [rows]);
  const visible = useMemo(() => {
    let list = filterCombinations(rows, filters);
    if (tab === 'local') list = [...list].sort((a, b) => Number(a.local?.eligible) - Number(b.local?.eligible));
    if (tab === 'transit') list = [...list].sort((a, b) => Number(a.transit?.eligible) - Number(b.transit?.eligible));
    if (tab === 'expiries') list = list.filter((r) => r.nextExpiryDays != null && r.nextExpiryDays <= 90).sort((a, b) => a.nextExpiryDays - b.nextExpiryDays);
    return list;
  }, [rows, filters, tab]);
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * perPage, current * perPage);
  const set = (key) => (e) => { setFilters((f) => ({ ...f, [key]: e.target.value })); setPage(1); };
  const filtered = Object.values(filters).some(Boolean);

  const exportCsv = () => {
    const blob = new Blob([combinationsCsv(visible)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `full-compliance-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (error && !data) return <Alert severity="error" action={<Button color="inherit" onClick={() => load()}>Try again</Button>}>{error}</Alert>;
  if (!data) {
    return (
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, 1fr)' } }}>{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} variant="rounded" height={78} />)}</Box>
        <Skeleton variant="rounded" height={230} /><Skeleton variant="rounded" height={420} />
      </Stack>
    );
  }
  if (data.needsCompany) return <Alert severity="info">Choose a company to see its combinations.</Alert>;

  const s = data.summary;
  const legend = [
    ['COMPLIANT', s.COMPLIANT], ['EXPIRING', s.EXPIRING], ['NOT_COMPLIANT', s.NOT_COMPLIANT], ['INCOMPLETE', s.INCOMPLETE],
  ];
  const assetBars = [
    [LocalShippingIcon, 'Trucks', s.nonCompliantBy.trucks],
    [RvHookupIcon, 'Trailers', s.nonCompliantBy.trailers],
    [PersonIcon, 'Drivers', s.nonCompliantBy.drivers],
  ];
  const selectSx = { minWidth: 170, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } };
  const colCount = 3 + COMBINATION_COLUMNS.filter((c) => !c.locked && on(c.key)).length;

  return (
    <Box>
      {/* ── Tabs ── */}
      <Glass sx={{ px: 1, mb: 2, display: 'flex', overflowX: 'auto' }}>
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key;
          return (
            <ButtonBase
              key={key} onClick={() => { setTab(key); setPage(1); }} aria-pressed={active}
              sx={{ flexShrink: 0, gap: 0.9, px: 2, py: 1.5, fontSize: 14.5, fontWeight: active ? 800 : 650, color: active ? 'primary.main' : 'text.secondary', borderBottom: '3px solid', borderColor: active ? 'primary.main' : 'transparent' }}
            >
              <Icon sx={{ fontSize: 20 }} />{label}
            </ButtonBase>
          );
        })}
      </Glass>

      {/* ── Five figures ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, minmax(0, 1fr))' } }}>
        <Kpi icon={LayersIcon} color="#2563eb" label="Total Combinations" value={s.total} hint="One per truck: the truck, its hooked trailer and its driver." />
        <Kpi icon={VerifiedIcon} color={GREEN} label="Fully Compliant" value={s.COMPLIANT} percent={s.percent.COMPLIANT} hint="Every required document of all three is in date." />
        <Kpi icon={ScheduleIcon} color={AMBER} label="Expiring (≤ 30 days)" value={s.EXPIRING} percent={s.percent.EXPIRING} hint="Nothing is out, but something runs out soon." />
        <Kpi icon={CancelIcon} color={RED} label="Not Compliant" value={s.NOT_COMPLIANT} percent={s.percent.NOT_COMPLIANT} hint="A required document is expired, missing or rejected." />
        <Kpi icon={SyncProblemIcon} color={VIOLET} label="Incomplete Setup" value={s.INCOMPLETE} percent={s.percent.INCOMPLETE} hint="No trailer hooked, or no driver assigned." />
      </Box>

      {/* ── Readiness ── */}
      {tab === 'overview' && (
        <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr)' } }}>
          <Glass sx={{ p: 2.25 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 16, mb: 1 }}>Overall Readiness</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems="center">
              <Gauge percent={s.readinessPercent} color={s.readinessPercent >= 80 ? GREEN : s.readinessPercent >= 50 ? AMBER : RED} />
              <Stack spacing={1} sx={{ flex: 1, width: '100%' }}>
                {legend.map(([key, value]) => {
                  const look = STATUS_LOOK[key]; const Icon = look.icon;
                  return (
                    <ButtonBase key={key} onClick={() => { setFilters((f) => ({ ...f, status: key })); setPage(1); }} sx={{ justifyContent: 'space-between', borderRadius: 1.5, px: 0.5, py: 0.25, '&:hover': { bgcolor: alpha(look.color, 0.06) } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><Icon sx={{ fontSize: 18, color: look.color }} /><Typography sx={{ fontSize: 13.5 }}>{look.label}</Typography></Stack>
                      <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{value}</Typography>
                    </ButtonBase>
                  );
                })}
                <Stack direction="row" justifyContent="space-between" sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider', px: 0.5 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>Total Combinations</Typography>
                  <Typography sx={{ fontSize: 14, fontWeight: 900 }}>{s.total}</Typography>
                </Stack>
              </Stack>
            </Stack>
          </Glass>
          <Glass sx={{ p: 2.25 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 16, mb: 1.5 }}>Readiness by Operation</Typography>
            <Stack direction="row" justifyContent="space-around" flexWrap="wrap" useFlexGap spacing={2}>
              <ButtonBase onClick={() => setTab('local')} sx={{ borderRadius: 3, p: 0.5 }}><Ring percent={s.local.percent} color={GREEN} label="Local" ready={s.local.ready} total={s.total} /></ButtonBase>
              <ButtonBase onClick={() => setTab('transit')} sx={{ borderRadius: 3, p: 0.5 }}><Ring percent={s.transit.percent} color="#2563eb" label="Transit" ready={s.transit.ready} total={s.total} /></ButtonBase>
            </Stack>
          </Glass>
          <Glass sx={{ p: 2.25 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 16, mb: 0.5 }}>Non-Compliance by Asset</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.75 }}>Combinations held back by each part</Typography>
            <Stack spacing={2}>
              {assetBars.map(([Icon, label, v]) => (
                <Stack key={label} direction="row" spacing={1.25} alignItems="center">
                  <Icon sx={{ fontSize: 22, color: 'text.secondary' }} />
                  <Typography sx={{ fontSize: 13.5, width: 62 }}>{label}</Typography>
                  <Box sx={{ flex: 1, height: 12, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}>
                    <Box sx={{ height: '100%', width: `${Math.min(100, v.percent)}%`, minWidth: v.count ? 8 : 0, borderRadius: 99, background: `linear-gradient(90deg, ${alpha(RED, 0.65)}, ${RED})` }} />
                  </Box>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850, width: 92, textAlign: 'right' }}>{v.count} <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary' }}>({v.percent}%)</Box></Typography>
                </Stack>
              ))}
            </Stack>
          </Glass>
        </Box>
      )}
      {tab !== 'overview' && (
        <Alert severity="info" icon={tab === 'expiries' ? <EventIcon /> : tab === 'local' ? <PlaceIcon /> : <PublicIcon />} sx={{ mb: 2, borderRadius: 3 }}>
          {tab === 'local' && <><b>{s.local.ready}</b> of {s.total} combinations could go on a local trip today. Blocked ones are listed first, with what blocks them.</>}
          {tab === 'transit' && <><b>{s.transit.ready}</b> of {s.total} combinations could go on a transit trip today. Blocked ones are listed first, with what blocks them.</>}
          {tab === 'expiries' && <>Combinations with a document running out in the next 90 days, soonest first.</>}
        </Alert>
      )}

      {/* ── Filters ── */}
      <Glass sx={{ p: 1.5, mb: 1.5 }}>
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search by truck, trailer, driver or TC…" value={filters.search} onChange={set('search')} InputProps={{ startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.75, color: 'text.secondary' }} /> }} sx={{ flex: 1, minWidth: 260, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }} />
          <TextField select size="small" label="Operation" value={filters.operation} onChange={set('operation')} sx={selectSx}>
            <MenuItem value="">All (Local & Transit)</MenuItem>
            <MenuItem value="LOCAL">Ready for local</MenuItem>
            <MenuItem value="TRANSIT">Ready for transit</MenuItem>
            <MenuItem value="NONE">Not ready for either</MenuItem>
          </TextField>
          <TextField select size="small" label="Status" value={filters.status} onChange={set('status')} sx={selectSx}>
            <MenuItem value="">All status</MenuItem>
            {Object.entries(STATUS_LOOK).map(([key, look]) => <MenuItem key={key} value={key}>{look.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Transport Coordinator" value={filters.coordinator} onChange={set('coordinator')} sx={{ ...selectSx, minWidth: 210 }}>
            <MenuItem value="">All TCs</MenuItem>
            {coordinators.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
          </TextField>
          {filtered && <Button startIcon={<RestartAltIcon />} onClick={() => { setFilters({ search: '', status: '', operation: '', coordinator: '' }); setPage(1); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Reset</Button>}
          <Box sx={{ flex: { md: '0 0 auto' } }} />
          <ColumnPicker columns={COMBINATION_COLUMNS} hidden={hidden} onChange={setHidden} status={columnsStatus} />
          <Tooltip title="Rebuild now"><span><IconButton onClick={() => load(true)} disabled={busy}><RefreshIcon /></IconButton></span></Tooltip>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!visible.length} sx={{ borderRadius: 2.5, textTransform: 'none', fontWeight: 800 }}>Export</Button>
        </Stack>
      </Glass>

      {/* ── The combinations ── */}
      <Glass sx={{ overflow: 'hidden' }}>
        <Box sx={{ overflow: 'auto', maxHeight: { xs: 560, md: 'max(440px, calc(100vh - 280px))' } }}>
          <Box component="table" sx={{
            width: '100%', minWidth: 260 + colCount * 120, borderCollapse: 'collapse',
            '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1, py: 1.2, whiteSpace: 'nowrap', borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
            '& td': { px: 1, py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle' },
            '& tbody tr': { transition: 'background-color .12s ease' },
            '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          }}
          >
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Truck (Reg.)</th>
                {on('trailer') && <th>Trailer (Reg.)</th>}
                {on('driver') && <th>Driver</th>}
                {on('coordinator') && <th>TC</th>}
                {tab === 'local' ? <th>Local Readiness</th> : tab === 'transit' ? <th>Transit Readiness</th> : on('operation') && <th>Operation</th>}
                {on('status') && <th>Compliance Status</th>}
                {on('readiness') && <th>Readiness</th>}
                {on('issues') && <th>Issues</th>}
                {on('nextExpiry') && <th>Next Expiry</th>}
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => {
                const op = OPERATION_LOOK[row.operation] || OPERATION_LOOK.NONE;
                return (
                  <tr key={row.id}>
                    <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(current - 1) * perPage + i + 1}</Typography></td>
                    <td>
                      <ButtonBase onClick={() => onOpenTruck?.(row.truck.id)} sx={{ gap: 1.1, borderRadius: 1.5 }}>
                        <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 46, height: 30, objectFit: 'contain' }} />
                        <Typography sx={{ fontWeight: 900, fontSize: 14 }} noWrap>{row.truck.registrationNumber}</Typography>
                      </ButtonBase>
                    </td>
                    {on('trailer') && (
                      <td>
                        {row.trailer
                          ? <ButtonBase onClick={() => onOpenTrailer?.(row.trailer.id)} sx={{ gap: 1.1, borderRadius: 1.5 }}><Box component="img" src={TRAILER_PICTURE} alt="" aria-hidden sx={{ width: 56, height: 22, objectFit: 'contain' }} /><Typography sx={{ fontWeight: 800, fontSize: 14 }} noWrap>{row.trailer.registrationNumber}</Typography></ButtonBase>
                          : <Typography sx={{ fontSize: 13, color: VIOLET, fontWeight: 700 }}>No trailer hooked</Typography>}
                      </td>
                    )}
                    {on('driver') && (
                      <td>
                        {row.driver
                          ? <ButtonBase onClick={() => onOpenDriver?.(row.driver.id)} sx={{ gap: 1, borderRadius: 1.5, maxWidth: 230 }}><Box component="img" src={DRIVER_AVATAR} alt="" aria-hidden sx={{ width: 30, height: 30, borderRadius: '50%', flexShrink: 0 }} /><Typography sx={{ fontWeight: 700, fontSize: 13.5 }} noWrap title={row.driver.name}>{row.driver.name}</Typography></ButtonBase>
                          : <Typography sx={{ fontSize: 13, color: VIOLET, fontWeight: 700 }}>No driver</Typography>}
                      </td>
                    )}
                    {on('coordinator') && <td><Typography sx={{ fontSize: 13 }} noWrap>{row.coordinatorName || '—'}</Typography></td>}
                    {tab === 'local' ? <td><Verdict result={row.local} /></td>
                      : tab === 'transit' ? <td><Verdict result={row.transit} /></td>
                        : on('operation') && (
                          <td>
                            <Tooltip title={row.operation === 'TRANSIT' ? 'Ready for local and transit' : row.operation === 'LOCAL' ? 'Ready for local only' : 'Blocked for both'}>
                              <Box sx={{ display: 'inline-block', px: 1.1, py: 0.35, borderRadius: 1.5, fontSize: 12.5, fontWeight: 800, color: op.color, bgcolor: alpha(op.color, 0.1), border: '1px solid', borderColor: alpha(op.color, 0.3) }}>{op.label}</Box>
                            </Tooltip>
                          </td>
                        )}
                    {on('status') && <td><StatusBadge status={row.status} /></td>}
                    {on('readiness') && <td><Readiness value={row.readiness} /></td>}
                    {on('issues') && (
                      <td>
                        {row.issues?.length
                          ? <Typography sx={{ fontSize: 13, fontWeight: 650, color: row.issues[0].status === 'EXPIRING' ? '#b45309' : RED, maxWidth: 260 }} noWrap title={row.issues.map((x) => x.text).join('\n')}>{row.issues[0].text}{row.issues.length > 1 ? ` +${row.issues.length - 1}` : ''}</Typography>
                          : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{row.status === 'INCOMPLETE' ? (!row.trailer ? 'Hook a trailer' : 'Assign a driver') : '—'}</Typography>}
                      </td>
                    )}
                    {on('nextExpiry') && <td><Typography sx={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{fmt(row.nextExpiryDate)}</Typography></td>}
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <Tooltip title="Open the truck"><IconButton size="small" onClick={() => onOpenTruck?.(row.truck.id)} sx={{ color: 'primary.main' }}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
                      <IconButton size="small" aria-label={`More for ${row.truck.registrationNumber}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row })}><MoreHorizIcon fontSize="small" /></IconButton>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={20}><Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>{busy ? 'Loading combinations…' : 'No combinations match these filters.'}</Typography></td></tr>}
            </tbody>
          </Box>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Showing {visible.length ? (current - 1) * perPage + 1 : 0} – {Math.min(current * perPage, visible.length)} of {visible.length} combinations
          </Typography>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Rows per page:</Typography>
            <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 84 }}>
              {[10, 25, 50, 100].map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
            </TextField>
            <Pagination count={pages} page={current} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" size="small" />
          </Stack>
        </Stack>
      </Glass>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { const r = menu.row; setMenu(null); onOpenTruck?.(r.truck.id); }}><ListItemIcon><LocalShippingIcon fontSize="small" /></ListItemIcon><ListItemText>Open truck {menu?.row.truck.registrationNumber}</ListItemText></MenuItem>
        {menu?.row.trailer && <MenuItem onClick={() => { const r = menu.row; setMenu(null); onOpenTrailer?.(r.trailer.id); }}><ListItemIcon><RvHookupIcon fontSize="small" /></ListItemIcon><ListItemText>Open trailer {menu.row.trailer.registrationNumber}</ListItemText></MenuItem>}
        {menu?.row.driver && <MenuItem onClick={() => { const r = menu.row; setMenu(null); onOpenDriver?.(r.driver.id); }}><ListItemIcon><PersonIcon fontSize="small" /></ListItemIcon><ListItemText>Open driver {menu.row.driver.name}</ListItemText></MenuItem>}
      </Menu>
    </Box>
  );
}
