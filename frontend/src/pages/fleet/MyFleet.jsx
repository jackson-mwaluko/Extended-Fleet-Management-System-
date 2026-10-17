import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Avatar, Box, Button, Card, CardContent, Chip,
  Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, IconButton, LinearProgress, MenuItem,
  Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2Outlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import PasswordIcon from '@mui/icons-material/PasswordOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/CloseOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import PostTripChecklistQueue from '../../components/fleet/PostTripChecklistQueue.jsx';

// A safari can be cancelled up to Loaded, never once the journey has started — matches the server.
const CANCELLABLE_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'SUSPENDED'];
import { pretty, tripStatusColor } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip as ChartTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line } from 'recharts';

const n = (v, d = 0) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: d });
const money = (v, ccy = 'TZS') => `${ccy} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dateTime = (v) => v ? new Date(v).toLocaleString() : '—';
const dateInput = (v) => v ? new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const daysUntil = (v) => v ? Math.ceil((new Date(v).getTime() - Date.now()) / 86400000) : null;
const todayInput = () => new Date().toISOString().slice(0, 10);
const afterDaysInput = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const escapeHtml = (v) => String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const softInner = {
  borderRadius: 3.5,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 8px 20px -16px ${alpha(t.palette.common.black, 0.3)}`,
  backgroundImage: 'none',
};
const roundedPaper = { sx: { borderRadius: 4 } };

function operationalAlerts(row) {
  const alerts = [];
  const licenceDays = daysUntil(row.driver?.licenceExpiry);
  const passportDays = daysUntil(row.driver?.passportExpiry);
  if (!row.driver) alerts.push({ label: 'Driver missing', color: 'error' });
  if (!row.trailer) alerts.push({ label: 'Trailer not hooked', color: 'warning' });
  if (!row.driver?.licenceNumber) alerts.push({ label: 'Licence missing', color: 'warning' });
  else if (licenceDays != null && licenceDays < 0) alerts.push({ label: 'Licence expired', color: 'error' });
  else if (licenceDays != null && licenceDays <= 30) alerts.push({ label: `Licence ${licenceDays}d`, color: 'warning' });
  if (row.driver?.passportNumber && passportDays != null && passportDays < 0) alerts.push({ label: 'Passport expired', color: 'error' });
  else if (row.driver?.passportNumber && passportDays != null && passportDays <= 60) alerts.push({ label: `Passport ${passportDays}d`, color: 'warning' });
  if (row.trip?.fuel?.allocatedLitres > 0 && row.trip.fuel.usedLitres > row.trip.fuel.allocatedLitres) alerts.push({ label: 'Fuel over allocation', color: 'error' });
  if (row.trip?.expectedArrival && !['COMPLETED', 'CANCELLED'].includes(row.trip.status) && new Date(row.trip.expectedArrival) < new Date()) alerts.push({ label: 'Trip overdue', color: 'error' });
  if (row.trip && row.currentLocation?.at && (Date.now() - new Date(row.currentLocation.at).getTime()) > 8 * 3600000) alerts.push({ label: 'Location stale', color: 'warning' });
  return alerts;
}

