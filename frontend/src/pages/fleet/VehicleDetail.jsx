import { Suspense, lazy, useEffect, useState } from 'react';
import TruckBookingBanner from '../../components/fleet/TruckBookingBanner.jsx';
import TruckDriverHistory from '../../components/fleet/TruckDriverHistory.jsx';
import { cardShadow } from '../../theme/tokens.js';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, AlertTitle, Box, Button, ButtonBase, Card, CardContent, Chip, Divider, Grid, IconButton, LinearProgress,
  ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2Outlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAltOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import SatelliteIcon from '@mui/icons-material/SatelliteAltOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { money, pretty, vehicleStatusColor } from './_shared.js';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { FigureTile } from '../../components/dashboard/FigureTile.jsx';
import { useBrand } from '../../theme/brand.js';
import { useElementWidth } from '../../utils/useElementWidth.js';
import MtTimerIcon from '@mui/icons-material/TimerOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import MtPaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import MtEventRepeatIcon from '@mui/icons-material/EventRepeatOutlined';
import MtReportIcon from '@mui/icons-material/ReportProblemOutlined';
import MtRecordIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import MtCheckIcon from '@mui/icons-material/TaskAltOutlined';
import AllocateTruckDialog from '../../components/fleet/AllocateTruckDialog.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';
import { useCanOpenPath } from '../../utils/moduleAccess.js';
import AssetCardPanel from '../../components/fleet/AssetCardPanel.jsx';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { PurchasesForRecord } from '../procurement/RequestParts.jsx';

const TruckShowcase = lazy(() => import('../../components/fleet/TruckShowcase.jsx'));

const show = (v) => v === null || v === undefined || v === '' ? '—' : v;
const ownerLabel = (v) => v.ownerName || pretty(v.ownershipType) || 'Not recorded';

const softCard = {
  borderRadius: '16px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: cardShadow,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 700 };
const headBtn = { ...btnSx, borderRadius: '12px', px: 2, py: 0.9, bgcolor: (t) => t.palette.background.paper, '&.MuiButton-contained': { bgcolor: 'primary.main' } };

/* The page's tabs, as in the design. The 3D truck is the first thing seen. */
const TABS = [
  { key: '360', label: 'Overview', icon: DashboardIcon },
  { key: 'documents', label: 'Documents', icon: DescriptionIcon },
  { key: 'maintenance', label: 'Maintenance', icon: BuildIcon },
  { key: 'journeys', label: 'Journey History', icon: RouteIcon },
  { key: 'assignments', label: 'Assignments', icon: AssignmentIndIcon },
  { key: 'telemetry', label: 'Telemetry', icon: SatelliteIcon },
  { key: 'costs', label: 'Costs', icon: PaymentsIcon },
];
/** A rounded label in the header — the truck's status, or whether it can go on a trip. */
function HeaderPill({ color, icon, soft = false, children }) {
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{
      px: 1.3, py: 0.55, borderRadius: 999, fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap',
      color: soft ? color : '#fff', bgcolor: soft ? alpha(color, 0.12) : color, border: '1px solid', borderColor: soft ? alpha(color, 0.3) : color,
      boxShadow: soft ? 'none' : `0 8px 18px -10px ${color}`,
    }}
    >
      {icon}<span>{children}</span>
    </Stack>
  );
}

/** One fact about the truck in the header: who drives it, what it pulls… */
/** One cell of the header's fact strip — no box of its own; the strip draws the dividers. */
function HeaderFact({ label, value, sub, picture, round = false, icon, muted = false }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0, px: 1.5, py: 1 }}>
      {picture
        ? (
          <Box sx={{ width: 42, height: 42, borderRadius: round ? '50%' : 2.5, flexShrink: 0, display: 'grid', placeItems: 'center', overflow: 'hidden', bgcolor: (t) => alpha(t.palette.primary.main, 0.07) }}>
            <Box component="img" src={picture} alt="" aria-hidden sx={round ? { width: '100%', height: '100%' } : { width: 36, height: 22, objectFit: 'contain' }} />
          </Box>
        )
        : <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>{icon}</Box>}
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em' }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: 14.5, fontWeight: 850, color: muted ? 'text.secondary' : 'text.primary', lineHeight: 1.3 }} noWrap title={value}>{value}</Typography>
        {sub && <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap title={sub}>{sub}</Typography>}
      </Box>
    </Stack>
  );
}

