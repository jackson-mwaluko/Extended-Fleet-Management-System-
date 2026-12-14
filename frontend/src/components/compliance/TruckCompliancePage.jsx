/*
 * Compliance → Trucks → one truck: "Truck Compliance – T237ETR" — and, with
 * ownerType="TRAILER", Compliance → Trailers → one trailer: the same page with
 * the trailer's picture (no 3D model, no Truck 360) and a tab for the truck it
 * is hooked to in place of the trailer tab.
 *
 * The truck at the top — its picture, or the 3D model when something is wrong
 * with it (in the workshop, after an accident, or with parts reported), so the
 * problem shows where it is — beside who and what goes with it and its
 * compliance score. Then tabs: an overview, its documents, when they expire,
 * their history, what needs doing, and the hooked trailer's compliance.
 *
 * Reads GET /fleet/compliance/assets/VEHICLE/:id (documents, history, links to
 * the trailer, driver and coordinator), the trailer's own record when one is
 * hooked, and the truck's parts for the 3D model. Changing a document is done
 * through the Compliance page's own dialogs, handed in as callbacks.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, IconButton, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import QrCodeIcon from '@mui/icons-material/Numbers';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HighlightOffIcon from '@mui/icons-material/HighlightOffOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import NotificationsIcon from '@mui/icons-material/NotificationsActiveOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import AddIcon from '@mui/icons-material/Add';
import ThreeSixtyIcon from '@mui/icons-material/ThreeSixty';
import { api } from '../../api/client.js';
import ComplianceDocumentFiles from './ComplianceDocumentFiles.jsx';
import AssetCardPanel from '../fleet/AssetCardPanel.jsx';
import { Glass } from '../dashboard/commandUi.jsx';
import { ComplianceTrendSoon } from '../dashboard/complianceDeck.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { COLOURED, STATUS as PART_STATUS, twinByKey } from '../fleet/truckComponents.js';
import { ringGradient } from './TruckComplianceBoard.jsx';
import RigReadiness from './RigReadiness.jsx';

const Truck3DViewer = lazy(() => import('../fleet/Truck3DViewer.jsx'));
const TruckTwinWorkspace = lazy(() => import('../fleet/TruckTwinWorkspace.jsx'));

const DAY = 864e5;
const fmt = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
// A truck in one of these states is shown in 3D: the problem is the point.
const TROUBLE_STATUSES = new Set(['UNDER_MAINTENANCE', 'ACCIDENT', 'BREAKDOWN', 'OUT_OF_SERVICE', 'GROUNDED', 'IN_WORKSHOP']);

export const DOC_STATUS = {
  VALID: { label: 'Valid', tone: 'success' },
  EXPIRING: { label: 'Expiring', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'error' },
  MISSING: { label: 'Missing', tone: 'error' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  UNVERIFIED: { label: 'Unverified', tone: 'info' },
};
export const OVERALL = {
  COMPLIANT: { label: 'Compliant', tone: 'success' },
  EXPIRING: { label: 'Expiring', tone: 'warning' },
  EXPIRED: { label: 'Overdue', tone: 'error' },
  MISSING: { label: 'Missing documents', tone: 'error' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  UNVERIFIED: { label: 'Unverified', tone: 'info' },
};

/** The documents' standing, in the score's three groups. */
export function documentCounts(items = []) {
  const required = items.filter((i) => i.required !== false);
  return {
    total: required.length,
    valid: required.filter((i) => ['VALID', 'UNVERIFIED'].includes(i.status)).length,
    expiring: required.filter((i) => i.status === 'EXPIRING').length,
    overdue: required.filter((i) => ['EXPIRED', 'MISSING', 'REJECTED'].includes(i.status)).length,
  };
}

/** The documents that run out in the next `days`, soonest first. */
export function expiryTimeline(items = [], days = 365, now = Date.now()) {
  return items
    .filter((i) => i.document?.expiryDate)
    .map((i) => ({ ...i, at: new Date(i.document.expiryDate).getTime() }))
    .filter((i) => i.at <= now + days * DAY)
    .sort((a, b) => a.at - b.at);
}

