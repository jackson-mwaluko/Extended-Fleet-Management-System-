import DriverWorkspaceSkeleton from './DriverWorkspaceSkeleton.jsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip as ChartTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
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
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import EditRoadIcon from '@mui/icons-material/EditRoadOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import { api } from '../../api/client.js';
import PostTripChecklistDialog from '../../components/fleet/PostTripChecklistDialog.jsx';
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
const pillSx = { borderRadius: 999, textTransform: 'none', fontWeight: 700, bgcolor: 'background.paper', minHeight: 30 };
const softBox = { p: 1.2, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) };
const denseAlertSx = { borderRadius: 2.5, py: 0.4, '& .MuiAlert-message': { fontSize: 12.5, py: 0.35 }, '& .MuiAlert-icon': { fontSize: 19, py: 0.5 } };
const CHART_COLORS = (t) => [t.palette.primary.main, t.palette.info.main, t.palette.success.main, t.palette.warning.main, t.palette.secondary.main, t.palette.error.main];
const heroStatSx = { bgcolor: (t) => alpha(t.palette.common.white, 0.16), border: '1px solid', borderColor: (t) => alpha(t.palette.common.white, 0.22), color: '#fff', fontWeight: 800, borderRadius: 2.5, fontSize: 12, height: 28, '& .MuiChip-icon': { color: '#fff', opacity: .85 } };
function sectionLabelSx() { return { display: 'flex', alignItems: 'center', gap: .7, mb: 1.1 }; }

function Info({ label, value }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={750}>{value || '—'}</Typography></Box>;
}