const sentence = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const fmtDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export default function VehicleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const canOpen = useCanOpenPath();
  const { toast } = useToast();
  // The open tab lives in the address, so a link (or Back) lands on it.
  const [searchParams, setSearchParams] = useSearchParams();
  // ?tab=overview was the hook-up / identity tab; it is now "Assignments".
  const askedTab = searchParams.get('tab') === 'overview' ? 'assignments' : searchParams.get('tab');
  const tab = TABS.some((t) => t.key === askedTab) ? askedTab : '360';
  const setTab = (key) => {
    const next = new URLSearchParams(searchParams);
    if (key === '360') next.delete('tab'); else next.set('tab', key);
    setSearchParams(next, { replace: true });
  };
  const [menu, setMenu] = useState(null);
  // The truck's QR label (scan, print, download), as on the Trucks list.
  const [qrLabel, setQrLabel] = useState(null);
  const showQr = async () => {
    try {
      const { data: r } = await api.get(`/fleet/qr/vehicle/${id}`);
      setQrLabel({ ...r.data, registrationNumber: data?.vehicle?.registrationNumber || r.data?.registrationNumber });
    } catch { toast.error('Could not load the truck QR'); }
  };
  const [assignOpen, setAssignOpen] = useState(false);
  const [data, setData] = useState(null);
  const [ops, setOps] = useState(null); // hooked trailer / assigned driver / active trip
  // 'loading' | 'ready' | 'failed' — so the hookup card never says "no trailer"
  // when it simply has not heard back yet.
  const [opsState, setOpsState] = useState('loading');
  const [holds, setHolds] = useState([]); // SHEQ cases blocking this truck from new trips
  const { can } = useFleetPermissions();
  const reloadOps = () => api.get(`/fleet/vehicles/${id}/360`, { _silent: true }).then((r) => { setOps(r.data?.data); setOpsState('ready'); }).catch(() => {});
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/fleet/vehicles/${id}/maintenance-history`)
      .then((r) => setData(r.data?.data))
      .catch((e) => setError(e.response?.data?.message || 'Could not load vehicle history'));
    // Operational hookup context is best-effort: a failure here must not block
    // the maintenance view, so it is fetched silently and shown when available.
    setOpsState('loading');
    api.get(`/fleet/vehicles/${id}/360`, { _silent: true })
      .then((r) => { setOps(r.data?.data); setOpsState('ready'); })
      .catch(() => { setOps(null); setOpsState('failed'); });
    api.get(`/fleet/vehicles/${id}`, { _silent: true })
      .then((r) => setHolds(r.data?.data?.sheqHolds || []))
      .catch(() => setHolds([]));
  }, [id]);

  const exportReport = async (format) => {
    try {
      // Full truck report: details, drivers, TCs, trips, maintenance, fuel, cost and revenue.
      const r = await api.get('/fleet/reports/export', { params: { report: 'truck-profile', format, vehicleId: id }, responseType: 'blob' });
      downloadBlob(r.data, `truck-report-${data?.vehicle?.registrationNumber || id}.${format}`);
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'Could not generate maintenance report'));
    }
  };

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Typography>Loading vehicle history…</Typography>;

  const { vehicle: v, summary: s } = data;
  // "Truck: Available" is the truck's own status; whether it can go on a trip
  // also depends on driver, trailer, documents and holds (the dispatch rules).
  const readiness = ops?.readiness?.blockers ? ops.readiness : null;
  const readyForTrip = !!readiness && readiness.blockers.length === 0;
  const vehicleType = ops?.trailer ? 'Tractor Head + Trailer' : 'Tractor Head';
  const truckPhoto = Array.isArray(v.photos) ? (typeof v.photos[0] === 'string' ? v.photos[0] : v.photos[0]?.url) || null : null;
  const tc = ops?.coordinator?.operational || ops?.coordinator?.permanent || null;
  const coordinatorName = tc ? [tc.firstName, tc.lastName].filter(Boolean).join(' ') : null;
  const STATUS_TONE = { success: '#16a34a', info: '#2563eb', primary: '#4f46e5', warning: '#f59e0b', error: '#dc2626', secondary: '#7c3aed', default: '#64748b' };
  const statusTone = STATUS_TONE[vehicleStatusColor(v.status)] || STATUS_TONE.default;
  const canAssign = can('fleet.trip.update') && !ops?.activeTrip && (!readiness || readyForTrip);
  const assignHint = !can('fleet.trip.update') ? 'You cannot allocate trips'
    : ops?.activeTrip ? 'Already on a trip' : readiness && !readyForTrip ? 'Not ready for a trip — see the list on this page' : 'Allocate this truck to a trip';

  return <Box sx={pageSx}>
    {/* ── Title bar ── */}
    <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <IconButton aria-label="Back to trucks" onClick={() => navigate('/fleet/vehicles')} sx={{ border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', boxShadow: cardShadow }}><ArrowBackIcon /></IconButton>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: { xs: 22, md: 26 }, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Truck Details</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Manage truck information, assignments, maintenance and history.</Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button variant="outlined" startIcon={<QrCode2Icon />} onClick={showQr} sx={headBtn}>QR Code</Button>
        {can('fleet.vehicle.update') && <Button variant="outlined" startIcon={<EditIcon />} onClick={() => navigate(`/fleet/vehicles?edit=${encodeURIComponent(id)}`)} sx={headBtn}>Edit</Button>}
        <Button variant="contained" disableElevation endIcon={<KeyboardArrowDownIcon />} onClick={(e) => setMenu(e.currentTarget)} sx={headBtn}>Actions</Button>
        <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          {[
            ['Truck 360 (operations)', InsightsIcon, () => navigate(`/fleet/vehicles/${id}/360`)],
            ['Trips for this truck', RouteIcon, () => navigate(`/fleet/trips?vehicleId=${encodeURIComponent(id)}`)],
            ['Full truck history', HistoryIcon, () => navigate(`/fleet/truck-history?truck=${encodeURIComponent(id)}`)],
            ['Download report (PDF)', DownloadIcon, () => exportReport('pdf')],
            ['Download report (Word)', DownloadIcon, () => exportReport('docx')],
            ['Download report (Excel)', DownloadIcon, () => exportReport('xlsx')],
          ].map(([label, Icon, run]) => (
            <MenuItem key={label} onClick={() => { setMenu(null); run(); }}>
              <ListItemIcon><Icon fontSize="small" /></ListItemIcon>
              <ListItemText>{label}</ListItemText>
            </MenuItem>
          ))}
        </Menu>
      </Stack>
    </Stack>

    {/* ── The truck: number, what it is, who runs it — and its picture ── */}
    <Box sx={{
      position: 'relative', mb: 1, borderRadius: '16px', overflow: 'hidden', bgcolor: 'background.paper',
      border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
      boxShadow: cardShadow,
      background: (t) => `radial-gradient(70% 140% at 100% 30%, ${alpha(t.palette.primary.main, 0.1)}, transparent 62%), ${t.palette.background.paper}`,
    }}
    >
      <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'center', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 250px' } }}>
        <Box sx={{ p: { xs: 1.75, md: 2 }, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <HeaderPill color={statusTone}>{String(v.status || 'Unknown').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</HeaderPill>
            {readiness && !ops?.activeTrip && (
              <HeaderPill color={readyForTrip ? '#16a34a' : '#dc2626'} soft>{readyForTrip ? 'Ready for a trip' : `Not ready · ${readiness.blockers.length} to fix`}</HeaderPill>
            )}
            {ops?.activeTrip && <HeaderPill color="#2563eb" soft>On trip {ops.activeTrip.number || ''}</HeaderPill>}
          </Stack>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.6 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 26, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.05 }}>{v.registrationNumber}</Typography>
            <Tooltip title="Copy registration">
              <IconButton size="small" aria-label="Copy registration" onClick={() => { navigator.clipboard?.writeText(v.registrationNumber).then(() => toast.success('Registration copied')).catch(() => {}); }}><ContentCopyIcon sx={{ fontSize: 18 }} /></IconButton>
            </Tooltip>
          </Stack>
          <Typography sx={{ mt: 0.25, color: 'text.secondary', fontSize: 13.5 }}>
            {[[v.make, v.model].filter(Boolean).join(' ') || 'Truck', opsState === 'ready' ? vehicleType : null, v.year].filter(Boolean).join('  |  ')}
          </Typography>
          {/* One slim strip, four facts, divided — not four boxes */}
          <Box sx={{
            // A 1px gap over a divider-coloured ground draws the lines at every width.
            display: 'grid', gap: '1px', mt: 1.5, borderRadius: '14px', overflow: 'hidden',
            bgcolor: (t) => alpha(t.palette.divider, 0.7), border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8),
            boxShadow: cardShadow,
            gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'minmax(0, 1.35fr) minmax(0, 0.9fr) minmax(0, 1.1fr) minmax(0, 0.9fr)' },
            '& > *': { bgcolor: 'background.paper' },
          }}
          >
            <HeaderFact label="Driver" picture={DRIVER_AVATAR} round value={opsState === 'ready' ? ops?.driver?.displayName || 'Not assigned' : '…'} sub={ops?.driver?.employee?.employeeNo || (ops?.driver ? sentence(ops.driver.opStatus) : null)} muted={opsState === 'ready' && !ops?.driver} />
            <HeaderFact label="Trailer" picture={TRAILER_PICTURE} value={opsState === 'ready' ? ops?.trailer?.registrationNumber || 'Not hooked' : '…'} sub={ops?.trailer?.trailerType ? sentence(ops.trailer.trailerType) : null} muted={opsState === 'ready' && !ops?.trailer} />
            <HeaderFact label="Transport Coordinator" icon={<SupportAgentIcon sx={{ fontSize: 21 }} />} value={opsState === 'ready' ? coordinatorName || 'Not assigned' : '…'} sub={tc?.personalPhone || null} muted={opsState === 'ready' && !coordinatorName} />
            <HeaderFact label="Odometer" icon={<SpeedIcon sx={{ fontSize: 21 }} />} value={v.currentOdometer != null ? `${Math.round(Number(v.currentOdometer)).toLocaleString()} km` : 'Not recorded'} sub={v.currentOdometer != null && v.updatedAt ? `Updated ${fmtDate(v.updatedAt)}` : null} muted={v.currentOdometer == null} />
          </Box>
        </Box>
        {/* The truck itself, on a soft spotlight with its shadow on the floor */}
        <Box sx={{ display: { xs: 'none', lg: 'grid' }, placeItems: 'center', alignSelf: 'stretch', position: 'relative', pr: 2, py: 1.25 }}>
          <Box aria-hidden sx={{ position: 'absolute', width: '82%', aspectRatio: '1 / 1', maxHeight: '96%', borderRadius: '50%', background: (t) => `radial-gradient(circle, ${alpha(t.palette.primary.main, 0.16)}, ${alpha(t.palette.primary.main, 0.05)} 55%, transparent 70%)` }} />
          <Box aria-hidden sx={{ position: 'absolute', bottom: '13%', width: '70%', height: 26, borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(15,23,42,.28), transparent)', filter: 'blur(2px)' }} />
          <Box component="img" src={truckPhoto || TRACTOR_PICTURE} alt={`Truck ${v.registrationNumber}`} sx={truckPhoto ? { position: 'relative', width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: '14px' } : { position: 'relative', width: '100%', maxHeight: 140, objectFit: 'contain', filter: 'drop-shadow(0 14px 12px rgba(15,23,42,.18))' }} />
        </Box>
      </Box>
    </Box>

    {/* The truck's booking: client, loading day, the shipment, documents to sort out. */}
    <TruckBookingBanner vehicleId={id} sx={{ mb: 1.5 }} />

    {/* ── Tabs ── */}
    <Stack direction="row" sx={{ mb: 2.5, px: 0.5, overflowX: 'auto', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8) }}>
      {TABS.map(({ key, label, icon: Icon }) => {
        const active = tab === key;
        return (
          <ButtonBase
            key={key}
            onClick={() => setTab(key)}
            aria-pressed={active}
            sx={{
              flexShrink: 0, px: 2, py: 1.5, gap: 0.9, fontSize: 14.5, fontWeight: active ? 800 : 650,
              color: active ? 'primary.main' : 'text.secondary', position: 'relative',
              '&::after': { content: '""', position: 'absolute', left: 10, right: 10, bottom: -1, height: 3, borderRadius: '3px 3px 0 0', bgcolor: active ? 'primary.main' : 'transparent' },
              '&:hover': { color: 'primary.main' },
            }}
          >
            <Icon sx={{ fontSize: 20 }} />{label}
          </ButtonBase>
        );
      })}
    </Stack>

    {holds.length > 0 && (
      <Alert severity="error" icon={<HealthAndSafetyIcon />} sx={{ mb: 2.5, borderRadius: '14px', alignItems: 'center' }}
        action={<Button color="inherit" size="small" endIcon={<OpenInNewIcon fontSize="small" />} onClick={() => navigate(`/sheq/cases/${holds[0].id}`)} sx={btnSx}>Open case</Button>}>
        <AlertTitle sx={{ fontWeight: 800 }}>Blocked by SHEQ — not available for new trips</AlertTitle>
        {holds.map((h) => (
          <Box key={h.id} sx={{ fontSize: 13.5 }}>
            <b>{h.reportNumber}</b>{h.categoryLabel ? ` · ${h.categoryLabel}` : ''} · {pretty(h.severity)}
            {h.dispatchHoldReason ? ` — ${h.dispatchHoldReason}` : ''}{h.heldTrailerId || h.heldDriverId ? ` (also holds ${[h.heldTrailerId && 'trailer', h.heldDriverId && 'driver'].filter(Boolean).join(' and ')})` : ''}
          </Box>
        ))}
        <Box sx={{ fontSize: 12.5, opacity: 0.85, mt: 0.5 }}>Released automatically when SHEQ resolves or closes the case, or when SHEQ releases the hold.</Box>
      </Alert>
    )}

    {/* What stops this truck going on a trip, in plain words, with where to fix it. */}
    {readiness && !readyForTrip && !ops?.activeTrip && (
      <Alert severity="warning" sx={{ mb: 2.5, borderRadius: '14px' }}>
        <AlertTitle sx={{ fontWeight: 800 }}>
          Not ready for a trip — {readiness.blockers.length === 1 ? '1 thing needs fixing' : `${readiness.blockers.length} things need fixing`}
        </AlertTitle>
        <Stack spacing={1} sx={{ mt: 0.5 }}>
          {readiness.blockers.map((b, i) => (
            <Stack key={`${b.code}-${i}`} direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 1.5 }} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800}>{b.title}</Typography>
                {b.reason && <Typography variant="body2" sx={{ opacity: 0.85 }}>{b.reason}</Typography>}
              </Box>
              {b.link && (
                <Button size="small" variant="outlined" color="inherit" endIcon={<OpenInNewIcon fontSize="small" />} onClick={() => navigate(b.link)} sx={{ ...btnSx, flexShrink: 0 }}>
                  {b.source === 'DRIVER' && b.code !== 'NO_DRIVER' ? 'Open driver' : 'Fix'}
                </Button>
              )}
            </Stack>
          ))}
        </Stack>
      </Alert>
    )}


    {tab === '360' && (
      // Loaded lazily so the 3D engine only downloads on this page.
      <Suspense fallback={<Box sx={{ height: 520, mb: 2.5, borderRadius: '16px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }} />}>
        <TruckShowcase
          vehicle={v}
          ops={ops}
          opsState={opsState}
          maintenance={data}
          canEdit={can('fleet.vehicle.update')}
          ready={readiness ? readyForTrip : null}
          actions={{
            assign: canAssign ? () => setAssignOpen(true) : null,
            assignHint,
            edit: can('fleet.vehicle.update') ? () => navigate(`/fleet/vehicles?edit=${encodeURIComponent(id)}`) : null,
            history: () => navigate(`/fleet/truck-history?truck=${encodeURIComponent(id)}`),
            qr: showQr,
            service: () => setTab('maintenance'),
            telemetry: () => setTab('telemetry'),
            trailer: (trailerId) => navigate(`/fleet/trailers/${trailerId}`),
            driver: (driverId) => navigate(`/fleet/drivers/${driverId}`),
          }}
        />
      </Suspense>
    )}

    {tab === 'assignments' && <>
      {/* Current hookup & crew — trailer, driver and active trip at a glance */}
      <HookupCard ops={ops} opsState={opsState} navigate={navigate} vehicle={v} canAllocate={can('fleet.trip.update')} readyForTrip={!readiness || readyForTrip} onAllocated={reloadOps} />
      {/* Every driver this truck has had: when, who changed it and why, who took over */}
      <TruckDriverHistory vehicleId={v.id} registration={v.registrationNumber} />
      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={6}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={BadgeIcon} title="Vehicle identity and ownership" />
              <Grid container spacing={1.5} sx={{ mt: 0.25 }}>
                <InfoTile label="Registration number" value={v.registrationNumber} />
                <InfoTile label="Chassis number" value={v.chassisNumber} />
                <InfoTile label="Owner" value={ownerLabel(v)} />
                <InfoTile label="Ownership type" value={pretty(v.ownershipType)} />
                <InfoTile label="Engine number" value={v.engineNumber} />
                <InfoTile label="Tracker device" value={v.trackerDeviceId} />
              </Grid>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={SpeedIcon} title="Operational specifications" />
              <Grid container spacing={1.5} sx={{ mt: 0.25 }}>
                <InfoTile label="Make / model" value={[v.make, v.model].filter(Boolean).join(' ')} />
                <InfoTile label="Year / colour" value={[v.year, v.colour].filter(Boolean).join(' / ')} />
                <InfoTile label="Odometer" value={`${Number(v.currentOdometer || 0).toLocaleString()} km`} />
                <InfoTile label="Fuel type" value={pretty(v.fuelType)} />
                <InfoTile label="Tank capacity" value={v.tankCapacity ? `${Number(v.tankCapacity).toLocaleString()} L` : null} />
                <InfoTile label="Standard consumption" value={v.kmPerLitre ? `${Number(v.kmPerLitre).toLocaleString()} km/L` : null} />
                <InfoTile label="Payload" value={v.payloadCapacity ? `${Number(v.payloadCapacity).toLocaleString()} kg` : null} />
                <InfoTile label="Gross weight" value={v.grossWeight ? `${Number(v.grossWeight).toLocaleString()} kg` : null} />
              </Grid>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={QrCode2Icon} title="Operational links" />
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                <Button variant="outlined" onClick={() => navigate('/workshop/issues')} sx={btnSx}>Open Workshop queue</Button>
                {canOpen('/sheq') && <Button variant="outlined" onClick={() => navigate('/sheq')} sx={btnSx}>Open SHEQ dashboard</Button>}
                <Button variant="outlined" onClick={() => navigate('/fleet/trips')} sx={btnSx}>View trips</Button>
                {v.qr?.token && <Button variant="contained" disableElevation onClick={() => navigate(`/fleet/qr-details/${encodeURIComponent(v.qr.token)}`)} sx={btnSx}>Open QR details</Button>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
        {/* Parts and repairs Procurement is buying for this truck. */}
        <Grid item xs={12}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <PurchasesForRecord source={{ type: 'VEHICLE', id: v.id, label: `Truck ${v.registrationNumber}`, department: 'FLEET' }} title="Purchases for this truck" />
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </>}

    {tab === 'maintenance' && <MaintenanceTab data={data} navigate={navigate} />}

    {tab === 'documents' && <DocumentsTab ops={ops} opsState={opsState} navigate={navigate} canOpen={canOpen} vehicle={v} />}
    {tab === 'costs' && <CostsTab data={data} ops={ops} opsState={opsState} />}
    {tab === 'journeys' && <JourneysTab ops={ops} opsState={opsState} navigate={navigate} vehicleId={id} />}
    {tab === 'telemetry' && <TelemetryTab vehicle={v} ops={ops} />}

    <AllocateTruckDialog open={assignOpen} onClose={() => setAssignOpen(false)} vehicle={v} trailer={ops?.trailer || null} driver={ops?.driver || null} onDone={reloadOps} />
    <FleetQrLabelDialog open={!!qrLabel} onClose={() => setQrLabel(null)} qr={qrLabel} />
  </Box>;
}

function SectionTitle({ icon: Icon, title }) {
  return <Stack direction="row" spacing={1.1} alignItems="center"><Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><Icon fontSize="small" /></Box><Typography variant="subtitle1" fontWeight={850}>{title}</Typography></Stack>;
}

function InfoTile({ label, value }) {
  return <Grid item xs={12} sm={6}><Box sx={{ p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.text.primary, 0.02), border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), height: '100%' }}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={750} sx={{ mt: 0.25, wordBreak: 'break-word' }}>{show(value)}</Typography></Box></Grid>;
}

// Compact "who / what is on this truck right now" panel. When a trailer is
// hooked it is shown alongside the assigned driver (with a shortcut into the
// dedicated driver profile) and the active trip.
function HookupCard({ ops, opsState = 'ready', navigate, vehicle, canAllocate, readyForTrip, onAllocated }) {
  const [allocateOpen, setAllocateOpen] = useState(false);
  const trailer = ops?.trailer || null;
  const driver = ops?.driver || null;
  const trip = ops?.activeTrip || null;
  const driverName = driver?.displayName || driver?.operationalName
    || [driver?.employee?.firstName, driver?.employee?.middleName, driver?.employee?.lastName].filter(Boolean).join(' ')
    || driver?.externalName || null;
  const driverPhone = driver?.operationalPhone || driver?.employee?.personalPhone || null;

  const waitText = opsState === 'loading' ? 'Loading…' : opsState === 'failed' ? 'Could not load' : null;
  // One compact cell: icon, small label, the value and a line under it.
  const cell = (Icon, label, value, sub, action) => (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0, px: 1.5, py: 1.1, bgcolor: 'background.paper' }}>
      <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}><Icon sx={{ fontSize: 18 }} /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em' }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: 14.5, fontWeight: 850, lineHeight: 1.3, color: value ? 'text.primary' : 'text.secondary' }} noWrap title={value || ''}>{value || waitText || '—'}</Typography>
        {sub && <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{sub}</Typography>}
      </Box>
      {action}
    </Stack>
  );

  return (
    <Card sx={{ ...softCard, mb: 2 }}>
      <CardContent sx={{ p: { xs: 1.5, md: 1.75 }, '&:last-child': { pb: { xs: 1.5, md: 1.75 } } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.1 }} flexWrap="wrap" useFlexGap>
          <Stack direction="row" spacing={1} alignItems="center">
            <RvHookupIcon sx={{ fontSize: 19, color: 'primary.main' }} />
            <Typography sx={{ fontSize: 15, fontWeight: 850 }}>Current hookup & crew</Typography>
          </Stack>
          {driver?.id && (
            <Button size="small" startIcon={<OpenInNewIcon sx={{ fontSize: 16 }} />} onClick={() => navigate(`/fleet/drivers/${driver.id}`)} sx={{ ...btnSx, height: 30 }}>
              Driver profile
            </Button>
          )}
        </Stack>

        {/* Three facts in one divided strip */}
        <Box sx={{
          display: 'grid', gap: '1px', borderRadius: '14px', overflow: 'hidden',
          bgcolor: (t) => alpha(t.palette.divider, 0.7), border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8),
          gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
        }}>
          {cell(RvHookupIcon, 'Hooked trailer', trailer?.registrationNumber || (waitText ? null : 'No trailer hooked'), trailer?.status ? pretty(trailer.status) : null)}
          {cell(PersonIcon, 'Assigned driver', driverName || (waitText ? null : 'No driver assigned'), [driverPhone, driver?.licenceNumber ? `Licence ${driver.licenceNumber}` : null].filter(Boolean).join(' · ') || null)}
          {trip
            ? cell(RouteIcon, 'Active trip', trip.number, trip.status ? pretty(trip.status) : null,
              <Button size="small" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ ...btnSx, height: 30, flexShrink: 0 }}>Open</Button>)
            : cell(RouteIcon, 'Active trip', waitText ? null : 'No active trip',
              canAllocate && vehicle?.id && !readyForTrip ? 'Fix the items above before allocating' : null,
              canAllocate && vehicle?.id && readyForTrip ? (
                <Button size="small" variant="contained" disableElevation startIcon={<RouteIcon sx={{ fontSize: 16 }} />} onClick={() => setAllocateOpen(true)} sx={{ ...btnSx, height: 32, flexShrink: 0 }}>
                  Allocate
                </Button>
              ) : null)}
        </Box>
      </CardContent>
      <AllocateTruckDialog open={allocateOpen} onClose={() => setAllocateOpen(false)} vehicle={vehicle} trailer={trailer} driver={driver} onDone={onAllocated} />
    </Card>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The other tabs                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

function Waiting({ opsState }) {
  return (
    <Alert severity={opsState === 'failed' ? 'error' : 'info'} sx={{ borderRadius: '14px' }}>
      {opsState === 'failed' ? 'This could not be loaded — refresh the page to try again.' : 'Loading…'}
    </Alert>
  );
}

const DOC_TONE = { VALID: 'success', EXPIRING: 'warning', UNVERIFIED: 'warning', EXPIRED: 'error', MISSING: 'error', REJECTED: 'error' };

function DocumentList({ title, row }) {
  const items = row?.items || [];
  return (
    <Card sx={softCard}>
      <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
        <SectionTitle icon={DescriptionIcon} title={title} />
        <Stack sx={{ mt: 1.5 }}>
          {items.map((item) => (
            <Stack key={item.requirementId || item.typeCode || item.label} direction="row" spacing={1.5} alignItems="center" justifyContent="space-between"
              sx={{ py: 1.1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.55), '&:last-of-type': { borderBottom: 0 } }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={750} noWrap>{item.label}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.document?.documentNumber ? `No. ${item.document.documentNumber} · ` : ''}{item.document?.expiryDate ? `Expires ${fmtDate(item.document.expiryDate)}` : 'No expiry on record'}
                </Typography>
              </Box>
              <Chip size="small" color={DOC_TONE[item.status] || 'default'} label={pretty(item.status)} sx={{ borderRadius: '8px', fontWeight: 700, flexShrink: 0 }} />
            </Stack>
          ))}
          {!items.length && <Typography variant="body2" color="text.secondary">No documents are required or on record.</Typography>}
        </Stack>
      </CardContent>
    </Card>

  );
}

function DocumentsTab({ ops, opsState, navigate, canOpen = () => false, vehicle }) {
  if (opsState !== 'ready') return <Waiting opsState={opsState} />;
  return (
    <Stack spacing={2.5}>
      {/* The registration cards (photo or PDF): the truck's, and the hooked trailer's. */}
      <Grid container spacing={2.5}>
        {vehicle?.id && <Grid item xs={12} lg={ops?.trailer ? 6 : 12}><AssetCardPanel ownerType="VEHICLE" assetId={vehicle.id} registration={vehicle.registrationNumber} /></Grid>}
        {ops?.trailer && <Grid item xs={12} lg={6}><AssetCardPanel ownerType="TRAILER" assetId={ops.trailer.id} registration={ops.trailer.registrationNumber} /></Grid>}
      </Grid>
      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={ops?.trailer ? 6 : 12}><DocumentList title="Truck documents" row={ops?.compliance?.vehicle} /></Grid>
        {ops?.trailer && <Grid item xs={12} lg={6}><DocumentList title={`Trailer documents · ${ops.trailer.registrationNumber}`} row={ops?.compliance?.trailer} /></Grid>}
      </Grid>
      <Box>{canOpen('/compliance') && <Button variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => navigate('/compliance')} sx={btnSx}>Open compliance</Button>}</Box>
    </Stack>
  );
}

/**
 * Maintenance and fuel spend for each of the last `months` months, oldest
 * first. Maintenance counts a job in the month it was completed (or opened).
 * Exported for the tests.
 */
export function costByMonth(jobs = [], fuelRows = [], now = new Date(), months = 6) {
  const out = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const inMonth = (d) => d && new Date(d) >= start && new Date(d) < end;
    out.push({
      key: `${start.getFullYear()}-${start.getMonth()}`,
      label: start.toLocaleString('en-GB', { month: 'short' }),
      maintenance: jobs.filter((j) => inMonth(j.completedAt || j.createdAt)).reduce((t, j) => t + Number(j.totalCost || 0), 0),
      fuel: fuelRows.filter((f) => inMonth(f.filledAt || f.createdAt)).reduce((t, f) => t + Number(f.totalAmount || 0), 0),
    });
  }
  return out;
}

const COST_FUEL = '#0891b2';

function CostsTab({ data, ops, opsState }) {
  const B = useBrand();
  const s = data.summary;
  const year = new Date().getFullYear();
  const jobs = data.jobs || [];
  const thisYear = jobs.filter((j) => new Date(j.completedAt || j.createdAt).getFullYear() === year).reduce((sum, j) => sum + Number(j.totalCost || 0), 0);
  const fuel = ops?.history?.fuel;
  const fuelReady = opsState === 'ready';
  const costly = [...jobs].filter((j) => Number(j.totalCost || 0) > 0).sort((x, y) => Number(y.totalCost) - Number(x.totalCost)).slice(0, 15);
  const top = Math.max(1, ...costly.map((j) => Number(j.totalCost)));
  const months = costByMonth(jobs, fuel?.rows || []);
  const maintenanceAll = Number(s.totalCost || 0);
  const fuelAll = Number(fuel?.cost || 0);
  const spend = maintenanceAll + fuelAll;
  const card = { p: { xs: 2, md: 2.25 }, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: cardShadow };
  const title = (Icon, text, extra) => (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.5 }}>
      <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1) }}><Icon sx={{ fontSize: 19 }} /></Box>
      <Typography sx={{ flex: 1, fontSize: 16, fontWeight: 900 }}>{text}</Typography>
      {extra}
    </Stack>
  );
  return (
    <Box>
      <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' } }}>
        <FigureTile icon={MtPaymentsIcon} color={B.main} value={money(thisYear, s.currency)} label={`Maintenance in ${year}`} />
        <FigureTile icon={BuildIcon} color="#7c3aed" value={money(maintenanceAll, s.currency)} label={`All time · ${s.totalJobs} jobs`} />
        <FigureTile icon={LocalGasStationIcon} color={COST_FUEL} value={fuelReady ? money(fuelAll, s.currency) : '…'} label={fuelReady ? `Fuel · ${Math.round(fuel?.litres || 0).toLocaleString()} L` : 'Fuel'} hint={fuelReady ? `Over the last ${fuel?.rows?.length || 0} fill-ups` : 'Loading…'} />
        <FigureTile icon={MtTimerIcon} color={s.downtimeHours ? '#dc2626' : '#16a34a'} value={`${s.downtimeHours} hrs`} label="Downtime in the workshop" />
      </Box>

      <Box sx={{ display: 'grid', gap: 2, mb: 2, alignItems: 'stretch', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.7fr) minmax(0, 1fr)' } }}>
        <Box sx={card}>
          {title(MtEventRepeatIcon, 'Spend by month', (
            <Stack direction="row" spacing={1.5}>
              {[['Maintenance', B.main], ['Fuel', COST_FUEL]].map(([l, c]) => (
                <Stack key={l} direction="row" spacing={0.6} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: c }} /><Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{l}</Typography></Stack>
              ))}
            </Stack>
          ))}
          <MonthBars rows={months} currency={s.currency} />
        </Box>
        <Box sx={card}>
          {title(MtPaymentsIcon, 'Where the money goes')}
          {!spend ? (
            <Typography sx={{ py: 4, textAlign: 'center', fontSize: 13.5, color: 'text.secondary' }}>No maintenance or fuel cost recorded for this truck yet.</Typography>
          ) : (
            <Stack spacing={1.75}>
              <Typography sx={{ fontSize: 28, fontWeight: 900, letterSpacing: '-0.03em' }}>{money(spend, s.currency)}</Typography>
              <Box sx={{ display: 'flex', height: 14, borderRadius: 99, overflow: 'hidden', gap: '3px', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
                {maintenanceAll > 0 && <Box sx={{ width: `${(maintenanceAll / spend) * 100}%`, bgcolor: B.main }} />}
                {fuelAll > 0 && <Box sx={{ width: `${(fuelAll / spend) * 100}%`, bgcolor: COST_FUEL }} />}
              </Box>
              {[['Maintenance & repairs', maintenanceAll, B.main], ['Fuel', fuelAll, COST_FUEL]].map(([l, v, c]) => (
                <Stack key={l} direction="row" spacing={1} alignItems="center">
                  <Box sx={{ width: 12, height: 12, borderRadius: '4px', bgcolor: c }} />
                  <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 700 }}>{l}</Typography>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 900 }}>{money(v, s.currency)}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', width: 44, textAlign: 'right' }}>{Math.round((v / spend) * 100)}%</Typography>
                </Stack>
              ))}
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Fuel counts the last {fuel?.rows?.length || 0} fill-ups; maintenance counts every workshop job.</Typography>
            </Stack>
          )}
        </Box>
      </Box>

      <Box sx={card}>
        {title(BuildIcon, 'Workshop jobs with a cost', costly.length ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Biggest first</Typography> : null)}
        {!costly.length ? (
          <Stack alignItems="center" spacing={0.75} sx={{ py: 4, textAlign: 'center' }}>
            <Box sx={{ width: 60, height: 60, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1) }}><MtCheckIcon sx={{ fontSize: 28 }} /></Box>
            <Typography sx={{ fontWeight: 900 }}>No repair costs yet</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No workshop job on this truck has a cost recorded.</Typography>
          </Stack>
        ) : (
          <Stack spacing={0.9}>
            {costly.map((job, i) => {
              const done = ['COMPLETED', 'RELEASED'].includes(job.status);
              return (
                <Box key={job.id} sx={{ p: 1.3, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), transition: 'border-color .15s ease', '&:hover': { borderColor: alpha(B.main, 0.4) } }}>
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 13, fontWeight: 900, color: i < 3 ? '#fff' : B.main, bgcolor: i < 3 ? B.main : alpha(B.main, 0.1) }}>{i + 1}</Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap title={job.description || ''}>{job.jobNumber} · {job.description || 'Workshop job'}</Typography>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{fmtDate(job.createdAt)}</Typography>
                        <Box component="span" sx={{ px: 0.8, py: 0.1, borderRadius: 99, fontSize: 11, fontWeight: 800, color: done ? '#16a34a' : '#d97706', bgcolor: alpha(done ? '#16a34a' : '#d97706', 0.12) }}>{pretty(job.status)}</Box>
                      </Stack>
                    </Box>
                    <Typography sx={{ fontSize: 15, fontWeight: 900, flexShrink: 0 }}>{money(job.totalCost, job.currency || s.currency)}</Typography>
                  </Stack>
                  <Box sx={{ mt: 0.9, height: 5, borderRadius: 99, bgcolor: alpha(B.main, 0.08), overflow: 'hidden' }}>
                    <Box sx={{ width: `${(Number(job.totalCost) / top) * 100}%`, height: '100%', borderRadius: 99, bgcolor: alpha(B.main, 0.7) }} />
                  </Box>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Box>
  );
}

/** Six months of maintenance and fuel, side by side, in real pixels. */
function MonthBars({ rows, currency }) {
  const B = useBrand();
  const [box, W] = useElementWidth(520);
  const H = 190;
  const PL = 48;
  const PB = 22;
  const PT = 8;
  const max = Math.max(1, ...rows.flatMap((r) => [r.maintenance, r.fuel]));
  const slot = (W - PL) / Math.max(1, rows.length);
  const bw = Math.min(22, slot * 0.28);
  const y = (v) => PT + (1 - v / max) * (H - PT - PB);
  const short = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${Math.round(n)}`);
  const empty = rows.every((r) => !r.maintenance && !r.fuel);
  return (
    <Box ref={box} sx={{ position: 'relative' }}>
      <svg width={W} height={H} role="img" aria-label="Maintenance and fuel spend by month">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PL} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="rgba(148,163,184,.25)" strokeDasharray="3 4" />
            <text x={PL - 6} y={y(max * f) + 4} fontSize="10.5" textAnchor="end" fill="currentColor" opacity="0.6">{empty ? '' : short(max * f)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const cx = PL + slot * i + slot / 2;
          return (
            <g key={r.key}>
              <title>{`${r.label}: maintenance ${money(r.maintenance, currency)}, fuel ${money(r.fuel, currency)}`}</title>
              <rect x={cx - bw - 2} y={y(r.maintenance)} width={bw} height={Math.max(r.maintenance ? 3 : 0, y(0) - y(r.maintenance))} rx="5" fill={B.main} />
              <rect x={cx + 2} y={y(r.fuel)} width={bw} height={Math.max(r.fuel ? 3 : 0, y(0) - y(r.fuel))} rx="5" fill={COST_FUEL} />
              <text x={cx} y={H - 5} fontSize="11" textAnchor="middle" fill="currentColor" opacity="0.7">{r.label}</text>
            </g>
          );
        })}
      </svg>
      {empty && <Typography sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13.5, color: 'text.secondary', fontWeight: 600 }}>Nothing spent in the last six months</Typography>}
    </Box>
  );
}

