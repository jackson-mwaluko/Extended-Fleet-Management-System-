import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import PasswordIcon from '@mui/icons-material/PasswordOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty, tripStatusColor } from './_shared.js';
import ComplianceAwareness from '../../components/fleet/ComplianceAwareness.jsx';
import OverstayBadge, { overstayMeta, overstayLine, DELAY_REASONS, delayReasonLabel } from '../../components/fleet/OverstayBadge.jsx';
import ExceptionSnapshot from '../../components/operations/ExceptionSnapshot.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, PageHero } from './_ui.jsx';

const n = (value, decimals = 1) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: decimals });
const money = (value, currency = 'TZS') => `${currency} ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dt = (value, lang = 'en') => value ? new Date(value).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '—';
const requestColor = (status) => ({ PENDING: 'warning', APPROVED: 'info', FULFILLED: 'success', PARTIALLY_FULFILLED: 'warning', REJECTED: 'error', RETURNED: 'default' }[status] || 'default');

const POST_TRIP_ITEMS = [
  ['Brakes','SERVICE_BRAKES','Service brakes'], ['Brakes','PARKING_BRAKE','Parking brake'], ['Steering','STEERING','Steering'],
  ['Tyres','TYRES_FRONT_LEFT','Front-left tyre'], ['Tyres','TYRES_FRONT_RIGHT','Front-right tyre'], ['Tyres','TYRES_REAR','Rear tyres'],
  ['Engine','ENGINE','Engine condition'], ['Engine','OIL_LEAK','Oil leaks'], ['Engine','COOLANT','Coolant system'], ['Suspension','SUSPENSION','Suspension'],
  ['Lights & Electrical','HEADLIGHTS','Headlights'], ['Lights & Electrical','BRAKE_LIGHTS','Brake lights'], ['Lights & Electrical','INDICATORS','Indicators'], ['Lights & Electrical','BATTERY','Battery'], ['Lights & Electrical','DASHBOARD_WARNINGS','Dashboard warning lights'],
  ['Body','MIRRORS','Mirrors'], ['Body','WINDSCREEN','Windscreen'], ['Body','DOORS','Doors'],
  ['Safety Equipment','FIRE_EXTINGUISHER','Fire extinguisher'], ['Safety Equipment','TRIANGLES','Reflective triangles'], ['Safety Equipment','FIRST_AID','First aid kit'],
].map(([section,itemCode,label]) => ({ section, itemCode, label, rating: '', works: '', notes: '' }));

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
function chipSx(color) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };
const softBox = { p: 1.2, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) };

function Info({ label, value }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={750}>{value || '—'}</Typography></Box>;
}

function Metric({ icon, label, value, sub }) {
  return (
    <Card sx={{ ...softCard, height: '100%' }}>
      <CardContent sx={{ p: 1.8, '&:last-child': { pb: 1.8 } }}>
        <Stack direction="row" spacing={1.2} alignItems="center">
          <Avatar variant="rounded" sx={{ width: 42, height: 42, borderRadius: 2.5, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}>{icon}</Avatar>
          <Box minWidth={0}>
            <Typography variant="caption" color="text.secondary" fontWeight={750}>{label}</Typography>
            <Typography variant="h6" fontWeight={900} noWrap letterSpacing="-0.01em">{value}</Typography>
            {sub && <Typography variant="caption" color="text.secondary" noWrap display="block">{sub}</Typography>}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

function readinessMeta(readiness, lang = 'en') {
  const status = readiness?.status || 'UNKNOWN';
  if (status === 'READY') return { color: 'success', label: fleetDriverText(lang, 'Ready') };
  if (status === 'WARNING') return { color: 'warning', label: fleetDriverText(lang, 'Ready · warning') };
  if (status === 'UNKNOWN') return { color: 'default', label: fleetDriverText(lang, 'Readiness pending') };
  return { color: 'error', label: fleetDriverCode(lang, status, pretty(status)) };
}

function nextActionForTrip(trip, L) {
  if (!trip) return { title: L('Next recommended action'), detail: L('No active trip. Keep your truck ready and wait for the next assignment.'), action: null };
  const status = String(trip.status || '').toUpperCase();
  if (['OFFERED_TO_DRIVER', 'ASSIGNED', 'ACCEPTED', 'PRE_TRIP_INSPECTION'].includes(status)) return { title: L('Next recommended action'), detail: L('Complete the pre-trip check before loading.'), action: 'updates' };
  if (['READY_FOR_LOADING', 'LOADING'].includes(status)) return { title: L('Next recommended action'), detail: L('Confirm loading progress and truck condition.'), action: 'updates' };
  if (status === 'LOADED') return { title: L('Next recommended action'), detail: L('Start the journey and keep location/mileage updates current.'), action: 'updates' };
  if (['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'RETURN_JOURNEY'].includes(status)) return { title: L('Next recommended action'), detail: L('Continue the journey and submit a daily update at key stops.'), action: 'updates' };
  if (status === 'AT_BORDER') return { title: L('Next recommended action'), detail: L('Record border progress and any delay immediately.'), action: 'updates' };
  if (['ARRIVED', 'OFFLOADING'].includes(status)) return { title: L('Next recommended action'), detail: L('Confirm arrival/offloading and prepare POD.'), action: 'updates' };
  if (status === 'DELIVERED') return { title: L('Next recommended action'), detail: L('Upload POD and complete the delivery update.'), action: 'updates' };
  return { title: L('Next recommended action'), detail: L('Follow the current trip status and submit the next journey update.'), action: 'updates' };
}

export default function DriverWorkspace() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { lang, tStatus } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const [rich, setRich] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState({});
  const [odometerOpen, setOdometerOpen] = useState(false);
  const [odometer, setOdometer] = useState({ value: '', note: '' });
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestForm, setRequestForm] = useState({ itemId: '', quantityRequested: 1, reason: '' });
  const [roadsideOpen, setRoadsideOpen] = useState(false);
  const [roadsideForm, setRoadsideForm] = useState({ assistanceType: 'BREAKDOWN', severity: 'MODERATE', description: '', locationText: '', driverCanContinue: null, gpsLat: null, gpsLng: null });
  const [saving, setSaving] = useState(false);
  const [delayOpen, setDelayOpen] = useState(false);
  const [delayForm, setDelayForm] = useState({ reason: 'BORDER_DELAY', explanation: '' });
  const [pendingInspection, setPendingInspection] = useState(null);
  const [inspectionItems, setInspectionItems] = useState(POST_TRIP_ITEMS);
  const [inspectionNotes, setInspectionNotes] = useState('');
  const [startJourneyOpen, setStartJourneyOpen] = useState(false);
  const [journeyTonnes, setJourneyTonnes] = useState('');
  const [offloadingOpen, setOffloadingOpen] = useState(false);
  const [offloadedTonnes, setOffloadedTonnes] = useState('');

  const submitDelay = async () => {
    if (!trip) return;
    setSaving(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/overstay-explanation`, delayForm, { _silent: true });
      toast.success(L('Delay explanation submitted'));
      setDelayOpen(false); setDelayForm({ reason: 'BORDER_DELAY', explanation: '' }); load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit explanation')); }
    finally { setSaving(false); }
  };

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [myTruck, legacy, stock, inspection] = await Promise.all([
        api.get('/fleet/me/my-truck'),
        api.get('/fleet/me/driver-workspace').catch(() => ({ data: { data: {} } })),
        api.get('/fleet/workshop/catalog', { params: { available: 1 } }).catch(() => ({ data: { data: [] } })),
        api.get('/fleet/me/post-trip-inspection', { _silent: true }).catch(() => ({ data: { data: null } })),
      ]);
      setRich(myTruck.data.data); setWorkspace(legacy.data?.data || {}); setCatalog(stock.data?.data || []); setPendingInspection(inspection.data?.data || null);
    } catch (e) { setError(e.response?.data?.message || L('Could not load My Truck')); }
    finally { setLoading(false); }
  }, [lang]);
  useEffect(() => { load(); }, [load]);

  const selectedItem = useMemo(() => catalog.find((x) => x.id === requestForm.itemId), [catalog, requestForm.itemId]);
  const employee = workspace?.employee || null;
  const driver = rich?.driver || workspace?.driver || null;
  const vehicle = rich?.vehicle || workspace?.vehicle || null;
  const trip = rich?.activeTrip || workspace?.trip || null;
  const coordinator = workspace?.coordinator || null;
  const activeRestriction = workspace?.activeRestriction || null;
  const driverBlocked = !!activeRestriction || ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'].includes(driver?.opStatus);
  const workshopRequests = workspace?.workshopRequests || [];
  const issuedWorkshopItems = workspace?.issuedWorkshopItems || [];
  const activeRequests = workshopRequests.filter((x) => !['REJECTED', 'RETURNED', 'CANCELLED'].includes(x.status));
  const fuel = trip?.fuel || workspace?.fuel || {};
  const nextAction = nextActionForTrip(trip, L);

  const editProfile = () => {
    setProfile({
      operationalName: driver?.displayName || driver?.operationalName || '', operationalPhone: driver?.phone || driver?.operationalPhone || '',
      licenceNumber: driver?.licenceNumber || '', licenceClass: driver?.licenceClass || '', licenceExpiry: driver?.licenceExpiry ? String(driver.licenceExpiry).slice(0, 10) : '',
      passportNumber: driver?.passportNumber || '', passportExpiry: driver?.passportExpiry ? String(driver.passportExpiry).slice(0, 10) : '',
      profilePhotoUrl: driver?.profilePhotoUrl || '', profilePhotoKey: driver?.profilePhotoKey || '',
    }); setProfileOpen(true);
  };
  const saveProfile = async () => {
    setSaving(true);
    try { await api.patch('/fleet/me/driver-operational-profile', profile, { _silent: true }); toast.success(L('Your Fleet profile was updated')); setProfileOpen(false); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not update your Fleet profile')); } finally { setSaving(false); }
  };
  const uploadDriverPhoto = async (file) => {
    if (!file) return;
    try { const fd = new FormData(); fd.append('file', file); const r = await api.post('/fleet/uploads/driver-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true }); setProfile((f) => ({ ...f, profilePhotoUrl: r.data.data.url, profilePhotoKey: r.data.data.key })); toast.success(L('Profile photo uploaded — save changes to apply it')); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not upload profile photo')); }
  };
  const uploadTruckPhoto = async (file) => {
    if (!file || !vehicle) return;
    try { const fd = new FormData(); fd.append('file', file); const r = await api.post('/fleet/uploads/vehicle-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true }); await api.patch('/fleet/me/truck-profile', { primaryPhotoUrl: r.data.data.url, primaryPhotoKey: r.data.data.key }, { _silent: true }); toast.success(L('Truck image updated')); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not update truck image')); }
  };
  const saveOdometer = async () => {
    if (!vehicle) return; setSaving(true);
    try { await api.post(`/fleet/vehicles/${vehicle.id}/odometer`, { odometer: Number(odometer.value), note: odometer.note, tripId: trip?.id || undefined }, { _silent: true }); toast.success(L('Dashboard mileage updated')); setOdometerOpen(false); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not update dashboard mileage')); } finally { setSaving(false); }
  };
  const submitStockRequest = async () => {
    if (!requestForm.itemId) return toast.error(L('Select an item from Workshop stock'));
    if (String(requestForm.reason || '').trim().length < 5) return toast.error(L('Explain why the item is needed'));
    setSaving(true);
    try { await api.post('/fleet/workshop/stock-requests', { ...requestForm, quantityRequested: Number(requestForm.quantityRequested || 1), tripId: trip?.id || undefined }, { _silent: true }); toast.success(L('Request sent to Workshop')); setRequestOpen(false); setRequestForm({ itemId: '', quantityRequested: 1, reason: '' }); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not send Workshop request')); } finally { setSaving(false); }
  };
  const printPdf = async (path, filename) => {
    try { const r = await api.get(path, { responseType: 'blob' }); const url = URL.createObjectURL(r.data); const w = window.open(url, '_blank'); if (!w) { const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); } setTimeout(() => URL.revokeObjectURL(url), 60000); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not generate report')); }
  };
  const quickJourneyUpdate = async (status) => {
    if (!trip?.id) return toast.error(L('No active trip'));
    if (status === 'STARTED_JOURNEY') {
      setJourneyTonnes(trip.loadedTonnes ? String(trip.loadedTonnes) : '');
      setStartJourneyOpen(true);
      return;
    }
    if (status === 'OFFLOADING') {
      setOffloadedTonnes(trip.offloadedTonnes ? String(trip.offloadedTonnes) : '');
      setOffloadingOpen(true);
      return;
    }
    try { await api.post(`/fleet/trips/${trip.id}/updates`, { status, source: 'DRIVER_QUICK_ACTION' }, { _silent: true }); toast.success(`${C(status)} ${L('recorded')}`); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not save journey update')); }
  };
  const submitStartJourney = async () => {
    if (!trip?.id) return;
    const tonnes = Number(journeyTonnes);
    if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Enter the loaded tonnes before starting the journey'));
    if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    setSaving(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/updates`, { status: 'STARTED_JOURNEY', loadedTonnes: tonnes, loadState: 'LOADED', source: 'DRIVER_QUICK_ACTION' }, { _silent: true });
      toast.success(`${L('Journey started')} · ${tonnes} ${L('tonnes loaded')}`);
      setStartJourneyOpen(false); setJourneyTonnes(''); await load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not start journey')); }
    finally { setSaving(false); }
  };
  const submitOffloadingTonnes = async () => {
    if (!trip?.id) return;
    const tonnes = Number(offloadedTonnes);
    if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Enter the actual offloaded tonnes'));
    if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    setSaving(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/updates`, { status: 'OFFLOADING', offloadedTonnes: tonnes, loadState: 'EMPTY', source: 'DRIVER_QUICK_ACTION' }, { _silent: true });
      const diff = trip.loadedTonnes != null ? Number(trip.loadedTonnes) - tonnes : null;
      toast.success(diff == null ? `${tonnes} ${L('tonnes offloaded')}` : `${tonnes} ${L('tonnes offloaded')} · ${L('difference')} ${diff.toFixed(2)} t`);
      setOffloadingOpen(false); setOffloadedTonnes(''); await load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not record offloading')); }
    finally { setSaving(false); }
  };
  const openRoadsideAssistance = () => {
    const base = { assistanceType: 'BREAKDOWN', severity: 'MODERATE', description: '', locationText: '', driverCanContinue: null, gpsLat: null, gpsLng: null };
    if (!navigator.geolocation) { setRoadsideForm(base); setRoadsideOpen(true); return; }
    navigator.geolocation.getCurrentPosition((p) => { setRoadsideForm({ ...base, gpsLat: p.coords.latitude, gpsLng: p.coords.longitude }); setRoadsideOpen(true); }, () => { setRoadsideForm(base); setRoadsideOpen(true); }, { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 });
  };
  const submitRoadsideAssistance = async () => {
    if (String(roadsideForm.description || '').trim().length < 5) return toast.error(L('Briefly describe what assistance you need'));
    setSaving(true);
    try { await api.post('/fleet/roadpatrol/assistance', roadsideForm, { _silent: true }); toast.success(L('Road Patrol assistance requested. Your truck, trip and driver details were linked automatically.')); setRoadsideOpen(false); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not request Road Patrol assistance')); } finally { setSaving(false); }
  };

  const updateInspectionItem = (idx, patch) => setInspectionItems((rows) => rows.map((row, i) => i === idx ? { ...row, ...patch } : row));
  const submitPostTripInspection = async () => {
    if (!pendingInspection?.id) return;
    const incomplete = inspectionItems.find((x) => !Number.isInteger(Number(x.rating)) || Number(x.rating) < 1 || Number(x.rating) > 5 || typeof x.works !== 'boolean');
    if (incomplete) return toast.error(L('Please rate every checklist item and confirm whether it works.'));
    setSaving(true);
    try {
      const { data: r } = await api.post('/fleet/me/post-trip-inspection', { inspectionId: pendingInspection.id, notes: inspectionNotes, items: inspectionItems }, { _silent: true });
      if (r.data?.workshopJob) toast.warning(`Maintenance required. Workshop job ${r.data.workshopJob.jobNumber} was created automatically.`);
      else toast.success(L('Truck condition check submitted. Truck is cleared from post-trip inspection.'));
      setPendingInspection(null); setInspectionItems(POST_TRIP_ITEMS); setInspectionNotes(''); await load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit truck condition check')); }
    finally { setSaving(false); }
  };

  if (loading) return <Box sx={pageSx}><PageHero title={L('My Truck')} subtitle={L('Loading your truck and trip history…')} /></Box>;
  if (error) return <Box sx={pageSx}><PageHero title={L('My Truck')} /><Alert severity="warning" sx={{ borderRadius: 3 }} action={<Button onClick={load} sx={btnSx}>{L('Retry')}</Button>}>{error}. {L('Ask HR/Fleet to confirm your employee and driver assignment if this continues.')}</Alert></Box>;
  if (!vehicle) return <Box sx={pageSx}><PageHero title={L('My Truck')} subtitle={L('Your driver self-service workspace')} /><Alert severity="info" sx={{ borderRadius: 3 }}>{L('No truck is currently assigned to your driver profile. When Fleet assigns or changes your truck, the new truck will appear here automatically at your next login.')}</Alert></Box>;

  const quickActions = [['LOADING', L('Loading')], ['LOADED', L('Loaded')], ['STARTED_JOURNEY', L('Start Journey')], ['BORDER_ARRIVAL', L('At Border')], ['BORDER_EXIT', L('Exit Border')], ['ARRIVED_OFFLOADING_SITE', L('At Offloading')], ['OFFLOADING', L('Offloading')]];

  return <Box sx={pageSx}>
    <ExceptionSnapshot compact />
    <PageHero title={`${L('My Truck')} — ${vehicle.registrationNumber}`} subtitle={L('Update your journey, dashboard mileage and Fleet contact details; view your assigned truck history, fuel performance and maintenance.')} />
    <ComplianceAwareness title={L('My Truck & Trailer Compliance')} />
    {rich?.readiness && <Alert severity={rich.readiness.eligible ? (rich.readiness.status === 'READY' ? 'success' : 'warning') : 'error'} sx={{ mb: 2, borderRadius: 3 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)} sx={btnSx}>{L('Truck 360')}</Button>}><strong>{L('Operational readiness')}: {readinessMeta(rich.readiness, lang).label} ({rich.readiness.score}/100).</strong> {rich.readiness.blockers?.[0]?.reason || rich.readiness.warnings?.[0]?.reason || L('Truck, driver, trailer and connected controls are clear.')}</Alert>}
    {activeRestriction && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}><strong>{C(activeRestriction.newStatus)}:</strong> {activeRestriction.reason}{activeRestriction.progressNote ? ` — ${activeRestriction.progressNote}` : ''}</Alert>}

    {/* V33/V34 — trip overstay status + delay-explanation workflow for the driver */}
    {trip?.overstay?.configured && trip.overstay.status !== 'ON_TRACK' && trip.overstay.status !== 'NOT_STARTED' && (
      <Alert
        severity={trip.overstay.status === 'OVERSTAY' || trip.overstay.status === 'CRITICAL_OVERSTAY' ? 'error' : 'warning'}
        icon={(() => { const I = overstayMeta(trip.overstay.status).icon; return <I />; })()}
        action={trip.overstay.needsExplanation
          ? <Button color="inherit" size="small" variant="outlined" onClick={() => setDelayOpen(true)}>{L('Explain delay')}</Button>
          : null}
        sx={{ mb: 2, borderRadius: 3, fontWeight: 700, alignItems: 'center' }}
      >
        {overstayMeta(trip.overstay.status).label}: {overstayLine(trip.overstay)}
        {trip.overstay.reviewStatus === 'PENDING_REVIEW' && ` — ${L('Explanation submitted, awaiting TC review')}.`}
        {trip.overstay.reviewStatus === 'ACCEPTED' && ` — ${L('Explanation accepted by TC')}.`}
        {trip.overstay.reviewStatus === 'RETURNED' && ` — ${L('TC asked for more detail')}: ${trip.overstay.reviewNote || ''}`}
      </Alert>
    )}

    {/* Next action */}
    <Card sx={{ ...softCard, mb: 2, borderColor: (t) => alpha(t.palette.primary.main, 0.4), bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}><CardContent sx={{ py: 1.4, '&:last-child': { pb: 1.4 } }}><Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1}><Box><Typography variant="overline" color="primary.main" fontWeight={900}>{nextAction.title}</Typography><Typography variant="body2" fontWeight={750}>{nextAction.detail}</Typography></Box><Stack direction="row" spacing={1} alignItems="center">{trip?.overstay?.configured && <OverstayBadge overstay={trip.overstay} />}{trip && <Button size="small" variant="contained" disableElevation onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>{L('Journey update / check')}</Button>}</Stack></Stack></CardContent></Card>

    {/* Driver quick actions */}
    {trip && <Card sx={{ ...softCard, mb: 2 }}><CardContent><Typography variant="overline" color="text.secondary">{L('DRIVER QUICK ACTIONS')}</Typography><Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Update the journey in one tap')}</Typography><Typography variant="body2" color="text.secondary" sx={{ mb: 1.4 }}>{L('Use the full trip update page only when you need photos, POD, conditions or detailed notes.')}</Typography><Grid container spacing={1}>{quickActions.map(([status, label]) => <Grid item xs={6} sm={4} md={3} key={status}><Button fullWidth size="large" variant="outlined" sx={{ minHeight: 54, borderRadius: 3, textTransform: 'none', fontWeight: 800 }} onClick={() => quickJourneyUpdate(status)}>{label}</Button></Grid>)}<Grid item xs={6} sm={4} md={3}><Button fullWidth size="large" variant="contained" disableElevation sx={{ minHeight: 54, borderRadius: 3, textTransform: 'none', fontWeight: 800 }} onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)}>{L('Delivery / POD')}</Button></Grid><Grid item xs={6} sm={4} md={3}><Button fullWidth size="large" color="warning" variant="outlined" sx={{ minHeight: 54, borderRadius: 3, textTransform: 'none', fontWeight: 800 }} onClick={() => navigate('/report')}>{L('Report Problem')}</Button></Grid><Grid item xs={6} sm={4} md={3}><Button fullWidth size="large" color="error" variant="contained" disableElevation sx={{ minHeight: 54, borderRadius: 3, textTransform: 'none', fontWeight: 800 }} onClick={openRoadsideAssistance}>{L('Road Assistance')}</Button></Grid><Grid item xs={6} sm={4} md={3}><Button fullWidth size="large" variant="outlined" sx={{ minHeight: 54, borderRadius: 3, textTransform: 'none', fontWeight: 800 }} onClick={() => { setOdometer({ value: vehicle.currentOdometer || '', note: '' }); setOdometerOpen(true); }}>{L('Update Mileage')}</Button></Grid></Grid></CardContent></Card>}

    {/* Truck banner */}
    <Card sx={{ ...softCard, mb: 2.2, overflow: 'hidden' }}>
      <Box sx={{
        minHeight: 190, color: '#fff', p: { xs: 2.5, md: 3.5 }, display: 'flex', alignItems: 'flex-end', position: 'relative', overflow: 'hidden',
        background: vehicle.imageUrl
          ? `linear-gradient(90deg, rgba(15,23,42,.90), rgba(15,23,42,.34)), url(${vehicle.imageUrl}) center/cover`
          : (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
      }}>
        {!vehicle.imageUrl && <Box sx={{ position: 'absolute', top: -50, right: -20, width: 190, height: 190, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.12), filter: 'blur(4px)' }} />}
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', md: 'flex-end' }} width="100%" spacing={2} sx={{ position: 'relative' }}>
          <Box>
            <Typography variant="overline" sx={{ opacity: .8 }}>{L('Assigned truck')}</Typography>
            <Typography variant="h3" fontWeight={950} letterSpacing="-0.02em">{vehicle.registrationNumber}</Typography>
            <Typography sx={{ opacity: .85 }}>{[vehicle.make, vehicle.model].filter(Boolean).join(' ') || L('Fleet vehicle')} · {L('Trailer')} {rich?.trailer?.registrationNumber || L('not hooked')}</Typography>
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip sx={{ bgcolor: (t) => alpha(t.palette.common.white, 0.18), color: '#fff', fontWeight: 700, borderRadius: 1.5 }} label={`${n(vehicle.currentOdometer, 1)} km ${L('dashboard')}`} />
            <Chip sx={{ bgcolor: (t) => alpha(t.palette.common.white, 0.18), color: '#fff', fontWeight: 700, borderRadius: 1.5 }} label={`${L('Readiness')} ${rich?.readiness?.score ?? '—'}/100`} />
            <Button size="small" variant="outlined" sx={{ ...btnSx, color: '#fff', borderColor: 'rgba(255,255,255,.55)', '&:hover': { borderColor: '#fff', bgcolor: 'rgba(255,255,255,.12)' } }} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)}>{L('Truck 360')}</Button>
            <Button component="label" size="small" variant="contained" disableElevation startIcon={<PhotoCameraIcon />} sx={{ ...btnSx, bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: 'rgba(255,255,255,.9)' } }}>{L('Update truck photo')}<input hidden type="file" accept="image/*" onChange={(e) => uploadTruckPhoto(e.target.files?.[0])} /></Button>
          </Stack>
        </Stack>
      </Box>
    </Card>

    <Grid container spacing={1.4} sx={{ mb: 2.3 }}>
      <Grid item xs={6} md={3}><Metric icon={<SpeedIcon />} label={L('Dashboard mileage')} value={`${n(vehicle.currentOdometer, 1)} km`} sub={L('Audited odometer history')} /></Grid>
      <Grid item xs={6} md={3}><Metric icon={<RouteIcon />} label={L('Route distance')} value={`${n(trip?.standardDistanceKm || trip?.route?.distanceKm, 1)} km`} sub={trip?.number || L('No active trip')} /></Grid>
      <Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Fuel allocated / used')} value={`${n(fuel?.issuedLitres || fuel?.usedLitres, 0)} / ${n(fuel?.allocatedLitres, 0)} L`} sub={`${fuel?.percentage || 0}% ${L('issued')}`} /></Grid>
      <Grid item xs={6} md={3}><Metric icon={<HistoryIcon />} label={L('Completed trips')} value={n(rich?.completedTripCount, 0)} sub={`${L('Overall')} ${rich?.fuelEfficiency?.overall?.kmPerLitre ? `${n(rich.fuelEfficiency.overall.kmPerLitre, 2)} km/L` : L('fuel trend building')}`} /></Grid>
      <Grid item xs={6} md={3}><Metric icon={<FactCheckIcon />} label={L('Readiness')} value={`${rich?.readiness?.score ?? '—'} / 100`} sub={readinessMeta(rich?.readiness, lang).label} /></Grid>
    </Grid>

    <Grid container spacing={2.2} sx={{ mb: 2.2 }}>
      <Grid item xs={12} lg={8}><Card sx={{ ...softCard, height: '100%' }}><CardContent><Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}><Box><Stack direction="row" spacing={1} alignItems="center"><RouteIcon color="primary" /><Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Current trip')}</Typography></Stack><Typography variant="h5" fontWeight={900} sx={{ mt: 1 }}>{trip?.number || L('No active trip')}</Typography><Typography color="text.secondary">{trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : L('Your next assigned trip will appear here.')}</Typography></Box>{trip && <Chip label={tStatus(trip.status)} sx={chipSx(tripStatusColor(trip.status))} />}</Stack>
        {trip && <><Grid container spacing={1.5} sx={{ mt: 1 }}><Grid item xs={6} md={3}><Info label={L('Client')} value={trip.client?.name} /></Grid><Grid item xs={6} md={3}><Info label={L('Cargo')} value={trip.cargoDescription || trip.cargoCategory} /></Grid><Grid item xs={6} md={3}><Info label={L('Loaded tonnes')} value={trip.loadedTonnes ? `${n(trip.loadedTonnes, 2)} t` : '—'} /></Grid><Grid item xs={6} md={3}><Info label={L('Offloaded tonnes')} value={trip.offloadedTonnes ? `${n(trip.offloadedTonnes, 2)} t` : '—'} /></Grid>{trip.loadedTonnes && trip.offloadedTonnes && <Grid item xs={6} md={3}><Info label={L('Tonnage difference')} value={`${n(Number(trip.loadedTonnes)-Number(trip.offloadedTonnes), 2)} t`} /></Grid>}<Grid item xs={6} md={3}><Info label={L('Route distance')} value={`${n(trip.standardDistanceKm || trip.route?.distanceKm)} km`} /></Grid><Grid item xs={6} md={3}><Info label={L('Mileage received')} value={money(trip.mileage?.paid, trip.mileage?.currency)} /></Grid></Grid><Divider sx={{ my: 1.5, borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><Grid container spacing={1}><Grid item xs={6} md={3}><Info label={L('Dispatch')} value={dt(trip.milestones?.dispatchAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Loaded')} value={dt(trip.milestones?.loadedAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Border arrival')} value={dt(trip.milestones?.borderArrivalAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Border exit')} value={dt(trip.milestones?.borderExitAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Offloading site')} value={dt(trip.milestones?.offloadingSiteArrivalAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Offloading')} value={dt(trip.milestones?.offloadingStartAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Offloaded')} value={dt(trip.milestones?.offloadingEndAt, lang)} /></Grid><Grid item xs={6} md={3}><Info label={L('Expected arrival')} value={dt(trip.expectedArrival, lang)} /></Grid></Grid>
        {!!trip?.fuelPoints?.length && <Alert severity="info" icon={<LocalGasStationIcon />} sx={{ mt: 1.5, borderRadius: 2.5 }}><b>{L('Next refuelling point')}:</b> {trip.fuelPoints[0].locationName}{trip.fuelPoints[0].stationName ? ` · ${trip.fuelPoints[0].stationName}` : ''}{trip.fuelPoints[0].expectedLitres ? ` · ${n(trip.fuelPoints[0].expectedLitres, 0)} L` : ''}. {L('See the full refuelling plan under Actions.')}</Alert>}
        <Divider sx={{ my: 1.5, borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>{L('Fuel consumption on this route')}</Typography><Typography fontWeight={900}>{n(fuel?.issuedLitres || fuel?.usedLitres, 0)} / {n(fuel?.allocatedLitres, 0)} L</Typography></Stack><LinearProgress variant="determinate" value={fuel?.percentage || 0} sx={{ height: 10, borderRadius: 8, my: .8, bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }} /><Typography variant="caption" color="text.secondary">{n(fuel?.remainingLitres, 0)} L {L('remaining')}</Typography></>}
      </CardContent></Card></Grid>
      <Grid item xs={12} lg={4}><Card sx={{ ...softCard, height: '100%' }}><CardContent><Stack direction="row" spacing={1} alignItems="center"><PersonIcon color="primary" /><Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Driver profile')}</Typography></Stack><Stack direction="row" spacing={1.5} mt={1.5} alignItems="center"><Avatar src={driver?.profilePhotoUrl || undefined} sx={{ width: 64, height: 64 }}><PersonIcon /></Avatar><Box><Typography variant="h6" fontWeight={900}>{driver?.displayName || employee?.firstName || L('Driver')}</Typography><Typography variant="body2" color="text.secondary">{driver?.phone || employee?.personalPhone || L('Phone not provided')}</Typography></Box></Stack><Grid container spacing={1.2} sx={{ mt: 1 }}><Grid item xs={6}><Info label={L('Licence')} value={driver?.licenceNumber} /></Grid><Grid item xs={6}><Info label={L('Class')} value={driver?.licenceClass} /></Grid><Grid item xs={12}><Info label={L('Passport')} value={driver?.passportNumber || L('Not provided')} /></Grid><Grid item xs={12}><Info label={L('Coordinator')} value={coordinator ? `${coordinator.firstName} ${coordinator.lastName}` : L('Not assigned')} /></Grid></Grid><Stack direction="row" spacing={1} mt={1.5} flexWrap="wrap" useFlexGap><Button size="small" variant="contained" disableElevation startIcon={<BadgeIcon />} onClick={editProfile} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Update my details')}</Button><Button size="small" startIcon={<PasswordIcon />} onClick={() => navigate('/profile')} sx={btnSx}>{L('Change password')}</Button></Stack></CardContent></Card></Grid>
    </Grid>

    <Card sx={{ ...softCard, mb: 2.2, overflow: 'hidden' }}><Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ px: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: 3 } }}><Tab label={L('Actions')} /><Tab label={L('Trip history')} /><Tab label={L('Maintenance')} /><Tab label={L('Fuel performance')} /><Tab label={L('Odometer history')} /></Tabs><Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><CardContent>
      {tab === 0 && <Grid container spacing={1.4}><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="contained" disableElevation startIcon={<FactCheckIcon />} disabled={!trip || driverBlocked} onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Journey update / check')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<LocalGasStationIcon />} disabled={!trip || driverBlocked} onClick={() => navigate('/fleet/fuel')} sx={btnSx}>{L('Fuel request')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<ReportProblemIcon />} onClick={() => navigate(`/report?serviceArea=WORKSHOP&vehicleId=${vehicle.id}${trip ? `&tripId=${trip.id}` : ''}`)} sx={btnSx}>{L('Report truck issue')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<InventoryIcon />} disabled={driverBlocked || !catalog.length} onClick={() => setRequestOpen(true)} sx={btnSx}>{L('Request Workshop item')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<SpeedIcon />} onClick={() => { setOdometer({ value: vehicle.currentOdometer ?? '', note: '' }); setOdometerOpen(true); }} sx={btnSx}>{L('Update dashboard mileage')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<PrintIcon />} onClick={() => printPdf(`/fleet/vehicles/${vehicle.id}/operational-report.pdf`, `${vehicle.registrationNumber}-operational.pdf`)} sx={btnSx}>{L('Truck report')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<HistoryIcon />} onClick={() => printPdf(`/fleet/vehicles/${vehicle.id}/trip-history-report.pdf`, `${vehicle.registrationNumber}-trip-history.pdf`)} sx={btnSx}>{L('Trip history report')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<BuildIcon />} onClick={() => setTab(2)} sx={btnSx}>{L('Maintenance history')}</Button></Grid><Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<LocalShippingIcon />} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)} sx={btnSx}>{L('Open Truck 360')}</Button></Grid>
        <Grid item xs={12}><Divider sx={{ my: 1, borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><Stack direction="row" spacing={1} alignItems="flex-start"><LocationOnIcon color="primary" /><Box><Typography fontWeight={800}>{L('Current location')}</Typography><Typography>{rich?.currentLocation?.label || (rich?.currentLocation?.gpsLat ? `${rich.currentLocation.gpsLat}, ${rich.currentLocation.gpsLng}` : L('Not yet reported'))}</Typography><Typography variant="caption" color="text.secondary">{rich?.currentLocation?.at ? `${L('Updated')} ${dt(rich.currentLocation.at, lang)}` : L('Submit a journey update to share your current location with Fleet.')}</Typography></Box></Stack></Grid>
        {!!trip?.fuelPoints?.length && <Grid item xs={12}><Divider sx={{ my: 1, borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><Typography fontWeight={900} mb={1}>{L('My refuelling plan')}</Typography><Grid container spacing={1}>{trip.fuelPoints.map((p) => <Grid item xs={12} sm={6} md={4} key={p.id}><Box sx={softBox}><Typography fontWeight={800}>{p.sequence}. {p.locationName}</Typography><Typography variant="body2" color="text.secondary">{p.stationName || L('Station not specified')} · {p.expectedLitres ? `${n(p.expectedLitres, 0)} L` : L('Litres as allocated')}</Typography></Box></Grid>)}</Grid></Grid>}
        {!!issuedWorkshopItems.length && <Grid item xs={12}><Divider sx={{ my: 1, borderColor: (t) => alpha(t.palette.divider, 0.7) }} /><Typography fontWeight={900} mb={1}>{L('Workshop items issued to me')}</Typography><Stack spacing={1}>{issuedWorkshopItems.slice(0, 8).map((r) => <Stack key={r.id} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={750}>{r.item?.name}</Typography><Typography variant="caption" color="text.secondary">{L('Issued')} {r.quantityIssued} {r.item?.unit || L('pcs')}{r.returnRequired ? ` · ${L('Return required')}` : ''}</Typography></Box><Chip size="small" label={C(r.status)} sx={chipSx(requestColor(r.status))} /></Stack>)}</Stack></Grid>}
      </Grid>}
      {tab === 1 && (!rich?.tripHistory?.length ? <EmptyState title={L('No completed trips')} subtitle={L('Your assigned truck trip history will appear here.')} /> : <Stack spacing={1}>{rich.tripHistory.map((t) => <Box key={t.id} sx={softBox}><Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}><Box><Typography fontWeight={900}>{t.number} · {t.origin || '—'} → {t.destination || '—'}</Typography><Typography variant="body2" color="text.secondary">{t.route?.name || L('Custom route')} · {t.client?.name || L('Client not recorded')} · {t.cargoDescription || L('Cargo not recorded')}</Typography></Box><Chip size="small" label={tStatus(t.status)} sx={chipSx(tripStatusColor(t.status))} /></Stack></Box>)}</Stack>)}
      {tab === 2 && <Stack spacing={2}><Grid container spacing={1.3}><Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Workshop jobs')} value={n(rich?.maintenance?.summary?.totalJobs, 0)} /></Grid><Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Open jobs')} value={n(rich?.maintenance?.summary?.openJobs, 0)} /></Grid><Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Downtime')} value={`${n(rich?.maintenance?.summary?.downtimeHours, 1)} h`} /></Grid><Grid item xs={6} md={3}><Metric icon={<PaidIcon />} label={L('Repair cost')} value={money(rich?.maintenance?.summary?.totalCost, rich?.maintenance?.summary?.currency)} /></Grid></Grid>{!rich?.maintenance?.timeline?.length ? <EmptyState title={L('No maintenance history')} subtitle={L('Workshop jobs, defects and failed checks will appear here.')} /> : <Stack spacing={1}>{rich.maintenance.timeline.slice(0, 30).map((x) => <Box key={x.id} sx={{ p: 1.2, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>{x.title}</Typography><Typography variant="caption" color="text.secondary">{dt(x.at, lang)}</Typography></Stack><Typography variant="body2" color="text.secondary">{x.detail || C(x.type)}</Typography></Box>)}</Stack>}</Stack>}
      {tab === 3 && <Stack spacing={2}><Grid container spacing={1.3}><Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Loaded average')} value={rich?.fuelEfficiency?.loaded?.kmPerLitre ? `${n(rich.fuelEfficiency.loaded.kmPerLitre, 2)} km/L` : L('Building data')} sub={`${n(rich?.fuelEfficiency?.loaded?.segments, 0)} ${L('segments')}`} /></Grid><Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Empty average')} value={rich?.fuelEfficiency?.empty?.kmPerLitre ? `${n(rich.fuelEfficiency.empty.kmPerLitre, 2)} km/L` : L('Building data')} sub={`${n(rich?.fuelEfficiency?.empty?.segments, 0)} ${L('segments')}`} /></Grid><Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Overall average')} value={rich?.fuelEfficiency?.overall?.kmPerLitre ? `${n(rich.fuelEfficiency.overall.kmPerLitre, 2)} km/L` : L('Building data')} /></Grid><Grid item xs={6} md={3}><Metric icon={<RouteIcon />} label={L('Routes analysed')} value={n(rich?.routeFuelEfficiency?.length, 0)} /></Grid></Grid><Alert severity="info" sx={{ borderRadius: 3 }}>{L('Loaded/empty efficiency is calculated from odometer-to-refuel segments. Mark the truck as LOADED or EMPTY when submitting fuel/journey records to improve accuracy.')}</Alert>{!rich?.routeFuelEfficiency?.length ? <EmptyState title={L('No route fuel history')} subtitle={L('Route averages will build automatically from completed trips and fuel records.')} /> : <Stack spacing={1}>{rich.routeFuelEfficiency.map((r) => <Stack key={r.routeId || r.routeName} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={800}>{r.routeName}</Typography><Typography variant="caption" color="text.secondary">{r.trips} {L('trips')} · {n(r.distanceKm, 0)} km · {n(r.litres, 0)} L</Typography></Box><Typography fontWeight={900}>{r.kmPerLitre ? `${n(r.kmPerLitre, 2)} km/L` : '—'}</Typography></Stack>)}</Stack>}</Stack>}
      {tab === 4 && (!rich?.odometerHistory?.length ? <EmptyState title={L('No dashboard mileage history')} subtitle={L('Every odometer update will appear here with its source and time.')} /> : <Stack spacing={1}>{rich.odometerHistory.map((o) => <Stack key={o.id} direction="row" justifyContent="space-between" sx={{ p: 1.2, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}><Box><Typography fontWeight={850}>{n(o.odometer, 1)} km</Typography><Typography variant="caption" color="text.secondary">{C(o.source)}{o.note ? ` · ${o.note}` : ''}</Typography></Box><Typography variant="caption" color="text.secondary">{dt(o.createdAt, lang)}</Typography></Stack>)}</Stack>)}
    </CardContent></Card>

    {!!activeRequests.length && <Card sx={{ ...softCard, mb: 2 }}><CardContent><Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('My open Workshop requests')}</Typography><Stack spacing={1} mt={1}>{activeRequests.slice(0, 8).map((r) => <Stack key={r.id} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={750}>{r.item?.name}</Typography><Typography variant="caption" color="text.secondary">{L('Requested')} {r.quantityRequested} · {L('Issued')} {r.quantityIssued || 0} · {r.reason}</Typography></Box><Chip size="small" label={C(r.status)} sx={chipSx(requestColor(r.status))} /></Stack>)}</Stack></CardContent></Card>}

    {/* Mandatory post-trip truck condition check */}
    <Dialog open={!!pendingInspection} disableEscapeKeyDown maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Post-trip Truck Condition Check</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="warning"><strong>{pendingInspection?.trip?.number || 'Completed route'}:</strong> this truck stays in <b>Inspection Pending</b> and cannot be dispatched until you complete this checklist. Rate every item from 1–5: 5 Excellent, 4 Good, 3 Attention soon, 2 Maintenance required, 1 Unsafe / critical.</Alert>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap><Chip icon={<LocalShippingIcon />} label={pendingInspection?.vehicle?.registrationNumber || vehicle?.registrationNumber || 'Truck'} /><Chip icon={<RouteIcon />} label={pendingInspection?.trip ? `${pendingInspection.trip.origin || '—'} → ${pendingInspection.trip.destination || '—'}` : 'Completed route'} /></Stack>
          {POST_TRIP_ITEMS.map((base, idx) => {
            const row = inspectionItems[idx] || base;
            const sectionChanged = idx === 0 || POST_TRIP_ITEMS[idx - 1].section !== base.section;
            return <Box key={base.itemCode}>{sectionChanged && <Typography variant="subtitle2" fontWeight={900} color="primary.main" sx={{ mt: idx ? 1 : 0, mb: .7 }}>{base.section}</Typography>}<Grid container spacing={1} alignItems="center" sx={{ mb: 1 }}><Grid item xs={12} md={4}><Typography variant="body2" fontWeight={750}>{base.label}</Typography></Grid><Grid item xs={6} md={2}><TextField select size="small" fullWidth label="Rating" value={row.rating} onChange={(e) => updateInspectionItem(idx, { rating: e.target.value === '' ? '' : Number(e.target.value) })}><MenuItem value="">Select</MenuItem>{[5,4,3,2,1].map((v) => <MenuItem key={v} value={v}>{v}/5</MenuItem>)}</TextField></Grid><Grid item xs={6} md={2}><TextField select size="small" fullWidth label="Works?" value={row.works === '' ? '' : String(row.works)} onChange={(e) => updateInspectionItem(idx, { works: e.target.value === '' ? '' : e.target.value === 'true' })}><MenuItem value="">Select</MenuItem><MenuItem value="true">Yes</MenuItem><MenuItem value="false">No</MenuItem></TextField></Grid><Grid item xs={12} md={4}><TextField size="small" fullWidth label="Note if attention is needed" value={row.notes} onChange={(e) => updateInspectionItem(idx, { notes: e.target.value })} /></Grid></Grid></Box>;
          })}
          <TextField fullWidth multiline minRows={2} label="Overall driver notes" value={inspectionNotes} onChange={(e) => setInspectionNotes(e.target.value)} />
          {inspectionItems.some((x) => (x.rating !== '' && Number(x.rating) <= 2) || x.works === false) && <Alert severity="error">Items rated 1–2 or marked Not Working will automatically create a Workshop Job Card. Critical brake or steering defects will ground the truck.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}><Button variant="contained" color="primary" disabled={saving} onClick={submitPostTripInspection} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Submitting…') : L('Submit truck condition check')}</Button></DialogActions>
    </Dialog>

    {/* Profile dialog */}
    <Dialog open={profileOpen} onClose={() => setProfileOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}><DialogTitle sx={{ fontWeight: 900 }}>{L('Update my Fleet details')}</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{ borderRadius: 3 }}>{L("Your Fleet display name and contact are operational details. HR's legal employee name stays unchanged. When Fleet assigns a different driver to this truck, that driver's profile becomes visible automatically.")}</Alert><Stack direction="row" spacing={2} alignItems="center"><Avatar src={profile.profilePhotoUrl || undefined} sx={{ width: 72, height: 72 }}><PersonIcon /></Avatar><Button component="label" startIcon={<PhotoCameraIcon />} sx={btnSx}>{L('Change profile photo')}<input hidden type="file" accept="image/*" onChange={(e) => uploadDriverPhoto(e.target.files?.[0])} /></Button></Stack><Grid container spacing={2}><Grid item xs={12} sm={6}><TextField fullWidth label={L('Name shown in Fleet')} value={profile.operationalName || ''} onChange={(e) => setProfile((f) => ({ ...f, operationalName: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Phone number')} value={profile.operationalPhone || ''} onChange={(e) => setProfile((f) => ({ ...f, operationalPhone: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Licence number')} value={profile.licenceNumber || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Licence class')} value={profile.licenceClass || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" InputLabelProps={{ shrink: true }} fullWidth label={L('Licence expiry')} value={profile.licenceExpiry || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceExpiry: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Passport number')} value={profile.passportNumber || ''} onChange={(e) => setProfile((f) => ({ ...f, passportNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" InputLabelProps={{ shrink: true }} fullWidth label={L('Passport expiry')} value={profile.passportExpiry || ''} onChange={(e) => setProfile((f) => ({ ...f, passportExpiry: e.target.value }))} /></Grid></Grid></Stack></DialogContent><DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setProfileOpen(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveProfile} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Saving…') : L('Save my details')}</Button></DialogActions></Dialog>

    {/* Start journey — one actual loaded-tonnes value, entered by the driver */}
    <Dialog open={startJourneyOpen} onClose={() => !saving && setStartJourneyOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Start Journey')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Enter the actual tonnes currently loaded on the truck. This is the single journey tonnage value; there is no separate expected tonnage.')}</Alert>
          <TextField autoFocus fullWidth required type="number" label={L('Loaded tonnes')} value={journeyTonnes} onChange={(e) => setJourneyTonnes(e.target.value)} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={L('Example: 32.5')} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={() => setStartJourneyOpen(false)} disabled={saving} sx={btnSx}>{L('Cancel')}</Button>
        <Button variant="contained" disableElevation disabled={saving || !journeyTonnes} onClick={submitStartJourney} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Starting…') : L('Start Journey')}</Button>
      </DialogActions>
    </Dialog>

    {/* Offloading — driver records actual delivered/offloaded tonnes once. */}
    <Dialog open={offloadingOpen} onClose={() => !saving && setOffloadingOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Record Offloading')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Enter the actual tonnes offloaded at the destination. IOMS will compare this with the loaded tonnes from journey start and calculate the difference automatically.')}</Alert>
          <Box sx={{ p: 1.3, borderRadius: 3, bgcolor: 'action.hover' }}><Typography variant="caption" color="text.secondary">{L('Loaded at journey start')}</Typography><Typography variant="h6" fontWeight={900}>{trip?.loadedTonnes ? `${n(trip.loadedTonnes, 2)} t` : '—'}</Typography></Box>
          <TextField autoFocus fullWidth required type="number" label={L('Offloaded tonnes')} value={offloadedTonnes} onChange={(e) => setOffloadedTonnes(e.target.value)} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={offloadedTonnes && trip?.loadedTonnes ? `${L('Calculated difference')}: ${(Number(trip.loadedTonnes)-Number(offloadedTonnes || 0)).toFixed(2)} t` : L('Enter the weighbridge / delivery tonnage')} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={() => setOffloadingOpen(false)} disabled={saving} sx={btnSx}>{L('Cancel')}</Button>
        <Button variant="contained" disableElevation disabled={saving || !offloadedTonnes} onClick={submitOffloadingTonnes} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Saving…') : L('Record Offloading')}</Button>
      </DialogActions>
    </Dialog>

    {/* Odometer dialog */}
    <Dialog open={odometerOpen} onClose={() => setOdometerOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}><DialogTitle sx={{ fontWeight: 900 }}>{L('Update dashboard mileage')}</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField type="number" fullWidth label={L('Current odometer km')} value={odometer.value} onChange={(e) => setOdometer((f) => ({ ...f, value: e.target.value }))} /><TextField multiline minRows={2} fullWidth label={L('Note / location')} value={odometer.note} onChange={(e) => setOdometer((f) => ({ ...f, note: e.target.value }))} /><Alert severity="info" sx={{ borderRadius: 3 }}>{L('The odometer cannot be lower than the last Fleet value. This update is stored in the vehicle history.')}</Alert></Stack></DialogContent><DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setOdometerOpen(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={saving || odometer.value === ''} onClick={saveOdometer} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Save mileage')}</Button></DialogActions></Dialog>

    {/* Workshop request dialog */}
    <Dialog open={requestOpen} onClose={() => setRequestOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}><DialogTitle sx={{ fontWeight: 900 }}>{L('Request Workshop spare or asset')}</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField select fullWidth label={L('Workshop item')} value={requestForm.itemId} onChange={(e) => setRequestForm((f) => ({ ...f, itemId: e.target.value }))}><MenuItem value="">{L('Select item')}</MenuItem>{catalog.map((item) => <MenuItem key={item.id} value={item.id}>{item.name} · {item.quantity} {item.unit} {L('available')}</MenuItem>)}</TextField>{selectedItem && <Alert severity={selectedItem.quantity <= selectedItem.reorderLevel ? 'warning' : 'success'} sx={{ borderRadius: 3 }}>{C(selectedItem.category)} · {selectedItem.quantity} {selectedItem.unit} {L('available')} {L('at')} {selectedItem.location || L('Workshop')}</Alert>}<TextField type="number" fullWidth label={L('Quantity')} inputProps={{ min: 1, max: selectedItem?.quantity || 999 }} value={requestForm.quantityRequested} onChange={(e) => setRequestForm((f) => ({ ...f, quantityRequested: e.target.value }))} /><TextField multiline minRows={3} fullWidth label={L('Why do you need it?')} value={requestForm.reason} onChange={(e) => setRequestForm((f) => ({ ...f, reason: e.target.value }))} /></Stack></DialogContent><DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setRequestOpen(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={saving || !requestForm.itemId} onClick={submitStockRequest} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Sending…') : L('Send request')}</Button></DialogActions></Dialog>

    {/* Road Patrol dialog */}
    <Dialog open={roadsideOpen} onClose={() => setRoadsideOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}><DialogTitle sx={{ fontWeight: 900 }}>{L('Request Road Patrol Assistance')}</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{ borderRadius: 3 }}>{L('MS automatically sends your truck, trailer, active trip, TC and captured GPS to Road Patrol. Enter only what happened.')}</Alert><TextField select fullWidth label={L('What happened?')} value={roadsideForm.assistanceType} onChange={(e) => setRoadsideForm((f) => ({ ...f, assistanceType: e.target.value }))}>{['BREAKDOWN', 'TYRE', 'ACCIDENT', 'FUEL', 'POLICE_AUTHORITY', 'BORDER', 'COMPLIANCE', 'DRIVER_ILLNESS', 'CARGO', 'SECURITY', 'ROAD_CLOSURE', 'MECHANICAL', 'OTHER'].map((x) => <MenuItem key={x} value={x}>{C(x)}</MenuItem>)}</TextField><TextField select fullWidth label={L('Severity')} value={roadsideForm.severity} onChange={(e) => setRoadsideForm((f) => ({ ...f, severity: e.target.value }))}>{['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'].map((x) => <MenuItem key={x} value={x}>{C(x)}</MenuItem>)}</TextField><TextField fullWidth label={L('Location / landmark')} value={roadsideForm.locationText} onChange={(e) => setRoadsideForm((f) => ({ ...f, locationText: e.target.value }))} /><TextField select fullWidth label={L('Can the truck continue?')} value={roadsideForm.driverCanContinue === null ? '' : String(roadsideForm.driverCanContinue)} onChange={(e) => setRoadsideForm((f) => ({ ...f, driverCanContinue: e.target.value === '' ? null : e.target.value === 'true' }))}><MenuItem value="">{L('Not sure')}</MenuItem><MenuItem value="true">{L('Yes')}</MenuItem><MenuItem value="false">{L('No')}</MenuItem></TextField><TextField multiline minRows={3} fullWidth label={L('Describe the problem / help needed')} value={roadsideForm.description} onChange={(e) => setRoadsideForm((f) => ({ ...f, description: e.target.value }))} /></Stack></DialogContent><DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setRoadsideOpen(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation color="error" disabled={saving} onClick={submitRoadsideAssistance} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Sending…') : L('Request Road Patrol')}</Button></DialogActions></Dialog>

    {/* V34 — driver delay explanation */}
    <Dialog open={delayOpen} onClose={() => setDelayOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Explain the trip delay')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Tell your TC why the trip is taking longer than planned. You cannot change the calculated time — only explain the delay. Your TC will review it.')}</Alert>
          {trip?.overstay?.reviewStatus === 'RETURNED' && trip?.overstay?.reviewNote && (
            <Alert severity="warning" sx={{ borderRadius: 3 }}>{L('TC asked for more detail')}: {trip.overstay.reviewNote}</Alert>
          )}
          <TextField select fullWidth label={L('Delay reason')} value={delayForm.reason} onChange={(e) => setDelayForm((f) => ({ ...f, reason: e.target.value }))}>
            {DELAY_REASONS.map((r) => <MenuItem key={r} value={r}>{delayReasonLabel(r)}</MenuItem>)}
          </TextField>
          <TextField multiline minRows={3} fullWidth label={L('Explanation')} value={delayForm.explanation} onChange={(e) => setDelayForm((f) => ({ ...f, explanation: e.target.value }))} placeholder={L('e.g. Held at the border for 2 days waiting for customs clearance.')} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={() => setDelayOpen(false)} sx={btnSx}>{L('Cancel')}</Button>
        <Button variant="contained" disableElevation disabled={saving || delayForm.explanation.trim().length < 3} onClick={submitDelay} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Sending…') : L('Submit explanation')}</Button>
      </DialogActions>
    </Dialog>
  </Box>;
}