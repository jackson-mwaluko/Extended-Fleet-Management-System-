/*
 * Truck 360: a soft header (photo, registration, readiness ring, status, fleet
 * record), pill tabs, and the truck's driver, TC, trailer, trip, readiness,
 * compliance, workshop, fuel, ICT technology and timeline — plus the truck's
 * operational conversation.
 */
import TruckBookingBanner from '../../components/fleet/TruckBookingBanner.jsx';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Avatar, Box, Button, Card, CardContent, Chip, Grid, Skeleton, Stack, Typography, DialogContent, FormControl, InputLabel, Select, MenuItem, TextField, IconButton, Tooltip } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import AddLinkIcon from '@mui/icons-material/AddLinkOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import ErrorIcon from '@mui/icons-material/ErrorRounded';
import VerifiedIcon from '@mui/icons-material/VerifiedUserOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVertRounded';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PostAddIcon from '@mui/icons-material/PostAddOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import { ListItemIcon, Menu } from '@mui/material';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import AssetCardPanel from '../../components/fleet/AssetCardPanel.jsx';
import AssetComplianceDocs from '../../components/compliance/AssetComplianceDocs.jsx';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useToast } from '../../context/ToastContext.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx } from './_ui.jsx';
import { useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { alpha } from '@mui/material/styles';
import { useConfirm } from '../../context/ConfirmContext.jsx';

const READY_COLOUR = { READY: '#16a34a', WARNING: '#d97706' };
const readyColour = (s) => READY_COLOUR[s] || '#dc2626';
const money = (v) => `TZS ${Number(v || 0).toLocaleString()}`;
const dt = (v, lang = 'en') => (v ? new Date(v).toLocaleString(lang === 'sw' ? 'sw-TZ' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const name = (x) => (x ? [x.firstName, x.middleName, x.lastName].filter(Boolean).join(' ') : null);
const STATUS_TONE = { COMPLIANT: '#16a34a', VALID: '#16a34a', EXPIRING: '#d97706', EXPIRED: '#dc2626', MISSING: '#dc2626' };

const card = { borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), bgcolor: 'background.paper', boxShadow: '0 14px 34px -30px rgba(76,29,149,.45)' };
const pad = { p: 2, '&:last-child': { pb: 2 } };

function CardHead({ icon: Icon, title, hint, action, colour }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.25 }}>
      <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color: colour || 'primary.main', bgcolor: (t) => alpha(colour || t.palette.primary.main, 0.1), flexShrink: 0 }}><Icon sx={{ fontSize: 18 }} /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{hint}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

function Row({ title, subtitle, right, stripe }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: 1.25, py: 0.9, borderRadius: '10px', '&:hover': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) } }}>
      {stripe && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: stripe, flexShrink: 0 }} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{subtitle}</Typography>}
      </Box>
      {right}
    </Stack>
  );
}
/** The button next to a readiness issue: what fixes it, and where. Exported for the tests. */
export function issueAction(x, vehicleId) {
  const code = String(x?.code || '');
  // Short codes (LATRA, C28, COMESA) stay in capitals; words like INSURANCE read as Insurance.
  const pretty = (t) => String(t || '').split('_').map((w) => (w.length <= 6 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
  if (['NO_DRIVER', 'DRIVER', 'DRIVER_STATUS'].includes(code)) return { label: 'Assign driver', icon: 'driver', to: `/fleet/vehicles/${vehicleId}?tab=assignments` };
  if (['NO_TRAILER', 'TRAILER', 'TRAILER_STATUS'].includes(code)) return { label: 'Hook trailer', icon: 'trailer', to: `/fleet/vehicles/${vehicleId}?tab=assignments` };
  if (code.startsWith('DOC_')) return { label: `Add ${pretty(x.metadata?.typeCode || x.metadata?.kind || code.slice(4))}`, icon: 'doc', to: x.link || '/compliance' };
  if (x?.link) return { label: 'Open', icon: 'open', to: x.link };
  return null;
}

const OWNER_TONE = { Fleet: '#6d28d9', Compliance: '#c2410c', Workshop: '#0891b2', SHEQ: '#b91c1c' };
const ACTION_ICON = { driver: PersonAddIcon, trailer: RvHookupIcon, doc: VerifiedIcon, open: OpenInNewIcon };
function IssueRow({ x, last, vehicleId, onGo }) {
  const act = issueAction(x, vehicleId);
  const ownerTone = OWNER_TONE[x.owner] || '#64748b';
  const ActIcon = act ? ACTION_ICON[act.icon] : null;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 1.75 }} alignItems={{ sm: 'center' }} sx={{ px: 2, py: 1.25, borderBottom: last ? 0 : '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 10, height: 10, borderRadius: '50%', flexShrink: 0, bgcolor: x.blocksTrip ? '#dc2626' : '#d97706' }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{x.title}</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{x.reason}</Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="flex-end" sx={{ flexShrink: 0 }}>
        <Box component="span" sx={{ px: 1.25, py: 0.35, borderRadius: '8px', fontSize: 12.5, fontWeight: 850, color: ownerTone, bgcolor: alpha(ownerTone, 0.1) }}>{x.owner || x.source}</Box>
        {act && <Button size="small" variant="outlined" startIcon={ActIcon ? <ActIcon /> : null} onClick={() => onGo(act.to)} sx={{ minWidth: 150, borderRadius: '11px', textTransform: 'none', fontWeight: 850, borderColor: (t) => alpha(t.palette.primary.main, 0.3) }}>{act.label}</Button>}
      </Stack>
    </Stack>
  );
}

const Empty = ({ children }) => <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 3 }}>{children}</Typography>;
const toneChip = (label, tone) => <Chip size="small" label={label} sx={{ fontWeight: 800, color: tone, bgcolor: alpha(tone, 0.1), flexShrink: 0 }} />;