function JourneysTab({ ops, opsState, navigate, vehicleId }) {
  if (opsState !== 'ready') return <Waiting opsState={opsState} />;
  const trips = ops?.history?.trips || [];
  return (
    <Card sx={softCard}>
      <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
          <SectionTitle icon={RouteIcon} title={`Journeys (${trips.length >= 25 ? 'latest 25' : trips.length})`} />
          <Button size="small" variant="outlined" startIcon={<HistoryIcon />} onClick={() => navigate(`/fleet/truck-history?truck=${encodeURIComponent(vehicleId)}`)} sx={btnSx}>Full truck history</Button>
        </Stack>
        <Stack sx={{ mt: 1.5 }}>
          {trips.map((trip) => (
            <ButtonBase key={trip.id} onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)}
              sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, textAlign: 'left', px: 1, py: 1.1, borderRadius: '10px',
                borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.55), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={800} noWrap>{trip.number} · {[trip.origin || trip.loadingPoint, trip.destination || trip.offloadingPoint].filter(Boolean).join(' → ') || 'No route'}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {trip.actualDeparture ? `Departed ${fmtDate(trip.actualDeparture)}` : `Created ${fmtDate(trip.createdAt)}`}{trip.actualArrival ? ` · arrived ${fmtDate(trip.actualArrival)}` : ''}
                </Typography>
              </Box>
              <Chip size="small" label={pretty(trip.status)} sx={{ borderRadius: '8px', fontWeight: 700, flexShrink: 0 }} />
            </ButtonBase>
          ))}
          {!trips.length && <Typography variant="body2" color="text.secondary">This truck has no journeys on record.</Typography>}
        </Stack>
      </CardContent>
    </Card>
  );
}

