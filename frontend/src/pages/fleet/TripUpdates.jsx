/*
 * A trip's daily truck checks and journey updates: the trip at a glance, its
 * dates, every update the driver (or TC on the driver's behalf) has sent,
 * and the form to add one. Breakdowns go to Workshop, failed checks to SHEQ.
 */
import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, DialogContent, FormControlLabel, Grid, IconButton, MenuItem, Skeleton, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import CalendarIcon from '@mui/icons-material/EventNoteOutlined';
import UpdatesIcon from '@mui/icons-material/FactCheckOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import FlagIcon from '@mui/icons-material/SportsScoreRounded';
import ShieldIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import TripMilestones from '../../components/fleet/TripMilestones.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx } from './_ui.jsx';
import IssueFuelDialog from '../../components/fleet/IssueFuelDialog.jsx';
import TripFuelCard from '../../components/fleet/TripFuelCard.jsx';
import TripControlPanel from '../../components/fleet/TripControlPanel.jsx';
import TripProfitCard from '../../components/fleet/TripProfitCard.jsx';
import { TripMileageCard } from '../../components/fleet/MileagePaidDialog.jsx';
import ShipmentExpenseDialog from './cargo/ShipmentExpenseDialog.jsx';
import { ShipmentActivity } from './cargo/ShipmentParts.jsx';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';

const DAILY_STATUSES = ['PREPARING_DEPARTURE', 'LOADING', 'LOADED', 'STARTED_JOURNEY', 'AT_CHECKPOINT', 'AT_REFUELLING', 'BORDER_ARRIVAL', 'BORDER_EXIT', 'DELAYED', 'BREAKDOWN', 'WAITING_CLIENT', 'ARRIVED', 'ARRIVED_OFFLOADING_SITE', 'OFFLOADING', 'DELIVERY_COMPLETED', 'RETURNING', 'TRIP_COMPLETED'];
const CONDITIONS = ['GOOD', 'ATTENTION', 'CRITICAL'];
const CONDITION_TONE = { GOOD: 'success', ATTENTION: 'warning', CRITICAL: 'error' };
const CHECKS = [
  ['tyreCondition', 'Tyres'], ['engineCondition', 'Engine'], ['engineOilLevel', 'Engine oil'], ['coolantLevel', 'Coolant'], ['brakeCondition', 'Brakes'],
  ['lightsCondition', 'Lights'], ['batteryCondition', 'Battery'], ['mirrorsCondition', 'Mirrors'], ['hornCondition', 'Horn'],
];
const SAFETY_KIT = [['fireExtinguisherPresent', 'Fire extinguisher'], ['warningTrianglePresent', 'Warning triangle'], ['firstAidKitPresent', 'First-aid kit']];
const prettyLoad = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const emptyForm = {
  status: 'PREPARING_DEPARTURE', loadState: 'UNKNOWN', loadedTonnes: '', offloadedTonnes: '', currentLocation: '', currentRegion: '', routePoint: '', odometer: '', fuelLevel: '',
  delayStatus: false, delayReason: '', breakdownStatus: false, roadCondition: '', securityConcern: '', remarks: '',
  tyreCondition: 'GOOD', engineCondition: 'GOOD', engineOilLevel: 'GOOD', coolantLevel: 'GOOD', brakeCondition: 'GOOD',
  lightsCondition: 'GOOD', batteryCondition: 'GOOD', mirrorsCondition: 'GOOD', hornCondition: 'GOOD',
  fireExtinguisherPresent: true, warningTrianglePresent: true, firstAidKitPresent: true, checkPassed: true, checkNotes: '',
  photoKey: '', proofOfDeliveryKey: '', photoName: '', podName: '',
};
const cardSx = {
  borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 6px 18px rgba(16,24,40,.04)' : 'none'),
};
const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' };
const isIssue = (u) => u.breakdownStatus || u.checkPassed === false || u.delayStatus;
const toneOf = (u) => (u.breakdownStatus || u.checkPassed === false ? 'error' : u.delayStatus ? 'warning' : ['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(u.status) ? 'success' : 'primary');

function ago(iso, lang) {
  if (!iso) return '—';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return lang === 'sw' ? 'sasa hivi' : 'just now';
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** A small coloured label. */
function Tag({ tone = 'primary', icon: Icon, children }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.13) }}>
      {Icon && <Icon sx={{ fontSize: 14 }} />}{children}
    </Box>
  );
}