/** What needs doing about the documents, worst first. */
export function complianceAlerts(items = []) {
  const order = ['MISSING', 'EXPIRED', 'REJECTED', 'EXPIRING', 'UNVERIFIED'];
  const text = {
    MISSING: () => 'is missing',
    EXPIRED: (i) => `expired ${Math.abs(i.daysLeft ?? 0)} days ago`,
    REJECTED: () => 'was rejected — upload a new one',
    EXPIRING: (i) => `expires in ${i.daysLeft} days`,
    UNVERIFIED: () => 'is waiting to be verified',
  };
  return items
    .filter((i) => order.includes(i.status))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    .map((i) => ({ key: i.typeCode, item: i, tone: DOC_STATUS[i.status].tone, message: `${i.label} ${text[i.status](i)}` }));
}

export function Pill({ status, map = DOC_STATUS }) {
  const s = map[status] || { label: pretty(status), tone: 'info' };
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ display: 'inline-flex', px: 1, py: 0.3, borderRadius: 2, fontWeight: 800, fontSize: 12.5, color: `${s.tone}.dark`, bgcolor: (t) => alpha(t.palette[s.tone].main, 0.12), whiteSpace: 'nowrap' }}>
      <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: `${s.tone}.main` }} />
      <span>{s.label}</span>
    </Stack>
  );
}

export function Title({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 16 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

function Kpi({ icon: Icon, tone, label, value, chip }) {
  return (
    <Glass sx={{ px: 1.5, py: 1.2, display: 'flex', alignItems: 'center', gap: 1.2, minWidth: 0 }}>
      <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: 21 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: 'text.secondary' }} noWrap title={label}>{label}</Typography>
        <Stack direction="row" spacing={0.8} alignItems="center">
          <Typography sx={{ fontSize: 21, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.15 }} noWrap>{value}</Typography>
          {chip}
        </Stack>
      </Box>
    </Glass>
  );
}