function TelemetryTab({ vehicle, ops }) {
  const devices = ops?.technology || [];
  return (
    <Grid container spacing={2.5}>
      <Grid item xs={12} lg={7}>
        <Card sx={softCard}>
          <CardContent sx={{ p: { xs: 2.5, md: 3 }, textAlign: 'center' }}>
            <Box sx={{ width: 64, height: 64, mx: 'auto', borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}>
              <SatelliteIcon sx={{ fontSize: 32 }} />
            </Box>
            <Chip label="Coming soon" color="primary" variant="outlined" sx={{ mt: 2, fontWeight: 800, borderRadius: '10px' }} />
            <Typography variant="h6" fontWeight={850} sx={{ mt: 1.5 }}>Live position, engine hours and fuel level</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.75, maxWidth: 520, mx: 'auto' }}>
              These appear here once a tracker feed is connected to this truck. Until then, journeys are followed from the drivers' daily updates.
            </Typography>
          </CardContent>
        </Card>
      </Grid>
      <Grid item xs={12} lg={5}>
        <Card sx={softCard}>
          <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
            <SectionTitle icon={SatelliteIcon} title="Devices on this truck" />
            <Grid container spacing={1.5} sx={{ mt: 0.25 }}>
              <InfoTile label="Tracker device" value={vehicle.trackerDeviceId} />
              {devices.slice(0, 5).map((asset) => <InfoTile key={asset.id} label={pretty(asset.category || asset.assetType || 'Device')} value={asset.name || asset.assetTag || asset.serialNumber} />)}
            </Grid>
            {!devices.length && !vehicle.trackerDeviceId && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>No tracker or device is linked to this truck yet.</Typography>}
          </CardContent>
        </Card>
      </Grid>
    </Grid>
  );
}