function Stat({ icon: Icon, color, label, value, foot }) {
  return (
    <Card sx={{ ...cardSx, p: 1.75, height: '100%', boxSizing: 'border-box', bgcolor: (t) => alpha(color, t.palette.mode === 'light' ? 0.045 : 0.1), borderColor: alpha(color, 0.16) }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.14) }}><Icon fontSize="small" /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} noWrap display="block">{label}</Typography>
          <Typography sx={{ fontSize: 18, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.25 }} noWrap>{value}</Typography>
          {foot && <Typography variant="caption" color="text.secondary" noWrap display="block">{foot}</Typography>}
        </Box>
      </Stack>
    </Card>
  );
}

function SectionCard({ icon: Icon, title, action, children }) {
  return (
    <Card sx={{ ...cardSx, p: { xs: 1.75, md: 2.25 }, mb: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.75 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon fontSize="small" /></Box>
        <Typography sx={{ fontWeight: 850, fontSize: 16, flex: 1 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Card>
  );
}

function Fact({ icon: Icon, children }) {
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 17, color: 'text.secondary', flexShrink: 0 }} />
      <Typography variant="body2" sx={{ minWidth: 0 }}>{children}</Typography>
    </Stack>
  );
}

function FormSection({ icon: Icon, title, children }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <Icon sx={{ fontSize: 19, color: 'primary.main' }} />
        <Typography sx={{ fontWeight: 850, fontSize: 14.5 }}>{title}</Typography>
      </Stack>
      {children}
    </Box>
  );
}