export function ScoreCard({ detail, subject }) {
  const counts = documentCounts(detail?.items);
  const percent = detail?.compliancePercent ?? 0;
  const parts = [
    { key: 'valid', label: 'Compliant', value: counts.valid, color: '#16a34a', icon: CheckCircleIcon },
    { key: 'expiring', label: 'Expiring (≤ 30 days)', value: counts.expiring, color: '#f59e0b', icon: WarningIcon },
    { key: 'overdue', label: 'Overdue / Missing', value: counts.overdue, color: '#dc2626', icon: ErrorIcon },
  ];
  const allValid = counts.total > 0 && counts.valid === counts.total;
  return (
    <Glass sx={{ p: 2.2, height: '100%' }}>
      <Title>Compliance Score</Title>
      <Stack direction="row" spacing={2.2} alignItems="center">
        <Box sx={{ position: 'relative', width: 128, height: 128, flexShrink: 0, borderRadius: '50%', background: ringGradient(parts, counts.total) }}>
          <Box sx={{ position: 'absolute', inset: 14, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center' }}>
            <Typography sx={{ fontSize: 30, fontWeight: 900 }}>{percent}%</Typography>
          </Box>
        </Box>
        <Stack spacing={1.2} sx={{ flex: 1, minWidth: 0 }}>
          {parts.map((p) => {
            const Icon = p.icon;
            return (
              <Stack key={p.key} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Stack direction="row" spacing={1} alignItems="center"><Icon sx={{ fontSize: 20, color: p.color }} /><Typography sx={{ fontSize: 14 }}>{p.label}</Typography></Stack>
                <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{p.value}</Typography>
              </Stack>
            );
          })}
        </Stack>
      </Stack>
      <Alert
        severity={!counts.total ? 'info' : allValid ? 'success' : counts.overdue ? 'error' : 'warning'}
        sx={{ mt: 1.75, borderRadius: 2.5, py: 0.25 }}
      >
        {!counts.total ? `No document is required for this ${subject} yet.` : allValid ? `All of the ${subject}'s documents are valid.` : counts.overdue ? `${counts.overdue} document${counts.overdue === 1 ? '' : 's'} overdue or missing.` : `${counts.expiring} document${counts.expiring === 1 ? '' : 's'} expiring soon.`}
      </Alert>
    </Glass>
  );
}

/**
 * The row a link points at (?doc=<id>&type=<code>, e.g. from a purchase for that document):
 * the document itself, else the row of its type (it may have been renewed since) (pure).
 */
export function highlightedRow(items = [], search = '') {
  const q = new URLSearchParams(search);
  const doc = q.get('doc');
  const type = q.get('type');
  if (!doc && !type) return null;
  return items.find((i) => doc && i.document?.id === doc)?.typeCode || items.find((i) => type && i.typeCode === type)?.typeCode || null;
}

export function DocumentsTable({ items = [], onRenew, onAdd, compact = false }) {
  const highlight = highlightedRow(items, typeof window === 'undefined' ? '' : window.location.search);
  const rowRef = useRef(null);
  useEffect(() => { if (highlight && rowRef.current?.scrollIntoView) rowRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [highlight]);
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box component="table" sx={{
        width: '100%', minWidth: compact ? 560 : 760, borderCollapse: 'collapse',
        '& th': { textAlign: 'left', fontSize: 12, fontWeight: 800, color: 'text.secondary', px: 1, py: 0.9, bgcolor: (t) => alpha(t.palette.text.primary, 0.03), whiteSpace: 'nowrap' },
        '& td': { px: 1, py: compact ? 0.75 : 1, fontSize: 13.5, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) },
      }}
      >
        <thead>
          <tr><th>#</th><th>Document</th><th>Number / Reference</th><th>Issue Date</th><th>Expiry Date</th><th>Status</th>{(onRenew || onAdd) && !compact && <th />}</tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={item.typeCode} ref={item.typeCode === highlight ? rowRef : undefined} aria-current={item.typeCode === highlight ? 'true' : undefined}
              style={item.typeCode === highlight ? { outline: '2px solid', outlineColor: 'var(--mui-palette-primary-main, #0A3AA9)', background: 'rgba(10, 58, 169, 0.06)' } : undefined}>
              <td style={{ color: 'inherit', opacity: 0.6 }}>{i + 1}</td>
              <td>
                <Stack direction="row" spacing={1} alignItems="center">
                  <DescriptionIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>{item.label}</Typography>
                </Stack>
              </td>
              <td>{item.document?.number || '—'}</td>
              <td>{fmt(item.document?.issueDate)}</td>
              <td>{fmt(item.document?.expiryDate)}</td>
              <td><Pill status={item.status} /></td>
              {(onRenew || onAdd) && !compact && (
                <td style={{ textAlign: 'right' }}>
                  {item.document
                    ? onRenew && <Button size="small" startIcon={<AutorenewIcon />} onClick={() => onRenew(item.document)} sx={{ textTransform: 'none', fontWeight: 700 }}>Renew</Button>
                    : onAdd && <Button size="small" startIcon={<AddIcon />} onClick={() => onAdd(item.typeCode)} sx={{ textTransform: 'none', fontWeight: 700 }}>Add</Button>}
                </td>
              )}
            </tr>
          ))}
          {!items.length && <tr><td colSpan={7}><Typography sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>No documents are required for this asset.</Typography></td></tr>}
        </tbody>
      </Box>
    </Box>
  );
}