/**
 * How far through its interval a service plan is, and when it is next due —
 * from the last service (date and km), the interval, and the truck's odometer.
 * Exported for the tests.
 */
export function planProgress(plan, odometer, now = new Date()) {
  const parts = [];
  let nextDate = null;
  let kmLeft = null;
  if (plan.intervalDays && plan.lastServiceDate) {
    nextDate = new Date(new Date(plan.lastServiceDate).getTime() + plan.intervalDays * 864e5);
    parts.push(((now - new Date(plan.lastServiceDate)) / (plan.intervalDays * 864e5)) * 100);
  }
  if (plan.intervalKm && plan.lastServiceKm != null && odometer != null) {
    kmLeft = Math.round(Number(plan.lastServiceKm) + plan.intervalKm - Number(odometer));
    parts.push(((Number(odometer) - Number(plan.lastServiceKm)) / plan.intervalKm) * 100);
  }
  const used = parts.length ? Math.max(0, Math.round(Math.max(...parts))) : null;
  const daysLeft = nextDate ? Math.round((nextDate - now) / 864e5) : null;
  const bits = [];
  if (nextDate) bits.push(daysLeft < 0 ? `${-daysLeft} days over` : daysLeft === 0 ? 'due today' : `in ${daysLeft} days`);
  if (kmLeft != null) bits.push(kmLeft < 0 ? `${(-kmLeft).toLocaleString()} km over` : `in ${kmLeft.toLocaleString()} km`);
  return { used, next: bits.length ? `Next ${bits.join(' · ')}` : 'No service on record yet' };
}