function InfoTile({ icon, label, value }) {
  return (
    <Box sx={{ ...softBox, p: 1.1, height: '100%' }}>
      <Stack direction="row" spacing={1} alignItems="center">
        {icon && <Box sx={{ color: 'text.disabled', display: 'flex', fontSize: 17 }}>{icon}</Box>}
        <Box minWidth={0}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} noWrap display="block">{label}</Typography>
          <Typography variant="body2" fontWeight={800} noWrap>{value || '—'}</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

function SectionCard({ icon, title, action, children, sx }) {
  return (
    <Card sx={{ ...softCard, ...sx }}>
      <CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={sectionLabelSx()}>
          <Stack direction="row" spacing={.8} alignItems="center">
            {icon && <Box sx={{ color: 'primary.main', display: 'flex', fontSize: 18 }}>{icon}</Box>}
            <Typography variant="subtitle2" fontWeight={900} letterSpacing="-0.01em">{title}</Typography>
          </Stack>
          {action}
        </Stack>
        {children}
      </CardContent>
    </Card>
  );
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

// Same linear stage order the backend enforces (dailyUpdateController.js
// STAGE_ORDER) — used only to mark done/current/upcoming quick-action pills
// and to block backward taps client-side; the server is the source of truth.
const STAGE_ORDER = ['LOADING', 'LOADED', 'STARTED_JOURNEY', 'BORDER_ARRIVAL', 'BORDER_EXIT', 'ARRIVED_OFFLOADING_SITE', 'OFFLOADING'];

// Trip.status doesn't distinguish "just departed" from "post-border, still in
// transit" (both are IN_TRANSIT) — the border-exit milestone timestamp
// disambiguates. Everything else maps 1:1.
function currentStageIndex(trip) {
  if (!trip) return -1;
  const status = String(trip.status || '').toUpperCase();
  if (status === 'LOADING') return 0;
  if (status === 'LOADED') return 1;
  if (status === 'AT_BORDER') return 3;
  if (['IN_TRANSIT', 'DEPARTED', 'DELAYED', 'RETURN_JOURNEY'].includes(status)) return trip.milestones?.borderExitAt ? 4 : 2;
  if (status === 'ARRIVED') return 5;
  if (status === 'OFFLOADING') return 6;
  if (status === 'DELIVERED') return STAGE_ORDER.length;
  return -1;
}

export default function DriverWorkspace() {
  const navigate = useNavigate();
  const theme = useTheme();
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
  const [loadedTonnesOpen, setLoadedTonnesOpen] = useState(false);
  const [loadedTonnesInput, setLoadedTonnesInput] = useState('');
  const [offloadingOpen, setOffloadingOpen] = useState(false);
  const [offloadedTonnes, setOffloadedTonnes] = useState('');
  const [stageBusy, setStageBusy] = useState(false);
  const [selfPayroll, setSelfPayroll] = useState(null);
  const [truckHistory, setTruckHistory] = useState([]);
  const [selfDialog, setSelfDialog] = useState('');
  const [selfForm, setSelfForm] = useState({ leaveTypeId: '', startDate: '', endDate: '', amount: '', numberOfInstallments: 1, loanTypeId: '', guarantorName: '', guarantorPhone: '', reason: '' });
  const [selfBusy, setSelfBusy] = useState(false);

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
      const [myTruck, legacy, stock, inspection, payroll, history] = await Promise.all([
        api.get('/fleet/me/my-truck'),
        api.get('/fleet/me/driver-workspace').catch(() => ({ data: { data: {} } })),
        api.get('/fleet/workshop/catalog', { params: { available: 1 } }).catch(() => ({ data: { data: [] } })),
        api.get('/fleet/me/post-trip-inspection', { _silent: true }).catch(() => ({ data: { data: null } })),
        api.get('/self/payroll', { _silent: true }).catch(() => ({ data: { data: null } })),
        api.get('/self/truck-history', { _silent: true }).catch(() => ({ data: { data: [] } })),
      ]);
      setRich(myTruck.data.data); setWorkspace(legacy.data?.data || {}); setCatalog(stock.data?.data || []); setPendingInspection(inspection.data?.data || null);
      setSelfPayroll(payroll.data?.data || null);
      setTruckHistory(history.data?.data || []);
    } catch (e) { setError(e.response?.data?.message || L('Could not load My Truck')); }
    finally { setLoading(false); }
  }, [lang]);

  const submitSelfRequest = async () => {
    setSelfBusy(true);
    const endpoints = { leave: '/self/leave-requests', advance: '/self/advances', loan: '/self/loans' };
    const payload = selfDialog === 'leave'
      ? { leaveTypeId: selfForm.leaveTypeId, startDate: selfForm.startDate, endDate: selfForm.endDate, reason: selfForm.reason }
      : selfDialog === 'advance'
        ? { amount: Number(selfForm.amount), numberOfInstallments: Number(selfForm.numberOfInstallments), reason: selfForm.reason }
        : { loanTypeId: selfForm.loanTypeId, amount: Number(selfForm.amount), numberOfInstallments: Number(selfForm.numberOfInstallments), guarantorName: selfForm.guarantorName, guarantorPhone: selfForm.guarantorPhone, reason: selfForm.reason };
    try {
      await api.post(endpoints[selfDialog], payload, { _silent: true });
      toast.success(L('Request submitted'));
      setSelfDialog(''); setSelfForm({ leaveTypeId: '', startDate: '', endDate: '', amount: '', numberOfInstallments: 1, loanTypeId: '', guarantorName: '', guarantorPhone: '', reason: '' });
      const result = await api.get('/self/payroll', { _silent: true }); setSelfPayroll(result.data?.data || null);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit request')); }
    finally { setSelfBusy(false); }
  };
  const downloadPayslip = async (id) => {
    try {
      const result = await api.get(`/self/payslips/${id}/download`, { responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(new Blob([result.data], { type: 'application/pdf' }));
      const link = document.createElement('a'); link.href = url; link.download = 'payslip.pdf'; link.click(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not download payslip')); }
  };
  useEffect(() => { load(); }, [load]);

  const selectedItem = useMemo(() => catalog.find((x) => x.id === requestForm.itemId), [catalog, requestForm.itemId]);
  // HR system is the source of truth for driver identity; fleet is source of truth for truck data.
  const hrEmployee = selfPayroll?.employee || null;
  const employee = workspace?.employee || null;
  const driver = rich?.driver || workspace?.driver || null;
  const vehicle = rich?.vehicle || workspace?.vehicle || null;
  const trip = rich?.activeTrip || workspace?.trip || null;
  const [tatNow, setTatNow] = useState(Date.now());
  useEffect(() => {
    if (!trip?.cargoMetrics?.tatRunning) return undefined;
    setTatNow(Date.now());
    const timer = window.setInterval(() => setTatNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [trip?.cargoMetrics?.tatRunning, trip?.cargoMetrics?.tatStartAt]);
  const tatHours = trip?.cargoMetrics?.tatRunning && trip.cargoMetrics.tatStartAt
    ? Math.max(0, (tatNow - new Date(trip.cargoMetrics.tatStartAt).getTime()) / 3600000)
    : trip?.cargoMetrics?.tatHours;
  const coordinator = workspace?.coordinator || null;
  const activeRestriction = workspace?.activeRestriction || null;
  const driverBlocked = !!activeRestriction || ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'].includes(driver?.opStatus);
  const workshopRequests = workspace?.workshopRequests || [];
  const issuedWorkshopItems = workspace?.issuedWorkshopItems || [];
  const activeRequests = workshopRequests.filter((x) => !['REJECTED', 'RETURNED', 'CANCELLED'].includes(x.status));
  const fuel = trip?.fuel || workspace?.fuel || {};
  const nextAction = nextActionForTrip(trip, L);
  const stageIdx = currentStageIndex(trip);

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
    if (status === 'LOADED') {
      setLoadedTonnesInput(trip.loadedTonnes ? String(trip.loadedTonnes) : '');
      setLoadedTonnesOpen(true);
      return;
    }
    if (status === 'OFFLOADING') {
      setOffloadedTonnes(trip.offloadedTonnes ? String(trip.offloadedTonnes) : '');
      setOffloadingOpen(true);
      return;
    }
    setStageBusy(true);
    try { await api.post(`/fleet/trips/${trip.id}/updates`, { status, source: 'DRIVER_QUICK_ACTION' }, { _silent: true }); toast.success(`${C(status)} ${L('recorded')}`); await load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not save journey update')); }
    finally { setStageBusy(false); }
  };
  const submitLoadedTonnes = async () => {
    if (!trip?.id) return;
    const tonnes = Number(loadedTonnesInput);
    if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Enter the loaded tonnes before marking the truck loaded'));
    if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    setSaving(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/updates`, { status: 'LOADED', loadedTonnes: tonnes, loadState: 'LOADED', source: 'DRIVER_QUICK_ACTION' }, { _silent: true });
      toast.success(`${L('Truck marked loaded')} · ${tonnes} ${L('tonnes')}`);
      setLoadedTonnesOpen(false); setLoadedTonnesInput(''); await load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not record loaded tonnes')); }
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


  if (loading) return <Box sx={pageSx}><DriverWorkspaceSkeleton label={L('Loading truck and trip data')} /></Box>;
  if (error) return <Box sx={pageSx}><PageHero title={L('My Truck')} /><Alert severity="warning" sx={{ borderRadius: 3 }} action={<Button onClick={load} sx={btnSx}>{L('Retry')}</Button>}>{error}. {L('Ask HR/Fleet to confirm your employee and driver assignment if this continues.')}</Alert></Box>;
  if (!vehicle) return <Box sx={pageSx}><PageHero title={L('My Truck')} subtitle={L('Your driver self-service workspace')} /><Alert severity="info" sx={{ borderRadius: 3 }}>{L('No truck is currently assigned to your driver profile. When Fleet assigns or changes your truck, the new truck will appear here automatically at your next login.')}</Alert></Box>;

  const quickActions = [['LOADING', L('Loading')], ['LOADED', L('Loaded')], ['STARTED_JOURNEY', L('Start Journey')], ['BORDER_ARRIVAL', L('At Border')], ['BORDER_EXIT', L('Exit Border')], ['ARRIVED_OFFLOADING_SITE', L('At Offloading')], ['OFFLOADING', L('Offloading')]];
  const TABS = [L('Overview'), L('Compliance'), L('Trip History'), L('Maintenance'), L('Fuel Performance'), L('Odometer History'), L('Profile')];

  return <Box sx={pageSx}>
    <ExceptionSnapshot compact />

    {/* Hero — one compact truck banner replaces the old title bar + separate hero card */}
    <Card sx={{ ...softCard, mb: 1.5, overflow: 'hidden' }}>
      <Box sx={{
        minHeight: 108, color: '#fff', p: { xs: 1.5, md: 1.9 }, display: 'flex', alignItems: 'center', position: 'relative', overflow: 'hidden',
        background: vehicle.imageUrl
          ? `linear-gradient(90deg, rgba(15,23,42,.90), rgba(15,23,42,.34)), url(${vehicle.imageUrl}) center/cover`
          : (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
      }}>
        {!vehicle.imageUrl && <Box sx={{ position: 'absolute', top: -50, right: -20, width: 150, height: 150, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.12), filter: 'blur(4px)' }} />}
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', md: 'center' }} width="100%" spacing={1.25} sx={{ position: 'relative' }}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="baseline">
              <Typography variant="h5" fontWeight={900} letterSpacing="-0.01em">{vehicle.registrationNumber}</Typography>
              <Typography variant="caption" sx={{ opacity: .8 }}>{L('My Truck')}</Typography>
            </Stack>
            <Typography variant="caption" sx={{ opacity: .85, display: 'block' }}>{[vehicle.make, vehicle.model].filter(Boolean).join(' ') || L('Fleet vehicle')} · {L('Trailer')} {rich?.trailer?.registrationNumber || L('not hooked')}</Typography>
            {(hrEmployee?.name || driver?.displayName) && (
              <Typography variant="caption" sx={{ opacity: .75, display: 'block', mt: .3 }}>
                {hrEmployee?.name || driver?.displayName}{hrEmployee?.employee_code ? ` · ${hrEmployee.employee_code}` : ''}
              </Typography>
            )}
          </Box>
          <Stack spacing={1} alignItems={{ xs: 'flex-start', md: 'flex-end' }}>
            <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap alignItems="center">
              <Chip size="small" icon={<SpeedIcon sx={{ fontSize: '16px !important' }} />} sx={heroStatSx} label={`${n(vehicle.currentOdometer, 1)} km`} />
              <Chip size="small" icon={<FactCheckIcon sx={{ fontSize: '16px !important' }} />} sx={heroStatSx} label={`${L('Readiness')} ${rich?.readiness?.score ?? '—'}/100`} />
              <Chip size="small" icon={<LocalGasStationIcon sx={{ fontSize: '16px !important' }} />} sx={heroStatSx} label={`${n(fuel?.issuedLitres || fuel?.usedLitres, 0)}/${n(fuel?.allocatedLitres, 0)} L`} />
            </Stack>
            <Stack direction="row" spacing={.7}>
              <Button size="small" variant="outlined" startIcon={<SupportAgentIcon sx={{ fontSize: 15 }} />} sx={{ ...btnSx, minHeight: 30, fontSize: 12, color: '#fff', borderColor: 'rgba(255,255,255,.55)', '&:hover': { borderColor: '#fff', bgcolor: 'rgba(255,255,255,.12)' } }} onClick={() => navigate('/chat?with=coordinator')}>{L('Message coordinator')}</Button>
              <Button size="small" variant="outlined" sx={{ ...btnSx, minHeight: 30, fontSize: 12, color: '#fff', borderColor: 'rgba(255,255,255,.55)', '&:hover': { borderColor: '#fff', bgcolor: 'rgba(255,255,255,.12)' } }} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)}>{L('Truck 360')}</Button>
              <Button component="label" size="small" variant="contained" disableElevation startIcon={<PhotoCameraIcon sx={{ fontSize: 15 }} />} sx={{ ...btnSx, minHeight: 30, fontSize: 12, bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: 'rgba(255,255,255,.9)' } }}>{L('Photo')}<input hidden type="file" accept="image/*" onChange={(e) => uploadTruckPhoto(e.target.files?.[0])} /></Button>
            </Stack>
          </Stack>
        </Stack>
      </Box>
    </Card>

    {/* Driver self-service is part of the dashboard, backed by Fleet's authenticated payroll API. */}
    <SectionCard icon={<PaidIcon />} title={L('Pay, leave and requests')} sx={{ mb: 1.5 }}>
      {!selfPayroll ? <Alert severity="info" sx={denseAlertSx}>{L('Payroll and leave details are not linked to this driver profile yet.')}</Alert> : <>
        <Grid container spacing={1}>
          <Grid item xs={6} md={3}><InfoTile label={L('Current basic salary')} value={selfPayroll.salary ? money(selfPayroll.salary.basicSalary, selfPayroll.salary.currency) : L('Not available')} icon={<PaidIcon />} /></Grid>
          <Grid item xs={6} md={3}><InfoTile label={L('Latest net pay')} value={selfPayroll.payrollHistory?.[0] ? money(selfPayroll.payrollHistory[0].netPay, selfPayroll.payrollHistory[0].currency) : L('No paid payslip')} icon={<PrintIcon />} /></Grid>
          <Grid item xs={6} md={3}><InfoTile label={L('Loan balance')} value={money((selfPayroll.loans || []).filter((x) => !['SETTLED', 'REJECTED', 'CANCELLED'].includes(x.status)).reduce((s, x) => s + Number(x.outstanding || 0), 0))} icon={<PaidIcon />} /></Grid>
          <Grid item xs={6} md={3}><InfoTile label={L('Leave balances')} value={(selfPayroll.leaveBalances || []).map((b) => `${b.leaveType?.name || ''}: ${n(b.available, 1)}`).join(' · ') || L('No balances on file')} icon={<CalendarMonthIcon />} /></Grid>
        </Grid>
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 1.3 }}>
          <Button size="small" variant="contained" disableElevation sx={btnSx} onClick={() => setSelfDialog('leave')}>{L('Request leave')}</Button>
          <Button size="small" variant="outlined" sx={btnSx} onClick={() => setSelfDialog('advance')}>{L('Request salary advance')}</Button>
          <Button size="small" variant="outlined" sx={btnSx} onClick={() => setSelfDialog('loan')}>{L('Apply for loan')}</Button>
          {selfPayroll.payrollHistory?.[0] && <Button size="small" startIcon={<PrintIcon />} sx={btnSx} onClick={() => downloadPayslip(selfPayroll.payrollHistory[0].id)}>{L('Download latest payslip')}</Button>}
        </Stack>
        {!!selfPayroll.leaveRequests?.length && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{L('Latest leave request')}: {selfPayroll.leaveRequests[0].leaveType?.name} · {new Date(selfPayroll.leaveRequests[0].startDate).toLocaleDateString()} – {new Date(selfPayroll.leaveRequests[0].endDate).toLocaleDateString()} · {selfPayroll.leaveRequests[0].status}</Typography>}
      </>}
    </SectionCard>

    {rich?.readiness && <Alert severity={rich.readiness.eligible ? (rich.readiness.status === 'READY' ? 'success' : 'warning') : 'error'} sx={{ mb: 1, ...denseAlertSx }} action={<Button color="inherit" size="small" onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)} sx={{ ...btnSx, fontSize: 11.5 }}>{L('Truck 360')}</Button>}><strong>{L('Operational readiness')}: {readinessMeta(rich.readiness, lang).label} ({rich.readiness.score}/100).</strong> {rich.readiness.blockers?.[0]?.reason || rich.readiness.warnings?.[0]?.reason || L('Truck, driver, trailer and connected controls are clear.')}</Alert>}
    {(workspace?.sheqHolds || []).filter((h) => h.heldVehicleId).slice(0, 1).map((h) => (
      <Alert key={h.id} severity="error" sx={{ mb: 1, ...denseAlertSx }}>
        <strong>Truck on SHEQ hold:</strong> {h.reportNumber}{h.categoryLabel ? ` · ${h.categoryLabel}` : ''}. This truck cannot be given a new trip until SHEQ resolves the case.
      </Alert>
    ))}
    {activeRestriction && <Alert severity="error" sx={{ mb: 1, ...denseAlertSx }}><strong>{C(activeRestriction.newStatus)}:</strong> {activeRestriction.reason}{activeRestriction.progressNote ? ` — ${activeRestriction.progressNote}` : ''}</Alert>}

    {/* V33/V34 — trip overstay status + delay-explanation workflow for the driver */}
    {trip?.overstay?.configured && trip.overstay.status !== 'ON_TRACK' && trip.overstay.status !== 'NOT_STARTED' && (
      <Alert
        severity={trip.overstay.status === 'OVERSTAY' || trip.overstay.status === 'CRITICAL_OVERSTAY' ? 'error' : 'warning'}
        icon={(() => { const I = overstayMeta(trip.overstay.status).icon; return <I />; })()}
        action={trip.overstay.needsExplanation
          ? <Button color="inherit" size="small" variant="outlined" onClick={() => setDelayOpen(true)}>{L('Explain delay')}</Button>
          : null}
        sx={{ mb: 1, ...denseAlertSx, fontWeight: 700, alignItems: 'center' }}
      >
        {overstayMeta(trip.overstay.status).label}: {overstayLine(trip.overstay)}
        {trip.overstay.reviewStatus === 'PENDING_REVIEW' && ` — ${L('Explanation submitted, awaiting TC review')}.`}
        {trip.overstay.reviewStatus === 'ACCEPTED' && ` — ${L('Explanation accepted by TC')}.`}
        {trip.overstay.reviewStatus === 'RETURNED' && ` — ${L('TC asked for more detail')}: ${trip.overstay.reviewNote || ''}`}
      </Alert>
    )}

    {/* Next action + one-tap journey updates */}
    <Card sx={{ ...softCard, mb: 1.5, borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, 0.045) }}>
      <CardContent sx={{ p: 1.8, '&:last-child': { pb: 1.8 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1}>
          <Stack direction="row" spacing={1.2} alignItems="center">
            <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}>
              <EditRoadIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="caption" color="primary.main" fontWeight={900} sx={{ textTransform: 'uppercase', letterSpacing: '.04em' }}>{nextAction.title}</Typography>
              <Typography variant="body2" fontWeight={700} sx={{ fontSize: 13.5 }}>{nextAction.detail}</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center">
            {trip?.overstay?.configured && <OverstayBadge overstay={trip.overstay} />}
            {trip && <Button size="small" variant="contained" disableElevation onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap', minHeight: 32, fontSize: 12.5, px: 1.8 }}>{L('Journey update / check')}</Button>}
          </Stack>
        </Stack>

        {trip && <>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ my: 1.5 }}>
            <Chip label={L('Loaded tonnes') + ': ' + (trip.cargoMetrics?.loadedTonnes ?? trip.loadedTonnes ?? '—') + ' t'} />
            <Chip label={L('Offloaded tonnes') + ': ' + (trip.cargoMetrics?.offloadedTonnes ?? trip.offloadedTonnes ?? '—') + ' t'} />
            <Chip label={L('Tonnage difference') + ': ' + (trip.cargoMetrics?.varianceTonnage ?? '—') + ' t'} />
            <Chip color="primary" variant="outlined" label={'TAT: ' + (tatHours == null ? '—' : tatHours.toFixed(2) + ' h') + (trip.cargoMetrics?.tatRunning ? ' · ' + L('Running') : '')} />
          </Stack>
          <Typography variant="caption" color="text.secondary">{L('TAT: Loading to confirmed offloading. Difference: loaded minus offloaded.')}{trip.cargoMetrics?.tatStartSource === 'LOADED' ? ' ' + L('Loading start was not recorded; TAT uses the loaded time.') : ''}</Typography>

          <Divider sx={{ my: 1.6, borderColor: (t) => alpha(t.palette.primary.main, 0.15) }} />

          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '.04em', mb: 1, display: 'block' }}>{L('Journey progress')}</Typography>
          <Box sx={{ overflowX: 'auto', pb: .5 }}>
            <Stack direction="row" alignItems="flex-start" sx={{ minWidth: 560 }}>
              {quickActions.map(([status, label], i) => {
                const idx = STAGE_ORDER.indexOf(status);
                const done = idx < stageIdx;
                const isCurrent = idx === stageIdx;
                const clickable = !done && !isCurrent && !stageBusy;
                return (
                  <Stack key={status} direction="row" alignItems="flex-start" flex={i === quickActions.length - 1 ? '0 0 auto' : 1}>
                    <Stack alignItems="center" spacing={.6} sx={{ minWidth: 76, cursor: clickable ? 'pointer' : 'default' }} onClick={clickable ? () => quickJourneyUpdate(status) : undefined}>
                      <Box sx={{
                        width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800,
                        bgcolor: done ? 'success.main' : isCurrent ? 'primary.main' : 'background.paper',
                        color: done || isCurrent ? '#fff' : 'text.secondary',
                        border: done || isCurrent ? 'none' : '2px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.18),
                        boxShadow: isCurrent ? (t) => `0 0 0 4px ${alpha(t.palette.primary.main, 0.18)}` : 'none',
                        transition: 'transform .15s ease', '&:hover': clickable ? { transform: 'scale(1.08)' } : undefined,
                      }}>
                        {done || isCurrent ? <CheckCircleIcon sx={{ fontSize: 18 }} /> : i + 1}
                      </Box>
                      <Typography variant="caption" align="center" sx={{ fontSize: 11, lineHeight: 1.2, fontWeight: isCurrent ? 800 : 600, color: isCurrent ? 'primary.main' : done ? 'text.primary' : 'text.secondary' }}>{label}</Typography>
                    </Stack>
                    {i < quickActions.length - 1 && <Box sx={{ flex: 1, height: 2, mt: 1.9, mx: .5, borderRadius: 1, bgcolor: (t) => done ? t.palette.success.main : alpha(t.palette.text.primary, 0.15) }} />}
                  </Stack>
                );
              })}
            </Stack>
          </Box>

          <Divider sx={{ my: 1.6, borderColor: (t) => alpha(t.palette.primary.main, 0.15) }} />

          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '.04em', mb: 1, display: 'block' }}>{L('Quick actions')}</Typography>
          <Stack direction="row" flexWrap="wrap" useFlexGap sx={{ gap: 1 }}>
            <Button size="small" variant="contained" disableElevation startIcon={<Inventory2Icon sx={{ fontSize: 16 }} />} sx={{ ...pillSx, bgcolor: undefined }} onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)}>{L('Delivery / POD')}</Button>
            <Button size="small" color="warning" variant="outlined" startIcon={<ReportProblemIcon sx={{ fontSize: 16 }} />} sx={pillSx} onClick={() => navigate('/report')}>{L('Report Problem')}</Button>
            <Button size="small" color="error" variant="contained" disableElevation startIcon={<SupportAgentIcon sx={{ fontSize: 16 }} />} sx={{ ...pillSx, bgcolor: undefined }} onClick={openRoadsideAssistance}>{L('Road Assistance')}</Button>
            <Button size="small" variant="outlined" startIcon={<SpeedIcon sx={{ fontSize: 16 }} />} sx={pillSx} onClick={() => { setOdometer({ value: vehicle.currentOdometer || '', note: '' }); setOdometerOpen(true); }}>{L('Update Mileage')}</Button>
          </Stack>
        </>}
      </CardContent>
    </Card>

    {/* Everything else lives behind tabs so only one section is on screen at a time */}
    <Card sx={{ ...softCard, mb: 2.2, overflow: 'hidden' }}>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{
        px: 1, minHeight: 46, bgcolor: (t) => alpha(t.palette.text.primary, 0.02),
        '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 46, borderRadius: 2, mx: .3, my: .5, fontSize: 13, color: 'text.secondary' },
        '& .MuiTab-root.Mui-selected': { color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) },
        '& .MuiTabs-indicator': { display: 'none' },
      }}>
        {TABS.map((label) => <Tab key={label} label={label} disableRipple />)}
      </Tabs>
      <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
      <CardContent>

        {tab === 0 && <Stack spacing={1.6}>
          {/* Current trip identity */}
          <Card sx={{ ...softCard, bgcolor: (t) => alpha(t.palette.text.primary, 0.015) }}>
            <CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center"><RouteIcon color="primary" fontSize="small" /><Typography variant="subtitle2" fontWeight={900} letterSpacing="-0.01em">{L('Current trip')}</Typography></Stack>
                  <Typography variant="h6" fontWeight={900} sx={{ mt: .5 }}>{trip?.number || L('No active trip')}</Typography>
                  <Typography variant="body2" color="text.secondary">{trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : L('Your next assigned trip will appear here.')}</Typography>
                </Box>
                {trip && <Chip label={tStatus(trip.status)} sx={chipSx(tripStatusColor(trip.status))} />}
              </Stack>
            </CardContent>
          </Card>

          {trip && <>
            <SectionCard icon={<Inventory2Icon fontSize="small" />} title={L('Trip details')}>
              <Grid container spacing={1.2}>
                <Grid item xs={6} md={3}><InfoTile icon={<PersonIcon fontSize="inherit" />} label={L('Client')} value={trip.client?.name} /></Grid>
                <Grid item xs={6} md={3}><InfoTile icon={<Inventory2Icon fontSize="inherit" />} label={L('Cargo')} value={trip.cargoDescription || trip.cargoCategory} /></Grid>
                <Grid item xs={6} md={3}><InfoTile icon={<ScaleIcon fontSize="inherit" />} label={L('Loaded tonnes')} value={trip.loadedTonnes ? `${n(trip.loadedTonnes, 2)} t` : '—'} /></Grid>
                <Grid item xs={6} md={3}><InfoTile icon={<ScaleIcon fontSize="inherit" />} label={L('Offloaded tonnes')} value={trip.offloadedTonnes ? `${n(trip.offloadedTonnes, 2)} t` : '—'} /></Grid>
                {trip.loadedTonnes && trip.offloadedTonnes && <Grid item xs={6} md={3}><InfoTile icon={<ScaleIcon fontSize="inherit" />} label={L('Tonnage difference')} value={`${n(Number(trip.loadedTonnes) - Number(trip.offloadedTonnes), 2)} t`} /></Grid>}
                <Grid item xs={6} md={3}><InfoTile icon={<RouteIcon fontSize="inherit" />} label={L('Route distance')} value={`${n(trip.standardDistanceKm || trip.route?.distanceKm)} km`} /></Grid>
                <Grid item xs={6} md={3}><InfoTile icon={<PaidIcon fontSize="inherit" />} label={L('Mileage received')} value={money(trip.mileage?.paid, trip.mileage?.currency)} /></Grid>
              </Grid>
            </SectionCard>

            <SectionCard icon={<CalendarMonthIcon fontSize="small" />} title={L('Milestones')}>
              <Grid container spacing={1.2}>
                <Grid item xs={6} md={3}><InfoTile label={L('Dispatch')} value={dt(trip.milestones?.dispatchAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Loaded')} value={dt(trip.milestones?.loadedAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Border arrival')} value={dt(trip.milestones?.borderArrivalAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Border exit')} value={dt(trip.milestones?.borderExitAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Offloading site')} value={dt(trip.milestones?.offloadingSiteArrivalAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Offloading')} value={dt(trip.milestones?.offloadingStartAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Offloaded')} value={dt(trip.milestones?.offloadingEndAt, lang)} /></Grid>
                <Grid item xs={6} md={3}><InfoTile label={L('Expected arrival')} value={dt(trip.expectedArrival, lang)} /></Grid>
              </Grid>
            </SectionCard>

            <SectionCard icon={<LocalGasStationIcon fontSize="small" />} title={L('Fuel')}>
              {!!trip?.fuelPoints?.length && <Alert severity="info" icon={<LocalGasStationIcon />} sx={{ mb: 1.5, borderRadius: 2.5 }}><b>{L('Next refuelling point')}:</b> {trip.fuelPoints[0].locationName}{trip.fuelPoints[0].stationName ? ` · ${trip.fuelPoints[0].stationName}` : ''}{trip.fuelPoints[0].expectedLitres ? ` · ${n(trip.fuelPoints[0].expectedLitres, 0)} L` : ''}. {L('See the full refuelling plan below.')}</Alert>}
              <Stack direction="row" spacing={2} alignItems="center">
                <Box sx={{ width: 84, height: 84, position: 'relative', flexShrink: 0 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={[{ name: L('Used'), value: fuel?.issuedLitres || fuel?.usedLitres || 0 }, { name: L('Remaining'), value: Math.max(fuel?.remainingLitres || 0, 0.0001) }]} dataKey="value" innerRadius={28} outerRadius={40} startAngle={90} endAngle={-270} stroke="none">
                        <Cell fill={theme.palette.primary.main} />
                        <Cell fill={alpha(theme.palette.text.primary, 0.08)} />
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={900}>{fuel?.percentage || 0}%</Typography>
                  </Box>
                </Box>
                <Box flex={1}>
                  <Typography fontWeight={800} sx={{ fontSize: 13.5 }}>{L('Fuel consumption on this route')}</Typography>
                  <Typography variant="h6" fontWeight={900}>{n(fuel?.issuedLitres || fuel?.usedLitres, 0)} <Typography component="span" variant="body2" color="text.secondary">/ {n(fuel?.allocatedLitres, 0)} L {L('allocated')}</Typography></Typography>
                  <Typography variant="caption" color="text.secondary">{n(fuel?.remainingLitres, 0)} L {L('remaining')}</Typography>
                </Box>
              </Stack>
            </SectionCard>
          </>}

          {/* Secondary actions */}
          <SectionCard title={L('More actions')}>
            <Grid container spacing={1.4}>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="contained" disableElevation startIcon={<FactCheckIcon />} disabled={!trip || driverBlocked} onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Journey update / check')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<LocalGasStationIcon />} disabled={!trip || driverBlocked} onClick={() => navigate('/fleet/fuel')} sx={btnSx}>{L('Fuel request')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<ReportProblemIcon />} onClick={() => navigate(`/report?serviceArea=WORKSHOP&vehicleId=${vehicle.id}${trip ? `&tripId=${trip.id}` : ''}`)} sx={btnSx}>{L('Report truck issue')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<InventoryIcon />} disabled={driverBlocked || !catalog.length} onClick={() => setRequestOpen(true)} sx={btnSx}>{L('Request Workshop item')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<SpeedIcon />} onClick={() => { setOdometer({ value: vehicle.currentOdometer ?? '', note: '' }); setOdometerOpen(true); }} sx={btnSx}>{L('Update dashboard mileage')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<PrintIcon />} onClick={() => printPdf(`/fleet/vehicles/${vehicle.id}/operational-report.pdf`, `${vehicle.registrationNumber}-operational.pdf`)} sx={btnSx}>{L('Truck report')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<HistoryIcon />} onClick={() => printPdf(`/fleet/vehicles/${vehicle.id}/trip-history-report.pdf`, `${vehicle.registrationNumber}-trip-history.pdf`)} sx={btnSx}>{L('Trip history report')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<BuildIcon />} onClick={() => setTab(3)} sx={btnSx}>{L('Maintenance history')}</Button></Grid>
              <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="outlined" startIcon={<LocalShippingIcon />} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}/360`)} sx={btnSx}>{L('Open Truck 360')}</Button></Grid>
            </Grid>
          </SectionCard>

          <SectionCard icon={<LocationOnIcon fontSize="small" />} title={L('Current location')}>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <Box>
                <Typography>{rich?.currentLocation?.label || (rich?.currentLocation?.gpsLat ? `${rich.currentLocation.gpsLat}, ${rich.currentLocation.gpsLng}` : L('Not yet reported'))}</Typography>
                <Typography variant="caption" color="text.secondary">{rich?.currentLocation?.at ? `${L('Updated')} ${dt(rich.currentLocation.at, lang)}` : L('Submit a journey update to share your current location with Fleet.')}</Typography>
              </Box>
            </Stack>
          </SectionCard>

          {!!trip?.fuelPoints?.length && <SectionCard icon={<LocalGasStationIcon fontSize="small" />} title={L('My refuelling plan')}>
            <Grid container spacing={1}>{trip.fuelPoints.map((p) => <Grid item xs={12} sm={6} md={4} key={p.id}><Box sx={softBox}><Typography fontWeight={800}>{p.sequence}. {p.locationName}</Typography><Typography variant="body2" color="text.secondary">{p.stationName || L('Station not specified')} · {p.expectedLitres ? `${n(p.expectedLitres, 0)} L` : L('Litres as allocated')}</Typography></Box></Grid>)}</Grid>
          </SectionCard>}

          {!!issuedWorkshopItems.length && <SectionCard icon={<BuildIcon fontSize="small" />} title={L('Workshop items issued to me')}>
            <Stack spacing={1}>{issuedWorkshopItems.slice(0, 8).map((r) => <Stack key={r.id} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={750}>{r.item?.name}</Typography><Typography variant="caption" color="text.secondary">{L('Issued')} {r.quantityIssued} {r.item?.unit || L('pcs')}{r.returnRequired ? ` · ${L('Return required')}` : ''}</Typography></Box><Chip size="small" label={C(r.status)} sx={chipSx(requestColor(r.status))} /></Stack>)}</Stack>
          </SectionCard>}

          {!!activeRequests.length && <SectionCard icon={<Inventory2Icon fontSize="small" />} title={L('My open Workshop requests')}>
            <Stack spacing={1}>{activeRequests.slice(0, 8).map((r) => <Stack key={r.id} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={750}>{r.item?.name}</Typography><Typography variant="caption" color="text.secondary">{L('Requested')} {r.quantityRequested} · {L('Issued')} {r.quantityIssued || 0} · {r.reason}</Typography></Box><Chip size="small" label={C(r.status)} sx={chipSx(requestColor(r.status))} /></Stack>)}</Stack>
          </SectionCard>}
        </Stack>}

        {tab === 1 && <ComplianceAwareness title={L('My Truck & Trailer Compliance')} />}

        {tab === 2 && (!rich?.tripHistory?.length ? <EmptyState title={L('No completed trips')} subtitle={L('Your assigned truck trip history will appear here.')} /> : <Stack spacing={1}>
          {rich.tripHistory.map((t) => (
            <Box
              key={t.id} sx={{ ...softBox, cursor: 'pointer', transition: '.15s ease', '&:hover': { borderColor: (th) => alpha(th.palette.primary.main, 0.4), bgcolor: (th) => alpha(th.palette.primary.main, 0.04) } }}
              onClick={() => navigate(`/fleet/driver/trip-history?open=${t.id}`)}
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                <Box><Typography fontWeight={900}>{t.number} · {t.origin || '—'} → {t.destination || '—'}</Typography><Typography variant="body2" color="text.secondary">{t.route?.name || L('Custom route')} · {t.client?.name || L('Client not recorded')} · {t.cargoDescription || L('Cargo not recorded')}</Typography></Box>
                <Chip size="small" label={tStatus(t.status)} sx={chipSx(tripStatusColor(t.status))} />
              </Stack>
            </Box>
          ))}
          <Button size="small" variant="outlined" sx={{ ...btnSx, alignSelf: 'flex-start' }} onClick={() => navigate('/fleet/driver/trip-history')}>{L('View full trip history')}</Button>
        </Stack>)}

        {tab === 3 && <Stack spacing={2}>
          <Grid container spacing={1.3}>
            <Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Workshop jobs')} value={n(rich?.maintenance?.summary?.totalJobs, 0)} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Open jobs')} value={n(rich?.maintenance?.summary?.openJobs, 0)} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<BuildIcon />} label={L('Downtime')} value={`${n(rich?.maintenance?.summary?.downtimeHours, 1)} h`} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<PaidIcon />} label={L('Repair cost')} value={money(rich?.maintenance?.summary?.totalCost, rich?.maintenance?.summary?.currency)} /></Grid>
          </Grid>

          {!!rich?.maintenance?.summary?.totalJobs && (
            <Card sx={{ ...softCard }}><CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
              <Stack direction="row" spacing={2} alignItems="center">
                <Box sx={{ width: 88, height: 88, position: 'relative', flexShrink: 0 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={[
                          { name: L('Open'), value: rich.maintenance.summary.openJobs || 0 },
                          { name: L('Closed'), value: Math.max((rich.maintenance.summary.totalJobs || 0) - (rich.maintenance.summary.openJobs || 0), 0) },
                        ]}
                        dataKey="value" innerRadius={30} outerRadius={42} startAngle={90} endAngle={-270} stroke="none"
                      >
                        <Cell fill={theme.palette.warning.main} />
                        <Cell fill={theme.palette.success.main} />
                      </Pie>
                      <ChartTooltip />
                    </PieChart>
                  </ResponsiveContainer>
                  <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={900}>{n(rich.maintenance.summary.totalJobs, 0)}</Typography>
                  </Box>
                </Box>
                <Stack spacing={.5}>
                  <Typography variant="subtitle2" fontWeight={900}>{L('Job status split')}</Typography>
                  <Stack direction="row" spacing={.6} alignItems="center"><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: 'warning.main' }} /><Typography variant="caption" color="text.secondary">{L('Open')} · {n(rich.maintenance.summary.openJobs, 0)}</Typography></Stack>
                  <Stack direction="row" spacing={.6} alignItems="center"><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: 'success.main' }} /><Typography variant="caption" color="text.secondary">{L('Closed')} · {n(Math.max((rich.maintenance.summary.totalJobs || 0) - (rich.maintenance.summary.openJobs || 0), 0), 0)}</Typography></Stack>
                </Stack>
              </Stack>
            </CardContent></Card>
          )}

          {!rich?.maintenance?.timeline?.length ? <EmptyState title={L('No maintenance history')} subtitle={L('Workshop jobs, defects and failed checks will appear here.')} /> : <Stack spacing={1}>{rich.maintenance.timeline.slice(0, 30).map((x) => <Box key={x.id} sx={{ p: 1.2, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>{x.title}</Typography><Typography variant="caption" color="text.secondary">{dt(x.at, lang)}</Typography></Stack><Typography variant="body2" color="text.secondary">{x.detail || C(x.type)}</Typography></Box>)}</Stack>}
        </Stack>}

        {tab === 4 && <Stack spacing={2}>
          <Grid container spacing={1.3}>
            <Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Loaded average')} value={rich?.fuelEfficiency?.loaded?.kmPerLitre ? `${n(rich.fuelEfficiency.loaded.kmPerLitre, 2)} km/L` : L('Building data')} sub={`${n(rich?.fuelEfficiency?.loaded?.segments, 0)} ${L('segments')}`} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Empty average')} value={rich?.fuelEfficiency?.empty?.kmPerLitre ? `${n(rich.fuelEfficiency.empty.kmPerLitre, 2)} km/L` : L('Building data')} sub={`${n(rich?.fuelEfficiency?.empty?.segments, 0)} ${L('segments')}`} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<LocalGasStationIcon />} label={L('Overall average')} value={rich?.fuelEfficiency?.overall?.kmPerLitre ? `${n(rich.fuelEfficiency.overall.kmPerLitre, 2)} km/L` : L('Building data')} /></Grid>
            <Grid item xs={6} md={3}><Metric icon={<RouteIcon />} label={L('Routes analysed')} value={n(rich?.routeFuelEfficiency?.length, 0)} /></Grid>
          </Grid>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Loaded/empty efficiency is calculated from odometer-to-refuel segments. Mark the truck as LOADED or EMPTY when submitting fuel/journey records to improve accuracy.')}</Alert>

          {(rich?.fuelEfficiency?.loaded?.kmPerLitre || rich?.fuelEfficiency?.empty?.kmPerLitre || rich?.fuelEfficiency?.overall?.kmPerLitre) && (
            <Card sx={{ ...softCard }}><CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
              <Typography variant="subtitle2" fontWeight={900} sx={{ mb: 1 }}>{L('Loaded vs empty vs overall (km/L)')}</Typography>
              <ResponsiveContainer width="100%" height={160}>
                <BarChart
                  data={[
                    { name: L('Loaded'), kmL: rich?.fuelEfficiency?.loaded?.kmPerLitre || 0 },
                    { name: L('Empty'), kmL: rich?.fuelEfficiency?.empty?.kmPerLitre || 0 },
                    { name: L('Overall'), kmL: rich?.fuelEfficiency?.overall?.kmPerLitre || 0 },
                  ]}
                  margin={{ top: 8, right: 10, left: -18, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <ChartTooltip formatter={(v) => `${n(v, 2)} km/L`} />
                  <Bar dataKey="kmL" name="km/L" fill={theme.palette.primary.main} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent></Card>
          )}

          {!!rich?.routeFuelEfficiency?.length && (
            <Card sx={{ ...softCard }}><CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
              <Typography variant="subtitle2" fontWeight={900} sx={{ mb: 1 }}>{L('Efficiency by route (km/L)')}</Typography>
              <ResponsiveContainer width="100%" height={Math.max(140, rich.routeFuelEfficiency.slice(0, 8).length * 34)}>
                <BarChart data={rich.routeFuelEfficiency.slice(0, 8)} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={theme.palette.divider} />
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="routeName" width={110} tick={{ fontSize: 10.5 }} />
                  <ChartTooltip formatter={(v) => `${n(v, 2)} km/L`} />
                  <Bar dataKey="kmPerLitre" name="km/L" fill={theme.palette.secondary.main} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent></Card>
          )}

          {!rich?.routeFuelEfficiency?.length ? <EmptyState title={L('No route fuel history')} subtitle={L('Route averages will build automatically from completed trips and fuel records.')} /> : <Stack spacing={1}>{rich.routeFuelEfficiency.map((r) => <Stack key={r.routeId || r.routeName} direction="row" justifyContent="space-between" sx={softBox}><Box><Typography fontWeight={800}>{r.routeName}</Typography><Typography variant="caption" color="text.secondary">{r.trips} {L('trips')} · {n(r.distanceKm, 0)} km · {n(r.litres, 0)} L</Typography></Box><Typography fontWeight={900}>{r.kmPerLitre ? `${n(r.kmPerLitre, 2)} km/L` : '—'}</Typography></Stack>)}</Stack>}
        </Stack>}

        {tab === 5 && (!rich?.odometerHistory?.length ? <EmptyState title={L('No dashboard mileage history')} subtitle={L('Every odometer update will appear here with its source and time.')} /> : <Stack spacing={1}>{rich.odometerHistory.map((o) => <Stack key={o.id} direction="row" justifyContent="space-between" sx={{ p: 1.2, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}><Box><Typography fontWeight={850}>{n(o.odometer, 1)} km</Typography><Typography variant="caption" color="text.secondary">{C(o.source)}{o.note ? ` · ${o.note}` : ''}</Typography></Box><Typography variant="caption" color="text.secondary">{dt(o.createdAt, lang)}</Typography></Stack>)}</Stack>)}

        {tab === 6 && <Stack spacing={2.5}>
          {/* HR identity — source: HR/Payroll system */}
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" mb={1.2}><BadgeIcon color="primary" fontSize="small" /><Typography variant="subtitle2" fontWeight={900} letterSpacing="-0.01em">{L('HR / Payroll identity')}</Typography><Chip size="small" label="HR system" sx={{ ...chipSx('primary'), fontSize: 10 }} /></Stack>
            <Stack direction="row" spacing={1.5} alignItems="center" mb={1.2}>
              <Avatar src={driver?.profilePhotoUrl || undefined} sx={{ width: 56, height: 56 }}><PersonIcon /></Avatar>
              <Box>
                <Typography variant="h6" fontWeight={900}>{hrEmployee?.name || driver?.displayName || employee?.firstName || L('Driver')}</Typography>
                <Typography variant="body2" color="text.secondary">{hrEmployee?.job_title || driver?.jobTitle || L('Driver')}</Typography>
              </Box>
            </Stack>
            <Grid container spacing={1.5} sx={{ maxWidth: 520 }}>
              <Grid item xs={6}><Info label={L('Employee code')} value={hrEmployee?.employee_code || L('Not linked')} /></Grid>
              <Grid item xs={6}><Info label={L('Coordinator')} value={coordinator ? `${coordinator.firstName} ${coordinator.lastName}` : L('Not assigned')} /></Grid>
            </Grid>
            {!hrEmployee && <Alert severity="info" sx={{ mt: 1.2, ...denseAlertSx }}>{L('HR record not linked yet. Contact HR to set your employee code.')}</Alert>}
          </Box>

          <Divider />

          {/* Fleet operational profile — source: Fleet system */}
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" mb={1.2}><LocalShippingIcon color="action" fontSize="small" /><Typography variant="subtitle2" fontWeight={900} letterSpacing="-0.01em">{L('Fleet profile')}</Typography><Chip size="small" label={L('Fleet system')} sx={{ ...chipSx('default'), fontSize: 10 }} /></Stack>
            <Grid container spacing={1.5} sx={{ maxWidth: 520 }}>
              <Grid item xs={6}><Info label={L('Licence')} value={driver?.licenceNumber} /></Grid>
              <Grid item xs={6}><Info label={L('Class')} value={driver?.licenceClass} /></Grid>
              <Grid item xs={12}><Info label={L('Passport')} value={driver?.passportNumber || L('Not provided')} /></Grid>
              <Grid item xs={6}><Info label={L('Phone')} value={driver?.phone || employee?.personalPhone || L('Not provided')} /></Grid>
              <Grid item xs={6}><Info label={L('Current truck')} value={vehicle?.registrationNumber || L('None assigned')} /></Grid>
            </Grid>
            <Stack direction="row" spacing={1} mt={1.8} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="contained" disableElevation startIcon={<BadgeIcon />} onClick={editProfile} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Update my Fleet details')}</Button>
              {coordinator && <Button size="small" variant="outlined" startIcon={<SupportAgentIcon />} onClick={() => navigate('/chat?with=coordinator')} sx={btnSx}>{L('Message coordinator')}</Button>}
              <Button size="small" startIcon={<PasswordIcon />} onClick={() => navigate('/profile')} sx={btnSx}>{L('Change password')}</Button>
            </Stack>
          </Box>

          <Divider />

          {/* Truck assignment history — source: Fleet system */}
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" mb={1.2}><HistoryIcon color="action" fontSize="small" /><Typography variant="subtitle2" fontWeight={900} letterSpacing="-0.01em">{L('Truck assignment history')}</Typography><Chip size="small" label={L('Fleet system')} sx={{ ...chipSx('default'), fontSize: 10 }} /></Stack>
            {!truckHistory.length
              ? <Alert severity="info" sx={denseAlertSx}>{L('No truck assignment history yet. When Fleet assigns you a truck it will appear here.')}</Alert>
              : <Stack spacing={.9}>
                  {truckHistory.map((a) => (
                    <Stack key={a.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ ...softBox, gap: .5 }}>
                      <Box>
                        <Stack direction="row" spacing={.8} alignItems="center">
                          <LocalShippingIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
                          <Typography fontWeight={850} variant="body2">{a.vehicle?.registrationNumber || '—'}</Typography>
                          {a.isCurrent && <Chip size="small" label={L('Current')} sx={chipSx('success')} />}
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          {a.vehicle?.make ? `${a.vehicle.make} ${a.vehicle.model || ''}`.trim() : L('Fleet vehicle')}
                          {a.assignedBy ? ` · ${L('Assigned by')} ${a.assignedBy}` : ''}
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: { sm: 'right' } }}>
                        <Typography variant="caption" fontWeight={800} display="block">
                          {new Date(a.assignedAt).toLocaleDateString()} {a.unassignedAt ? `→ ${new Date(a.unassignedAt).toLocaleDateString()}` : `→ ${L('present')}`}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">{a.days} {L('day(s)')}{a.reason ? ` · ${a.reason}` : ''}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
            }
          </Box>
        </Stack>}

      </CardContent>
    </Card>

    {/* Mandatory post-trip truck condition check */}
    <PostTripChecklistDialog
      inspection={pendingInspection ? { ...pendingInspection, vehicle: pendingInspection.vehicle || vehicle } : null}
      L={L}
      onDone={async () => { setPendingInspection(null); await load(); }}
    />

    <Dialog open={!!selfDialog} onClose={() => !selfBusy && setSelfDialog('')} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{selfDialog === 'leave' ? L('Request leave') : selfDialog === 'advance' ? L('Request salary advance') : L('Apply for loan')}</DialogTitle>
      <DialogContent dividers><Stack spacing={2} sx={{ pt: .5 }}>
        {selfDialog === 'leave' ? <>
          <TextField select required fullWidth label={L('Leave type')} value={selfForm.leaveTypeId} onChange={(e) => setSelfForm((f) => ({ ...f, leaveTypeId: e.target.value }))}>
            {(selfPayroll?.leaveTypes || []).map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
          </TextField>
          <TextField type="date" required InputLabelProps={{ shrink: true }} fullWidth label={L('Start date')} value={selfForm.startDate} onChange={(e) => setSelfForm((f) => ({ ...f, startDate: e.target.value }))} />
          <TextField type="date" required InputLabelProps={{ shrink: true }} fullWidth label={L('End date')} value={selfForm.endDate} onChange={(e) => setSelfForm((f) => ({ ...f, endDate: e.target.value }))} />
        </> : <>
          {selfDialog === 'loan' && <TextField select required fullWidth label={L('Loan type')} value={selfForm.loanTypeId} onChange={(e) => setSelfForm((f) => ({ ...f, loanTypeId: e.target.value }))}>{(selfPayroll?.loanTypes || []).map((x) => <MenuItem key={x.id} value={x.id}>{x.name}{x.requiresGuarantor ? ` · ${L('Guarantor required')}` : ''}</MenuItem>)}</TextField>}
          <TextField required type="number" inputProps={{ min: 1 }} fullWidth label={L('Amount')} value={selfForm.amount} onChange={(e) => setSelfForm((f) => ({ ...f, amount: e.target.value }))} />
          <TextField select fullWidth label={L('Recovery periods')} value={selfForm.numberOfInstallments} onChange={(e) => setSelfForm((f) => ({ ...f, numberOfInstallments: e.target.value }))}>{Array.from({ length: selfDialog === 'loan' ? Math.min(Number(selfPayroll?.loanTypes?.find((x) => x.id === selfForm.loanTypeId)?.maxInstallments || 24), 48) : 24 }, (_, i) => i + 1).map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}</TextField>
          {selfDialog === 'loan' && selfPayroll?.loanTypes?.find((x) => x.id === selfForm.loanTypeId)?.requiresGuarantor && <><TextField required fullWidth label={L('Guarantor name')} value={selfForm.guarantorName} onChange={(e) => setSelfForm((f) => ({ ...f, guarantorName: e.target.value }))} /><TextField required fullWidth label={L('Guarantor phone')} value={selfForm.guarantorPhone} onChange={(e) => setSelfForm((f) => ({ ...f, guarantorPhone: e.target.value }))} /></>}
        </>}
        <TextField required multiline minRows={3} fullWidth label={L('Reason')} value={selfForm.reason} onChange={(e) => setSelfForm((f) => ({ ...f, reason: e.target.value }))} />
        {selfDialog === 'leave' && selfPayroll?.leaveRequests?.length > 0 && <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Recent request')}: {selfPayroll.leaveRequests[0].status}</Alert>}
      </Stack></DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setSelfDialog('')} disabled={selfBusy} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={selfBusy || !selfForm.reason.trim() || (selfDialog === 'leave' && (!selfForm.leaveTypeId || !selfForm.startDate || !selfForm.endDate)) || (selfDialog !== 'leave' && (!selfForm.amount || (selfDialog === 'loan' && !selfForm.loanTypeId)))} onClick={submitSelfRequest} sx={btnSx}>{selfBusy ? L('Sending…') : L('Submit request')}</Button></DialogActions>
    </Dialog>

    {/* Profile dialog */}
    <Dialog open={profileOpen} onClose={() => setProfileOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}><DialogTitle sx={{ fontWeight: 900 }}>{L('Update my Fleet details')}</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{ borderRadius: 3 }}>{L("Your Fleet display name and contact are operational details. HR's legal employee name stays unchanged. When Fleet assigns a different driver to this truck, that driver's profile becomes visible automatically.")}</Alert><Stack direction="row" spacing={2} alignItems="center"><Avatar src={profile.profilePhotoUrl || undefined} sx={{ width: 72, height: 72 }}><PersonIcon /></Avatar><Button component="label" startIcon={<PhotoCameraIcon />} sx={btnSx}>{L('Change profile photo')}<input hidden type="file" accept="image/*" onChange={(e) => uploadDriverPhoto(e.target.files?.[0])} /></Button></Stack><Grid container spacing={2}><Grid item xs={12} sm={6}><TextField fullWidth label={L('Name shown in Fleet')} value={profile.operationalName || ''} onChange={(e) => setProfile((f) => ({ ...f, operationalName: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Phone number')} value={profile.operationalPhone || ''} onChange={(e) => setProfile((f) => ({ ...f, operationalPhone: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Licence number')} value={profile.licenceNumber || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Licence class')} value={profile.licenceClass || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" InputLabelProps={{ shrink: true }} fullWidth label={L('Licence expiry')} value={profile.licenceExpiry || ''} onChange={(e) => setProfile((f) => ({ ...f, licenceExpiry: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Passport number')} value={profile.passportNumber || ''} onChange={(e) => setProfile((f) => ({ ...f, passportNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" InputLabelProps={{ shrink: true }} fullWidth label={L('Passport expiry')} value={profile.passportExpiry || ''} onChange={(e) => setProfile((f) => ({ ...f, passportExpiry: e.target.value }))} /></Grid></Grid></Stack></DialogContent><DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setProfileOpen(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveProfile} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Saving…') : L('Save my details')}</Button></DialogActions></Dialog>

    {/* Mark truck loaded — one actual loaded-tonnes value, entered by the driver */}
    <Dialog open={loadedTonnesOpen} onClose={() => !saving && setLoadedTonnesOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Truck Loaded')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Enter the actual tonnes now loaded on the truck. This is the single journey tonnage value; there is no separate expected tonnage.')}</Alert>
          <TextField autoFocus fullWidth required type="number" label={L('Loaded tonnes')} value={loadedTonnesInput} onChange={(e) => setLoadedTonnesInput(e.target.value)} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={L('Example: 32.5')} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={() => setLoadedTonnesOpen(false)} disabled={saving} sx={btnSx}>{L('Cancel')}</Button>
        <Button variant="contained" disableElevation disabled={saving || !loadedTonnesInput} onClick={submitLoadedTonnes} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? L('Saving…') : L('Confirm Loaded')}</Button>
      </DialogActions>
    </Dialog>

    {/* Offloading — driver records actual delivered/offloaded tonnes once. */}
    <Dialog open={offloadingOpen} onClose={() => !saving && setOffloadingOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{L('Record Offloading')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ borderRadius: 3 }}>{L('Enter the actual tonnes offloaded at the destination. FleetOps will compare this with the loaded tonnes from journey start and calculate the difference automatically.')}</Alert>
          <Typography variant="body2">{L('Confirm only after offloading is finished. Saving records the completion time and stops TAT.')}</Typography>
          <Box sx={{ p: 1.3, borderRadius: 3, bgcolor: 'action.hover' }}><Typography variant="caption" color="text.secondary">{L('Loaded at journey start')}</Typography><Typography variant="h6" fontWeight={900}>{trip?.loadedTonnes ? `${n(trip.loadedTonnes, 2)} t` : '—'}</Typography></Box>
          <TextField autoFocus fullWidth required type="number" label={L('Offloaded tonnes')} value={offloadedTonnes} onChange={(e) => setOffloadedTonnes(e.target.value)} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={offloadedTonnes && trip?.loadedTonnes ? `${L('Calculated difference')}: ${(Number(trip.loadedTonnes) - Number(offloadedTonnes || 0)).toFixed(2)} t` : L('Enter the weighbridge / delivery tonnage')} />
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