export function Timeline({ items = [], days = 365 }) {
  const rows = expiryTimeline(items, days);
  if (!rows.length) return <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nothing expires in the next {days === 365 ? '12 months' : `${days} days`}.</Typography>;
  return (
    <Stack sx={{ borderLeft: '2px solid', borderColor: (t) => alpha(t.palette.divider, 0.9), ml: 1 }}>
      {rows.map((item) => {
        const tone = DOC_STATUS[item.status]?.tone || 'success';
        return (
          <Stack key={item.typeCode} direction="row" spacing={1.5} alignItems="center" sx={{ position: 'relative', pl: 2.2, py: 0.85 }}>
            <Box sx={{ position: 'absolute', left: -9, width: 16, height: 16, borderRadius: '50%', bgcolor: `${tone}.main`, border: '3px solid', borderColor: 'background.paper', boxShadow: 1 }} />
            <Typography sx={{ fontSize: 13.5, width: 104, flexShrink: 0 }}>{fmt(item.document.expiryDate)}</Typography>
            <Typography sx={{ fontSize: 13.5, flex: 1, minWidth: 0 }} noWrap>{item.label}</Typography>
            <Typography sx={{ fontSize: 13, color: item.daysLeft < 0 ? 'error.main' : 'text.secondary', flexShrink: 0 }}>
              ({item.daysLeft < 0 ? `${Math.abs(item.daysLeft)} days late` : `${item.daysLeft} days`})
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

export function RecentlyUpdated({ history = [], limit = 5 }) {
  const rows = [...history].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)).slice(0, limit);
  if (!rows.length) return <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No documents recorded yet.</Typography>;
  return (
    <Stack spacing={1}>
      {rows.map((d) => (
        <Stack key={d.id} direction="row" spacing={1.2} alignItems="center">
          <CheckCircleIcon sx={{ fontSize: 18, color: d.isCurrent ? 'success.main' : 'text.disabled' }} />
          <Typography sx={{ fontSize: 13.5, flex: 1, minWidth: 0 }} noWrap>
            {d.displayLabel || pretty(d.typeCode || d.kind)} {d.isCurrent ? (d.previousDocumentId ? 'renewed' : 'recorded') : 'replaced'}
          </Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', flexShrink: 0 }}>{fmt(d.updatedAt || d.createdAt)}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

export function AlertsList({ items = [], subject, onRenew, onAdd }) {
  const alerts = complianceAlerts(items);
  if (!alerts.length) {
    return (
      <Alert icon={<CheckCircleIcon />} severity="success" sx={{ borderRadius: 2.5 }}>No active compliance alerts for {subject}.</Alert>
    );
  }
  return (
    <Stack spacing={0.75}>
      {alerts.map((a) => (
        <Stack key={a.key} direction="row" spacing={1.2} alignItems="center" sx={{ p: 1, borderRadius: 2, bgcolor: (t) => alpha(t.palette[a.tone].main, 0.07) }}>
          <WarningIcon sx={{ fontSize: 19, color: `${a.tone}.main` }} />
          <Typography sx={{ fontSize: 13.5, flex: 1, minWidth: 0 }}>{a.message}</Typography>
          {a.item.document
            ? onRenew && <Button size="small" onClick={() => onRenew(a.item.document)} sx={{ textTransform: 'none', fontWeight: 700 }}>Renew</Button>
            : onAdd && <Button size="small" onClick={() => onAdd(a.item.typeCode)} sx={{ textTransform: 'none', fontWeight: 700 }}>Add</Button>}
        </Stack>
      ))}
    </Stack>
  );
}

export function KpiRow({ detail }) {
  const counts = documentCounts(detail?.items);
  return (
    <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)', lg: 'repeat(6, minmax(0, 1fr))' } }}>
      <Kpi icon={VerifiedUserIcon} tone="success" label="Overall Compliance" value={`${detail?.compliancePercent ?? 0}%`} />
      <Kpi icon={DescriptionIcon} tone="primary" label="Valid Documents" value={`${counts.valid} / ${counts.total}`} />
      <Kpi icon={ScheduleIcon} tone="warning" label="Expiring (≤ 30 days)" value={counts.expiring} />
      <Kpi icon={HighlightOffIcon} tone="error" label="Overdue / Missing" value={counts.overdue} />
      <Kpi icon={EventIcon} tone="secondary" label="Next Renewal" value={fmt(detail?.nextExpiryDate)} />
      <Kpi icon={HourglassIcon} tone="info" label="Days to Next Expiry" value={detail?.nextExpiryDays == null ? '—' : `${detail.nextExpiryDays} Days`} />
    </Box>
  );
}

const TABS = [
  { key: 'overview', label: 'Overview', icon: DashboardIcon },
  { key: 'documents', label: 'Documents', icon: DescriptionIcon },
  { key: 'truck360', label: 'Truck 360', icon: ThreeSixtyIcon },
  { key: 'readiness', label: 'Local & Transit Readiness', icon: VerifiedUserIcon },
  { key: 'timeline', label: 'Expiry Timeline', icon: TimelineIcon },
  { key: 'history', label: 'History & Activities', icon: HistoryIcon },
  { key: 'alerts', label: 'Alerts & Actions', icon: NotificationsIcon },
  { key: 'trailer', label: 'Trailer', icon: RvHookupIcon },
];

/**
 * @param vehicleId  the truck
 * @param version    changes whenever the Compliance page reloads (after a save), so this re-reads
 * @param onBack     back to the trucks list
 * @param onManage   (ownerType, id) → the full compliance record dialog
 * @param onRenew    (ownerType, id, document) → renew one document
 * @param onAdd      (ownerType, id, typeCode) → add one
 */
export default function TruckCompliancePage({ vehicleId, ownerType = 'VEHICLE', version, onBack, onManage, onRenew, onAdd, onOpenPartner, canManage }) {
  const isTrailer = ownerType === 'TRAILER';
  const partnerType = isTrailer ? 'VEHICLE' : 'TRAILER';
  const partnerKey = isTrailer ? 'truck' : 'trailer';
  const [truck, setTruck] = useState(null);
  const [trailer, setTrailer] = useState(null);
  const [parts, setParts] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [reread, setReread] = useState(0);

  useEffect(() => {
    let live = true;
    setError('');
    api.get(`/fleet/compliance/assets/${ownerType}/${vehicleId}`)
      .then((r) => {
        if (!live) return;
        const data = r.data?.data;
        setTruck(data);
        const partnerId = data?.links?.[partnerKey]?.id;
        if (partnerId) {
          api.get(`/fleet/compliance/assets/${partnerType}/${partnerId}`, { _silent: true })
            .then((t) => { if (live) setTrailer(t.data?.data || null); })
            .catch(() => { if (live) setTrailer(null); });
        } else setTrailer(null);
      })
      .catch((e) => { if (live) setError(e?.response?.data?.message || `Could not load this ${isTrailer ? 'trailer' : 'truck'}`); });
    // A trailer has no parts or model of its own.
    if (isTrailer) { setParts(null); return () => { live = false; }; }
    // The parts, for the 3D model. Not everyone who sees compliance may read
    // them; without them the truck is simply shown as a picture.
    api.get(`/fleet/vehicles/${vehicleId}/components`, { _silent: true })
      .then((r) => { if (live) setParts(r.data?.data || null); })
      .catch(() => { if (live) setParts(null); });
    return () => { live = false; };
  }, [vehicleId, ownerType, version, reread]);

  const asset = truck?.asset || {};
  const links = truck?.links || {};
  // The other half of the rig: the trailer on a truck's page, the truck on a trailer's.
  const partnerLink = links[partnerKey] || null;
  const twin = twinByKey(parts?.modelKey);
  const troubledParts = useMemo(() => Object.entries(parts?.states || {}).filter(([, s]) => COLOURED.has(s.status)), [parts]);
  const inTrouble = !isTrailer && (TROUBLE_STATUSES.has(String(asset.status || '').toUpperCase()) || troubledParts.length > 0);
  const noun = isTrailer ? 'trailer' : 'truck';
  const subject = asset.registrationNumber || `this ${noun}`;
  const manage = (ownerType, id) => onManage?.(ownerType, id);
  const truckRenew = canManage ? (doc) => onRenew?.(ownerType, vehicleId, doc) : null;
  const truckAdd = canManage ? (code) => onAdd?.(ownerType, vehicleId, code) : null;
  const trailerId = partnerLink?.id;
  const trailerRenew = canManage && trailerId ? (doc) => onRenew?.(partnerType, trailerId, doc) : null;
  const trailerAdd = canManage && trailerId ? (code) => onAdd?.(partnerType, trailerId, code) : null;

  if (error) return <Alert severity="error" action={<Button color="inherit" onClick={onBack}>Back to {noun}s</Button>}>{error}</Alert>;
  if (!truck) return <Stack spacing={2}><Skeleton variant="rounded" height={56} /><Skeleton variant="rounded" height={260} /><Skeleton variant="rounded" height={300} /></Stack>;

  const identity = isTrailer ? [
    [RvHookupIcon, 'Trailer Type', asset.trailerType ? pretty(asset.trailerType) : '—'],
    [SettingsIcon, 'Make / Model', [asset.make, asset.model].filter(Boolean).join(' ') || '—'],
    [QrCodeIcon, 'Chassis No', asset.chassisNumber || '—'],
    [LocalShippingIcon, 'Hooked Truck', links.truck?.registrationNumber || 'Not hooked'],
    [PersonIcon, 'Assigned Driver', links.driver?.name || 'Not assigned'],
    [SupportAgentIcon, 'Transport Coordinator', links.coordinator?.name || '—'],
  ] : [
    [LocalShippingIcon, 'Make / Model', [asset.make, asset.model].filter(Boolean).join(' ') || '—'],
    [QrCodeIcon, 'Chassis No', asset.chassisNumber || '—'],
    [SettingsIcon, 'Engine No', asset.engineNumber || '—'],
    [RvHookupIcon, 'Trailer No', links.trailer?.registrationNumber || 'Not hooked'],
    [PersonIcon, 'Assigned Driver', links.driver?.name || 'Not assigned'],
    [SupportAgentIcon, 'Transport Coordinator', links.coordinator?.name || '—'],
  ];

  return (
    <Box>
      {/* ── Title ─────────────────────────────────────────────────────── */}
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 2 }}>
        <IconButton aria-label={`Back to ${noun}s`} onClick={onBack} sx={{ border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}><ArrowBackIcon /></IconButton>
        <Typography component="h1" sx={{ fontSize: { xs: 22, md: 26 }, fontWeight: 900, letterSpacing: '-0.02em' }}>{isTrailer ? 'Trailer' : 'Truck'} Compliance – {subject}</Typography>
      </Stack>

      {/* ── The truck, and its score ──────────────────────────────────── */}
      <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2.2fr) minmax(320px, 1fr)' } }}>
        <Glass sx={{ p: 2, display: 'grid', gap: 2, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.15fr) minmax(0, 1fr)' } }}>
          <Box sx={{ minWidth: 0 }}>
            {inTrouble ? (
              <Suspense fallback={<Skeleton variant="rounded" height={260} />}>
                <Truck3DViewer
                  twin={twin}
                  truckNumber={asset.registrationNumber}
                  trailerNumber={links.trailer ? links.trailer.registrationNumber : null}
                  componentStates={parts?.states || null}
                  height={260}
                  startOrbit="32deg 76deg 19m"
                  showViews={false}
                  showControls={false}
                  showExterior={false}
                />
              </Suspense>
            ) : (
              <Box component="img" src={isTrailer ? TRAILER_PICTURE : TRACTOR_PICTURE} alt={`${isTrailer ? 'Trailer' : 'Truck'} ${subject}`} sx={{ width: '100%', maxHeight: 240, objectFit: 'contain' }} />
            )}
            {inTrouble && (
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                {TROUBLE_STATUSES.has(String(asset.status || '').toUpperCase()) && <Chip size="small" color="error" label={`Truck: ${pretty(asset.status)}`} sx={{ fontWeight: 700 }} />}
                {troubledParts.map(([code, state]) => (
                  <Chip key={code} size="small" label={`${twin.byCode.get(code)?.name || pretty(code)} · ${PART_STATUS[state.status].label}`} sx={{ fontWeight: 700, color: '#fff', bgcolor: PART_STATUS[state.status].hex }} />
                ))}
              </Stack>
            )}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              <Box sx={{ px: 2, py: 0.6, borderRadius: 3, border: '2px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.35), fontSize: 24, fontWeight: 900, letterSpacing: '0.02em' }}>{subject}</Box>
              <Pill status={truck.overallStatus} map={OVERALL} />
            </Stack>
            <Stack spacing={0.9}>
              {identity.map(([Icon, label, value]) => (
                <Stack key={label} direction="row" spacing={1.2} alignItems="center">
                  <Icon sx={{ fontSize: 19, color: 'text.secondary' }} />
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary', width: 160, flexShrink: 0 }}>{label}:</Typography>
                  <Typography sx={{ fontSize: 14, fontWeight: 700, minWidth: 0 }} noWrap title={value}>{value}</Typography>
                </Stack>
              ))}
            </Stack>
          </Box>
        </Glass>
        <ScoreCard detail={truck} subject={noun} />
      </Box>

      {/* ── Tabs ──────────────────────────────────────────────────────── */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, overflowX: 'auto', pb: 0.5 }}>
        {TABS.filter(({ key }) => !(isTrailer && key === 'truck360')).map(({ key, label, icon }) => {
          const active = tab === key;
          const partnerLabel = isTrailer ? 'Truck' : 'Trailer';
          const text = key === 'trailer' ? `${partnerLabel}${partnerLink ? ` · ${partnerLink.registrationNumber}` : ''}` : label;
          const Icon = key === 'trailer' && isTrailer ? LocalShippingIcon : icon;
          return (
            <ButtonBase
              key={key}
              onClick={() => setTab(key)}
              aria-pressed={active}
              sx={{
                flexShrink: 0, px: 1.8, py: 1, borderRadius: 2.5, gap: 0.8, fontSize: 14, fontWeight: 700,
                color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper',
                border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
              }}
            >
              <Icon sx={{ fontSize: 19 }} />{text}
            </ButtonBase>
          );
        })}
      </Stack>

      {tab === 'overview' && (
        <>
          <KpiRow detail={truck} />
          <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.6fr) minmax(0, 1fr)' } }}>
            <Glass sx={{ p: 2.2 }}>
              <Title action={<Button size="small" onClick={() => manage(ownerType, vehicleId)} sx={{ textTransform: 'none', fontWeight: 700 }}>Manage Documents</Button>}>Compliance Documents</Title>
              <DocumentsTable items={truck.items} onRenew={truckRenew} onAdd={truckAdd} />
            </Glass>
            <Glass sx={{ p: 2.2 }}>
              <Title action={<Button size="small" onClick={() => setTab('timeline')} sx={{ textTransform: 'none', fontWeight: 700 }}>View All →</Button>}>
                Expiry Timeline <Box component="span" sx={{ fontWeight: 600, fontSize: 13, color: 'text.secondary' }}>(Next 12 Months)</Box>
              </Title>
              <Timeline items={truck.items} />
            </Glass>
          </Box>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', lg: 'repeat(3, minmax(0, 1fr))' } }}>
            <ComplianceTrendSoon title="Compliance Trends" currentPercent={truck.compliancePercent} message="This truck's month-by-month compliance will appear here once history is recorded." standing="Today it stands at" />
            <Glass sx={{ p: 2.2 }}>
              <Title action={<Button size="small" onClick={() => setTab('history')} sx={{ textTransform: 'none', fontWeight: 700 }}>View All →</Button>}>Recently Updated</Title>
              <RecentlyUpdated history={truck.history} limit={4} />
            </Glass>
            <Glass sx={{ p: 2.2 }}>
              <Title action={<Button size="small" onClick={() => setTab('alerts')} sx={{ textTransform: 'none', fontWeight: 700 }}>View All →</Button>}>Compliance Alerts</Title>
              <AlertsList items={truck.items} subject={subject} onRenew={truckRenew} onAdd={truckAdd} />
            </Glass>
          </Box>
        </>
      )}

      {tab === 'documents' && (
        <Glass sx={{ p: 2.2 }}>
          <ComplianceDocumentFiles
            items={truck?.items || []} history={truck?.history || []} subject={subject}
            onRenew={truckRenew} onAdd={truckAdd} canUpload={!!canManage} onChanged={() => setReread((n) => n + 1)}
            top={<AssetCardPanel ownerType={ownerType} assetId={vehicleId} registration={asset.registrationNumber} />}
          />
        </Glass>
      )}

      {tab === 'truck360' && !isTrailer && (
        <Glass sx={{ p: 2.2 }}>
          <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.75 }}>
            <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: '#fff', background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.secondary.main})`, boxShadow: (t) => `0 8px 18px -8px ${t.palette.primary.main}` }}>
              <ThreeSixtyIcon sx={{ fontSize: 22 }} />
            </Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 18, letterSpacing: '-0.01em', lineHeight: 1.2 }}>Truck 360 · {subject}</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Turn the truck, click any part to see its condition and history, or report a defect on it.</Typography>
            </Box>
            <Chip
              size="small"
              label={troubledParts.length ? `${troubledParts.length} part${troubledParts.length === 1 ? '' : 's'} reported · coloured on the model` : 'No parts reported'}
              sx={{ fontWeight: 800, color: troubledParts.length ? 'error.dark' : 'success.dark', bgcolor: (t) => alpha(troubledParts.length ? t.palette.error.main : t.palette.success.main, 0.12) }}
            />
          </Stack>
          <Suspense fallback={<Skeleton variant="rounded" height={460} />}>
            <TruckTwinWorkspace
              vehicleId={vehicleId}
              truckNumber={asset.registrationNumber}
              trailerNumber={links.trailer ? links.trailer.registrationNumber : null}
              chips={TROUBLE_STATUSES.has(String(asset.status || '').toUpperCase()) ? <Chip size="small" color="error" label={`Truck: ${pretty(asset.status)}`} sx={{ fontWeight: 700 }} /> : null}
            />
          </Suspense>
        </Glass>
      )}

      {/* The truck and trailer together: can the rig go on a local trip, a transit trip? */}
      {tab === 'readiness' && (
        <RigReadiness
          readiness={truck.readiness || null}
          truck={isTrailer
            ? { id: partnerLink?.id, reg: partnerLink?.registrationNumber, detail: trailer }
            : { id: vehicleId, reg: asset.registrationNumber, detail: truck }}
          trailer={isTrailer
            ? { id: vehicleId, reg: asset.registrationNumber, detail: truck }
            : { id: partnerLink?.id, reg: partnerLink?.registrationNumber, detail: trailer }}
          onRenew={canManage ? (type, id, doc) => onRenew?.(type, id, doc) : null}
          onAdd={canManage ? (type, id, code) => onAdd?.(type, id, code) : null}
        />
      )}

      {tab === 'timeline' && (
        <Glass sx={{ p: 2.2 }}>
          <Title>Expiry Timeline <Box component="span" sx={{ fontWeight: 600, fontSize: 13, color: 'text.secondary' }}>(all documents)</Box></Title>
          <Timeline items={truck.items} days={3650} />
        </Glass>
      )}

      {tab === 'history' && (
        <Glass sx={{ p: 2.2 }}>
          <Title>History & Activities</Title>
          <RecentlyUpdated history={truck.history} limit={200} />
        </Glass>
      )}

      {tab === 'alerts' && (
        <Glass sx={{ p: 2.2 }}>
          <Title>Alerts & Actions</Title>
          <AlertsList items={truck.items} subject={subject} onRenew={truckRenew} onAdd={truckAdd} />
        </Glass>
      )}

      {tab === 'trailer' && (
        !partnerLink ? (
          <Alert severity="info" sx={{ borderRadius: 3 }}>{isTrailer ? `${subject} is not hooked to a truck right now.` : `No trailer is hooked to ${subject} right now.`}</Alert>
        ) : !trailer ? (
          <Skeleton variant="rounded" height={320} />
        ) : (
          <>
            <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2.2fr) minmax(320px, 1fr)' } }}>
              <Glass sx={{ p: 2.2 }}>
                <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                  {isTrailer ? <LocalShippingIcon sx={{ fontSize: 28, color: 'secondary.main' }} /> : <RvHookupIcon sx={{ fontSize: 28, color: 'secondary.main' }} />}
                  <Box sx={{ px: 2, py: 0.5, borderRadius: 3, border: '2px solid', borderColor: (t) => alpha(t.palette.secondary.main, 0.35), fontSize: 22, fontWeight: 900 }}>{partnerLink.registrationNumber}</Box>
                  <Pill status={trailer.overallStatus} map={OVERALL} />
                  <Box sx={{ flex: 1 }} />
                  {onOpenPartner && <Button size="small" onClick={() => onOpenPartner(partnerType, trailerId)} sx={{ textTransform: 'none', fontWeight: 700 }}>Open {isTrailer ? 'truck' : 'trailer'} page →</Button>}
                  <Button size="small" variant="outlined" onClick={() => manage(partnerType, trailerId)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>Manage Documents</Button>
                </Stack>
                <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1.5 }}>
                  {isTrailer
                    ? <>Pulling {subject}{[partnerLink.make, partnerLink.model].filter(Boolean).length ? ` · ${[partnerLink.make, partnerLink.model].filter(Boolean).join(' ')}` : ''}. The truck&apos;s documents count against the journey as much as the trailer&apos;s.</>
                    : <>Hooked to {subject}{partnerLink.trailerType ? ` · ${pretty(partnerLink.trailerType)}` : ''}. A trailer&apos;s documents count against the journey as much as the truck&apos;s.</>}
                </Typography>
                <DocumentsTable items={trailer.items} onRenew={trailerRenew} onAdd={trailerAdd} />
              </Glass>
              <ScoreCard detail={trailer} subject={isTrailer ? 'truck' : 'trailer'} />
            </Box>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
              <Glass sx={{ p: 2.2 }}><Title>Expiry Timeline</Title><Timeline items={trailer.items} /></Glass>
              <Glass sx={{ p: 2.2 }}><Title>Alerts & Actions</Title><AlertsList items={trailer.items} subject={partnerLink.registrationNumber} onRenew={trailerRenew} onAdd={trailerAdd} /></Glass>
            </Box>
          </>
        )
      )}
    </Box>
  );
}
