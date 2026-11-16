import { Suspense, lazy, useEffect, useState } from 'react';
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
import AllocateTruckDialog from '../../components/fleet/AllocateTruckDialog.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';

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
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, px: 1.75, py: 1.35 }}>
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
        {v.qr?.token && <Button variant="outlined" startIcon={<QrCode2Icon />} onClick={() => navigate(`/fleet/qr-details/${encodeURIComponent(v.qr.token)}`)} sx={headBtn}>QR Code</Button>}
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
      <Box sx={{ display: 'grid', gap: 2, alignItems: 'center', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 380px' } }}>
        <Box sx={{ p: { xs: 2, md: 2.75 }, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <HeaderPill color={statusTone}>{String(v.status || 'Unknown').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</HeaderPill>
            {readiness && !ops?.activeTrip && (
              <HeaderPill color={readyForTrip ? '#16a34a' : '#dc2626'} soft>{readyForTrip ? 'Ready for a trip' : `Not ready · ${readiness.blockers.length} to fix`}</HeaderPill>
            )}
            {ops?.activeTrip && <HeaderPill color="#2563eb" soft>On trip {ops.activeTrip.number || ''}</HeaderPill>}
          </Stack>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 32, md: 40 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.05 }}>{v.registrationNumber}</Typography>
            <Tooltip title="Copy registration">
              <IconButton size="small" aria-label="Copy registration" onClick={() => { navigator.clipboard?.writeText(v.registrationNumber).then(() => toast.success('Registration copied')).catch(() => {}); }}><ContentCopyIcon sx={{ fontSize: 18 }} /></IconButton>
            </Tooltip>
          </Stack>
          <Typography sx={{ mt: 0.5, color: 'text.secondary', fontSize: 15 }}>
            {[[v.make, v.model].filter(Boolean).join(' ') || 'Truck', opsState === 'ready' ? vehicleType : null, v.year].filter(Boolean).join('  |  ')}
          </Typography>
          {/* One slim strip, four facts, divided — not four boxes */}
          <Box sx={{
            // A 1px gap over a divider-coloured ground draws the lines at every width.
            display: 'grid', gap: '1px', mt: 2.25, borderRadius: '14px', overflow: 'hidden',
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
        <Box sx={{ display: { xs: 'none', lg: 'grid' }, placeItems: 'center', alignSelf: 'stretch', position: 'relative', pr: 2.5, py: 2 }}>
          <Box aria-hidden sx={{ position: 'absolute', width: '82%', aspectRatio: '1 / 1', maxHeight: '96%', borderRadius: '50%', background: (t) => `radial-gradient(circle, ${alpha(t.palette.primary.main, 0.16)}, ${alpha(t.palette.primary.main, 0.05)} 55%, transparent 70%)` }} />
          <Box aria-hidden sx={{ position: 'absolute', bottom: '13%', width: '70%', height: 26, borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(15,23,42,.28), transparent)', filter: 'blur(2px)' }} />
          <Box component="img" src={truckPhoto || TRACTOR_PICTURE} alt={`Truck ${v.registrationNumber}`} sx={truckPhoto ? { position: 'relative', width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: '16px' } : { position: 'relative', width: '100%', maxHeight: 220, objectFit: 'contain', filter: 'drop-shadow(0 18px 16px rgba(15,23,42,.18))' }} />
        </Box>
      </Box>
    </Box>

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
            qr: v.qr?.token ? () => navigate(`/fleet/qr-details/${encodeURIComponent(v.qr.token)}`) : null,
            service: () => setTab('maintenance'),
            telemetry: () => setTab('telemetry'),
            trailer: (trailerId) => navigate(`/compliance/trailers/${trailerId}`),
            driver: (driverId) => navigate(`/fleet/drivers/${driverId}`),
          }}
        />
      </Suspense>
    )}

    {tab === 'assignments' && <>
      {/* Current hookup & crew — trailer, driver and active trip at a glance */}
      <HookupCard ops={ops} opsState={opsState} navigate={navigate} vehicle={v} canAllocate={can('fleet.trip.update')} readyForTrip={!readiness || readyForTrip} onAllocated={reloadOps} />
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
                <Button variant="outlined" onClick={() => navigate('/sheq')} sx={btnSx}>Open SHEQ dashboard</Button>
                <Button variant="outlined" onClick={() => navigate('/fleet/trips')} sx={btnSx}>View trips</Button>
                {v.qr?.token && <Button variant="contained" disableElevation onClick={() => navigate(`/fleet/qr-details/${encodeURIComponent(v.qr.token)}`)} sx={btnSx}>Open QR details</Button>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </>}

    {tab === 'maintenance' && <>
    <Grid container spacing={2.25} sx={{ mb: 2.5 }}>
      <Grid item xs={6} md={3}><StatCard label="Workshop jobs" value={s.totalJobs} hint={`${s.openJobs} open`} onClick={() => navigate('/workshop/issues')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Maintenance cost" value={money(s.totalCost, s.currency)} hint="Recorded jobs" /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Downtime" value={`${s.downtimeHours} hrs`} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Due service tasks" value={s.dueMaintenancePlans} hint="Preventive maintenance" onClick={() => navigate('/workshop/maintenance-plans')} /></Grid>
    </Grid>

      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={8}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={EngineeringIcon} title="Maintenance and safety timeline" />
              <Stack spacing={1.25} sx={{ mt: 1.75 }}>
                {data.timeline.map((x) => <Stack key={x.id} direction="row" spacing={1.5} sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: x.type === 'SAFETY_INSPECTION' ? 'warning.main' : 'primary.main', color: '#fff', flexShrink: 0 }}>{x.type === 'SAFETY_INSPECTION' ? <HealthAndSafetyIcon fontSize="small" /> : <BuildIcon fontSize="small" />}</Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.75}><Typography fontWeight={750}>{x.title}</Typography><Chip size="small" label={pretty(x.status)} sx={{ borderRadius: '8px' }} /></Stack>
                    <Typography variant="body2" color="text.secondary">{x.detail || 'No additional details'}</Typography>
                    <Typography variant="caption" color="text.disabled">{new Date(x.at).toLocaleString()}{x.cost != null ? ` · ${money(x.cost, s.currency)}` : ''}</Typography>
                  </Box>
                </Stack>)}
                {!data.timeline.length && <Alert severity="info">No maintenance history recorded yet.</Alert>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={BuildIcon} title="Preventive maintenance plans" />
              <Stack spacing={1.2} sx={{ mt: 1.5 }}>
                {data.plans.map((p) => {
                  const due = data.duePlans.some((d) => d.id === p.id);
                  return <Box key={p.id}>
                    <Stack direction="row" justifyContent="space-between" spacing={1}><Typography variant="body2" fontWeight={700}>{p.taskName}</Typography><Chip size="small" color={due ? 'error' : 'success'} label={due ? 'Due' : 'Scheduled'} sx={{ borderRadius: '8px' }} /></Stack>
                    <Typography variant="caption" color="text.secondary">Every {p.intervalKm ? `${p.intervalKm.toLocaleString()} km` : ''}{p.intervalKm && p.intervalDays ? ' / ' : ''}{p.intervalDays ? `${p.intervalDays} days` : ''}</Typography>
                    <LinearProgress variant="determinate" value={due ? 100 : 45} color={due ? 'error' : 'primary'} sx={{ mt: 0.6, borderRadius: '16px', height: 6 }} />
                    <Divider sx={{ mt: 1.2 }} />
                  </Box>;
                })}
                {!data.plans.length && <Typography variant="body2" color="text.secondary">No preventive plans configured.</Typography>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </>}

    {tab === 'documents' && <DocumentsTab ops={ops} opsState={opsState} navigate={navigate} />}
    {tab === 'costs' && <CostsTab data={data} ops={ops} opsState={opsState} />}
    {tab === 'journeys' && <JourneysTab ops={ops} opsState={opsState} navigate={navigate} vehicleId={id} />}
    {tab === 'telemetry' && <TelemetryTab vehicle={v} ops={ops} />}

    <AllocateTruckDialog open={assignOpen} onClose={() => setAssignOpen(false)} vehicle={v} trailer={ops?.trailer || null} driver={ops?.driver || null} onDone={reloadOps} />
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

  return (
    <Card sx={{ ...softCard, mb: 2.5 }}>
      <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
          <SectionTitle icon={RvHookupIcon} title="Current hookup & crew" />
          {driver?.id && (
            <Button size="small" variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/drivers/${driver.id}`)} sx={btnSx}>
              View driver profile
            </Button>
          )}
        </Stack>

        <Grid container spacing={1.5}>
          {/* Trailer */}
          <Grid item xs={12} md={4}>
            <Box sx={{ p: 1.75, borderRadius: '14px', height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><RvHookupIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Hooked trailer</Typography>
              </Stack>
              {trailer ? (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="h6" fontWeight={850}>{trailer.registrationNumber}</Typography>
                  {trailer.status && <Chip size="small" label={pretty(trailer.status)} sx={{ borderRadius: '8px' }} />}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">{opsState === 'loading' ? 'Loading…' : opsState === 'failed' ? 'Could not load — refresh to try again' : 'No trailer hooked'}</Typography>
              )}
            </Box>
          </Grid>

          {/* Driver */}
          <Grid item xs={12} md={4}>
            <Box sx={{ p: 1.75, borderRadius: '14px', height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><PersonIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Assigned driver</Typography>
              </Stack>
              {driverName ? (
                <Box>
                  <Typography variant="h6" fontWeight={850} sx={{ lineHeight: 1.15 }}>{driverName}</Typography>
                  {driverPhone && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.25, color: 'text.secondary' }}><PhoneIcon sx={{ fontSize: 15 }} /><Typography variant="body2">{driverPhone}</Typography></Stack>}
                  {driver?.licenceNumber && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>Licence {driver.licenceNumber}</Typography>}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">{opsState === 'loading' ? 'Loading…' : opsState === 'failed' ? 'Could not load — refresh to try again' : 'No driver assigned'}</Typography>
              )}
            </Box>
          </Grid>

          {/* Active trip */}
          <Grid item xs={12} md={4}>
            <Box sx={{ p: 1.75, borderRadius: '14px', height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><RouteIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Active trip</Typography>
              </Stack>
              {trip ? (
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="h6" fontWeight={850}>{trip.number}</Typography>
                    {trip.status && <Chip size="small" label={pretty(trip.status)} sx={{ borderRadius: '8px' }} />}
                  </Stack>
                  <Button size="small" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ ...btnSx, mt: 0.5, px: 0 }}>Open trip</Button>
                </Box>
              ) : (
                <Box>
                  <Typography variant="body2" color="text.secondary">{opsState === 'loading' ? 'Loading…' : opsState === 'failed' ? 'Could not load — refresh to try again' : 'No active trip'}</Typography>
                  {/* Put this truck (with trailer and driver) on an open trip. */}
                  {canAllocate && vehicle?.id && (readyForTrip ? (
                    <Button size="small" variant="contained" disableElevation startIcon={<RouteIcon />} onClick={() => setAllocateOpen(true)} sx={{ ...btnSx, mt: 1 }}>
                      Allocate to a trip
                    </Button>
                  ) : (
                    <Typography variant="body2" color="warning.main" fontWeight={700} sx={{ mt: 1 }}>
                      Fix the items above before allocating a trip.
                    </Typography>
                  ))}
                </Box>
              )}
            </Box>
          </Grid>
        </Grid>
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

function DocumentsTab({ ops, opsState, navigate }) {
  if (opsState !== 'ready') return <Waiting opsState={opsState} />;
  return (
    <Stack spacing={2.5}>
      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={ops?.trailer ? 6 : 12}><DocumentList title="Truck documents" row={ops?.compliance?.vehicle} /></Grid>
        {ops?.trailer && <Grid item xs={12} lg={6}><DocumentList title={`Trailer documents · ${ops.trailer.registrationNumber}`} row={ops?.compliance?.trailer} /></Grid>}
      </Grid>
      <Box><Button variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => navigate('/compliance')} sx={btnSx}>Open compliance</Button></Box>
    </Stack>
  );
}

function CostsTab({ data, ops, opsState }) {
  const s = data.summary;
  const year = new Date().getFullYear();
  const jobs = data.jobs || [];
  const thisYear = jobs.filter((j) => new Date(j.completedAt || j.createdAt).getFullYear() === year).reduce((sum, j) => sum + Number(j.totalCost || 0), 0);
  const fuel = ops?.history?.fuel;
  const costly = [...jobs].filter((j) => Number(j.totalCost || 0) > 0).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 15);
  return (
    <Stack spacing={2.5}>
      <Grid container spacing={2.25}>
        <Grid item xs={6} md={3}><StatCard label="Maintenance this year" value={money(thisYear, s.currency)} hint={`${year}`} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Maintenance, all time" value={money(s.totalCost, s.currency)} hint={`${s.totalJobs} workshop jobs`} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Fuel recorded" value={opsState === 'ready' ? money(fuel?.cost || 0, s.currency) : '…'} hint={opsState === 'ready' ? `${Math.round(fuel?.litres || 0).toLocaleString()} L over the last ${fuel?.rows?.length || 0} fill-ups` : 'Loading…'} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Downtime" value={`${s.downtimeHours} hrs`} hint="in the workshop" /></Grid>
      </Grid>
      <Card sx={softCard}>
        <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
          <SectionTitle icon={PaymentsIcon} title="Workshop jobs with a cost" />
          <Stack sx={{ mt: 1.5 }}>
            {costly.map((job) => (
              <Stack key={job.id} direction="row" spacing={1.5} alignItems="center" justifyContent="space-between"
                sx={{ py: 1.1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.55), '&:last-of-type': { borderBottom: 0 } }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight={750} noWrap>{job.jobNumber} · {job.description || 'Workshop job'}</Typography>
                  <Typography variant="caption" color="text.secondary">{fmtDate(job.createdAt)} · {pretty(job.status)}</Typography>
                </Box>
                <Typography fontWeight={800} sx={{ flexShrink: 0 }}>{money(job.totalCost, job.currency || s.currency)}</Typography>
              </Stack>
            ))}
            {!costly.length && <Typography variant="body2" color="text.secondary">No workshop job on this truck has a cost recorded yet.</Typography>}
          </Stack>
        </CardContent>
      </Card>
    </Stack>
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