const MT_TYPES = {
  WORKSHOP_JOB: ['Workshop', BuildIcon, '#f97316'],
  VEHICLE_ISSUE: ['Defect', MtReportIcon, '#dc2626'],
  SAFETY_INSPECTION: ['Safety', HealthAndSafetyIcon, '#d97706'],
  DRIVER_REPORT: ['Driver report', MtRecordIcon, '#2563eb'],
};
const DONE = ['COMPLETED', 'RELEASED', 'CLOSED', 'RESOLVED', 'PASSED'];

function MaintenanceTab({ data, navigate }) {
  const B = useBrand();
  const s = data.summary;
  const [kind, setKind] = useState('');
  const counts = data.timeline.reduce((m, x) => ({ ...m, [x.type]: (m[x.type] || 0) + 1 }), {});
  const shown = kind ? data.timeline.filter((x) => x.type === kind) : data.timeline;
  const dueIds = new Set((data.duePlans || []).map((d) => d.id));
  const card = { p: { xs: 2, md: 2.25 }, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: cardShadow };
  const title = (Icon, text, extra) => (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.5 }}>
      <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1) }}><Icon sx={{ fontSize: 19 }} /></Box>
      <Typography sx={{ flex: 1, fontSize: 16, fontWeight: 900 }}>{text}</Typography>
      {extra}
    </Stack>
  );
  return <>
    <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' } }}>
      <FigureTile icon={BuildIcon} color={B.main} value={s.totalJobs} label={`Workshop jobs · ${s.openJobs} open`} hint="Open the workshop issues" onClick={() => navigate('/workshop/issues')} />
      <FigureTile icon={MtPaymentsIcon} color="#7c3aed" value={money(s.totalCost, s.currency)} label="Maintenance cost" hint="All recorded workshop jobs" />
      <FigureTile icon={MtTimerIcon} color={s.downtimeHours ? '#dc2626' : '#16a34a'} value={`${s.downtimeHours} hrs`} label="Downtime" hint="Hours off the road for repairs" />
      <FigureTile icon={MtEventRepeatIcon} color={s.dueMaintenancePlans ? '#d97706' : '#16a34a'} value={s.dueMaintenancePlans} label="Service tasks due" hint="Open the maintenance plans" onClick={() => navigate('/workshop/maintenance-plans')} />
    </Box>

    <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.7fr) minmax(0, 1fr)' } }}>
      <Box sx={card}>
        {title(EngineeringIcon, 'Maintenance and safety timeline', <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{shown.length} of {data.timeline.length}</Typography>)}
        {data.timeline.length > 0 && (
          <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mb: 1.75 }}>
            {[['', 'All', B.main, data.timeline.length], ...Object.entries(MT_TYPES).filter(([k]) => counts[k]).map(([k, [label, , color]]) => [k, label, color, counts[k]])].map(([k, label, color, n]) => {
              const on = kind === k;
              return <ButtonBase key={k || 'all'} onClick={() => setKind(k)} aria-pressed={on} sx={{ px: 1.25, py: 0.5, borderRadius: 99, fontSize: 12.5, fontWeight: 800, color: on ? '#fff' : color, bgcolor: on ? color : alpha(color, 0.1) }}>{label} · {n}</ButtonBase>;
            })}
          </Stack>
        )}
        {!shown.length ? (
          <Stack alignItems="center" spacing={0.75} sx={{ py: 5, textAlign: 'center' }}>
            <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1) }}><MtCheckIcon sx={{ fontSize: 30 }} /></Box>
            <Typography sx={{ fontWeight: 900 }}>No maintenance history yet</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 380 }}>Workshop jobs, defects, failed safety checks and driver breakdown reports for this truck will appear here.</Typography>
          </Stack>
        ) : (
          <Box sx={{ position: 'relative', pl: 3.5, '&::before': { content: '""', position: 'absolute', left: 15, top: 8, bottom: 8, width: 2, borderRadius: 2, bgcolor: (t) => alpha(t.palette.divider, 0.9) } }}>
            {shown.map((x) => {
              const [label, Icon, color] = MT_TYPES[x.type] || ['Record', BuildIcon, '#64748b'];
              const done = DONE.includes(String(x.status).toUpperCase());
              return (
                <Box key={x.id} sx={{ position: 'relative', mb: 1.25 }}>
                  <Box sx={{ position: 'absolute', left: -32, top: 10, width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: color, border: '3px solid', borderColor: 'background.paper', boxShadow: `0 4px 10px -4px ${color}` }}><Icon sx={{ fontSize: 15 }} /></Box>
                  <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: alpha(color, 0.2), bgcolor: alpha(color, 0.035), transition: 'border-color .15s ease', '&:hover': { borderColor: alpha(color, 0.45) } }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 850, minWidth: 0 }}>{x.title}</Typography>
                      <Stack direction="row" spacing={0.6} sx={{ flexShrink: 0 }}>
                        <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color, bgcolor: alpha(color, 0.12) }}>{label}</Box>
                        {x.status && <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: done ? '#16a34a' : '#64748b', bgcolor: alpha(done ? '#16a34a' : '#64748b', 0.12) }}>{pretty(x.status)}</Box>}
                      </Stack>
                    </Stack>
                    {x.detail && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.35 }}>{x.detail}</Typography>}
                    <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 0.5 }}>
                      {new Date(x.at).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      {x.cost ? <Box component="span" sx={{ ml: 1, fontWeight: 800, color: 'text.primary' }}>{money(x.cost, s.currency)}</Box> : null}
                    </Typography>
                  </Box>
                </Box>
              );
            })}
          </Box>
        )}
      </Box>

      <Box sx={card}>
        {title(MtEventRepeatIcon, 'Preventive maintenance', <Button size="small" onClick={() => navigate('/workshop/maintenance-plans')} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800, color: B.main }}>Manage</Button>)}
        {!data.plans.length ? (
          <Stack alignItems="center" spacing={0.75} sx={{ py: 4, textAlign: 'center' }}>
            <Box sx={{ width: 56, height: 56, borderRadius: '50%', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1) }}><MtEventRepeatIcon /></Box>
            <Typography sx={{ fontWeight: 850 }}>No service plan set</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Add an oil change, service or inspection interval so it is never missed.</Typography>
            <Button variant="contained" disableElevation onClick={() => navigate('/workshop/maintenance-plans')} sx={{ mt: 0.75, borderRadius: 99, textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Add a service plan</Button>
          </Stack>
        ) : (
          <Stack spacing={1}>
            {data.plans.map((p) => {
              const due = dueIds.has(p.id);
              const { used, next } = planProgress(p, data.vehicle.currentOdometer);
              const color = due ? '#dc2626' : used != null && used >= 85 ? '#d97706' : '#16a34a';
              return (
                <Box key={p.id} sx={{ p: 1.4, borderRadius: '14px', border: '1px solid', borderColor: alpha(color, 0.25), bgcolor: alpha(color, 0.04), opacity: p.isActive === false ? 0.55 : 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap title={p.taskName}>{p.taskName}</Typography>
                    <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}>{due ? 'Due now' : used != null && used >= 85 ? 'Due soon' : 'On track'}</Box>
                  </Stack>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>
                    Every {[p.intervalKm ? `${Number(p.intervalKm).toLocaleString()} km` : null, p.intervalDays ? `${p.intervalDays} days` : null].filter(Boolean).join(' or ') || '—'} · {next}
                  </Typography>
                  {used != null && (
                    <Box sx={{ mt: 0.9, height: 7, borderRadius: 99, bgcolor: alpha(color, 0.14), overflow: 'hidden' }}>
                      <Box sx={{ width: `${Math.min(100, used)}%`, height: '100%', borderRadius: 99, bgcolor: color }} />
                    </Box>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Box>
  </>;
}
