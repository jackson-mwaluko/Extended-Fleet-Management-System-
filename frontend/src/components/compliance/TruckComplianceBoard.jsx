/*
 * Compliance → Trucks (and → Trailers, with kind="trailer"): every truck or
 * trailer, its documents and when the next one runs out. A trailer's row shows
 * its type and the truck it is hooked to; its driver and coordinator are that
 * truck's.
 *
 * Top to bottom: five figures (total, compliant, expiring, overdue / missing,
 * due for renewal in 90 days); the fleet's compliance as a ring, the trend
 * (coming soon — no month-by-month history is recorded yet) and how each
 * document stands across the fleet; then the register itself — quick tabs,
 * filters, and one row per truck with each of the company's compliance
 * documents as a column (Insurance, LATRA, COMESA, Safety Sticker… whatever
 * the company requires), the driver, the transport coordinator, the next
 * expiry and the days left.
 *
 * Presentational: the page hands in the rows and the actions (open a record,
 * add one, export, verify), so this owns only what is on screen — filters,
 * selection and paging.
 */
import { useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, IconButton, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem,
  Pagination, Popover, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HighlightOffIcon from '@mui/icons-material/HighlightOffOutlined';
import EventRepeatIcon from '@mui/icons-material/EventRepeatOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import PersonIcon from '@mui/icons-material/PersonOutline';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SearchIcon from '@mui/icons-material/Search';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import VerifiedIcon from '@mui/icons-material/Verified';
import ViewColumnIcon from '@mui/icons-material/ViewColumnOutlined';
import { useTableColumns } from '../../utils/tableColumns.js';
import { Glass } from '../dashboard/commandUi.jsx';
import { ComplianceTrendSoon } from '../dashboard/complianceDeck.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';

const OVERDUE = new Set(['EXPIRED', 'MISSING', 'REJECTED']);
const fmt = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const makeModelOf = (r) => [r.make, r.model].filter(Boolean).join(' ');

/** The avatar every driver row wears — the company has no driver photos. */
export const DRIVER_AVATAR = '/images/driver-avatar.webp';

/** What differs between the trucks', the trailers' and the drivers' registers. */
export const KINDS = {
  truck: {
    one: 'truck', many: 'trucks', Many: 'Trucks', icon: LocalShippingIcon, picture: TRACTOR_PICTURE, thumb: { width: 46, height: 30 },
    registration: 'Registration (Truck)', typeLabel: 'Make / Model', anyType: 'All makes', typeOf: makeModelOf,
    search: 'Search truck, driver, TC…', titleOf: (r) => r.registrationNumber,
  },
  trailer: {
    one: 'trailer', many: 'trailers', Many: 'Trailers', icon: RvHookupIcon, picture: TRAILER_PICTURE,
    registration: 'Registration (Trailer)', typeLabel: 'Type', anyType: 'All types',
    typeOf: (r) => (r.trailerType ? pretty(r.trailerType) : makeModelOf(r)),
    search: 'Search trailer, truck, driver, TC…', hooked: true, titleOf: (r) => r.registrationNumber,
  },
  // A driver is a person: name, ID and phone instead of a registration, and
  // the truck they drive instead of a driver.
  driver: {
    one: 'driver', many: 'drivers', Many: 'Drivers', icon: PeopleIcon, picture: DRIVER_AVATAR,
    typeLabel: 'Type', anyType: 'All', typeOf: () => '',
    search: 'Search driver (name, licence, ID, phone)…', person: true, titleOf: (r) => r.name,
  },
};

/** Which quick tab a truck belongs to. */
export function truckBucket(row) {
  if (row.overallStatus === 'COMPLIANT') return 'COMPLIANT';
  if (row.overallStatus === 'EXPIRING') return 'EXPIRING';
  if (OVERDUE.has(row.overallStatus)) return 'OVERDUE';
  return 'UNVERIFIED';
}

/** The register's headline figures. */
export function truckFigures(rows = []) {
  const count = (b) => rows.filter((r) => truckBucket(r) === b).length;
  return {
    total: rows.length,
    compliant: count('COMPLIANT'),
    expiring: count('EXPIRING'),
    overdue: count('OVERDUE'),
    unverified: count('UNVERIFIED'),
    // Not yet late, but something runs out within 90 days.
    dueForRenewal: rows.filter((r) => r.nextExpiryDays != null && r.nextExpiryDays >= 0 && r.nextExpiryDays <= 90).length,
  };
}

/** How each required document stands across the fleet: share valid (in date, verified or not). */
export function documentCoverage(rows = [], reqs = [], itemFor) {
  return reqs.map((req) => {
    const valid = rows.filter((row) => ['VALID', 'EXPIRING', 'UNVERIFIED'].includes(itemFor(row, req)?.status)).length;
    return { id: req.id, label: req.displayLabel || req.label || req.typeCode, percent: pct(valid, rows.length), valid };
  });
}

/** The ring's colours as a conic gradient, each part its share of the fleet. */
export function ringGradient(parts = [], total = 0) {
  if (!total) return '#e5e7eb';
  let at = 0;
  const stops = parts.filter((p) => p.value > 0).map((p) => {
    const from = at; at += (p.value / total) * 360;
    return `${p.color} ${from}deg ${at}deg`;
  });
  return `conic-gradient(${stops.join(', ')}${at < 360 ? `, #e5e7eb ${at}deg 360deg` : ''})`;
}

const STATUS_STYLE = {
  COMPLIANT: { label: 'Compliant', tone: 'success', icon: CheckCircleIcon },
  EXPIRING: { label: 'Expiring', tone: 'warning', icon: ScheduleIcon },
  EXPIRED: { label: 'Overdue', tone: 'error', icon: HighlightOffIcon },
  MISSING: { label: 'Missing', tone: 'error', icon: ErrorOutlineIcon },
  REJECTED: { label: 'Rejected', tone: 'error', icon: HighlightOffIcon },
  UNVERIFIED: { label: 'Unverified', tone: 'info', icon: HelpOutlineIcon },
};

function StatusBadge({ status }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.UNVERIFIED;
  const Icon = s.icon;
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{
      display: 'inline-flex', px: 1.1, py: 0.45, borderRadius: 2, fontWeight: 800, fontSize: 13,
      color: `${s.tone}.dark`, bgcolor: (t) => alpha(t.palette[s.tone].main, 0.12),
    }}
    >
      <Icon sx={{ fontSize: 17, color: `${s.tone}.main` }} /><span>{s.label}</span>
    </Stack>
  );
}