const KPI = ({ icon, label, value, sub, color = 'primary', onClick }) => (
  <Card onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(); } : undefined} sx={{ ...softCard, height: '100%', position: 'relative', overflow: 'hidden', animation: 'fleetopsFadeUp .5s ease both', ...(onClick ? { cursor:'pointer', transition:'.18s ease', '&:hover':{ transform:'translateY(-2px)', borderColor:`${color}.main`, boxShadow:(t)=>`0 18px 34px -22px ${alpha(t.palette[color].main,.55)}` }, '&:focus-visible':{ outline:'3px solid', outlineColor:`${color}.main`, outlineOffset:2 } } : {}) }}>
    <Box sx={{ position: 'absolute', top: -26, right: -26, width: 74, height: 74, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
    <CardContent sx={{ p: 2, '&:last-child': { pb: 2 }, position: 'relative' }}>
      <Stack direction="row" spacing={1.2} alignItems="center">
        <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}>{icon}</Box>
        <Box minWidth={0}>
          <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
          <Typography variant="h6" fontWeight={950} letterSpacing="-0.02em" noWrap>{value}</Typography>
          {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
        </Box>
      </Stack>
    </CardContent>
  </Card>
);

function readinessMeta(readiness) {
  const status = readiness?.status || 'UNKNOWN';
  if (status === 'READY') return { color: 'success', label: 'Ready' };
  if (status === 'WARNING') return { color: 'warning', label: 'Ready · warning' };
  if (status === 'UNKNOWN') return { color: 'default', label: 'Readiness pending' };
  return { color: 'error', label: pretty(status) };
}

function driverScoreMeta(score) {
  if (score == null) return { color: 'default', label: 'Score pending' };
  if (score >= 85) return { color: 'success', label: `${score}/100` };
  if (score >= 70) return { color: 'primary', label: `${score}/100` };
  if (score >= 55) return { color: 'warning', label: `${score}/100` };
  return { color: 'error', label: `${score}/100` };
}

function Info({ label, value }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={700}>{value || '—'}</Typography></Box>;
}

function Milestones({ trip }) {
  const items = [
    ['Dispatch', trip?.dispatchAt], ['Loaded', trip?.loadedAt], ['Border in', trip?.borderArrivalAt], ['Border out', trip?.borderExitAt],
    ['Offloading site', trip?.offloadingSiteArrivalAt], ['Offloading started', trip?.offloadStartAt], ['Offloaded', trip?.offloadEndAt],
  ];
  return <Grid container spacing={1}>{items.map(([label, value]) => <Grid item xs={6} md={3} key={label}><Info label={label} value={dateTime(value)} /></Grid>)}</Grid>;
}

export default function MyFleet() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const theme = useTheme();
  const [data, setData] = useState(null);
  const [routes, setRoutes] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const initialStage = ['ALL','ON_ROAD','BORDER','OFFLOADING','AVAILABLE','ATTENTION'].includes(String(searchParams.get('stage') || '').toUpperCase()) ? String(searchParams.get('stage')).toUpperCase() : 'ALL';
  const [stageFilter, setStageFilter] = useState(initialStage);
  const [tripEdit, setTripEdit] = useState(null);
  const [driverEdit, setDriverEdit] = useState(null);
  const [odometerEdit, setOdometerEdit] = useState(null);
  const [fuelEdit, setFuelEdit] = useState(null);
  const [saving, setSaving] = useState(false);
  const [qr, setQr] = useState(null);
  const [handovers, setHandovers] = useState([]);
  const [handoverMeta, setHandoverMeta] = useState({});
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handoverRecipients, setHandoverRecipients] = useState([]);
  const [handoverVehicles, setHandoverVehicles] = useState([]);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handoverForm, setHandoverForm] = useState({ recipientCoordinatorId: '', vehicleIds: [], reasonType: 'OTHER', reason: '', startDate: todayInput(), endDate: afterDaysInput(7) });
  const [driverCredentials, setDriverCredentials] = useState(null);
  const [insights, setInsights] = useState(null);
  const [insightDays, setInsightDays] = useState(30);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [fleet, routeRes, clientRes, handoverRes, insightRes] = await Promise.all([
        api.get('/fleet/my-fleet'),
        api.get('/fleet/routes').catch(() => ({ data: { data: [] } })),
        api.get('/fleet/clients').catch(() => ({ data: { data: [] } })),
        api.get('/fleet/handovers').catch(() => ({ data: { data: [], meta: {} } })),
        api.get(`/fleet/my-fleet/insights?days=${insightDays}`).catch(() => ({ data: { data: null } })),
      ]);
      setData(fleet.data.data); setRoutes(routeRes.data?.data || []); setClients(clientRes.data?.data || []);
      setHandovers(handoverRes.data?.data || []); setHandoverMeta(handoverRes.data?.meta || {}); setInsights(insightRes.data?.data || null);
    } catch (e) { setError(e.response?.data?.message || 'Could not load My Fleet'); }
    finally { setLoading(false); }
  }, [insightDays]);
  useEffect(() => { load(); }, [load]);

  const summary = data?.summary || {};
  const matches = useCallback((row) => {
    if (!search.trim()) return true;
    const hay = [row.vehicle?.registrationNumber, row.trailer?.registrationNumber, row.driver?.displayName, row.driver?.phone,
      row.trip?.number, row.trip?.routeName, row.trip?.origin, row.trip?.destination, row.trip?.clientName, row.trip?.cargoDescription,
      row.currentLocation?.label].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(search.trim().toLowerCase());
  }, [search]);
  const matchesStage = useCallback((row) => {
    if (stageFilter === 'ALL') return true;
    if (stageFilter === 'AVAILABLE') return !row.trip;
    if (stageFilter === 'ATTENTION') return operationalAlerts(row).length > 0 || (row.readiness && row.readiness.status !== 'READY');
    if (stageFilter === 'BORDER') return row.trip?.status === 'AT_BORDER';
    if (stageFilter === 'OFFLOADING') return ['ARRIVED', 'OFFLOADING', 'DELIVERED'].includes(row.trip?.status);
    if (stageFilter === 'ON_ROAD') return ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'].includes(row.trip?.status);
    return true;
  }, [stageFilter]);
  const visibleRows = useMemo(() => (data?.rows || []).filter(matches).filter(matchesStage), [data, matches, matchesStage]);
  const focusTrucks = useCallback((stage = 'ALL') => { setStageFilter(stage); setTimeout(() => document.getElementById('my-trucks')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40); }, []);
  useEffect(() => { const stage = String(searchParams.get('stage') || '').toUpperCase(); if (['ALL','ON_ROAD','BORDER','OFFLOADING','AVAILABLE','ATTENTION'].includes(stage)) setStageFilter(stage); if (window.location.hash === '#my-trucks') setTimeout(() => document.getElementById('my-trucks')?.scrollIntoView({ behavior:'smooth', block:'start' }), 120); }, [searchParams]);
  const pendingHandovers = useMemo(() => handovers.flatMap((handover) => (handover.invites || [])
    .filter((invite) => invite.recipientCoordinatorId === handoverMeta.myEmployeeId && invite.status === 'PENDING')
    .map((invite) => ({ ...invite, handover }))), [handovers, handoverMeta.myEmployeeId]);
  const activeHandovers = useMemo(() => handovers.filter((handover) => ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'].includes(handover.status)), [handovers]);
  const scorecardByDriver = useMemo(() => new Map((insights?.driverScorecards || []).map((row) => [row.driverId, row])), [insights]);

  const openTripEditor = (row) => {
    const t = row.trip; if (!t) return;
    setTripEdit({ id: t.id, number: t.number, clientId: t.clientId || '', routeId: t.routeId || '', cargoDescription: t.cargoDescription || '', cargoCategory: t.cargoCategory || '', standardDistanceKm: t.routeDistanceKm || '', fuelAllocationLitres: t.fuel?.allocatedLitres || '', mileageAllowance: t.mileageAllowance || '', returnMileageAllowance: t.returnMileageAllowance || '', expectedDeparture: dateInput(t.expectedDeparture), expectedLoadingAt: dateInput(t.expectedLoadingAt), expectedBorderArrival: dateInput(t.expectedBorderArrival), expectedBorderExit: dateInput(t.expectedBorderExit), expectedOffloadingAt: dateInput(t.expectedOffloadingAt), expectedArrival: dateInput(t.expectedArrival) });
  };
  const saveTrip = async () => {
    setSaving(true);
    try {
      const payload = { ...tripEdit };
      delete payload.id; delete payload.number;
      for (const k of ['standardDistanceKm', 'fuelAllocationLitres', 'mileageAllowance', 'returnMileageAllowance']) payload[k] = payload[k] === '' ? null : Number(payload[k]);
      for (const k of ['clientId', 'routeId']) payload[k] = payload[k] || null;
      await api.patch(`/fleet/trips/${tripEdit.id}`, payload, { _silent: true });
      toast.success('Trip office controls updated'); setTripEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update trip'); }
    finally { setSaving(false); }
  };

  const saveDriver = async () => {
    setSaving(true);
    try {
      await api.patch(`/fleet/drivers/${driverEdit.id}/operational-profile`, driverEdit, { _silent: true });
      toast.success('Driver operational profile updated'); setDriverEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver'); } finally { setSaving(false); }
  };

  const saveOdometer = async () => {
    setSaving(true);
    try {
      await api.post(`/fleet/vehicles/${odometerEdit.vehicleId}/odometer`, { odometer: Number(odometerEdit.odometer), note: odometerEdit.note, tripId: odometerEdit.tripId || undefined }, { _silent: true });
      toast.success('Dashboard mileage updated'); setOdometerEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update odometer'); } finally { setSaving(false); }
  };

  const resetPassword = async (row) => {
    if (!row.driver?.id) return;
    if (!window.confirm(`Reset password for ${row.driver.displayName}? A temporary password will be generated.`)) return;
    try {
      const r = await api.post(`/fleet/drivers/${row.driver.id}/reset-password`, {}, { _silent: true });
      setDriverCredentials({ driverName: row.driver.displayName, username: r.data?.data?.username || '', temporaryPassword: r.data?.data?.temporaryPassword || r.data?.data?.password || '' });
      toast.success('Driver password reset');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not reset driver password'); }
  };

  const loadFuelPoints = async (row) => {
    if (!row.trip) return;
    try {
      const r = await api.get(`/fleet/trips/${row.trip.id}/fuel-points`);
      setFuelEdit({ tripId: row.trip.id, number: row.trip.number, points: (r.data.data || []).map((p) => ({ locationName: p.locationName || '', region: p.region || '', country: p.country || '', stationName: p.stationName || '', expectedLitres: p.expectedLitres ?? '', notes: p.notes || '' })) });
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load fuel points'); }
  };
  const saveFuelPoints = async () => {
    setSaving(true);
    try {
      await api.put(`/fleet/trips/${fuelEdit.tripId}/fuel-points`, { points: fuelEdit.points.map((p) => ({ ...p, expectedLitres: p.expectedLitres === '' ? null : Number(p.expectedLitres) })) }, { _silent: true });
      toast.success('Trip fuel points updated'); setFuelEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save fuel points'); } finally { setSaving(false); }
  };

  const showQr = async (row) => {
    try { const r = await api.get(`/fleet/qr/vehicle/${row.vehicle.id}`); setQr(r.data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not prepare QR label'); }
  };
  const printPdf = async (path, fallback) => {
    try {
      const r = await api.get(path, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data); const w = window.open(url, '_blank');
      if (!w) { const a = document.createElement('a'); a.href = url; a.download = fallback; a.click(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not generate report'); }
  };
  const uploadPhoto = async (row, file) => {
    if (!file) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads/vehicle-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.patch(`/fleet/vehicles/${row.vehicle.id}/operational-profile`, { primaryPhotoUrl: r.data.data.url, primaryPhotoKey: r.data.data.key }, { _silent: true });
      toast.success('Truck image updated'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update truck image'); }
  };
  const uploadDriverPhoto = async (row, file) => {
    if (!file || !row.driver?.id) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads/driver-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.patch(`/fleet/drivers/${row.driver.id}/operational-profile`, { profilePhotoUrl: r.data.data.url, profilePhotoKey: r.data.data.key }, { _silent: true });
      toast.success('Driver profile photo updated'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver photo'); }
  };

  const chatDriver = async (row) => {
    if (!row.driver?.id) return toast.error('No driver is assigned to this truck');
    try {
      const r = await api.post(`/fleet/my-fleet/drivers/${row.driver.id}/message-thread`, {}, { _silent: true });
      navigate(`/fleet/messages?thread=${r.data.data.id}`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not open driver chat'); }
  };

  const openHandover = async () => {
    setHandoverBusy(true);
    try {
      let sourceId = handoverMeta.myEmployeeId;
      if (!sourceId) {
        const h = await api.get('/fleet/handovers');
        setHandovers(h.data?.data || []); setHandoverMeta(h.data?.meta || {}); sourceId = h.data?.meta?.myEmployeeId;
      }
      if (!sourceId) throw new Error('Your Transport Coordinator employee profile is not linked');
      const [recipients, vehicles] = await Promise.all([
        api.get('/fleet/handovers/recipients'),
        api.get('/fleet/handovers/source-vehicles', { params: { sourceCoordinatorId: sourceId } }),
      ]);
      setHandoverRecipients(recipients.data?.data || []);
      setHandoverVehicles(vehicles.data?.data || []);
      setHandoverForm({ recipientCoordinatorId: '', vehicleIds: [], reasonType: 'OTHER', reason: '', startDate: todayInput(), endDate: afterDaysInput(7) });
      setHandoverOpen(true);
    } catch (e) { toast.error(e.response?.data?.message || e.message || 'Could not prepare handover'); }
    finally { setHandoverBusy(false); }
  };

  const createHandover = async () => {
    if (!handoverForm.recipientCoordinatorId) return toast.error('Select the receiving Transport Coordinator');
    if (!handoverForm.vehicleIds.length) return toast.error('Select at least one of your trucks');
    setHandoverBusy(true);
    try {
      await api.post('/fleet/handovers', {
        sourceCoordinatorId: handoverMeta.myEmployeeId,
        reasonType: handoverForm.reasonType, reason: handoverForm.reason, startDate: handoverForm.startDate, endDate: handoverForm.endDate,
        invites: [{ recipientCoordinatorId: handoverForm.recipientCoordinatorId, vehicleIds: handoverForm.vehicleIds }],
      }, { _silent: true });
      toast.success('Temporary handover request sent'); setHandoverOpen(false); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create handover'); }
    finally { setHandoverBusy(false); }
  };

  const respondHandover = async (inviteId, decision) => {
    try {
      await api.post(`/fleet/handovers/invites/${inviteId}/respond`, { decision }, { _silent: true });
      toast.success(decision === 'ACCEPT' ? 'Handover accepted. The trucks are now in your temporary operational responsibility.' : 'Handover declined');
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not respond to handover'); }
  };

  const printMyTrucksReport = async () => {
    try {
      const report = await api.get('/fleet/my-fleet/safari-report', { _silent: true });
      const safariRows = report.data?.data?.rows || [];
      const reportSummary = report.data?.data?.summary || {};
      const currentRows = (data?.rows || []).map((row) => {
        const alerts = operationalAlerts(row).map((x) => x.label).join(', ') || 'None';
        const route = row.trip ? `${row.trip.origin || '—'} → ${row.trip.destination || '—'}` : 'No active safari';
        return `<tr><td><b>${escapeHtml(row.vehicle.registrationNumber)}</b><br><small>${escapeHtml(row.trailer?.registrationNumber ? `Trailer ${row.trailer.registrationNumber}` : 'No trailer')}</small></td><td>${escapeHtml(row.driver?.displayName || 'No driver')}</td><td>${escapeHtml(row.trip?.number || '—')}<br><small>${escapeHtml(route)}</small></td><td>${escapeHtml(row.currentLocation?.label || 'Pending')}</td><td>${escapeHtml(pretty(row.readiness?.status || 'UNKNOWN'))}</td><td>${escapeHtml(alerts)}</td></tr>`;
      }).join('');
      const safariHtml = safariRows.map((r) => `<tr><td><b>${escapeHtml(r.truck)}</b><br><small>Trailer ${escapeHtml(r.trailer)}</small></td><td>${escapeHtml(r.driver)}</td><td><b>${escapeHtml(r.tripNumber)}</b><br><small>${escapeHtml(`${r.origin || '—'} → ${r.destination || '—'}`)}</small></td><td>${escapeHtml(dateTime(r.loadedAt))}</td><td>${escapeHtml(dateTime(r.journeyStartedAt))}</td><td>${escapeHtml(dateTime(r.borderArrivalAt))}</td><td>${escapeHtml(dateTime(r.borderExitAt))}</td><td>${escapeHtml(dateTime(r.destinationArrivalAt))}</td><td>${escapeHtml(dateTime(r.offloadingCompletedAt || r.offloadingStartedAt))}</td><td>${escapeHtml(r.loadedTonnes == null ? '—' : `${n(r.loadedTonnes, 2)} t`)}</td><td>${escapeHtml(r.offloadedTonnes == null ? '—' : `${n(r.offloadedTonnes, 2)} t`)}</td><td><b>${escapeHtml(r.tonnageDifference == null ? '—' : `${n(r.tonnageDifference, 2)} t`)}</b></td><td>${escapeHtml(pretty(r.status))}</td></tr>`).join('');
      const w = window.open('', '_blank');
      if (!w) return toast.error('Allow pop-ups to print the report');
      w.document.write(`<!doctype html><html><head><title>TC Fleet & Safari Report</title><style>@page{size:A4 landscape;margin:9mm}body{font-family:Arial,sans-serif;color:#172033;padding:18px}h1{margin:0 0 5px;font-size:22px}h2{margin:22px 0 8px;font-size:15px}.muted{color:#667085;font-size:11px}.summary{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.k{border:1px solid #dfe3e8;border-radius:8px;padding:8px 12px;min-width:105px}.k b{font-size:18px;display:block}table{width:100%;border-collapse:collapse;font-size:9px;page-break-inside:auto}tr{page-break-inside:avoid}th,td{border:1px solid #dfe3e8;padding:5px;vertical-align:top;text-align:left}th{background:#f3f6fa;font-size:8.5px}small{color:#667085}.note{margin-top:7px;font-size:10px;color:#667085}@media print{body{padding:0}}</style></head><body><h1>Transport Coordinator Fleet & Safari Report</h1><div class="muted">Generated ${escapeHtml(new Date().toLocaleString())} · Only trucks within this coordinator's operational responsibility</div><div class="summary"><div class="k"><b>${escapeHtml(summary.trucks || 0)}</b>Current trucks</div><div class="k"><b>${escapeHtml(summary.drivers || 0)}</b>Drivers</div><div class="k"><b>${escapeHtml(reportSummary.safaris || 0)}</b>Safaris</div><div class="k"><b>${escapeHtml(reportSummary.completed || 0)}</b>Completed</div><div class="k"><b>${escapeHtml(n(reportSummary.loadedTonnes,2))}</b>Loaded t</div><div class="k"><b>${escapeHtml(n(reportSummary.offloadedTonnes,2))}</b>Offloaded t</div><div class="k"><b>${escapeHtml(n(reportSummary.netDifferenceTonnes,2))}</b>Difference t</div></div><h2>Current Fleet</h2><table><thead><tr><th>Truck / Trailer</th><th>Driver</th><th>Current Safari</th><th>Location</th><th>Readiness</th><th>Attention</th></tr></thead><tbody>${currentRows || '<tr><td colspan="6">No current trucks.</td></tr>'}</tbody></table><h2>Safari Milestones & Tonnage</h2><table><thead><tr><th>Truck / Trailer</th><th>Driver</th><th>Safari / Route</th><th>Loaded date</th><th>Journey start</th><th>Border arrival</th><th>Border exit</th><th>Destination arrival</th><th>Offloading date</th><th>Loaded t</th><th>Offloaded t</th><th>Difference t</th><th>Status</th></tr></thead><tbody>${safariHtml || '<tr><td colspan="13">No safari history found.</td></tr>'}</tbody></table><div class="note">Tonnage difference = loaded tonnes − offloaded tonnes. Negative values mean the recorded offloaded weight is higher than the departure weight and should be reviewed.</div><script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
      w.document.close();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not prepare TC Fleet report'); }
  };

  const openNextAction = (item) => {
    if (!item) return;
    if (item.action === 'VIEW_FINES') return navigate('/fleet/fines');
    if (item.action === 'VIEW_OVERSTAY_REGISTER') return navigate('/fleet/my-overstay');
    if (item.action === 'VIEW_DRIVER_SCORECARD') return navigate('/fleet/my-fleet/reports?tab=DRIVERS');
    const row = (data?.rows || []).find((r) => r.vehicle?.id === item.vehicleId);
    if (item.action === 'SET_REFUEL_PLAN' && row?.trip) return loadFuelPoints(row);
    if (item.tripId) return navigate(`/fleet/trips/${item.tripId}/updates`);
    if (item.vehicleId) return navigate(`/fleet/vehicles/${item.vehicleId}/360`);
  };

  const transition = async (row, toStatus) => {
    let reason = '';
    let loadedTonnes;
    if (toStatus === 'CANCELLED') { reason = window.prompt(`Reason for cancelling ${row.trip.number}:`) || ''; if (!reason.trim()) return; }
    if (toStatus === 'DEPARTED') {
      const entered = window.prompt(`Loaded tonnes for ${row.trip.number}:`, row.trip.loadedTonnes ? String(row.trip.loadedTonnes) : '');
      if (entered === null) return;
      loadedTonnes = Number(entered);
      if (!Number.isFinite(loadedTonnes) || loadedTonnes <= 0) return toast.error('Enter the actual loaded tonnes before starting the journey');
      if (loadedTonnes > 200) return toast.error('Enter the load in tonnes, not kilograms');
    }
    if (toStatus === 'COMPLETED' && !window.confirm(`End ${row.trip.number}? This will mark the trip completed.`)) return;
    try { await api.post(`/fleet/trips/${row.trip.id}/transition`, { toStatus, reason, loadedTonnes }, { _silent: true }); toast.success(`Trip moved to ${pretty(toStatus)}`); await load(); }
    catch (e) { toast.error(e.response?.data?.message || `Could not move trip to ${pretty(toStatus)}`); }
  };

  const rowCard = (row) => {
    const alerts = operationalAlerts(row);
    const onSafari = !!row.trip;
    const driverScore = row.driver?.id ? scorecardByDriver.get(row.driver.id) : null;
    const phoneHref = row.driver?.phone ? `tel:${String(row.driver.phone).replace(/\s+/g, '')}` : undefined;
    return <Card key={row.vehicle.id} sx={{ ...softCard, mb: 1.6, overflow: 'hidden' }}>
      <CardContent sx={{ p: { xs: 1.8, md: 2.25 }, '&:last-child': { pb: 2.25 } }}>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} lg={3.2}>
            <Stack direction="row" spacing={1.3} alignItems="center">
              <Avatar variant="rounded" src={row.vehicle.imageUrl || undefined} sx={{ width: 56, height: 56, borderRadius: 3, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><LocalShippingIcon /></Avatar>
              <Box minWidth={0}>
                <Stack direction="row" spacing={.7} alignItems="center" flexWrap="wrap" useFlexGap><Typography variant="h5" fontWeight={950} letterSpacing="-.02em">{row.vehicle.registrationNumber}</Typography><Chip size="small" color={readinessMeta(row.readiness).color} label={readinessMeta(row.readiness).label} sx={{ fontWeight: 750 }} /></Stack>
                <Chip size="small" variant="outlined" color={row.trailer?.registrationNumber?'primary':'warning'} label={row.trailer?.registrationNumber ? `TRAILER · ${row.trailer.registrationNumber}` : 'TRAILER NOT HOOKED'} sx={{mt:.45,fontWeight:850}}/>
                {row.responsibility?.type==='HANDOVER_IN'&&<Chip size="small" color="info" variant="outlined" label="Temporary operational cover" sx={{mt:.5}}/>}
              </Box>
            </Stack>
          </Grid>
          <Grid item xs={12} sm={6} lg={2.8}>
            <Stack direction="row" spacing={1} alignItems="center"><Avatar src={row.driver?.profilePhotoUrl || undefined} sx={{width:40,height:40}}><PersonIcon/></Avatar><Box minWidth={0}><Typography variant="caption" color="text.secondary">My driver</Typography><Stack direction="row" spacing={.55} alignItems="center" flexWrap="wrap" useFlexGap><Typography fontWeight={900} noWrap>{row.driver?.displayName||'No driver assigned'}</Typography>{row.driver&&<Chip size="small" color={driverScoreMeta(driverScore?.overallScore).color} variant="outlined" label={driverScoreMeta(driverScore?.overallScore).label} onClick={()=>navigate('/fleet/my-fleet/reports?tab=DRIVERS')} sx={{height:22,fontWeight:800}}/>}</Stack><Typography variant="caption" color="text.secondary">{row.driver?.phone||'Phone not recorded'}</Typography></Box></Stack>
          </Grid>
          <Grid item xs={12} sm={6} lg={3}>
            <Typography variant="caption" color="text.secondary">Safari / journey</Typography>
            <Stack direction="row" spacing={.7} alignItems="center" flexWrap="wrap" useFlexGap><Typography fontWeight={900}>{row.trip?.number||'No active safari'}</Typography>{row.trip&&<Chip size="small" color={tripStatusColor(row.trip.status)} label={pretty(row.trip.status)} sx={{fontWeight:750}}/>}</Stack>
            <Typography variant="body2" color="text.secondary">{row.trip?`${row.trip.origin||'—'} → ${row.trip.destination||'—'}`:'Truck is currently available for the next assignment'}</Typography>
            {row.trip?.loadedTonnes!=null&&<Typography variant="caption" color="text.secondary" display="block">Loaded: <b>{n(row.trip.loadedTonnes,2)} t</b>{row.trip.offloadedTonnes!=null&&<> · Offloaded: <b>{n(row.trip.offloadedTonnes,2)} t</b> · Difference: <b>{n(row.trip.tonnageDifference,2)} t</b></>}</Typography>}
            {!!row.trip?.fuel?.points?.length&&<Typography variant="caption" display="block" color="primary.main" fontWeight={750}>Refuel plan: {row.trip.fuel.points.length} stop(s) · first {row.trip.fuel.points[0].locationName}</Typography>}
          </Grid>
          <Grid item xs={12} lg={3}>
            <Stack direction="row" spacing={.8} alignItems="flex-start"><LocationOnIcon color="primary" fontSize="small"/><Box><Typography variant="caption" color="text.secondary">Latest location</Typography><Typography fontWeight={850}>{row.currentLocation?.label||(row.currentLocation?.gpsLat?`${row.currentLocation.gpsLat}, ${row.currentLocation.gpsLng}`:'Location pending')}</Typography><Typography variant="caption" color="text.secondary">{row.currentLocation?.at?dateTime(row.currentLocation.at):'Awaiting driver/tracking update'}</Typography></Box></Stack>
          </Grid>
        </Grid>

        {!!alerts.length&&<Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap sx={{mt:1.5}}>{alerts.map(a=><Chip key={a.label} size="small" color={a.color} variant="outlined" label={a.label}/>)}</Stack>}

        <Divider sx={{my:1.6}}/>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{'& .MuiButton-root':{borderRadius:2.5,textTransform:'none',fontWeight:800}}}>
          <Button size="small" variant="contained" disableElevation startIcon={<ForumIcon/>} disabled={!row.driver} onClick={()=>chatDriver(row)}>Chat Driver</Button>
          <Button size="small" variant="outlined" startIcon={<PhoneIcon/>} disabled={!phoneHref} component={phoneHref?'a':'button'} href={phoneHref}>Call Driver</Button>
          {onSafari&&<Button size="small" variant="outlined" startIcon={<RouteIcon/>} onClick={()=>navigate(`/fleet/trips/${row.trip.id}/updates`)}>View Safari</Button>}
          {onSafari&&can('fleet.fuel.allocate')&&<Button size="small" variant="outlined" startIcon={<LocalGasStationIcon/>} onClick={()=>loadFuelPoints(row)}>Refuel Plan</Button>}
          {row.driver&&can('fleet.driver.password.reset')&&<Button size="small" variant="outlined" startIcon={<PasswordIcon/>} onClick={()=>resetPassword(row)}>Reset Password</Button>}
          {onSafari&&row.trip.status==='LOADED'&&can('fleet.trip.update')&&<Button size="small" color="success" variant="contained" disableElevation startIcon={<DoneAllIcon/>} onClick={()=>transition(row,'DEPARTED')}>Start Journey</Button>}
          {onSafari&&row.trip.status==='OFFLOADING'&&can('fleet.trip.complete')&&<Button size="small" color="success" variant="contained" disableElevation startIcon={<DoneAllIcon/>} onClick={()=>transition(row,'COMPLETED')}>Complete Safari</Button>}
          <Button size="small" variant="outlined" startIcon={<LocalShippingIcon/>} onClick={()=>navigate(`/fleet/vehicles/${row.vehicle.id}/360`)}>Truck 360</Button>
          <Button size="small" color="warning" variant="outlined" startIcon={<BuildIcon/>} onClick={()=>navigate(`/workshop/issues?vehicleId=${row.vehicle.id}`)}>Maintenance</Button>
        </Stack>

        <Accordion disableGutters elevation={0} sx={{mt:1.4,border:'1px solid',borderColor:'divider',borderRadius:'12px !important','&:before':{display:'none'},overflow:'hidden'}}>
          <AccordionSummary expandIcon={<ExpandMoreIcon/>} sx={{minHeight:44,'& .MuiAccordionSummary-content':{my:.8}}}><Typography variant="body2" fontWeight={850}>More truck & safari controls</Typography></AccordionSummary>
          <AccordionDetails sx={{pt:0}}>
            {row.readiness&&row.readiness.status!=='READY'&&<Alert severity={row.readiness.eligible?'warning':'error'} sx={{mb:1.5}}>{row.readiness.blockers?.[0]?.reason||row.readiness.warnings?.[0]?.reason||'Review operational readiness before the next journey.'}</Alert>}
            <Grid container spacing={1.5} sx={{mb:1.5}}>
              <Grid item xs={6} md={3}><Info label="Driver licence" value={row.driver?.licenceNumber}/></Grid><Grid item xs={6} md={3}><Info label="Licence class" value={row.driver?.licenceClass}/></Grid>
              <Grid item xs={6} md={3}><Info label="Odometer" value={`${n(row.vehicle.currentOdometer,1)} km`}/></Grid><Grid item xs={6} md={3}><Info label="Completed safaris" value={n(row.completedTrips)}/></Grid>
              {row.trip&&<><Grid item xs={6} md={3}><Info label="Client" value={row.trip.clientName}/></Grid><Grid item xs={6} md={3}><Info label="Cargo" value={row.trip.cargoDescription||row.trip.cargoCategory}/></Grid><Grid item xs={6} md={3}><Info label="Fuel" value={`${n(row.trip.fuel.usedLitres)} / ${n(row.trip.fuel.allocatedLitres)} L`}/></Grid><Grid item xs={6} md={3}><Info label="Expected arrival" value={dateTime(row.trip.expectedArrival)}/></Grid></>}
            </Grid>
            {row.trip&&<><Milestones trip={row.trip}/><Divider sx={{my:1.5}}/></>}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{'& .MuiButton-root':{borderRadius:2,textTransform:'none'}}}>
              <Button size="small" startIcon={<LocalShippingIcon/>} onClick={()=>navigate(`/fleet/vehicles/${row.vehicle.id}/360`)}>Truck 360</Button>
              {row.trip&&can('fleet.trip.update')&&<Button size="small" startIcon={<EditIcon/>} onClick={()=>openTripEditor(row)}>Safari office fields</Button>}
              {row.driver&&can('fleet.driver.operational.manage')&&<Button size="small" startIcon={<PersonIcon/>} onClick={()=>setDriverEdit({...row.driver,licenceExpiry:row.driver.licenceExpiry?String(row.driver.licenceExpiry).slice(0,10):'',passportExpiry:row.driver.passportExpiry?String(row.driver.passportExpiry).slice(0,10):''})}>Driver details</Button>}
              {can('fleet.vehicle.odometer.update')&&<Button size="small" startIcon={<SpeedIcon/>} onClick={()=>setOdometerEdit({vehicleId:row.vehicle.id,tripId:row.trip?.id||'',odometer:row.vehicle.currentOdometer??'',note:''})}>Update odometer</Button>}
              {can('fleet.qr.manage')&&<Button size="small" startIcon={<QrCodeIcon/>} onClick={()=>showQr(row)}>Truck QR</Button>}
              {can('fleet.report.view')&&<Button size="small" startIcon={<PrintIcon/>} onClick={()=>printPdf(`/fleet/vehicles/${row.vehicle.id}/operational-report.pdf`,`${row.vehicle.registrationNumber}-operational-report.pdf`)}>Truck report</Button>}
              {can('fleet.report.view')&&<Button size="small" startIcon={<HistoryIcon/>} onClick={()=>printPdf(`/fleet/vehicles/${row.vehicle.id}/trip-history-report.pdf`,`${row.vehicle.registrationNumber}-trip-history.pdf`)}>Safari history</Button>}
              {row.trip&&can('fleet.trip.cancel')&&CANCELLABLE_STATUSES.includes(row.trip.status)&&!row.trip.actualDeparture&&<Button size="small" color="error" startIcon={<CancelIcon/>} onClick={()=>transition(row,'CANCELLED')}>Cancel safari</Button>}
            </Stack>
          </AccordionDetails>
        </Accordion>
      </CardContent>
    </Card>;
  };

  if (loading) return <Box><Typography variant="h5" fontWeight={950} letterSpacing="-0.02em">My Transport Desk</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Loading your trucks, drivers and safaris…</Typography><LinearProgress sx={{ mt: 2, borderRadius: 5 }} /></Box>;
  if (error) return <Box><Typography variant="h5" fontWeight={950} sx={{ mb: 2 }}>My Transport Desk</Typography><Alert severity="error" sx={{ borderRadius: 3 }} action={<Button onClick={load}>Retry</Button>}>{error}</Alert></Box>;

  return <Box sx={pageSx}>
    <PageHero
      icon={LocalShippingIcon}
      title="My Transport Desk"
      subtitle="Your trucks, your drivers and their safaris"
      action={<Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button variant="outlined" startIcon={<AssessmentIcon/>} onClick={()=>navigate('/fleet/my-fleet/reports')} sx={{borderRadius:2.5,textTransform:'none',fontWeight:800}}>Fleet Intelligence</Button>
        <Button variant="outlined" startIcon={<PrintIcon/>} onClick={printMyTrucksReport} sx={{borderRadius:2.5,textTransform:'none',fontWeight:800}}>Print Fleet</Button>
        <Button variant="outlined" onClick={()=>navigate('/fleet/reports')} sx={{borderRadius:2.5,textTransform:'none',fontWeight:800}}>Standard Reports</Button>
        <Button variant="contained" disableElevation startIcon={<SwapHorizIcon/>} onClick={openHandover} disabled={handoverBusy} sx={{borderRadius:2.5,textTransform:'none',fontWeight:800}}>Handover{pendingHandovers.length?` (${pendingHandovers.length})`:''}</Button>
        <Button variant="outlined" onClick={load} sx={{borderRadius:2.5,textTransform:'none',fontWeight:800}}>Refresh</Button>
      </Stack>}
    />

    {can('fleet.trip.complete') && <Box sx={{mb:2}}><PostTripChecklistQueue onChanged={load} /></Box>}

    <Grid container spacing={1.6} sx={{mb:2}}>
      <Grid item xs={6} md={3}><KPI icon={<LocalShippingIcon/>} color="primary" label="My Trucks" value={n(summary.trucks)} sub={`${n(summary.readyTrucks)} ready`} onClick={()=>navigate('/fleet/my-trucks')} /></Grid>
      <Grid item xs={6} md={3}><KPI icon={<PersonIcon/>} color={insights?.summary?.driversNeedAttention?'warning':'secondary'} label="My Drivers" value={n(summary.drivers)} sub={insights?.summary?.avgDriverScore!=null?`Avg ${insights.summary.avgDriverScore}/100 · ${n(insights.summary.driversNeedAttention)} need review`:'Assigned to my trucks'} onClick={()=>navigate('/fleet/my-fleet/reports?tab=DRIVERS')} /></Grid>
      <Grid item xs={6} md={3}><KPI icon={<RouteIcon/>} color="info" label="Current Safaris" value={n(summary.activeTrips)} sub={`${n(summary.completedTrips)} completed historically`} onClick={()=>navigate('/fleet/my-trucks?view=ACTIVE')} /></Grid>
      <Grid item xs={6} md={3}><KPI icon={<FactCheckIcon/>} color={summary.attentionTrucks?'warning':'success'} label="Need Attention" value={n(summary.attentionTrucks)} sub={summary.attentionTrucks?'Review highlighted trucks':'Everything looks normal'} onClick={()=>navigate('/fleet/my-trucks?view=ATTENTION')} /></Grid>
    </Grid>

    {insights && <>
      <Card sx={{...softCard,mb:2}}><CardContent sx={{p:1.5,'&:last-child':{pb:1.5}}}><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" alignItems={{md:'center'}} spacing={1}><Box><Typography fontWeight={950}>Fleet performance snapshot</Typography><Typography variant="body2" color="text.secondary">Everything below is calculated only from trucks currently under your operational responsibility.</Typography></Box><Stack direction="row" spacing={.6}>{[7,30,90].map((d)=><Chip key={d} clickable label={`${d} days`} color={insightDays===d?'primary':'default'} variant={insightDays===d?'filled':'outlined'} onClick={()=>setInsightDays(d)} sx={{fontWeight:800}}/>)}</Stack></Stack></CardContent></Card>

      <Grid container spacing={1.4} sx={{mb:2}}>
        <Grid item xs={6} md={2.4}><KPI icon={<SpeedIcon/>} color="info" label="Mileage" value={`${n(insights.summary?.mileageKm,1)} km`} sub={`${insightDays}-day recorded movement`} onClick={()=>navigate('/fleet/my-fleet/reports?tab=MILEAGE')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<LocalGasStationIcon/>} color="success" label="Fuel" value={`${n(insights.summary?.fuelLitres,0)} L`} sub={money(insights.summary?.fuelCost, insights.currency)} onClick={()=>navigate('/fleet/my-fleet/reports?tab=ROUTES')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<PaidIcon/>} color="secondary" label="Operating Cost" value={money(insights.summary?.totalOperatingCost, insights.currency)} sub={insights.summary?.costPerKm!=null?`${money(insights.summary.costPerKm, insights.currency)} / km`:'Cost / km pending'} onClick={()=>navigate('/fleet/my-fleet/reports?tab=EXPENSES')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<GavelIcon/>} color={insights.summary?.unpaidFines?'warning':'success'} label="Fines" value={n(insights.summary?.fines)} sub={`${n(insights.summary?.unpaidFines)} open · ${money(insights.summary?.fineAmount, insights.currency)}`} onClick={()=>navigate('/fleet/fines')} /></Grid>
        <Grid item xs={12} md={2.4}><KPI icon={<HourglassTopIcon/>} color={insights.summary?.overstay?'error':insights.summary?.overstayWarning?'warning':'success'} label="Overstay" value={n(insights.summary?.overstay)} sub={`${n(insights.summary?.overstayWarning)} approaching`} onClick={()=>navigate('/fleet/my-overstay')} /></Grid>
      </Grid>

      <Grid container spacing={1.6} sx={{mb:2}}>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>My fleet status</Typography><Typography variant="caption" color="text.secondary">Where your trucks are right now.</Typography><Box sx={{height:255,position:'relative'}}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={insights.charts?.fleetStatus||[]} dataKey="value" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={4}>{(insights.charts?.fleetStatus||[]).map((_,i)=><Cell key={i} fill={[theme.palette.primary.main,theme.palette.info.main,theme.palette.warning.main,theme.palette.success.main,theme.palette.error.main,theme.palette.secondary.main][i%6]}/>)}</Pie><ChartTooltip/></PieChart></ResponsiveContainer><Box sx={{position:'absolute',inset:0,display:'grid',placeItems:'center',pointerEvents:'none'}}><Box textAlign="center"><Typography variant="h5" fontWeight={950}>{n(insights.summary?.trucks)}</Typography><Typography variant="caption" color="text.secondary">trucks</Typography></Box></Box></Box></CardContent></Card></Grid>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>Mileage trend</Typography><Typography variant="caption" color="text.secondary">Recorded odometer movement across your fleet.</Typography><ResponsiveContainer width="100%" height={245}><LineChart data={insights.charts?.mileageTrend||[]} margin={{top:18,right:10,left:-12,bottom:0}}><CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider}/><XAxis dataKey="date" tick={{fontSize:10}}/><YAxis tick={{fontSize:10}}/><ChartTooltip/><Line type="monotone" dataKey="km" name="Kilometres" stroke={theme.palette.primary.main} strokeWidth={3} dot={false}/></LineChart></ResponsiveContainer></CardContent></Card></Grid>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>Operating cost mix</Typography><Typography variant="caption" color="text.secondary">Fuel, trip expenses and fines for your trucks only.</Typography><ResponsiveContainer width="100%" height={245}><BarChart data={(insights.charts?.expenseBreakdown||[]).slice(0,7)} layout="vertical" margin={{top:12,right:14,left:28,bottom:0}}><CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={theme.palette.divider}/><XAxis type="number" hide/><YAxis type="category" dataKey="name" width={86} tick={{fontSize:10}}/><ChartTooltip formatter={(v)=>money(v,insights.currency)}/><Bar dataKey="value" name="Cost" fill={theme.palette.secondary.main} radius={[0,8,8,0]}/></BarChart></ResponsiveContainer></CardContent></Card></Grid>
      </Grid>

      {!!insights.driverScorecards?.length&&<Card sx={{...softCard,mb:2}}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1} alignItems={{md:'center'}}><Box><Typography variant="h6" fontWeight={950}>My driver performance</Typography><Typography variant="body2" color="text.secondary">Transparent operational scorecards for drivers attached to your current trucks.</Typography></Box><Stack direction="row" spacing={.7} alignItems="center"><Chip color={insights.summary?.driversNeedAttention?'warning':'success'} label={`${n(insights.summary?.driversNeedAttention)} need review`}/><Button size="small" variant="outlined" onClick={()=>navigate('/fleet/my-fleet/reports?tab=DRIVERS')}>Open scorecards</Button></Stack></Stack><Grid container spacing={1.5} sx={{mt:.5}}><Grid item xs={12} lg={7}><Box sx={{height:240}}><ResponsiveContainer width="100%" height="100%"><BarChart data={[...(insights.charts?.driverScores||[])].sort((a,b)=>a.score-b.score).slice(0,10)} margin={{top:18,right:10,left:8,bottom:28}}><CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider}/><XAxis dataKey="driver" tick={{fontSize:9}} angle={-20} textAnchor="end" interval={0} height={58}/><YAxis domain={[0,100]} tick={{fontSize:10}}/><ChartTooltip/><Bar dataKey="score" name="Overall score" fill={theme.palette.primary.main} radius={[8,8,0,0]}/></BarChart></ResponsiveContainer></Box></Grid><Grid item xs={12} lg={5}><Stack spacing={1} sx={{pt:1}}>{(insights.driverScorecards||[]).filter((d)=>d.alerts?.length||d.overallScore<70).slice(0,5).map((d)=><Box key={d.driverId} sx={{p:1.15,border:'1px solid',borderColor:'divider',borderRadius:2.5}}><Stack direction="row" justifyContent="space-between" spacing={1}><Box minWidth={0}><Typography fontWeight={900}>{d.driverName}</Typography><Typography variant="caption" color="text.secondary">{d.truck} · Safety {d.safetyScore??'—'} · Reliability {d.reliabilityScore??'—'}</Typography>{d.alerts?.[0]&&<Typography variant="caption" display="block" color="warning.main" fontWeight={750}>{d.alerts[0]}</Typography>}</Box><Chip size="small" color={driverScoreMeta(d.overallScore).color} label={driverScoreMeta(d.overallScore).label}/></Stack></Box>)}{!(insights.driverScorecards||[]).some((d)=>d.alerts?.length||d.overallScore<70)&&<Alert severity="success" sx={{borderRadius:2.5}}>No driver scorecard needs immediate attention in this period.</Alert>}</Stack></Grid></Grid><Alert severity="info" sx={{mt:1.2,borderRadius:2.5}}>The score is an operational indicator, not an automatic disciplinary decision. Truck defects from the post-trip checklist are shown separately and are not automatically treated as driver fault.</Alert></CardContent></Card>}

      {!!insights.nextActions?.length&&<Card sx={{...softCard,mb:2,borderColor:(t)=>alpha(t.palette.warning.main,.35)}}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1}><Box><Stack direction="row" spacing={1} alignItems="center"><WarningAmberIcon color="warning"/><Typography variant="h6" fontWeight={950}>Needs your attention</Typography></Stack><Typography variant="body2" color="text.secondary">FleetOps has translated your fleet data into the next operational actions.</Typography></Box><Button size="small" startIcon={<AssessmentIcon/>} onClick={()=>navigate('/fleet/my-fleet/reports')}>Open Fleet Intelligence</Button></Stack><Grid container spacing={1.1} sx={{mt:.8}}>{insights.nextActions.slice(0,8).map((a,i)=><Grid item xs={12} md={6} key={`${a.type}-${a.vehicleId||i}-${i}`}><Box sx={{p:1.35,border:'1px solid',borderColor:'divider',borderRadius:2.5,bgcolor:(t)=>alpha(a.priority==='CRITICAL'?t.palette.error.main:a.priority==='HIGH'?t.palette.warning.main:t.palette.info.main,.045)}}><Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start"><Box minWidth={0}><Stack direction="row" spacing={.65} alignItems="center" flexWrap="wrap" useFlexGap><Typography fontWeight={900}>{a.truck}{a.trailer&&a.trailer!=='—'?` · ${a.trailer}`:''}</Typography><Chip size="small" color={a.priority==='CRITICAL'?'error':a.priority==='HIGH'?'warning':'info'} label={a.priority}/></Stack><Typography variant="body2" fontWeight={800} sx={{mt:.35}}>{a.title}</Typography><Typography variant="caption" color="text.secondary">{a.detail}</Typography></Box><Button size="small" variant="outlined" onClick={()=>openNextAction(a)} sx={{flexShrink:0}}>Open</Button></Stack></Box></Grid>)}</Grid></CardContent></Card>}
    </>}

    {pendingHandovers.length>0&&<Card sx={{...softCard,mb:2,borderColor:(t)=>alpha(t.palette.warning.main,.45)}}><CardContent sx={{p:2,'&:last-child':{pb:2}}}><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1.5}><Box><Typography fontWeight={950}>Handover requests awaiting you</Typography><Typography variant="body2" color="text.secondary">Accepting gives you temporary operational control only. Permanent truck ownership does not change.</Typography></Box><Chip color="warning" label={`${pendingHandovers.length} pending`}/></Stack><Stack spacing={1} sx={{mt:1.5}}>{pendingHandovers.map((invite)=><Box key={invite.id} sx={{p:1.4,borderRadius:2.5,border:'1px solid',borderColor:'divider'}}><Stack direction={{xs:'column',sm:'row'}} justifyContent="space-between" spacing={1.2} alignItems={{sm:'center'}}><Box><Typography fontWeight={850}>{invite.handover?.sourceCoordinator?.name||'Transport Coordinator'} · {(invite.vehicles||[]).length} truck(s)</Typography><Typography variant="caption" color="text.secondary">{new Date(invite.handover.startDate).toLocaleDateString()} – {new Date(invite.handover.endDate).toLocaleDateString()} · {pretty(invite.handover.reasonType)}</Typography><Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap sx={{mt:.7}}>{(invite.vehicles||[]).map((item)=><Chip key={item.id} size="small" variant="outlined" label={item.vehicle?.registrationNumber||'Truck'}/>)}</Stack></Box><Stack direction="row" spacing={1}><Button size="small" color="error" startIcon={<CloseIcon/>} onClick={()=>respondHandover(invite.id,'DECLINE')}>Decline</Button><Button size="small" variant="contained" startIcon={<CheckIcon/>} onClick={()=>respondHandover(invite.id,'ACCEPT')}>Accept</Button></Stack></Stack></Box>)}</Stack></CardContent></Card>}

    <Card id="my-trucks" sx={{...softCard,mb:2,scrollMarginTop:88}}><CardContent sx={{p:1.5,'&:last-child':{pb:1.5}}}><TextField fullWidth size="small" placeholder="Find my truck, trailer, driver, safari, route or location…" value={search} onChange={(e)=>setSearch(e.target.value)} InputProps={{sx:{borderRadius:2.5}}}/><Stack direction="row" spacing={.75} flexWrap="wrap" useFlexGap sx={{mt:1.25}}>{[['ALL','All'],['ON_ROAD','On Road'],['BORDER','At Border'],['OFFLOADING','Destination / Offloading'],['AVAILABLE','Available'],['ATTENTION','Need Attention']].map(([key,label])=><Chip key={key} clickable label={label} color={stageFilter===key?'primary':'default'} variant={stageFilter===key?'filled':'outlined'} onClick={()=>setStageFilter(key)} sx={{fontWeight:800}}/>)}</Stack></CardContent></Card>

    <Stack direction={{xs:'column',sm:'row'}} justifyContent="space-between" alignItems={{sm:'center'}} spacing={.5} sx={{mb:1.25}}><Box><Typography variant="h6" fontWeight={950}>My trucks & drivers</Typography><Typography variant="body2" color="text.secondary">Only vehicles currently under your operational responsibility are shown here.</Typography></Box><Chip label={`${visibleRows.length} visible`} color="primary" variant="outlined"/></Stack>
    {visibleRows.length ? visibleRows.map(rowCard) : <EmptyState title="No trucks found" subtitle={search?'Nothing in your responsibility matches this search.':'Transport/Operations management has not assigned an operational truck to you yet.'}/>} 

    <Dialog open={!!tripEdit} onClose={() => setTripEdit(null)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Office trip controls — {tripEdit?.number}</DialogTitle><DialogContent dividers>{tripEdit && <Grid container spacing={2}>
      <Grid item xs={12} sm={6}><TextField select fullWidth label="Client" value={tripEdit.clientId} onChange={(e) => setTripEdit((f) => ({ ...f, clientId: e.target.value }))}><MenuItem value="">No client</MenuItem>{clients.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}</TextField></Grid>
      <Grid item xs={12} sm={6}><TextField select fullWidth label="Route" value={tripEdit.routeId} onChange={(e) => { const id = e.target.value; const r = routes.find((x) => x.id === id); const plannedFuel = (r?.refuelPoints || []).reduce((sum, point) => sum + Number(point.expectedLitres || 0), 0); const distance = r?.distanceKm == null ? '' : Number(r.distanceKm); const mileage = r?.mileageRate && distance ? Number(r.mileageRate) * distance : ''; setTripEdit((f) => ({ ...f, routeId: id, standardDistanceKm: distance || f.standardDistanceKm, fuelAllocationLitres: plannedFuel || f.fuelAllocationLitres, mileageAllowance: mileage || f.mileageAllowance })); }}><MenuItem value="">Custom route</MenuItem>{routes.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}{r.distanceKm ? ` · ${Number(r.distanceKm).toLocaleString()} km` : ''}</MenuItem>)}</TextField></Grid>
      <Grid item xs={12} sm={6}><TextField fullWidth label="Cargo / load" value={tripEdit.cargoDescription} onChange={(e) => setTripEdit((f) => ({ ...f, cargoDescription: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Cargo type" value={tripEdit.cargoCategory} onChange={(e) => setTripEdit((f) => ({ ...f, cargoCategory: e.target.value }))} /></Grid>
      <Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Trip distance km" value={tripEdit.standardDistanceKm} onChange={(e) => setTripEdit((f) => ({ ...f, standardDistanceKm: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Fuel allocated L" value={tripEdit.fuelAllocationLitres} onChange={(e) => setTripEdit((f) => ({ ...f, fuelAllocationLitres: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Mileage money allocated" value={tripEdit.mileageAllowance} onChange={(e) => setTripEdit((f) => ({ ...f, mileageAllowance: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Return mileage money" value={tripEdit.returnMileageAllowance} onChange={(e) => setTripEdit((f) => ({ ...f, returnMileageAllowance: e.target.value }))} /></Grid>
      {[['Expected dispatch','expectedDeparture'],['Expected loading','expectedLoadingAt'],['Expected border arrival','expectedBorderArrival'],['Expected border exit','expectedBorderExit'],['Expected offloading','expectedOffloadingAt'],['Expected final arrival','expectedArrival']].map(([label,key]) => <Grid item xs={12} sm={6} key={key}><TextField type="datetime-local" fullWidth label={label} InputLabelProps={{ shrink: true }} value={tripEdit[key]} onChange={(e) => setTripEdit((f) => ({ ...f, [key]: e.target.value }))} /></Grid>)}
    </Grid>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setTripEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveTrip} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save office fields'}</Button></DialogActions></Dialog>

    <Dialog open={!!driverEdit} onClose={() => setDriverEdit(null)} maxWidth="sm" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Driver operational details</DialogTitle><DialogContent dividers>{driverEdit && <Grid container spacing={2}><Grid item xs={12}><Alert severity="info" sx={{ borderRadius: 2.5 }}>The Fleet display name/contact can be corrected here without overwriting the HR legal employee master record.</Alert></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Fleet display name" value={driverEdit.displayName || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, operationalName: e.target.value, displayName: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={driverEdit.phone || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, operationalPhone: e.target.value, phone: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Licence number" value={driverEdit.licenceNumber || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Licence class" value={driverEdit.licenceClass || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" fullWidth label="Licence expiry" InputLabelProps={{ shrink: true }} value={driverEdit.licenceExpiry || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceExpiry: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Passport number" value={driverEdit.passportNumber || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, passportNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" fullWidth label="Passport expiry" InputLabelProps={{ shrink: true }} value={driverEdit.passportExpiry || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, passportExpiry: e.target.value }))} /></Grid></Grid>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDriverEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveDriver} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save driver details'}</Button></DialogActions></Dialog>

    <Dialog open={!!odometerEdit} onClose={() => setOdometerEdit(null)} maxWidth="xs" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Update dashboard mileage</DialogTitle><DialogContent dividers>{odometerEdit && <Stack spacing={2}><TextField type="number" fullWidth label="Odometer / dashboard km" value={odometerEdit.odometer} onChange={(e) => setOdometerEdit((f) => ({ ...f, odometer: e.target.value }))} /><TextField multiline minRows={2} fullWidth label="Note" value={odometerEdit.note} onChange={(e) => setOdometerEdit((f) => ({ ...f, note: e.target.value }))} /><Alert severity="info" sx={{ borderRadius: 2.5 }}>Mileage cannot go backwards. Every change is kept in the Fleet audit/odometer history.</Alert></Stack>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setOdometerEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || odometerEdit?.odometer === ''} onClick={saveOdometer} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>Save mileage</Button></DialogActions></Dialog>

    <Dialog open={!!fuelEdit} onClose={() => setFuelEdit(null)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Fuel points — {fuelEdit?.number}</DialogTitle><DialogContent dividers><Stack spacing={1.5}>{fuelEdit?.points?.map((p, i) => <Grid container spacing={1} key={i} alignItems="center"><Grid item xs={12} md={3}><TextField size="small" fullWidth label={`Point ${i + 1} location`} value={p.locationName} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, locationName:e.target.value } : x) }))} /></Grid><Grid item xs={6} md={2}><TextField size="small" fullWidth label="Station" value={p.stationName} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, stationName:e.target.value } : x) }))} /></Grid><Grid item xs={6} md={2}><TextField size="small" type="number" fullWidth label="Litres" value={p.expectedLitres} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, expectedLitres:e.target.value } : x) }))} /></Grid><Grid item xs={10} md={4}><TextField size="small" fullWidth label="Notes" value={p.notes} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, notes:e.target.value } : x) }))} /></Grid><Grid item xs={2} md={1}><IconButton color="error" onClick={() => setFuelEdit((f) => ({ ...f, points:f.points.filter((_,j)=>j!==i) }))}><DeleteOutlineIcon /></IconButton></Grid></Grid>)}<Button startIcon={<AddIcon />} onClick={() => setFuelEdit((f) => ({ ...f, points:[...f.points,{ locationName:'',region:'',country:'',stationName:'',expectedLitres:'',notes:'' }] }))} sx={{ borderRadius: 2, textTransform: 'none', alignSelf: 'flex-start' }}>Add fuel point</Button><Alert severity="info" sx={{ borderRadius: 2.5 }}>These ordered refuelling points are shown directly to the driver in My Truck / Driver Workspace. Fuel requests and transactions can also be linked to the plan.</Alert></Stack></DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setFuelEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveFuelPoints} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>Save fuel plan</Button></DialogActions></Dialog>

    <Dialog open={handoverOpen} onClose={()=>!handoverBusy&&setHandoverOpen(false)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{fontWeight:950}}>Create temporary truck handover</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{borderRadius:2.5}}>This does <b>not</b> permanently reassign your truck. The receiving TC gets temporary operational cover only after accepting the request. You cannot see their capacity.</Alert><Grid container spacing={2}><Grid item xs={12} sm={6}><TextField select fullWidth label="Receiving Transport Coordinator" value={handoverForm.recipientCoordinatorId} onChange={(e)=>setHandoverForm((f)=>({...f,recipientCoordinatorId:e.target.value}))}><MenuItem value="">Select TC</MenuItem>{handoverRecipients.map((tc)=><MenuItem key={tc.id} value={tc.id}>{tc.name}{tc.employeeNo?` · ${tc.employeeNo}`:''}</MenuItem>)}</TextField></Grid><Grid item xs={6} sm={3}><TextField type="date" fullWidth label="From" InputLabelProps={{shrink:true}} value={handoverForm.startDate} onChange={(e)=>setHandoverForm((f)=>({...f,startDate:e.target.value}))}/></Grid><Grid item xs={6} sm={3}><TextField type="date" fullWidth label="Until" InputLabelProps={{shrink:true}} value={handoverForm.endDate} onChange={(e)=>setHandoverForm((f)=>({...f,endDate:e.target.value}))}/></Grid><Grid item xs={12} sm={4}><TextField select fullWidth label="Reason" value={handoverForm.reasonType} onChange={(e)=>setHandoverForm((f)=>({...f,reasonType:e.target.value}))}><MenuItem value="LEAVE">Leave</MenuItem><MenuItem value="OFF_DUTY">Off duty</MenuItem><MenuItem value="TRAINING">Training</MenuItem><MenuItem value="EMERGENCY">Emergency</MenuItem><MenuItem value="OTHER">Other</MenuItem></TextField></Grid><Grid item xs={12} sm={8}><TextField fullWidth label="Handover note" value={handoverForm.reason} onChange={(e)=>setHandoverForm((f)=>({...f,reason:e.target.value}))}/></Grid></Grid><Box><Typography fontWeight={900} mb={1}>Select my trucks</Typography>{handoverVehicles.length?<Grid container spacing={1}>{handoverVehicles.map((v)=>{const selected=handoverForm.vehicleIds.includes(v.id);return <Grid item xs={12} sm={6} md={4} key={v.id}><Button fullWidth variant={selected?'contained':'outlined'} color={selected?'primary':'inherit'} startIcon={<LocalShippingIcon/>} onClick={()=>setHandoverForm((f)=>({...f,vehicleIds:selected?f.vehicleIds.filter((id)=>id!==v.id):[...f.vehicleIds,v.id]}))} sx={{justifyContent:'flex-start',borderRadius:2.5,textTransform:'none'}}>{v.registrationNumber}</Button></Grid>})}</Grid>:<Alert severity="warning">No permanently assigned truck is currently available for handover.</Alert>}</Box>{activeHandovers.length>0&&<Typography variant="caption" color="text.secondary">You currently have {activeHandovers.length} active/pending handover record(s). Trucks already in an overlapping handover are automatically excluded.</Typography>}</Stack></DialogContent><DialogActions sx={{px:3,pb:2}}><Button onClick={()=>setHandoverOpen(false)} disabled={handoverBusy}>Cancel</Button><Button variant="contained" disableElevation startIcon={<SwapHorizIcon/>} onClick={createHandover} disabled={handoverBusy||!handoverForm.recipientCoordinatorId||!handoverForm.vehicleIds.length}>{handoverBusy?'Sending…':'Send handover request'}</Button></DialogActions></Dialog>

    <Dialog open={!!driverCredentials} onClose={()=>setDriverCredentials(null)} maxWidth="xs" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{fontWeight:950}}>Temporary driver login</DialogTitle><DialogContent dividers><Alert severity="warning" sx={{mb:2,borderRadius:2.5}}>Show these credentials securely to {driverCredentials?.driverName || 'the driver'}. The driver must change the password after signing in.</Alert><Typography variant="caption" color="text.secondary">Username</Typography><Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}><Typography variant="h6" fontWeight={900} sx={{wordBreak:'break-all'}}>{driverCredentials?.username||'—'}</Typography><IconButton onClick={()=>navigator.clipboard?.writeText(driverCredentials?.username||'')}><ContentCopyIcon/></IconButton></Stack><Divider sx={{my:1.5}}/><Typography variant="caption" color="text.secondary">Temporary password</Typography><Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}><Typography variant="h6" fontWeight={900} sx={{wordBreak:'break-all'}}>{driverCredentials?.temporaryPassword||'—'}</Typography><IconButton onClick={()=>navigator.clipboard?.writeText(driverCredentials?.temporaryPassword||'')}><ContentCopyIcon/></IconButton></Stack></DialogContent><DialogActions><Button variant="contained" onClick={()=>setDriverCredentials(null)}>Done</Button></DialogActions></Dialog>

    <FleetQrLabelDialog open={!!qr} qr={qr} onClose={() => setQr(null)} />
  </Box>;
}