export default function Vehicle360() {
  const { id } = useParams(); const navigate = useNavigate(); const auth = useAuth(); const user = auth?.user; const { can } = useFleetPermissions(user); const { toast } = useToast(); const confirm = useConfirm(); const { lang, tStatus } = useI18n(); const L = (text) => fleetDriverText(lang, text); const C = (code) => fleetDriverCode(lang, code, String(code || '').replace(/_/g, ' '));
  const { data, loading, error, refresh } = useApiData(`/fleet/vehicles/${id}/360`);
  const [tab, setTab] = useState(0);
  const [moreAnchor, setMoreAnchor] = useState(null);
  const [techDialog, setTechDialog] = useState(false); const [catalog, setCatalog] = useState([]); const [techForm, setTechForm] = useState({ assetId: '', role: 'GPS_TRACKER', status: 'ONLINE', lastTelemetryAt: '' }); const [techBusy, setTechBusy] = useState(false);
  const showSkeleton = useDelayedLoading(loading && !data, 280);
  const canManageTechnology = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(user?.role) || can('fleet.technology.manage');
  const openTech = async () => {
    setTechBusy(true);
    try { const { data: r } = await api.get(`/fleet/vehicles/${id}/technology-catalog`, { _silent: true }); setCatalog(r.data || []); setTechDialog(true); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not load ICT asset catalogue')); } finally { setTechBusy(false); }
  };
  const linkTech = async () => {
    if (!techForm.assetId) return; setTechBusy(true);
    try { await api.post(`/fleet/vehicles/${id}/technology/${techForm.assetId}/link`, { fleetTechnologyRole: techForm.role, technologyStatus: techForm.status, lastTelemetryAt: techForm.lastTelemetryAt || null }, { _silent: true }); toast.success(L('ICT asset linked to truck')); setTechDialog(false); setTechForm({ assetId: '', role: 'GPS_TRACKER', status: 'ONLINE', lastTelemetryAt: '' }); await refresh(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not link ICT asset')); } finally { setTechBusy(false); }
  };
  const updateTech = async (assetId, patch) => { try { await api.patch(`/fleet/vehicles/${id}/technology/${assetId}`, patch, { _silent: true }); await refresh(); } catch (e) { toast.error(e.response?.data?.message || L('Could not update device')); } };
  const unlinkTech = async (assetId) => { if (!(await confirm({ title: L('Unlink this ICT asset from the truck?'), message: L('The asset stays in ICT; it is just no longer linked to this truck.'), confirmLabel: L('Unlink'), tone: 'danger' }))) return; try { await api.delete(`/fleet/vehicles/${id}/technology/${assetId}/link`, { _silent: true }); toast.success(L('ICT asset unlinked')); await refresh(); } catch (e) { toast.error(e.response?.data?.message || L('Could not unlink device')); } };
  const sections = [['Overview', GridViewIcon], ['Readiness', FactCheckIcon], ['Trip & Driver', RouteIcon], ['Compliance', HealthAndSafetyIcon], ['Workshop & Fuel', BuildIcon], ['ICT Technology', DevicesIcon], ['Timeline', TimelineIcon]];
  const truckComplianceItems = useMemo(() => data?.compliance?.vehicle?.items || [], [data]);
  const trailerComplianceItems = useMemo(() => data?.compliance?.trailer?.items || [], [data]);

  if (loading && !data && !error) {
    return showSkeleton ? (
      <Box sx={pageSx}>
        <Skeleton variant="rounded" height={130} sx={{ borderRadius: '20px', mb: 2 }} />
        <Grid container spacing={1.5}>{Array.from({ length: 8 }).map((_, i) => <Grid item xs={12} sm={6} md={3} key={i}><Skeleton variant="rounded" height={84} sx={{ borderRadius: '20px' }} animation="wave" /></Grid>)}</Grid>
      </Box>
    ) : null;
  }
  if (error && !data) {
    return (
      <Box sx={{ ...pageSx, display: 'grid', placeItems: 'center', py: 8 }}>
        <Card sx={{ ...card, maxWidth: 480, textAlign: 'center' }}><CardContent sx={{ p: 4 }}>
          <Box sx={{ width: 64, height: 64, mx: 'auto', mb: 2, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><LocalShippingIcon sx={{ fontSize: 34 }} /></Box>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Unable to load this page.</Typography>
          <Typography sx={{ color: 'text.secondary', mt: 0.5, mb: 2.5 }}>{error}</Typography>
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button variant="contained" disableElevation onClick={() => refresh()} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Try again</Button>
            <Button variant="outlined" onClick={() => navigate(-1)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Go back</Button>
          </Stack>
        </CardContent></Card>
      </Box>
    );
  }

  const r = data.readiness || {}; const v = data.vehicle || {}; const driver = data.driver; const trip = data.activeTrip;
  const rc = readyColour(r.status);
  const issues = [...(r.blockers || []), ...(r.warnings || [])].filter((x) => !/ICT/i.test(`${x.owner || ''} ${x.source || ''}`));
  const fleetStatus = C(v.status);

  return <Box sx={pageSx}>
    <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.02em', mb: 1.5 }}>{L('Truck details')}</Typography>

    {/* Header */}
    <Card sx={{ ...card, mb: 1.75, overflow: 'hidden' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'stretch' }}>
        <Box sx={{ width: { xs: '100%', md: 250 }, minHeight: 110, flexShrink: 0, display: 'grid', placeItems: 'center', p: 1, position: 'relative',
          background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.16)} 0%, ${alpha(t.palette.primary.main, 0.05)} 100%)` }}>
          <IconButton size="small" aria-label="Back" onClick={() => navigate(-1)} sx={{ position: 'absolute', left: 8, top: 8, bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.paper' } }}><ArrowBackIcon fontSize="small" /></IconButton>
          <Box component="img" src={v.primaryPhotoUrl || TRACTOR_PICTURE} alt={v.registrationNumber} sx={{ maxWidth: '88%', maxHeight: 104, objectFit: 'contain', filter: 'drop-shadow(0 12px 14px rgba(15,23,42,.25))' }} />
        </Box>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} sx={{ flex: 1, minWidth: 0, px: { xs: 2, md: 2.75 }, py: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography sx={{ fontSize: { xs: 26, md: 30 }, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{v.registrationNumber}</Typography>
              <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 99, bgcolor: alpha(rc, 0.12), color: rc }}>
                {r.status === 'READY' ? <CheckCircleIcon sx={{ fontSize: 17 }} /> : <ErrorIcon sx={{ fontSize: 17 }} />}
                <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{C(r.status || 'UNKNOWN')}</Typography>
              </Stack>
              <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 99, bgcolor: alpha('#16a34a', 0.1), color: '#15803d' }}>
                <VerifiedIcon sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: 13, fontWeight: 850 }}>{L('Fleet')}: {fleetStatus}</Typography>
              </Stack>
            </Stack>
            <Stack direction="row" spacing={1.25} alignItems="center" divider={<Box sx={{ width: '1px', height: 14, bgcolor: 'divider' }} />} sx={{ mt: 0.75, color: 'text.secondary' }}>
              <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{[v.make, v.model].filter(Boolean).join(' ') || L('No make / model yet')}</Typography>
              <Typography sx={{ fontSize: 14.5, fontWeight: 650 }}>{Number(v.currentOdometer || 0).toLocaleString()} km</Typography>
            </Stack>
          </Box>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ pl: { lg: 2.5 }, borderLeft: { lg: '1px solid' }, borderColor: { lg: 'divider' } }}>
            <Box sx={{ minWidth: 210, flex: { xs: 1, lg: 'none' } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Stack direction="row" spacing={0.5} alignItems="center"><Typography sx={{ fontSize: 14, fontWeight: 900 }}>{L('Readiness')}</Typography><Tooltip title="How ready this truck is to go on a trip, out of 100"><InfoIcon sx={{ fontSize: 15, color: 'text.secondary' }} /></Tooltip></Stack>
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>{issues.length ? `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}` : 'No issues'}</Typography>
              </Stack>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mt: 0.75 }}>
                <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), overflow: 'hidden' }}><Box sx={{ width: `${Math.max(r.score || 0, issues.length ? 6 : 0)}%`, height: '100%', bgcolor: rc, borderRadius: 4 }} /></Box>
                <Typography sx={{ fontSize: 13, fontWeight: 900, color: rc }}>{r.score ?? 0} / 100</Typography>
              </Stack>
            </Box>
            <Button variant="contained" disableElevation endIcon={<OpenInNewIcon sx={{ fontSize: 17 }} />} onClick={() => navigate(`/fleet/vehicles/${id}`)}
              sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 2.25, py: 1, whiteSpace: 'nowrap', background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>{L('Fleet record')}</Button>
            <IconButton aria-label="More" onClick={(e) => setMoreAnchor(e.currentTarget)}><MoreVertIcon /></IconButton>
            <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)} PaperProps={{ sx: { borderRadius: '12px', minWidth: 200 } }}>
              <MenuItem onClick={() => { setMoreAnchor(null); navigate(`/fleet/vehicles/${id}?tab=assignments`); }}><ListItemIcon><PersonAddIcon fontSize="small" /></ListItemIcon>Driver and trailer</MenuItem>
              <MenuItem onClick={() => { setMoreAnchor(null); navigate(`/fleet/trips?new=1&vehicleId=${id}`); }}><ListItemIcon><PostAddIcon fontSize="small" /></ListItemIcon>Create trip</MenuItem>
              <MenuItem onClick={() => { setMoreAnchor(null); setTab(6); }}><ListItemIcon><HistoryIcon fontSize="small" /></ListItemIcon>Timeline</MenuItem>
            </Menu>
          </Stack>
        </Stack>
      </Stack>
    </Card>

    {/* Tabs */}
    <Stack direction="row" spacing={1} sx={{ mb: 1.75, overflowX: 'auto', pb: 0.25 }}>
      {sections.map(([label, Icon], i) => {
        const on = tab === i;
        return (
          <Button key={label} startIcon={<Icon sx={{ fontSize: '19px !important' }} />} onClick={() => setTab(i)} aria-pressed={on}
            sx={{ flexShrink: 0, borderRadius: '13px', textTransform: 'none', fontWeight: 850, fontSize: 14, px: 2, py: 0.9, color: on ? 'primary.contrastText' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper', border: '1px solid', borderColor: on ? 'primary.main' : (t) => alpha(t.palette.primary.main, 0.08), boxShadow: on ? (t) => `0 10px 22px -14px ${t.palette.primary.main}` : '0 6px 16px -14px rgba(15,23,42,.35)', '&:hover': { bgcolor: on ? 'primary.dark' : (t) => alpha(t.palette.primary.main, 0.05) } }}>
            {L(label)}
          </Button>
        );
      })}
    </Stack>

    {tab === 0 && <Stack spacing={1.75}>
      <TruckBookingBanner vehicleId={id} />
      <Grid container spacing={1.5}>
        {[
          [PersonIcon, '#4f46e5', L('Driver'), driver?.displayName, L('Not assigned'), driver?.id ? () => navigate(`/fleet/drivers/${driver.id}`) : null, driver ? null : ['Assign', `/fleet/vehicles/${id}?tab=assignments`]],
          [SupportAgentIcon, '#7c3aed', L('Permanent TC'), name(data.coordinator?.permanent), L('None')],
          [BadgeIcon, '#0891b2', L('Operational TC'), name(data.coordinator?.operational), L('None')],
          [RvHookupIcon, '#16a34a', L('Trailer'), data.trailer?.registrationNumber, L('Not hooked'), data.trailer?.id ? () => navigate(`/fleet/trailers/${data.trailer.id}`) : null, data.trailer ? null : ['Hook', `/fleet/vehicles/${id}?tab=assignments`]],
          [RouteIcon, '#4f46e5', L('Current Trip'), trip?.number, L('No active trip'), trip?.id ? () => navigate(`/fleet/trips/${trip.id}/updates`) : null, trip ? null : ['Create trip', `/fleet/trips?new=1&vehicleId=${id}`]],
          [PlaceIcon, '#db2777', L('Route'), trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : null, '—'],
          [LocalGasStationIcon, '#ea580c', L('Fuel history'), `${Number(data.history?.fuel?.litres || 0).toLocaleString()} L`, '0 L'],
          [PaymentsIcon, '#16a34a', L('Fuel cost'), money(data.history?.fuel?.cost), money(0)],
        ].map(([Icon, colour, label, value, empty, onOpen, act]) => (
          <Grid item xs={12} sm={6} lg={3} key={label}>
            <Stack direction="row" spacing={1.5} alignItems="center" onClick={value && onOpen ? onOpen : undefined}
              sx={{ ...card, height: '100%', px: 1.75, py: 1.4, cursor: value && onOpen ? 'pointer' : 'default', '&:hover': value && onOpen ? { borderColor: 'primary.main' } : {} }}>
              <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12), flexShrink: 0 }}><Icon /></Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{label}</Typography>
                <Typography sx={{ fontSize: 14, fontWeight: value ? 750 : 600, color: value ? 'text.primary' : 'text.secondary' }} noWrap>{value || empty}</Typography>
              </Box>
              {act && <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); navigate(act[1]); }} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 850, px: 1.5, flexShrink: 0, borderColor: (t) => alpha(t.palette.primary.main, 0.3), bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>{act[0]}</Button>}
              {value && onOpen && <ChevronRightIcon sx={{ color: 'text.secondary' }} />}
            </Stack>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={1.5}>
        <Grid item xs={12} md={6}><AssetCardPanel ownerType="VEHICLE" assetId={v.id} registration={v.registrationNumber} /></Grid>
        <Grid item xs={12} md={6}>{data.trailer?.id
          ? <AssetCardPanel ownerType="TRAILER" assetId={data.trailer.id} registration={data.trailer.registrationNumber} />
          : <Card sx={{ ...card, height: '100%' }}><CardContent sx={{ p: 2.25, height: '100%', display: 'grid', placeItems: 'center' }}><Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No trailer hooked, so no trailer card to show.</Typography></CardContent></Card>}</Grid>
      </Grid>

      <AssetComplianceDocs ownerType="VEHICLE" id={v.id} title="Truck compliance documents" />
      {data.trailer?.id && <AssetComplianceDocs ownerType="TRAILER" id={data.trailer.id} title={`Trailer ${data.trailer.registrationNumber || ''} compliance documents`} />}

      {!!issues.length && (
        <Card sx={card}><CardContent sx={{ p: { xs: 2, md: 2.5 }, '&:last-child': { pb: { xs: 2, md: 2.5 } } }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
            <WarningAmberIcon sx={{ color: rc, fontSize: 26 }} />
            <Typography sx={{ fontSize: 16.5, fontWeight: 900, flex: 1 }}>{r.eligible ? L('Truck is operable with warnings.') : L('Trip dispatch is blocked until the issues below are cleared.')}</Typography>
            <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => setTab(1)} sx={{ textTransform: 'none', fontWeight: 850, flexShrink: 0 }}>See all {issues.length}</Button>
          </Stack>
          <Box sx={{ borderRadius: '14px', border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>
            {issues.slice(0, 4).map((x, k) => <IssueRow key={`${x.code}-${k}`} x={x} last={k === Math.min(4, issues.length) - 1} vehicleId={id} onGo={navigate} />)}
          </Box>
        </CardContent></Card>
      )}
    </Stack>}

    {tab === 1 && <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={FactCheckIcon} colour={rc} title={L('Operational Readiness')} hint={`${r.score ?? 0}/100`} />
      {r.eligible
        ? <Alert severity={r.warnings?.length ? 'warning' : 'success'} sx={{ mb: 1.5, borderRadius: '14px' }}>{r.warnings?.length ? L('Truck is operable with warnings.') : L('Truck is ready for operation.')}</Alert>
        : <Alert severity="error" sx={{ mb: 1.5, borderRadius: '14px' }}>{L('Trip dispatch is blocked until the issues below are cleared.')}</Alert>}
      <Stack spacing={0.25}>
        {!!issues.length && <Box sx={{ borderRadius: '14px', border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>{issues.map((x, k) => <IssueRow key={`${x.source}-${x.code}-${k}`} x={x} last={k === issues.length - 1} vehicleId={id} onGo={navigate} />)}</Box>}
        {!issues.length && <Stack direction="row" spacing={1} alignItems="center" justifyContent="center" sx={{ py: 2, color: 'success.main' }}><CheckCircleIcon /><Typography sx={{ fontWeight: 800 }}>{L('Truck is ready for operation.')}</Typography></Stack>}
      </Stack>
    </CardContent></Card>}

    {tab === 2 && <Grid container spacing={1.5}>
      <Grid item xs={12} md={6}><Card sx={{ ...card, height: '100%' }}><CardContent sx={pad}>
        <CardHead icon={PersonIcon} colour="#2563eb" title={L('Driver')} action={driver?.id && <Button size="small" variant="outlined" onClick={() => navigate(`/fleet/drivers/${driver.id}/360`)} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>{L('Driver 360')}</Button>} />
        {driver ? (
          <Stack direction="row" spacing={1.75} alignItems="center">
            <Avatar src={driver.profilePhotoUrl || undefined} sx={{ width: 56, height: 56 }} />
            <Box><Typography sx={{ fontSize: 16, fontWeight: 900 }}>{driver.displayName}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{L('Phone number')}: {driver.operationalPhone || driver.employee?.personalPhone || driver.externalPhone || '—'}</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{L('Licence')}: {driver.licenceNumber || '—'}</Typography></Box>
          </Stack>
        ) : <Empty>{L('No driver assigned')}</Empty>}
      </CardContent></Card></Grid>
      <Grid item xs={12} md={6}><Card sx={{ ...card, height: '100%' }}><CardContent sx={pad}>
        <CardHead icon={RouteIcon} colour="#4f46e5" title={L('Current trip')} action={trip && <Button size="small" variant="outlined" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>{L('Open trip')}</Button>} />
        {trip ? (
          <Stack spacing={0.5}>
            <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{trip.number}</Typography>
            <Typography sx={{ fontSize: 13.5 }}>{trip.origin || '—'} → {trip.destination || '—'}</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{L('Status')}: {tStatus(trip.status)} · {L('Expected arrival')}: {dt(trip.expectedArrival, lang)}</Typography>
          </Stack>
        ) : <Empty>{L('No active trip.')}</Empty>}
      </CardContent></Card></Grid>
    </Grid>}

    {tab === 3 && <Grid container spacing={1.5}>
      {[{ title: L('Truck Compliance'), sub: v.registrationNumber, items: truckComplianceItems, summary: data.compliance?.vehicle },
        { title: L('Trailer Compliance'), sub: data.trailer?.registrationNumber || L('No trailer'), items: trailerComplianceItems, summary: data.compliance?.trailer }].map((section) => {
        const tone = section.summary ? (STATUS_TONE[section.summary.overallStatus] || '#dc2626') : '#64748b';
        return (
          <Grid item xs={12} md={6} key={section.title}><Card sx={{ ...card, height: '100%' }}><CardContent sx={pad}>
            <CardHead icon={HealthAndSafetyIcon} colour={tone} title={section.title} hint={section.sub} action={section.summary && toneChip(`${section.summary.compliancePercent ?? 0}% · ${C(section.summary.overallStatus)}`, tone)} />
            <Stack spacing={0.25}>
              {section.items.length ? section.items.map((x, i) => {
                const t = STATUS_TONE[x.status] || '#16a34a';
                return <Row key={x.kind || i} stripe={t} title={x.label || x.kind}
                  subtitle={`${L('Expiry')}: ${x.document?.expiryDate ? new Date(x.document.expiryDate).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB') : L('Not recorded')}${x.daysLeft != null ? ` · ${x.daysLeft} ${L('day(s)')}` : ''}`}
                  right={toneChip(C(x.status), t)} />;
              }) : <Empty>{L('No compliance register entries available.')}</Empty>}
            </Stack>
          </CardContent></Card></Grid>
        );
      })}
    </Grid>}

    {tab === 4 && <Grid container spacing={1.5}>
      <Grid item xs={12} md={7}><Card sx={{ ...card, height: '100%' }}><CardContent sx={pad}>
        <CardHead icon={BuildIcon} colour="#d97706" title={L('Workshop History')} />
        <Stack spacing={0.25}>
          {(data.history?.maintenance || []).slice(0, 10).map((j) => <Row key={j.id} title={j.jobNumber} subtitle={j.description || j.diagnosis || L('Workshop job')}
            right={<Stack direction="row" spacing={0.5}>{j.costResponsibility && <Chip size="small" variant="outlined" label={C(j.costResponsibility)} />}<Chip size="small" label={C(j.status)} sx={{ fontWeight: 750 }} /></Stack>} />)}
          {!(data.history?.maintenance || []).length && <Empty>No workshop jobs yet.</Empty>}
        </Stack>
      </CardContent></Card></Grid>
      <Grid item xs={12} md={5}><Card sx={{ ...card, height: '100%' }}><CardContent sx={pad}>
        <CardHead icon={LocalGasStationIcon} colour="#16a34a" title={L('Fuel')} hint={L('Recent recorded transactions')} />
        <Stack direction="row" spacing={1.5}>
          <Box sx={{ flex: 1, p: 1.75, borderRadius: '16px', bgcolor: alpha('#d97706', 0.08) }}><Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary' }}>Litres</Typography><Typography sx={{ fontSize: 26, fontWeight: 900 }}>{Number(data.history?.fuel?.litres || 0).toLocaleString()} L</Typography></Box>
          <Box sx={{ flex: 1, p: 1.75, borderRadius: '16px', bgcolor: alpha('#16a34a', 0.08) }}><Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary' }}>Cost</Typography><Typography sx={{ fontSize: 22, fontWeight: 900 }}>{money(data.history?.fuel?.cost)}</Typography></Box>
        </Stack>
      </CardContent></Card></Grid>
    </Grid>}

    {tab === 5 && <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={DevicesIcon} colour="#0891b2" title={L('ICT / Tracking Technology')}
        action={canManageTechnology && <Button size="small" variant="contained" disableElevation startIcon={<AddLinkIcon />} disabled={techBusy} onClick={openTech} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>{L('Link ICT Asset')}</Button>} />
      <Stack spacing={0.25}>
        {(data.technology || []).length ? data.technology.map((a) => (
          <Row key={a.id} title={`${a.assetCode} · ${a.name}`} subtitle={`${a.fleetTechnologyRole || L('Vehicle technology')} · ${L('Last telemetry')} ${dt(a.lastTelemetryAt, lang)}`}
            right={canManageTechnology ? (
              <Stack direction="row" spacing={1} alignItems="center">
                <FormControl size="small" sx={{ minWidth: 125 }}><Select value={a.technologyStatus || 'UNKNOWN'} onChange={(e) => updateTech(a.id, { technologyStatus: e.target.value, lastTelemetryAt: e.target.value === 'ONLINE' ? new Date().toISOString() : a.lastTelemetryAt })} sx={{ borderRadius: '11px' }}><MenuItem value="ONLINE">{L('Online')}</MenuItem><MenuItem value="DEGRADED">{L('Degraded')}</MenuItem><MenuItem value="OFFLINE">{L('Offline')}</MenuItem><MenuItem value="UNKNOWN">{L('Unknown')}</MenuItem></Select></FormControl>
                <Tooltip title={L('Unlink from truck')}><IconButton size="small" color="error" onClick={() => unlinkTech(a.id)}><LinkOffIcon fontSize="small" /></IconButton></Tooltip>
              </Stack>
            ) : toneChip(C(a.technologyStatus || 'UNKNOWN'), a.technologyStatus === 'ONLINE' ? '#16a34a' : a.technologyStatus === 'OFFLINE' ? '#dc2626' : '#d97706')} />
        )) : <Alert severity="info" sx={{ borderRadius: '14px' }}>{L('No tracking device is linked to this truck yet. ICT tracking is still being rolled out and does not hold dispatch.')}</Alert>}
      </Stack>
    </CardContent></Card>}

    {tab === 6 && <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={TimelineIcon} colour="#7c3aed" title={L('Unified Timeline')} />
      <Box sx={{ position: 'relative', pl: 2.5 }}>
        <Box sx={{ position: 'absolute', left: 8, top: 8, bottom: 8, width: 2, borderRadius: 2, bgcolor: 'divider' }} />
        <Stack spacing={1.25}>
          {(data.history?.timeline || []).map((x, i) => (
            <Box key={`${x.module}-${x.type}-${i}`} sx={{ position: 'relative' }}>
              <Box sx={{ position: 'absolute', left: -21, top: 16, width: 12, height: 12, borderRadius: '50%', bgcolor: 'primary.main', border: '3px solid', borderColor: 'background.paper' }} />
              <Row title={x.title} subtitle={`${x.detail || ''}${x.detail ? ' · ' : ''}${dt(x.at, lang)}`}
                right={<Stack direction="row" spacing={0.75} alignItems="center"><Chip size="small" variant="outlined" label={x.module} />{x.link && <Button size="small" onClick={() => navigate(x.link)} sx={{ textTransform: 'none', fontWeight: 800 }}>{L('Open')}</Button>}</Stack>} />
            </Box>
          ))}
          {!(data.history?.timeline || []).length && <Empty>Nothing recorded yet.</Empty>}
        </Stack>
      </Box>
    </CardContent></Card>}

    <Box sx={{ mt: 1.5 }}><OperationalThread entityType="VEHICLE" entityId={v.id} companyId={v.companyId} sourceModule="FLEET" title={L('Truck operational conversation')} /></Box>

    <Dialog open={techDialog} onClose={() => setTechDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Link ICT Technology to')} {v.registrationNumber}</DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>{L('Link a GPS tracker, telematics unit, dash camera, driver tablet or other ICT asset. This does not duplicate the ICT asset record; Truck 360 references the same authoritative asset.')}</Alert>
        <Stack spacing={2}>
          <FormControl size="small" fullWidth><InputLabel>{L('ICT asset')}</InputLabel><Select label={L('ICT asset')} value={techForm.assetId} onChange={(e) => setTechForm((f) => ({ ...f, assetId: e.target.value }))}>{catalog.map((a) => <MenuItem key={a.id} value={a.id}>{a.assetCode} · {a.name}{a.linkedVehicleId ? ` · ${L('already linked here')}` : ''}</MenuItem>)}</Select></FormControl>
          <FormControl size="small" fullWidth><InputLabel>{L('Vehicle technology role')}</InputLabel><Select label={L('Vehicle technology role')} value={techForm.role} onChange={(e) => setTechForm((f) => ({ ...f, role: e.target.value }))}><MenuItem value="GPS_TRACKER">{L('GPS Tracker')}</MenuItem><MenuItem value="TRACKING_UNIT">{L('Tracking / Telematics Unit')}</MenuItem><MenuItem value="DASH_CAMERA">{L('Dash Camera')}</MenuItem><MenuItem value="DRIVER_TABLET">{L('Driver Tablet')}</MenuItem><MenuItem value="SIM_MODEM">{L('SIM / Data Modem')}</MenuItem><MenuItem value="OTHER">{L('Other Vehicle Technology')}</MenuItem></Select></FormControl>
          <FormControl size="small" fullWidth><InputLabel>{L('Technology status')}</InputLabel><Select label={L('Technology status')} value={techForm.status} onChange={(e) => setTechForm((f) => ({ ...f, status: e.target.value }))}><MenuItem value="ONLINE">{L('Online')}</MenuItem><MenuItem value="DEGRADED">{L('Degraded')}</MenuItem><MenuItem value="OFFLINE">{L('Offline')}</MenuItem><MenuItem value="UNKNOWN">{L('Unknown')}</MenuItem></Select></FormControl>
          <TextField size="small" type="datetime-local" label={L('Last telemetry (optional)')} InputLabelProps={{ shrink: true }} value={techForm.lastTelemetryAt} onChange={(e) => setTechForm((f) => ({ ...f, lastTelemetryAt: e.target.value }))} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}><Button onClick={() => setTechDialog(false)} sx={{ textTransform: 'none', fontWeight: 800 }}>{L('Cancel')}</Button><Button variant="contained" disableElevation onClick={linkTech} disabled={!techForm.assetId || techBusy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 850 }}>{L('Link Asset')}</Button></DialogActions>
    </Dialog>
  </Box>;
}