function DaysLeft({ days }) {
  if (days == null) return <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>;
  const tone = days < 0 ? 'error' : days <= 30 ? 'warning' : 'success';
  return (
    <Box sx={{ display: 'inline-block', whiteSpace: 'nowrap', px: 1, py: 0.3, borderRadius: 1.5, fontSize: 12.5, fontWeight: 800, color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.13) }}>
      {days < 0 ? `${days} days` : `${days} days`}
    </Box>
  );
}

function Kpi({ icon: Icon, tone, label, value, chip, chipTone }) {
  return (
    <Glass sx={{ px: 1.5, py: 1.2, display: 'flex', alignItems: 'center', gap: 1.2, minWidth: 0 }}>
      <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: 21 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: 'text.secondary' }} noWrap title={label}>{label}</Typography>
        <Stack direction="row" spacing={0.8} alignItems="center" sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 22, fontWeight: 850, letterSpacing: '-0.03em', lineHeight: 1.15 }}>{value}</Typography>
          {chip && (
            <Box sx={{ px: 0.8, py: 0.1, borderRadius: 1.5, fontSize: 11.5, fontWeight: 800, color: `${chipTone || tone}.dark`, bgcolor: (t) => alpha(t.palette[chipTone || tone].main, 0.13), whiteSpace: 'nowrap' }}>
              {chip}
            </Box>
          )}
        </Stack>
      </Box>
    </Glass>
  );
}

const TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'COMPLIANT', label: 'Compliant' },
  { key: 'EXPIRING', label: 'Expiring' },
  { key: 'OVERDUE', label: 'Overdue' },
  { key: 'UNVERIFIED', label: 'Unverified' },
];

const reqCode = (r) => String(r.typeCode || r.kind || r.id);
const reqLabel = (r) => r.displayLabel || r.label || reqCode(r);