export default function TripUpdates() {
  const { id: tripId } = useParams();
  const theme = useTheme();
  const { toast } = useToast();
  const { lang, t, tDaily } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, prettyLoad(code));
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [onBehalf, setOnBehalf] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [view, setView] = useState('all');
  const [fuelOpen, setFuelOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [activityVersion, setActivityVersion] = useState(0);
  const tripOpen = trip && !['CANCELLED', 'CLOSED'].includes(trip.status);
  const canFuel = can('fleet.fuel.issue') && tripOpen;
  const canExpense = can('fleet.expense.submit') && tripOpen;
  const costed = () => { setActivityVersion((n) => n + 1); };
  const canOnBehalf = can('fleet.tc.trip.update_on_behalf') || (can('fleet.trip.update') && !can('fleet.driver.trip.update'));
  const availableStatuses = DAILY_STATUSES;
  const canCloseTrip = ['OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY'].includes(trip?.status);
  const when = (iso) => new Date(iso).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [updates, detail] = await Promise.all([api.get(`/fleet/trips/${tripId}/updates`), api.get(`/fleet/trips/${tripId}`).catch(() => ({ data: { data: null } }))]);
      setRows(updates.data.data || []); setTrip(detail.data.data);
    } catch { setRows([]); } finally { setLoading(false); }
  }, [tripId]);
  useEffect(() => { load(); }, [load]);

  const upload = async (file, field, nameField) => {
    if (!file) return;
    setUploading(true);
    try {
      const data = new FormData(); data.append('file', file);
      const response = await api.post('/fleet/uploads', data, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setForm((current) => ({ ...current, [field]: response.data.data.key, [nameField]: file.name }));
      toast.success(`${file.name} ${L('uploaded')}`);
    } catch (e) { toast.error(e.response?.data?.message || L('Upload failed')); } finally { setUploading(false); }
  };

  const submit = async () => {
    if (onBehalf && !form.onBehalfReason) return toast.error(L('A reason is required when submitting on behalf of a driver'));
    if (form.status === 'STARTED_JOURNEY') {
      const tonnes = Number(form.loadedTonnes);
      if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Loaded tonnes is required when starting the journey'));
      if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    }
    if (['OFFLOADING', 'DELIVERY_COMPLETED'].includes(form.status)) {
      const tonnes = Number(form.offloadedTonnes || trip?.offloadedTonnes);
      if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Offloaded tonnes is required when offloading'));
      if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    }
    if (['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) && !form.proofOfDeliveryKey) return toast.error(L('Upload Proof of Delivery before submitting this status'));
    setSaving(true);
    try {
      const url = onBehalf ? `/fleet/trips/${tripId}/updates/on-behalf` : `/fleet/trips/${tripId}/updates`;
      const payload = { ...form, odometer: form.odometer ? Number(form.odometer) : undefined, fuelLevel: form.fuelLevel ? Number(form.fuelLevel) : undefined, loadedTonnes: form.status === 'STARTED_JOURNEY' ? Number(form.loadedTonnes) : undefined, offloadedTonnes: ['OFFLOADING', 'DELIVERY_COMPLETED'].includes(form.status) ? Number(form.offloadedTonnes || trip?.offloadedTonnes) : undefined };
      delete payload.photoName; delete payload.podName;
      await api.post(url, payload, { _silent: true });
      toast.success(L('Daily update saved and shared with Fleet, SHEQ and Workshop where applicable'));
      setDialog(false); setForm(emptyForm); setOnBehalf(false); load();
    } catch (e) { toast.error(e.response?.data?.message || t('fleet.msg.error', 'Error')); } finally { setSaving(false); }
  };

  const openNew = () => { setForm(emptyForm); setOnBehalf(false); setDialog(true); };
  const closeTrip = () => {
    const pod = rows.find((r) => r.proofOfDeliveryKey || r.documentKey);
    setForm({ ...emptyForm, status: 'TRIP_COMPLETED', proofOfDeliveryKey: pod?.proofOfDeliveryKey || pod?.documentKey || '', podName: pod ? 'Saved Proof of Delivery' : '' });
    setOnBehalf(canOnBehalf); setDialog(true);
  };
  const setCondition = (key, value) => setForm((f) => ({ ...f, [key]: value, checkPassed: value === 'CRITICAL' ? false : f.checkPassed }));

  // The newest update first; the latest reading of each figure for the summary.
  const sorted = [...rows].sort((a, b) => new Date(b.updateDate) - new Date(a.updateDate));
  const latest = sorted[0];
  const latestWith = (key) => sorted.find((u) => u[key] != null && u[key] !== '');
  const lastPlace = sorted.find((u) => u.currentLocation);
  const issues = rows.filter(isIssue);
  const views = [['all', L('All updates'), rows.length], ['issues', L('Issues'), issues.length], ['behalf', L('On behalf'), rows.filter((u) => u.onBehalfOfDriver).length]];
  const shown = sorted.filter((u) => (view === 'issues' ? isIssue(u) : view === 'behalf' ? u.onBehalfOfDriver : true));
  const fromTo = trip ? [trip.loadingPoint || trip.origin, trip.offloadingPoint || trip.destination] : [];

  return (
    <Box sx={{ ...pageSx, maxWidth: 1200, mx: 'auto' }}>
      {/* Trip at a glance */}
      <Card sx={{ ...cardSx, mb: 2, overflow: 'hidden', position: 'relative' }}>
        <Box sx={{ p: { xs: 2, md: 2.5 }, background: (th) => `linear-gradient(118deg, ${alpha(th.palette.primary.main, 0.1)}, ${alpha(th.palette.primary.light, 0.04)} 60%, transparent)` }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
            <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ width: 48, height: 48, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: '#fff', background: (th) => `linear-gradient(135deg, ${th.palette.primary.main}, ${th.palette.primary.dark})`, boxShadow: (th) => `0 8px 18px -8px ${alpha(th.palette.primary.main, 0.7)}` }}>
                <UpdatesIcon />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: { xs: 18, sm: 21 }, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{L('Daily Truck Check and Journey Update')}</Typography>
                {trip ? (
                  <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                    <Typography sx={{ fontWeight: 850, fontSize: 14 }}>{trip.number}</Typography>
                    {trip.status && <Tag tone="primary">{C(trip.status)}</Tag>}
                    {fromTo[0] && (
                      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
                        <RouteIcon sx={{ fontSize: 16 }} />
                        <Typography variant="body2">{fromTo[0]} → {fromTo[1] || '—'}</Typography>
                      </Stack>
                    )}
                  </Stack>
                ) : <Typography variant="body2" color="text.secondary">{L('Driver daily updates')}</Typography>}
              </Box>
            </Stack>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Tooltip title={L('Refresh')}><IconButton onClick={load} disabled={loading} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 42, height: 42 }}><RefreshIcon /></IconButton></Tooltip>
              {canFuel && <Button variant="outlined" color="warning" startIcon={<GasIcon />} onClick={() => setFuelOpen(true)} sx={{ ...btnSx, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>{L('Issue fuel')}</Button>}
              {canExpense && <Button variant="outlined" startIcon={<ReceiptLongIcon />} onClick={() => setExpenseOpen(true)} sx={{ ...btnSx, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>{L('Add expense')}</Button>}
              <Button size="large" variant="contained" startIcon={<AddIcon />} onClick={openNew} sx={{ ...btnSx, height: 42, px: 2.25, whiteSpace: 'nowrap' }}>{L('Add update')}</Button>
            </Stack>
          </Stack>
          {trip && (
            <Stack direction="row" spacing={2.5} useFlexGap flexWrap="wrap" sx={{ mt: 2, pt: 1.75, borderTop: '1px solid', borderColor: 'divider' }}>
              {trip.vehicle?.registrationNumber && <Fact icon={TruckIcon}><b>{trip.vehicle.registrationNumber}</b>{trip.trailer?.registrationNumber ? ` · ${trip.trailer.registrationNumber}` : ''}</Fact>}
              {trip.driver?.displayName && <Fact icon={PersonIcon}>{trip.driver.displayName}</Fact>}
              {trip.driver?.phone && <Fact icon={PhoneIcon}><a href={`tel:${trip.driver.phone}`} style={{ color: 'inherit' }}>{trip.driver.phone}</a></Fact>}
              {trip.clientName && <Fact icon={BusinessIcon}>{trip.clientName}</Fact>}
              {trip.route?.name && <Fact icon={RouteIcon}>{trip.route.name}</Fact>}
              {trip.loadedTonnes != null && <Fact icon={ScaleIcon}>{Number(trip.loadedTonnes).toLocaleString()} t {L('loaded')}</Fact>}
            </Stack>
          )}
        </Box>
      </Card>

      {/* Latest readings */}
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {[
          { icon: ClockIcon, color: theme.palette.primary.main, label: L('Last update'), value: latest ? ago(latest.updateDate, lang) : '—', foot: latest ? tDaily(latest.status) : L('No updates yet') },
          { icon: PlaceIcon, color: '#0891b2', label: L('Last known location'), value: lastPlace?.currentLocation || '—', foot: lastPlace ? [lastPlace.currentRegion, when(lastPlace.updateDate)].filter(Boolean).join(' · ') : L('Not reported') },
          { icon: SpeedIcon, color: '#7c3aed', label: L('Odometer'), value: latestWith('odometer') ? `${Number(latestWith('odometer').odometer).toLocaleString()} km` : '—', foot: latestWith('fuelLevel') ? `${L('Fuel remaining')}: ${latestWith('fuelLevel').fuelLevel} L` : L('Fuel not reported') },
          { icon: issues.length ? WarnIcon : CheckIcon, color: issues.length ? theme.palette.error.main : theme.palette.success.main, label: L('Issues reported'), value: String(issues.length), foot: issues.length ? `${rows.filter((u) => u.breakdownStatus).length} ${L('breakdowns')} · ${rows.filter((u) => u.checkPassed === false).length} ${L('failed checks')}` : L('All checks passed') },
        ].map((k) => <Grid item xs={6} md={3} key={k.label}><Stat {...k} /></Grid>)}
      </Grid>

      {canCloseTrip && (
        <Card sx={{ ...cardSx, p: 2, mb: 2, borderColor: (th) => alpha(th.palette.success.main, 0.35), bgcolor: (th) => alpha(th.palette.success.main, 0.06) }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <FlagIcon sx={{ color: 'success.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850}>{L('Delivery recorded: close the trip')}</Typography>
              <Typography variant="body2" color="text.secondary">After delivery is recorded, close this trip to release the truck for its next assignment. Required post-trip inspection still applies.</Typography>
            </Box>
            <Button variant="contained" color="success" disabled={saving} onClick={closeTrip} sx={{ ...btnSx, whiteSpace: 'nowrap' }}>{L('Close trip')}</Button>
          </Stack>
        </Card>
      )}

      {/* What this trip still owes — fuel, mileage, expenses, rate, POD, invoice — and the button that fixes each. */}
      {trip && (
        <TripControlPanel
          tripId={trip.id}
          version={activityVersion}
          onIssueFuel={canFuel ? () => setFuelOpen(true) : undefined}
          onAddExpense={canExpense ? () => setExpenseOpen(true) : undefined}
          onMileage={() => document.getElementById('trip-mileage')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
        />
      )}
      {trip && <TripFuelCard trip={trip} canIssue={!!canFuel} version={activityVersion} onIssue={() => setFuelOpen(true)} onChanged={costed} />}
      {trip && <Box id="trip-mileage"><TripMileageCard tripId={trip.id} canPay={can('fleet.trip.update') || can('fleet.mileage.approve')} version={activityVersion} onChanged={costed} /></Box>}
      {trip && <TripProfitCard tripId={trip.id} version={activityVersion} />}

      {trip?.tripKind === 'CARGO_MOVEMENT' && (
        <Box sx={{ mb: 2 }}>
          <ShipmentActivity
            tripId={trip.id}
            version={activityVersion}
            action={canExpense || canFuel ? (
              <Stack direction="row" spacing={0.75}>
                {canFuel && <Button size="small" color="warning" startIcon={<GasIcon />} onClick={() => setFuelOpen(true)} sx={{ ...btnSx, whiteSpace: 'nowrap' }}>{L('Issue fuel')}</Button>}
                {canExpense && <Button size="small" variant="contained" disableElevation startIcon={<ReceiptLongIcon />} onClick={() => setExpenseOpen(true)} sx={{ ...btnSx, whiteSpace: 'nowrap' }}>{L('Add expense')}</Button>}
              </Stack>
            ) : null}
          />
        </Box>
      )}

      <SectionCard icon={CalendarIcon} title={L('Trip dates')}>
        <TripMilestones tripId={tripId} onChanged={load} />
      </SectionCard>

      <SectionCard
        icon={UpdatesIcon}
        title={L('Journey updates')}
        action={rows.length > 0 && (
          <Stack direction="row" spacing={0.75}>
            {views.map(([key, label, n]) => (
              <Chip
                key={key} clickable onClick={() => setView(key)}
                label={`${label} ${n}`}
                sx={{ height: 30, borderRadius: '8px', fontWeight: 700, ...(view === key ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }) }}
              />
            ))}
          </Stack>
        )}
      >
        {loading && !rows.length ? (
          <Stack spacing={1.5}>{[0, 1].map((i) => <Skeleton key={i} variant="rounded" height={110} sx={{ borderRadius: '12px' }} />)}</Stack>
        ) : !rows.length ? (
          <Stack alignItems="center" spacing={1.25} sx={{ py: 5, textAlign: 'center' }}>
            <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.08) }}><UpdatesIcon sx={{ fontSize: 30 }} /></Box>
            <Typography fontWeight={850}>{L('No updates yet')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 420 }}>{L('The driver’s check-up and journey timeline will appear here.')}</Typography>
            <Button variant="outlined" startIcon={<AddIcon />} onClick={openNew} sx={btnSx}>{L('Add the first update')}</Button>
          </Stack>
        ) : !shown.length ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{L('Nothing to show here.')}</Typography>
        ) : (
          <Box>
            {shown.map((u, i) => {
              const tone = toneOf(u);
              const flagged = CHECKS.filter(([k]) => u[k] && u[k] !== 'GOOD');
              const missingKit = SAFETY_KIT.filter(([k]) => u[k] === false);
              return (
                <Stack key={u.id} direction="row" spacing={1.75}>
                  {/* timeline rail */}
                  <Stack alignItems="center" sx={{ width: 30, flexShrink: 0 }}>
                    <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: `${tone}.main`, color: '#fff', boxShadow: (th) => `0 0 0 4px ${alpha(th.palette[tone].main, 0.14)}` }}>
                      {u.breakdownStatus ? <BuildIcon sx={{ fontSize: 16 }} /> : u.checkPassed === false || u.delayStatus ? <WarnIcon sx={{ fontSize: 16 }} /> : <CheckIcon sx={{ fontSize: 16 }} />}
                    </Box>
                    {i < shown.length - 1 && <Box sx={{ flex: 1, width: 2, bgcolor: 'divider', my: 0.5 }} />}
                  </Stack>
                  <Card sx={{ ...cardSx, flex: 1, minWidth: 0, p: 1.75, mb: 1.75, borderColor: (th) => (tone === 'error' || tone === 'warning' ? alpha(th.palette[tone].main, 0.3) : cardSx.borderColor(th)) }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap" sx={{ flex: 1 }}>
                        <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{tDaily(u.status)}</Typography>
                        {u.onBehalfOfDriver && <Tag tone="warning" icon={RecordVoiceOverIcon}>{L('On behalf')}</Tag>}
                        {u.checkPassed === false && <Tag tone="error">{L('Check failed')}</Tag>}
                        {u.breakdownStatus && <Tag tone="error" icon={BuildIcon}>{L('Breakdown')}</Tag>}
                        {u.delayStatus && <Tag tone="warning">{L('Delayed')}</Tag>}
                        {u.proofOfDeliveryKey && <Tag tone="success" icon={DocIcon}>{L('POD uploaded')}</Tag>}
                      </Stack>
                      <Tooltip title={new Date(u.updateDate).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined)}>
                        <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{when(u.updateDate)} · {ago(u.updateDate, lang)}</Typography>
                      </Tooltip>
                    </Stack>

                    <Stack direction="row" spacing={2.25} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
                      {u.currentLocation && <Fact icon={PlaceIcon}>{u.currentLocation}{u.currentRegion ? `, ${u.currentRegion}` : ''}</Fact>}
                      {u.routePoint && <Fact icon={RouteIcon}>{L('Route point')}: {u.routePoint}</Fact>}
                      {u.odometer != null && <Fact icon={SpeedIcon}>{Number(u.odometer).toLocaleString()} km</Fact>}
                      {u.fuelLevel != null && <Fact icon={GasIcon}>{u.fuelLevel} L {L('left')}</Fact>}
                      {u.loadedTonnes != null && <Fact icon={ScaleIcon}><b>{L('Loaded tonnes')}: {Number(u.loadedTonnes).toLocaleString()} t</b></Fact>}
                      {u.offloadedTonnes != null && (
                        <Fact icon={ScaleIcon}>
                          <b>{L('Offloaded tonnes')}: {Number(u.offloadedTonnes).toLocaleString()} t</b>
                          {trip?.loadedTonnes != null ? ` · ${L('Difference')}: ${(Number(trip.loadedTonnes) - Number(u.offloadedTonnes)).toFixed(2)} t` : ''}
                        </Fact>
                      )}
                      {u.loadState && u.loadState !== 'UNKNOWN' && <Fact icon={TruckIcon}>{C(u.loadState)}</Fact>}
                    </Stack>

                    {(u.tyreCondition || u.engineCondition || u.brakeCondition) && (
                      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
                        {flagged.length === 0 && missingKit.length === 0
                          ? <Tag tone="success" icon={ShieldIcon}>{L('Truck check: all good')}</Tag>
                          : (
                            <>
                              {flagged.map(([k, label]) => <Tag key={k} tone={CONDITION_TONE[u[k]] || 'warning'}>{L(label)}: {C(u[k])}</Tag>)}
                              {missingKit.map(([k, label]) => <Tag key={k} tone="error">{L('Missing')}: {L(label)}</Tag>)}
                            </>
                          )}
                      </Stack>
                    )}

                    {u.delayStatus && <Typography variant="body2" color="warning.dark" sx={{ mb: 0.5 }}><b>{L('Delayed')}:</b> {u.delayReason || L('No reason entered')}</Typography>}
                    {u.breakdownStatus && <Typography variant="body2" color="error.main" sx={{ mb: 0.5 }}>{L('Breakdown reported to Workshop')}</Typography>}
                    {(u.checkNotes || u.remarks) && (
                      <Box sx={{ p: 1, px: 1.25, mb: 1, borderRadius: '8px', bgcolor: (th) => alpha(th.palette.text.primary, 0.035) }}>
                        <Typography variant="body2" color="text.secondary">{u.checkNotes || u.remarks}</Typography>
                      </Box>
                    )}
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      {u.onBehalfOfDriver
                        ? <><RecordVoiceOverIcon sx={{ fontSize: 13 }} /> {L('Entered by')} {C(u.enteredByRole)} ({C(u.source)}) — {u.onBehalfReason}</>
                        : <><PersonIcon sx={{ fontSize: 13 }} /> {L('Entered by driver')}</>}
                    </Typography>
                  </Card>
                </Stack>
              );
            })}
          </Box>
        )}
      </SectionCard>

      {trip && <Box sx={{ mt: 2 }}><OperationalThread entityType="TRIP" entityId={trip.id} companyId={trip.companyId} sourceModule="FLEET" title={L('Trip operational conversation')} /></Box>}

      {trip && <IssueFuelDialog open={fuelOpen} trip={trip} truckLabel={trip.vehicle?.registrationNumber || ''} onClose={() => setFuelOpen(false)} onSaved={costed} />}
      {trip && <ShipmentExpenseDialog open={expenseOpen} trip={trip} onClose={() => setExpenseOpen(false)} onSaved={costed} />}

      {/* Add an update */}
      <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.12) }}><UpdatesIcon fontSize="small" /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 17 }}>{L('Daily truck check and journey update')}</Typography>
            {trip && <Typography variant="caption" color="text.secondary">{trip.number}{trip.vehicle?.registrationNumber ? ` · ${trip.vehicle.registrationNumber}` : ''}</Typography>}
          </Box>
          <IconButton onClick={() => setDialog(false)} aria-label={L('Cancel')}><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {canOnBehalf && (
            <Box sx={{ mb: 2, p: 1.25, px: 1.5, borderRadius: '10px', bgcolor: (th) => alpha(onBehalf ? th.palette.warning.main : th.palette.text.primary, onBehalf ? 0.1 : 0.035) }}>
              <FormControlLabel control={<Switch checked={onBehalf} onChange={(e) => setOnBehalf(e.target.checked)} color="warning" />} label={<Typography fontWeight={700}>{L('Submit on behalf of the driver')}</Typography>} />
            </Box>
          )}

          <FormSection icon={RouteIcon} title={L('Journey')}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={8}><TextField select fullWidth label={L('Journey status')} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value, loadState: e.target.value === 'STARTED_JOURNEY' ? 'LOADED' : f.loadState, loadedTonnes: e.target.value === 'STARTED_JOURNEY' ? (f.loadedTonnes || (trip?.loadedTonnes ? String(trip.loadedTonnes) : '')) : f.loadedTonnes, breakdownStatus: e.target.value === 'BREAKDOWN' ? true : f.breakdownStatus }))}>{availableStatuses.map((status) => <MenuItem key={status} value={status}>{tDaily(status)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={12} sm={4}><TextField select fullWidth label={L('Truck load state')} value={form.loadState} onChange={(e) => setForm((f) => ({ ...f, loadState: e.target.value }))}><MenuItem value="UNKNOWN">{L('Not specified')}</MenuItem><MenuItem value="EMPTY">{L('Empty')}</MenuItem><MenuItem value="LOADED">{L('Loaded')}</MenuItem></TextField></Grid>
              {form.status === 'STARTED_JOURNEY' && <Grid item xs={12} sm={6}><TextField required fullWidth type="number" label={L('Loaded tonnes')} value={form.loadedTonnes} onChange={(e) => setForm((f) => ({ ...f, loadedTonnes: e.target.value, loadState: 'LOADED' }))} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={L('Actual load at journey start; Driver or TC enters this once.')} /></Grid>}
              {['OFFLOADING', 'DELIVERY_COMPLETED'].includes(form.status) && <Grid item xs={12} sm={6}><TextField required fullWidth type="number" label={L('Offloaded tonnes')} value={form.offloadedTonnes || (trip?.offloadedTonnes ? String(trip.offloadedTonnes) : '')} onChange={(e) => setForm((f) => ({ ...f, offloadedTonnes: e.target.value, loadState: 'EMPTY' }))} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={form.offloadedTonnes && trip?.loadedTonnes ? `${L('Loaded')}: ${Number(trip.loadedTonnes).toFixed(2)} t · ${L('Difference')}: ${(Number(trip.loadedTonnes) - Number(form.offloadedTonnes)).toFixed(2)} t` : L('Actual tonnes delivered/offloaded at destination.')} /></Grid>}
              <Grid item xs={12} sm={4}><TextField fullWidth label={L('Current location')} value={form.currentLocation} onChange={(e) => setForm((f) => ({ ...f, currentLocation: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth label={L('Region / country')} value={form.currentRegion} onChange={(e) => setForm((f) => ({ ...f, currentRegion: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth label={L('Route / refuelling point')} value={form.routePoint} onChange={(e) => setForm((f) => ({ ...f, routePoint: e.target.value }))} /></Grid>
              <Grid item xs={6} sm={3}><TextField fullWidth type="number" label={L('Odometer km')} value={form.odometer} onChange={(e) => setForm((f) => ({ ...f, odometer: e.target.value }))} /></Grid>
              <Grid item xs={6} sm={3}><TextField fullWidth type="number" label={L('Fuel remaining L')} value={form.fuelLevel} onChange={(e) => setForm((f) => ({ ...f, fuelLevel: e.target.value }))} /></Grid>
              <Grid item xs={6} sm={3}><FormControlLabel control={<Switch checked={form.delayStatus} onChange={(e) => setForm((f) => ({ ...f, delayStatus: e.target.checked }))} color="warning" />} label={L('Delayed')} /></Grid>
              <Grid item xs={6} sm={3}><FormControlLabel control={<Switch checked={form.breakdownStatus} onChange={(e) => setForm((f) => ({ ...f, breakdownStatus: e.target.checked, checkPassed: e.target.checked ? false : f.checkPassed }))} color="error" />} label={L('Breakdown')} /></Grid>
              {form.delayStatus && <Grid item xs={12}><TextField fullWidth label={L('Delay reason')} value={form.delayReason} onChange={(e) => setForm((f) => ({ ...f, delayReason: e.target.value }))} /></Grid>}
            </Grid>
          </FormSection>

          <FormSection icon={ShieldIcon} title={L('Basic truck safety check')}>
            <Grid container spacing={1.25}>
              {CHECKS.map(([key, label]) => (
                <Grid item xs={12} sm={6} md={4} key={key}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1, pl: 1.5, borderRadius: '10px', border: '1px solid', borderColor: (th) => (form[key] === 'GOOD' ? th.palette.divider : alpha(th.palette[CONDITION_TONE[form[key]]].main, 0.45)) }}>
                    <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{L(label)}</Typography>
                    <ToggleButtonGroup exclusive size="small" value={form[key]} onChange={(_, v) => v && setCondition(key, v)} aria-label={L(label)}>
                      {CONDITIONS.map((value) => (
                        <ToggleButton
                          key={value} value={value} aria-label={`${L(label)}: ${C(value)}`}
                          sx={{ px: 0.9, py: 0.3, fontSize: 11.5, fontWeight: 800, textTransform: 'none', '&.Mui-selected': { color: '#fff', bgcolor: `${CONDITION_TONE[value]}.main`, '&:hover': { bgcolor: `${CONDITION_TONE[value]}.dark` } } }}
                        >
                          {C(value)}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                  </Stack>
                </Grid>
              ))}
              {SAFETY_KIT.map(([key, label]) => (
                <Grid item xs={12} sm={4} key={key}>
                  <FormControlLabel control={<Switch checked={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked, checkPassed: e.target.checked ? f.checkPassed : false }))} />} label={L(label)} />
                </Grid>
              ))}
              <Grid item xs={12}>
                <Box sx={{ p: 1.25, px: 1.5, borderRadius: '10px', bgcolor: (th) => alpha(form.checkPassed ? th.palette.success.main : th.palette.error.main, 0.08) }}>
                  <FormControlLabel control={<Switch checked={form.checkPassed} onChange={(e) => setForm((f) => ({ ...f, checkPassed: e.target.checked }))} color={form.checkPassed ? 'success' : 'error'} />} label={<Typography fontWeight={800} color={form.checkPassed ? 'success.dark' : 'error.main'}>{L('Truck check passed — safe to continue')}</Typography>} />
                </Box>
              </Grid>
              <Grid item xs={12}><TextField fullWidth multiline minRows={2} label={L('Check findings / defects')} value={form.checkNotes} onChange={(e) => setForm((f) => ({ ...f, checkNotes: e.target.value }))} /></Grid>
            </Grid>
          </FormSection>

          <FormSection icon={DocIcon} title={L('Photos & documents')}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}><Button component="label" fullWidth variant="outlined" startIcon={form.photoKey ? <CheckIcon /> : <UploadFileIcon />} color={form.photoKey ? 'success' : 'primary'} disabled={uploading} sx={{ ...btnSx, py: 1.25, borderStyle: 'dashed' }}>{form.photoName || L('Upload truck/check photo')}<input hidden type="file" accept="image/*" onChange={(e) => upload(e.target.files?.[0], 'photoKey', 'photoName')} /></Button></Grid>
              <Grid item xs={12} sm={6}><Button component="label" fullWidth variant={['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) && !form.proofOfDeliveryKey ? 'contained' : 'outlined'} startIcon={form.proofOfDeliveryKey ? <CheckIcon /> : <UploadFileIcon />} color={form.proofOfDeliveryKey ? 'success' : 'primary'} disabled={uploading} sx={{ ...btnSx, py: 1.25, borderStyle: 'dashed' }}>{form.podName || L('Upload Proof of Delivery (POD)')}<input hidden type="file" accept="image/*,.pdf,.doc,.docx" onChange={(e) => upload(e.target.files?.[0], 'proofOfDeliveryKey', 'podName')} /></Button></Grid>
              {['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) && !form.proofOfDeliveryKey && <Grid item xs={12}><Alert severity="warning" sx={{ borderRadius: '10px' }}>{L('Proof of Delivery is compulsory before this update can be submitted.')}</Alert></Grid>}
              <Grid item xs={12}><TextField fullWidth multiline minRows={2} label={L('Journey remarks')} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} /></Grid>
            </Grid>
          </FormSection>

          {onBehalf && (
            <FormSection icon={RecordVoiceOverIcon} title={L('On behalf of the driver')}>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}><TextField select fullWidth label={L('Source')} value={form.source || 'PHONE_CALL'} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}>{['PHONE_CALL', 'RADIO', 'SMS', 'APP'].map((source) => <MenuItem key={source} value={source}>{C(source)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth label={L('Communication reference')} value={form.communicationRef || ''} onChange={(e) => setForm((f) => ({ ...f, communicationRef: e.target.value }))} /></Grid>
                <Grid item xs={12}><TextField required fullWidth label={L('Reason for submitting on behalf')} value={form.onBehalfReason || ''} onChange={(e) => setForm((f) => ({ ...f, onBehalfReason: e.target.value }))} /></Grid>
              </Grid>
            </FormSection>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.75 }}>
          <Button onClick={() => setDialog(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>{L('Cancel')}</Button>
          <Button size="large" variant="contained" disabled={saving || uploading} onClick={submit} sx={{ ...btnSx, px: 3 }}>{saving ? L('Saving…') : L('Submit update')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