/**
 * The documents to show as columns. Normally the company's requirements; if
 * those have not arrived (or could not be read) the documents on the rows
 * themselves, so the register never shows none when the rows have some.
 */
export function documentColumns(reqs = [], rows = []) {
  if (reqs.length) return reqs;
  const seen = new Map();
  for (const row of rows) for (const item of row.items || []) {
    const code = item.typeCode || item.kind;
    if (code && !seen.has(code)) seen.set(code, { id: code, typeCode: code, displayLabel: item.label || code });
  }
  return [...seen.values()];
}

/**
 * Every column a register can show, in order, for the column picker. The
 * first (what the row is) cannot be hidden; each document is its own
 * `doc:<code>` column, so a new document the company starts requiring shows
 * by default.
 */
export function boardColumns(K, reqs = []) {
  const details = K.person
    ? [['driverId', 'Driver ID'], ['phone', 'Phone'], ['truck', 'Truck'], ['licence', 'Licence No.'], ['passport', 'Passport No.']]
    : [['type', K.typeLabel], ...(K.hooked ? [['hooked', 'Hooked Truck']] : [])];
  return [
    { key: 'identity', label: K.person ? 'Driver' : K.registration, group: 'Details', locked: true },
    ...details.map(([key, label]) => ({ key, label, group: 'Details' })),
    ...reqs.map((r) => ({ key: `doc:${reqCode(r)}`, label: reqLabel(r), group: 'Documents' })),
    ...(K.person ? [] : [{ key: 'driver', label: 'Assigned Driver', group: 'Details' }]),
    { key: 'coordinator', label: 'Transport Coordinator', group: 'Details' },
    { key: 'compliance', label: 'Compliance', group: 'Status' },
    { key: 'nextExpiry', label: 'Next Expiry', group: 'Status' },
    { key: 'daysLeft', label: 'Days Left', group: 'Status' },
  ];
}

/** The "Columns" picker: tick what to see; saved to the person's account. */
export function ColumnPicker({ columns, hidden, onChange, status }) {
  const [anchor, setAnchor] = useState(null);
  const shownCount = columns.filter((c) => !hidden.has(c.key)).length;
  const toggle = (key) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange([...next]);
  };
  const groups = ['Details', 'Documents', 'Status'].map((g) => [g, columns.filter((c) => c.group === g)]).filter(([, list]) => list.length);
  return (
    <>
      <Button
        size="small" variant="outlined" color="inherit" startIcon={<ViewColumnIcon sx={{ fontSize: 17 }} />}
        onClick={(e) => setAnchor(e.currentTarget)} aria-haspopup="dialog"
        sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 750, borderColor: 'divider', px: 1.5 }}
      >
        Columns <Box component="span" sx={{ ml: 0.6, px: 0.7, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{shownCount}/{columns.length}</Box>
      </Button>
      <Popover
        open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { mt: 1, width: 300, borderRadius: 3, p: 1.5, maxHeight: 520 } } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
          <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Show columns</Typography>
          <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: status === 'error' ? 'error.main' : 'text.secondary' }}>
            {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved to your account' : status === 'error' ? 'Not saved — kept on this device' : ''}
          </Typography>
        </Stack>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 1 }}>Untick what you do not need. Your choice is kept for next time.</Typography>
        {groups.map(([group, list]) => (
          <Box key={group} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.25 }}>{group}</Typography>
            {list.map((c) => (
              <Stack
                key={c.key} component="label" direction="row" alignItems="center"
                sx={{ mx: -0.5, px: 0.5, borderRadius: 1.5, cursor: c.locked ? 'default' : 'pointer', '&:hover': { bgcolor: (t) => (c.locked ? 'transparent' : alpha(t.palette.primary.main, 0.05)) } }}
              >
                <Checkbox size="small" checked={!hidden.has(c.key)} disabled={c.locked} onChange={() => toggle(c.key)} inputProps={{ 'aria-label': `Show ${c.label}` }} sx={{ p: 0.6 }} />
                <Typography sx={{ fontSize: 13.5, fontWeight: 600, color: c.locked ? 'text.secondary' : 'text.primary' }} noWrap>{c.label}</Typography>
                {c.locked && <Typography sx={{ ml: 'auto', fontSize: 11, color: 'text.disabled' }}>always shown</Typography>}
              </Stack>
            ))}
          </Box>
        ))}
        <Stack direction="row" spacing={1} sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
          <Button size="small" onClick={() => onChange([])} sx={{ textTransform: 'none', fontWeight: 750 }}>Show all</Button>
          <Box sx={{ flex: 1 }} />
          <Button size="small" variant="contained" disableElevation onClick={() => setAnchor(null)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: 2 }}>Done</Button>
        </Stack>
      </Popover>
    </>
  );
}

/**
 * @param rows          the trucks' compliance rows
 * @param reqs          the company's active truck requirements (one column each)
 * @param itemFor       (row, req) → that document's state on the truck
 * @param ExpiryCell    how a document's expiry is drawn
 * @param onOpen        (row) → open the truck's compliance record
 * @param onAdd         (row?) → add / renew a document (for that truck, or any)
 * @param onExport      (format) → 'pdf' | 'word' | 'xlsx'
 * @param pendingIds    (row) → its documents waiting for verification
 * @param onVerify      (documentIds, label) → verify them
 */
export default function TruckComplianceBoard({
  rows = [], reqs: requiredDocs = [], itemFor, ExpiryCell, loading, onOpen, onAdd, onRefresh, onExport, exporting,
  canManage, canVerify, pendingIds = () => [], onVerify, verifyBusy, onImport, kind = 'truck',
}) {
  const K = KINDS[kind] || KINDS.truck;
  // Which columns this person shows, saved to their account per register.
  const { hidden, setHidden, status: columnsStatus } = useTableColumns(`compliance.${K.many}`);
  const reqs = useMemo(() => documentColumns(requiredDocs, rows), [requiredDocs, rows]);
  const columns = useMemo(() => boardColumns(K, reqs), [K, reqs]);
  const on = (key) => !hidden.has(key);
  const shownReqs = reqs.filter((r) => on(`doc:${reqCode(r)}`));
  const [tab, setTab] = useState('ALL');
  const [search, setSearch] = useState('');
  const [makeModel, setMakeModel] = useState('');
  const [coordinator, setCoordinator] = useState('');
  const [documentGap, setDocumentGap] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [selected, setSelected] = useState({});
  const [menu, setMenu] = useState(null); // { anchor, row }

  const figures = useMemo(() => truckFigures(rows), [rows]);
  const coverage = useMemo(() => documentCoverage(rows, reqs, itemFor), [rows, reqs, itemFor]);
  const makeModels = useMemo(() => [...new Set(rows.map(K.typeOf).filter(Boolean))].sort(), [rows, K]);
  const coordinators = useMemo(() => [...new Set(rows.map((r) => r.coordinatorName).filter(Boolean))].sort(), [rows]);
  const tabCount = (key) => (key === 'ALL' ? rows.length : rows.filter((r) => truckBucket(r) === key).length);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab !== 'ALL' && truckBucket(r) !== tab) return false;
      if (makeModel && K.typeOf(r) !== makeModel) return false;
      if (coordinator && r.coordinatorName !== coordinator) return false;
      if (documentGap) {
        const req = reqs.find((x) => String(x.id) === documentGap);
        const state = req ? itemFor(r, req)?.status : null;
        if (!req || ['VALID'].includes(state)) return false;
      }
      if (q && ![r.registrationNumber, r.make, r.model, r.trailerType, r.hookedTruckNumber, r.driverName, r.name, r.employeeNumber, r.phone, r.licenceNumber, r.passportNumber, r.coordinatorName, r.companyName, r.chassisNumber].some((v) => String(v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, tab, makeModel, coordinator, documentGap, search, reqs, itemFor, K]);

  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * perPage, current * perPage);
  const filtered = tab !== 'ALL' || makeModel || coordinator || documentGap || search;
  const reset = () => { setTab('ALL'); setMakeModel(''); setCoordinator(''); setDocumentGap(''); setSearch(''); setPage(1); };
  const pick = (setter) => (e) => { setter(e.target.value); setPage(1); };

  const selectable = shown.filter((r) => pendingIds(r).length);
  const checkedRows = visible.filter((r) => selected[r.id] && pendingIds(r).length);
  const checkedIds = [...new Set(checkedRows.flatMap(pendingIds))];
  const allPending = [...new Set(visible.flatMap(pendingIds))];

  const donut = [
    { key: 'COMPLIANT', name: 'Compliant', value: figures.compliant, color: '#16a34a' },
    { key: 'EXPIRING', name: 'Expiring (≤ 30 days)', value: figures.expiring, color: '#f59e0b' },
    { key: 'OVERDUE', name: 'Overdue / Missing', value: figures.overdue, color: '#dc2626' },
    { key: 'UNVERIFIED', name: 'Awaiting verification', value: figures.unverified, color: '#3b82f6' },
  ].filter((p) => p.value > 0 || p.key !== 'UNVERIFIED');

  const selectSx = { minWidth: 170, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } };

  return (
    <Box>
      {/* ── Five figures ────────────────────────────────────────────── */}
      {/* All five on one line from tablet width up. */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, minmax(0, 1fr))' } }}>
        <Kpi icon={K.icon} tone="primary" label={`Total ${K.Many}`} value={loading && !rows.length ? '…' : figures.total} />
        <Kpi icon={VerifiedUserIcon} tone="success" label="Compliant" value={figures.compliant} chip={`${pct(figures.compliant, figures.total)}%`} />
        <Kpi icon={ScheduleIcon} tone="warning" label="Expiring (≤ 30 days)" value={figures.expiring} chip={`${pct(figures.expiring, figures.total)}%`} />
        <Kpi icon={HighlightOffIcon} tone="error" label="Overdue / Missing" value={figures.overdue} chip={`${pct(figures.overdue, figures.total)}%`} />
        <Kpi icon={EventRepeatIcon} tone="secondary" label="Due for Renewal" value={figures.dueForRenewal} chip="Next 90 days" chipTone="secondary" />
      </Box>

      {/* ── Ring, trend, documents ──────────────────────────────────── */}
      <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)' } }}>
        <Glass sx={{ p: 2.2 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 16, mb: 1 }}>{K.person ? 'Driver Compliance' : 'Fleet Compliance'}</Typography>
          <Stack direction="row" spacing={2} alignItems="center">
            {/* A ring drawn with a conic gradient: no chart library, nothing to measure. */}
            <Box sx={{ position: 'relative', width: 150, height: 150, flexShrink: 0, borderRadius: '50%', background: ringGradient(donut, figures.total) }}>
              <Box sx={{ position: 'absolute', inset: 18, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                <Box>
                  <Typography sx={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>{pct(figures.compliant, figures.total)}%</Typography>
                  <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Compliant</Typography>
                </Box>
              </Box>
            </Box>
            <Stack spacing={1.2} sx={{ flex: 1, minWidth: 0 }}>
              {donut.map((p) => (
                <Stack key={p.key} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                    <Box sx={{ width: 11, height: 11, borderRadius: '3px', bgcolor: p.color, flexShrink: 0 }} />
                    <Typography sx={{ fontSize: 13 }} noWrap>{p.name}</Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 13, fontWeight: 800, flexShrink: 0 }}>
                    {p.value} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({pct(p.value, figures.total)}%)</Box>
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Stack>
        </Glass>
        <ComplianceTrendSoon title="Compliance Trend (Last 6 Months)" currentPercent={pct(figures.compliant, figures.total)} message={`Month-by-month ${K.one} compliance will appear here once history is recorded.`} standing={K.person ? "Today the drivers stand at" : "Today the fleet stands at"} />
        <Glass sx={{ p: 2.2 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 16, mb: 1.4 }}>Compliance by Document</Typography>
          <Stack spacing={1.3}>
            {coverage.map((doc) => (
              <Stack key={doc.id} direction="row" spacing={1.2} alignItems="center">
                <Typography sx={{ fontSize: 13, width: '42%', flexShrink: 0 }} noWrap title={doc.label}>{doc.label}</Typography>
                <LinearProgress variant="determinate" value={doc.percent} sx={{ flex: 1, height: 9, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }} />
                <Typography sx={{ fontSize: 13, fontWeight: 800, width: 40, textAlign: 'right' }}>{doc.percent}%</Typography>
              </Stack>
            ))}
            {!coverage.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No {K.one} documents are required yet.</Typography>}
          </Stack>
        </Glass>
      </Box>

      {/* ── Tabs and filters ────────────────────────────────────────── */}
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        {TABS.filter((t) => t.key !== 'UNVERIFIED' || tabCount('UNVERIFIED') > 0).map((t) => {
          const active = tab === t.key;
          return (
            <Button
              key={t.key}
              onClick={() => { setTab(t.key); setPage(1); }}
              variant={active ? 'contained' : 'outlined'}
              disableElevation
              aria-pressed={active}
              sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, px: 2, ...(active ? {} : { color: 'text.primary', borderColor: 'divider', bgcolor: 'background.paper' }) }}
            >
              {t.key === 'ALL' ? `All ${K.Many}` : t.label} ({tabCount(t.key)})
            </Button>
          );
        })}
        <Box sx={{ flex: 1 }} />
        <TextField size="small" placeholder={K.search} value={search} onChange={pick(setSearch)} InputProps={{ startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.75, color: 'text.secondary' }} /> }} sx={{ minWidth: K.person ? 320 : 220, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }} />
        {makeModels.length > 0 && (
          <TextField select size="small" label={K.typeLabel} value={makeModel} onChange={pick(setMakeModel)} sx={selectSx}>
            <MenuItem value="">{K.anyType}</MenuItem>
            {makeModels.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
          </TextField>
        )}
        <TextField select size="small" label="Transport Coordinator" value={coordinator} onChange={pick(setCoordinator)} sx={{ ...selectSx, minWidth: 200 }}>
          <MenuItem value="">All coordinators</MenuItem>
          {coordinators.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Document gap" value={documentGap} onChange={pick(setDocumentGap)} sx={selectSx}>
          <MenuItem value="">Any document</MenuItem>
          {reqs.map((r) => <MenuItem key={r.id} value={String(r.id)}>{r.displayLabel || r.label}</MenuItem>)}
        </TextField>
        {filtered && <Button startIcon={<RestartAltIcon />} onClick={reset} sx={{ textTransform: 'none', fontWeight: 700 }}>Reset</Button>}
        {canManage && (
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => onAdd?.()} sx={{ borderRadius: 2.5, textTransform: 'none', fontWeight: 800, px: 2 }}>
            Add Record
          </Button>
        )}
      </Stack>

      {/* ── The register ────────────────────────────────────────────── */}
      <Glass sx={{ overflow: 'hidden' }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            <b>{visible.length}</b> of {rows.length} {K.many} · {reqs.length} documents tracked
          </Typography>
          <Box sx={{ flex: 1 }} />
          {canVerify && (
            <>
              <Button size="small" color="success" variant="outlined" startIcon={<VerifiedIcon sx={{ fontSize: 16 }} />} disabled={verifyBusy || !allPending.length} onClick={() => onVerify(allPending, `the ${visible.length} ${K.many} shown`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>
                Verify all ({allPending.length})
              </Button>
              <Button size="small" color="success" variant="contained" disableElevation disabled={verifyBusy || !checkedIds.length} onClick={() => onVerify(checkedIds, `${checkedRows.length} selected ${K.many}`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>
                Verify checked ({checkedIds.length})
              </Button>
            </>
          )}
          {onImport && <Tooltip title="Import from a spreadsheet"><IconButton size="small" onClick={onImport}><UploadFileIcon fontSize="small" /></IconButton></Tooltip>}
          <ColumnPicker columns={columns} hidden={hidden} onChange={setHidden} status={columnsStatus} />
          <Tooltip title="Refresh"><IconButton size="small" onClick={onRefresh}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
          <Stack direction="row" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 999, overflow: 'hidden' }}>
            {[['pdf', 'PDF'], ['word', 'Word'], ['xlsx', 'Excel']].map(([format, label], i) => (
              <Button key={format} size="small" color="inherit" startIcon={i === 0 ? <DownloadIcon sx={{ fontSize: 16 }} /> : null} disabled={!!exporting} onClick={() => onExport(format)} sx={{ minWidth: 0, px: 1.3, borderRadius: 0, textTransform: 'none', fontWeight: 700, borderLeft: i ? '1px solid' : 'none', borderColor: 'divider' }}>
                {label}
              </Button>
            ))}
          </Stack>
        </Stack>

        {/* The rows scroll inside their own box, header pinned, so the page
            stays short and the summary above is one small scroll away. */}
        <Box sx={{ overflow: 'auto', maxHeight: { xs: 520, md: 'max(420px, calc(100vh - 300px))' } }}>
          <Box component="table" sx={{
            width: '100%', minWidth: 260 + columns.filter((c) => on(c.key)).length * 112, borderCollapse: 'collapse',
            '& th': {
              textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1, py: 1.2, whiteSpace: 'nowrap',
              borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1,
              // Opaque, so rows do not show through the pinned header.
              bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper),
            },
            '& td': { px: 1, py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle' },
            '& tbody tr': { cursor: 'pointer', transition: 'background-color .12s ease' },
            '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          }}
          >
            <thead>
              <tr>
                {canVerify && (
                  <th style={{ width: 40 }}>
                    <Checkbox
                      size="small"
                      checked={selectable.length > 0 && selectable.every((r) => selected[r.id])}
                      disabled={!selectable.length}
                      onChange={(e) => setSelected((s) => { const next = { ...s }; selectable.forEach((r) => { if (e.target.checked) next[r.id] = true; else delete next[r.id]; }); return next; })}
                      inputProps={{ 'aria-label': `Select ${K.many} with documents to verify` }}
                    />
                  </th>
                )}
                <th style={{ width: 40 }}>#</th>
                {K.person ? (
                  <><th>Driver</th>{on('driverId') && <th>Driver ID</th>}{on('phone') && <th>Phone</th>}{on('truck') && <th>Truck</th>}{on('licence') && <th>Licence No.</th>}{on('passport') && <th>Passport No.</th>}</>
                ) : (
                  <><th>{K.registration}</th>{on('type') && <th>{K.typeLabel}</th>}{K.hooked && on('hooked') && <th>Hooked Truck</th>}</>
                )}
                {shownReqs.map((r) => <th key={r.id} title={reqLabel(r)}>{reqLabel(r).replace(/\s+expiry$/i, '')}</th>)}
                {!K.person && on('driver') && <th>Assigned Driver</th>}
                {on('coordinator') && <th>Transport Coord.</th>}
                {on('compliance') && <th>Compliance</th>}
                {on('nextExpiry') && <th>Next Expiry</th>}
                {on('daysLeft') && <th>Days Left</th>}
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => {
                const pending = pendingIds(row).length;
                return (
                  <tr key={row.id} onClick={() => onOpen(row)}>
                    {canVerify && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <Checkbox size="small" checked={!!selected[row.id]} disabled={!pending} onChange={(e) => setSelected((s) => ({ ...s, [row.id]: e.target.checked }))} inputProps={{ 'aria-label': `Select ${K.titleOf(row)}` }} />
                      </td>
                    )}
                    <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(current - 1) * perPage + i + 1}</Typography></td>
                    {K.person ? (
                      <>
                        <td>
                          <Stack direction="row" spacing={1.2} alignItems="center" sx={{ maxWidth: 260 }}>
                            <Box component="img" src={K.picture} alt="" aria-hidden sx={{ width: 38, height: 38, borderRadius: '50%', flexShrink: 0, boxShadow: (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 3.5px ${alpha(t.palette[STATUS_STYLE[row.overallStatus]?.tone || 'info'].main, 0.55)}` }} />
                            <Typography sx={{ fontWeight: 850, fontSize: 14 }} noWrap title={row.name}>{row.name}</Typography>
                          </Stack>
                        </td>
                        {on('driverId') && <td><Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', fontFamily: 'monospace' }} noWrap>{row.employeeNumber || '—'}</Typography></td>}
                        {on('phone') && <td>
                          {row.phone
                            ? <Stack direction="row" spacing={0.6} alignItems="center"><PhoneIcon sx={{ fontSize: 16, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{row.phone}</Typography></Stack>
                            : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>}
                        </td>}
                        {on('truck') && <td>
                          {row.registrationNumber
                            ? <Stack direction="row" spacing={0.7} alignItems="center"><LocalShippingIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{row.registrationNumber}</Typography></Stack>
                            : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck</Typography>}
                        </td>}
                        {on('licence') && <td><Typography sx={{ fontSize: 13, fontFamily: 'monospace', whiteSpace: 'nowrap' }} title={row.licenceNumber || ''}>{row.licenceNumber || '—'}</Typography></td>}{on('passport') && <td><Typography sx={{ fontSize: 13, fontFamily: 'monospace', whiteSpace: 'nowrap' }} title={row.passportNumber || ''}>{row.passportNumber || '—'}</Typography></td>}
                      </>
                    ) : (
                      <>
                        <td>
                          <Stack direction="row" spacing={1.2} alignItems="center">
                            <Box component="img" src={K.picture} alt="" aria-hidden sx={{ width: 58, height: 22, ...K.thumb, objectFit: 'contain', flexShrink: 0 }} />
                            <Typography sx={{ fontWeight: 900, fontSize: 14.5 }} noWrap>{row.registrationNumber}</Typography>
                          </Stack>
                        </td>
                        {on('type') && <td><Typography sx={{ fontSize: 13.5 }} noWrap>{K.typeOf(row) || '—'}</Typography></td>}
                      </>
                    )}
                    {K.hooked && on('hooked') && (
                      <td>
                        {row.hookedTruckNumber
                          ? <Stack direction="row" spacing={0.7} alignItems="center"><LocalShippingIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{row.hookedTruckNumber}</Typography></Stack>
                          : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Not hooked</Typography>}
                      </td>
                    )}
                    {shownReqs.map((req) => <td key={req.id}><ExpiryCell item={itemFor(row, req)} compact /></td>)}
                    {!K.person && on('driver') && (
                      <td>
                        <Stack direction="row" spacing={0.8} alignItems="center" sx={{ maxWidth: 190 }}>
                          <PersonIcon sx={{ fontSize: 19, color: 'text.secondary', flexShrink: 0 }} />
                          <Typography sx={{ fontSize: 13.5 }} noWrap title={row.driverName || ''}>{row.driverName || 'Not assigned'}</Typography>
                        </Stack>
                      </td>
                    )}
                    {on('coordinator') && (
                      <td>
                        {row.coordinatorName
                          ? <Chip size="small" label={row.coordinatorName} sx={{ fontWeight: 800, color: 'secondary.dark', bgcolor: (t) => alpha(t.palette.secondary.main, 0.12), maxWidth: 170 }} />
                          : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>}
                      </td>
                    )}
                    {on('compliance') && <td><StatusBadge status={row.overallStatus} /></td>}
                    {on('nextExpiry') && (
                      <td>
                        <Stack direction="row" spacing={0.7} alignItems="center">
                          <CalendarIcon sx={{ fontSize: 17, color: 'text.secondary' }} />
                          <Typography sx={{ fontSize: 13.5 }} noWrap>{fmt(row.nextExpiryDate)}</Typography>
                        </Stack>
                      </td>
                    )}
                    {on('daysLeft') && <td><DaysLeft days={row.nextExpiryDays} /></td>}
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="Open record"><IconButton size="small" onClick={() => onOpen(row)} sx={{ border: '1px solid', borderColor: 'divider', mr: 0.5 }}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
                      <IconButton size="small" aria-label={`More for ${K.titleOf(row)}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row })} sx={{ border: '1px solid', borderColor: 'divider' }}><MoreHorizIcon fontSize="small" /></IconButton>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr><td colSpan={20}><Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>{loading ? `Loading ${K.many}…` : `No ${K.many} match these filters.`}</Typography></td></tr>
              )}
            </tbody>
          </Box>
        </Box>

        {/* ── Paging ── */}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Showing {visible.length ? (current - 1) * perPage + 1 : 0} – {Math.min(current * perPage, visible.length)} of {visible.length} {K.many}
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
        <MenuItem onClick={() => { const row = menu.row; setMenu(null); onOpen(row); }}>
          <ListItemIcon><VisibilityIcon fontSize="small" /></ListItemIcon><ListItemText>Open compliance record</ListItemText>
        </MenuItem>
        {canManage && (
          <MenuItem onClick={() => { const row = menu.row; setMenu(null); onAdd?.(row); }}>
            <ListItemIcon><AddIcon fontSize="small" /></ListItemIcon><ListItemText>Add or renew a document</ListItemText>
          </MenuItem>
        )}
      </Menu>
    </Box>
  );
}
