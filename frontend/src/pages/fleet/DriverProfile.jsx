/*
 * Driver details: a soft header (photo, name, status, figures, Driver 360), tabs
 * (Overview · Documents · Assignments · History · Training · SHEQ), who the
 * driver is (with Edit), the licence and passport, the truck they drive with
 * Assign / Request / Pick buttons, and their history.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutlineRounded';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import CreditCardIcon from '@mui/icons-material/CreditCardOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import CakeIcon from '@mui/icons-material/CakeOutlined';
import WcIcon from '@mui/icons-material/WcOutlined';
import HubIcon from '@mui/icons-material/HubOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import CloseIcon from '@mui/icons-material/CloseRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import SwapHorizIcon from '@mui/icons-material/SwapHorizRounded';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeartOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import WorkOutlineIcon from '@mui/icons-material/WorkOutlineRounded';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import { api } from '../../api/client.js';
import DriverDocumentsCard from '../../components/fleet/DriverDocumentsCard.jsx';
import AllocateDriverDialog from '../../components/fleet/AllocateDriverDialog.jsx';
import DriverExchangeHistory from '../../components/fleet/DriverExchangeHistory.jsx';
import { POOL_ACTION, usePoolMode, usePoolRequests } from '../../components/fleet/PoolRequests.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';

const show = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const dateOnly = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dateTime = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const dayOnly = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
const fullName = (e) => (e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : '');
const STATUS_COLOUR = { AVAILABLE: '#16a34a', ASSIGNED: '#0891b2', ON_TRIP: '#4f46e5', ON_LEAVE: '#d97706', MEDICAL_RESTRICTION: '#d97706', SUSPENDED: '#dc2626', LICENCE_EXPIRED: '#dc2626', INACTIVE: '#64748b', TERMINATED: '#64748b' };
const NATIONALITIES = ['Tanzanian', 'Kenyan', 'Ugandan', 'Rwandan', 'Burundian', 'Zambian', 'Malawian', 'Congolese (DRC)', 'Mozambican', 'Other'];

/** Local / Transit / Reserve pool, in words. Exported for the tests. */
export const workLabel = (category) => ({ LOCAL: 'Local', CROSS_BORDER: 'Transit', RESERVE: 'Reserve pool', GENERAL: 'General' }[category] || pretty(category));

const card = { borderRadius: '20px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), bgcolor: 'background.paper', boxShadow: '0 18px 40px -34px rgba(76,29,149,.45)' };
const pad = { p: { xs: 2, md: 2.5 }, '&:last-child': { pb: { xs: 2, md: 2.5 } } };

function CardHead({ icon: Icon, title, hint, action }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.75 }}>
      <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}><Icon /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 16.5, fontWeight: 900, letterSpacing: '-0.01em' }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{hint}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

function Fact({ icon: Icon, label, value, strong }) {
  return (
    <Grid item xs={12} sm={6}>
      <Stack direction="row" spacing={1.4} alignItems="center" sx={{ py: 0.7 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), flexShrink: 0 }}><Icon sx={{ fontSize: 18 }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', lineHeight: 1.25 }}>{label}</Typography>
          <Typography sx={{ fontSize: 14, fontWeight: strong || value ? 850 : 600, color: value ? 'text.primary' : 'text.disabled', wordBreak: 'break-word', lineHeight: 1.3 }}>{show(value)}</Typography>
        </Box>
      </Stack>
    </Grid>
  );
}

function HeaderFigure({ icon: Icon, value, label, colour }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ pl: 1, pr: 1.5, py: 0.9, borderRadius: '14px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), boxShadow: '0 8px 20px -18px rgba(76,29,149,.5)' }}>
      <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 19 }} /></Box>
      <Box>
        <Typography sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1 }}>{value}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>
      </Box>
    </Stack>
  );
}

function AssignRow({ icon: Icon, colour, label, value, action }) {
  return (
    <Stack direction="row" spacing={1.4} alignItems="center" sx={{ px: 1.4, py: 1.1, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 19 }} /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{label}</Typography>
        <Typography sx={{ fontSize: 13, color: value ? 'text.primary' : 'text.secondary', fontWeight: value ? 750 : 600 }} noWrap>{value || 'None'}</Typography>
      </Box>
      {action}
    </Stack>
  );
}
const rowBtn = { borderRadius: '11px', textTransform: 'none', fontWeight: 800, flexShrink: 0, px: 1.5 };

function Row({ title, subtitle, chip, action }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1.15, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{subtitle}</Typography>}
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>{chip}{action}</Stack>
    </Stack>
  );
}
function Empty({ icon: Icon = InventoryIcon, children }) {
  return (
    <Stack alignItems="center" spacing={1.25} sx={{ py: 4 }}>
      <Box sx={{ width: 76, height: 76, borderRadius: '22px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), transform: 'rotate(-6deg)' }}><Icon sx={{ fontSize: 40 }} /></Box>
      <Typography sx={{ fontSize: 13.5, color: 'text.secondary', fontWeight: 650 }}>{children}</Typography>
    </Stack>
  );
}
function expiryChip(expiryDate) {
  if (!expiryDate) return null;
  const days = Math.ceil((new Date(expiryDate) - Date.now()) / 864e5);
  if (Number.isNaN(days)) return null;
  const [label, color] = days < 0 ? ['Expired', 'error'] : days <= 30 ? [`${days} days left`, 'warning'] : ['Valid', 'success'];
  return <Chip size="small" color={color} label={label} sx={{ fontWeight: 750 }} />;
}

const TABS = [
  ['overview', 'Overview', GridViewIcon], ['documents', 'Documents', DescriptionIcon], ['assignments', 'Assignments', LocalShippingIcon],
  ['history', 'History', HistoryIcon], ['training', 'Training', SchoolIcon], ['sheq', 'SHEQ', HealthAndSafetyIcon],
];

export default function DriverProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [driver, setDriver] = useState(null);   // /fleet/drivers/:id (decorated)
  const [ops, setOps] = useState(null);          // /fleet/drivers/:id/360
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [historyTab, setHistoryTab] = useState('trips');
  const [photoOpen, setPhotoOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [truckHistoryOpen, setTruckHistoryOpen] = useState(false);
  // Reserve pool: Pick / Request / Allocate, as the admin set it.
  const { user } = useAuth();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const pool = usePoolMode();
  const { rows: poolRequests, reload: reloadRequests } = usePoolRequests(true);
  const [allocating, setAllocating] = useState(false);
  const [trucks, setTrucks] = useState([]);
  const openAllocate = async () => {
    setAllocating(true);
    try { const { data } = await api.get('/fleet/vehicles', { _silent: true }); setTrucks(Array.isArray(data?.data) ? data.data : []); } catch { setTrucks([]); }
  };
  // Edit the driver's details.
  const canEdit = can('fleet.driver.manage') || can('fleet.driver.pool.manage') || can('fleet.compliance.manage');
  const [editing, setEditing] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api.get(`/fleet/drivers/${id}`)
      .then((r) => { if (alive) setDriver(r.data?.data || null); })
      .catch((e) => { if (alive) setError(e.response?.data?.message || 'Could not load driver profile'); })
      .finally(() => { if (alive) setLoading(false); });
    // 360 gives assignment, trip history, SHEQ, training, documents and readiness.
    api.get(`/fleet/drivers/${id}/360`, { _silent: true })
      .then((r) => { if (alive) setOps(r.data?.data || null); })
      .catch(() => { if (alive) setOps(null); });
    return () => { alive = false; };
  }, [id, reload]);

  const name = driver?.displayName || driver?.operationalName || fullName(driver?.employee) || driver?.externalName || 'Driver';
  const phone = driver?.displayPhone || driver?.operationalPhone || driver?.employee?.personalPhone || driver?.externalPhone || null;
  const vehicle = ops?.vehicle || driver?.assignedVehicle || null;
  const trailer = ops?.trailer || null;
  const trip = ops?.activeTrip || null;

  const documents = ops?.history?.documents || driver?.documents || [];
  const otherDocs = documents.filter((d) => !['DRIVING_LICENCE', 'PASSPORT'].includes(d.type));
  const training = ops?.history?.training || [];
  const trips = ops?.history?.trips || [];
  const sheq = ops?.history?.sheq || [];
  const statusHistory = driver?.statusHistory || ops?.history?.restrictions || [];
  const workshopAssignments = driver?.workshopAssignments || [];
  const stats = useMemo(() => ({ trips: trips.length, documents: documents.length, training: training.length, sheq: sheq.length }), [trips, documents, training, sheq]);

  if (loading) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!driver) return <Alert severity="warning">Driver not found.</Alert>;

  const statusColour = STATUS_COLOUR[driver.opStatus] || '#64748b';
  const inPool = driver.category === 'RESERVE' && !driver.assignedVehicleId;
  const myRequest = poolRequests.find((r) => r.driverId === driver.id && r.status === 'PENDING' && r.requestedById === user?.id);
  const poolWords = POOL_ACTION[pool.action];
  const historyTabs = [
    ['trips', 'Trips', trips.length, LocalShippingIcon, '#2563eb'],
    ['training', 'Training', training.length, SchoolIcon, '#7c3aed'],
    ['docs', 'Other docs', otherDocs.length, DescriptionIcon, '#0891b2'],
    ['status', 'Status history', statusHistory.length, MonitorHeartIcon, '#16a34a'],
    ['sheq', 'SHEQ', sheq.length, HealthAndSafetyIcon, '#d97706'],
  ];
  const openEdit = () => {
    setEditError('');
    setEditing({
      externalName: driver.externalName || '', externalPhone: driver.externalPhone || '', email: driver.email || '', dateOfBirth: dayOnly(driver.dateOfBirth),
      gender: driver.gender || '', nationality: driver.nationality || '', licenceClass: driver.licenceClass || '', operationalName: driver.operationalName || '',
    });
  };
  const saveEdit = async () => {
    setSavingEdit(true); setEditError('');
    try {
      const body = { ...editing };
      if (driver.employeeId) { delete body.externalName; delete body.externalPhone; }
      await api.patch(`/fleet/drivers/${driver.id}`, body, { _silent: true });
      toast.success('Driver details saved'); setEditing(null); setReload((n) => n + 1);
    } catch (e) { setEditError(e.response?.data?.message || 'Could not save'); }
    finally { setSavingEdit(false); }
  };

  // The Truck row's button: a reserve driver gets Request / Pick / Allocate; a driver on a truck opens it.
  const truckAction = inPool
    ? (myRequest ? <Chip size="small" color="warning" icon={<HourglassIcon />} label="Requested" sx={{ fontWeight: 800 }} />
      : poolWords && <Button size="small" variant="outlined" startIcon={<SwapHorizIcon />} onClick={openAllocate} sx={rowBtn}>{pool.action === 'REQUEST' ? 'Request' : pool.action === 'PICK' ? 'Pick' : 'Assign'}</Button>)
    : vehicle?.id ? <Button size="small" variant="outlined" startIcon={<VisibilityIcon />} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}`)} sx={rowBtn}>Open</Button> : null;

  const historyList = (which) => {
    if (which === 'trips') return trips.length ? trips.map((t) => <Row key={t.id} title={t.number} subtitle={`${show(t.origin)} → ${show(t.destination)}`} chip={<Chip size="small" label={pretty(t.status)} sx={{ fontWeight: 750 }} />} action={<Button size="small" onClick={() => navigate(`/fleet/trips/${t.id}/updates`)} sx={{ textTransform: 'none', fontWeight: 800 }}>Open</Button>} />) : <Empty icon={RouteIcon}>No trips yet.</Empty>;
    if (which === 'training') return training.length ? training.map((t) => <Row key={t.id} title={t.trainingName || t.title || t.requirement || pretty(t.type) || 'Training'} subtitle={`Expiry: ${dateOnly(t.expiryDate)}`} chip={expiryChip(t.expiryDate)} />) : <Empty icon={SchoolIcon}>No training records.</Empty>;
    if (which === 'docs') return otherDocs.length ? otherDocs.map((d) => <Row key={d.id} title={`${pretty(d.type || d.documentType) || 'Document'}${d.number ? ` · ${d.number}` : ''}`} subtitle={`Expiry: ${dateOnly(d.expiryDate)}`} chip={expiryChip(d.expiryDate)} action={d.fileUrl ? <Button size="small" href={d.fileUrl} target="_blank" rel="noreferrer" sx={{ textTransform: 'none', fontWeight: 800 }}>View</Button> : null} />) : <Empty icon={DescriptionIcon}>No other documents. The licence and passport are on the Overview.</Empty>;
    if (which === 'status') return statusHistory.length ? statusHistory.map((h) => <Row key={h.id} title={`${pretty(h.actionType)} · ${pretty(h.newStatus)}`} subtitle={[h.progressNote || h.reason, dateTime(h.createdAt)].filter(Boolean).join(' · ')} chip={h.resolvedAt ? <Chip size="small" color="success" label={`Resolved ${dateOnly(h.resolvedAt)}`} sx={{ fontWeight: 750 }} /> : null} />) : <Empty icon={MonitorHeartIcon}>No status changes.</Empty>;
    return sheq.length ? sheq.map((s) => <Row key={s.id} title={s.title || pretty(s.type) || 'Report'} subtitle={dateTime(s.createdAt)} chip={s.status ? <Chip size="small" label={pretty(s.status)} sx={{ fontWeight: 750 }} /> : null} />) : <Empty icon={HealthAndSafetyIcon}>No SHEQ records.</Empty>;
  };

  const aboutCard = (
    <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={PersonIcon} title="About the driver" hint="Identity and contact details"
        action={canEdit && <Button size="small" variant="outlined" startIcon={<EditIcon />} onClick={openEdit} sx={rowBtn}>Edit</Button>} />
      <Grid container columnSpacing={3}>
        <Fact icon={PersonIcon} label="Full name" value={name} strong />
        <Fact icon={BadgeIcon} label="Driver ID" value={driver.driverCode || driver.employee?.employeeNo} />
        <Fact icon={PhoneIcon} label="Phone" value={phone} />
        <Fact icon={MailIcon} label="Email" value={driver.email} />
        <Fact icon={CakeIcon} label="Date of birth" value={driver.dateOfBirth ? dateOnly(driver.dateOfBirth) : null} />
        <Fact icon={WcIcon} label="Gender" value={driver.gender ? pretty(driver.gender) : null} />
        <Fact icon={FlagIcon} label="Nationality" value={driver.nationality} />
        <Fact icon={HubIcon} label="Mode" value={workLabel(driver.category)} />
        <Fact icon={CreditCardIcon} label="Licence class" value={driver.licenceClass} />
        <Fact icon={BusinessIcon} label="Operational name" value={driver.operationalName} />
      </Grid>
    </CardContent></Card>
  );
  const assignmentCard = (
    <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={LocalShippingIcon} title="Current assignment" hint={vehicle ? 'Where the driver works now' : inPool ? 'In the reserve pool' : 'No truck yet'}
        action={<Button size="small" startIcon={<HistoryIcon />} onClick={() => setTruckHistoryOpen(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Truck history</Button>} />
      <Stack spacing={1}>
        <AssignRow icon={LocalShippingIcon} colour="#0d9488" label="Truck" value={vehicle?.registrationNumber} action={truckAction} />
        <AssignRow icon={RvHookupIcon} colour="#7c3aed" label="Trailer" value={trailer?.registrationNumber}
          action={vehicle?.id ? <Button size="small" variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => navigate(`/fleet/vehicles/${vehicle.id}`)} sx={rowBtn}>{trailer ? 'Change' : 'Assign'}</Button> : null} />
        <AssignRow icon={SupportAgentIcon} colour="#2563eb" label="Transport coordinator" value={driver.coordinator ? `${driver.coordinator.firstName} ${driver.coordinator.lastName}` : null}
          action={inPool ? null : can('fleet.coordinator.assign') && user?.role !== 'TRANSPORT_COORDINATOR' ? <Button size="small" variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => navigate('/fleet/drivers')} sx={rowBtn}>{driver.coordinator ? 'Change' : 'Assign'}</Button> : null} />
        <AssignRow icon={RouteIcon} colour="#4f46e5" label="Active trip" value={trip?.number}
          action={<Button size="small" variant="outlined" startIcon={<VisibilityIcon />} disabled={!trip?.id} onClick={() => trip?.id && navigate(`/fleet/trips/${trip.id}/updates`)} sx={rowBtn}>View</Button>} />
      </Stack>
    </CardContent></Card>
  );
  const workshopCard = (
    <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={InventoryIcon} title="Workshop items issued" />
      {workshopAssignments.length ? <Stack spacing={1}>{workshopAssignments.map((r) => (
        <Row key={r.id} title={r.item?.name} subtitle={`${r.quantityIssued} ${r.item?.unit || 'pcs'} issued${r.returnRequired ? ' · must be returned' : ''}`} chip={<Chip size="small" label={pretty(r.status)} sx={{ fontWeight: 750 }} />} />
      ))}</Stack> : <Empty icon={InventoryIcon}>No workshop items issued.</Empty>}
    </CardContent></Card>
  );
  const historyCard = (full) => (
    <Card sx={card}><CardContent sx={pad}>
      <CardHead icon={HistoryIcon} title="History" hint="Trips, training, documents, status changes and safety" />
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: full ? 1.75 : 0 }}>
        {historyTabs.map(([v, l, n, Icon, colour]) => {
          const on = full && historyTab === v;
          return (
            <Box key={v} role="button" tabIndex={0} onClick={() => { setHistoryTab(v); setTab('history'); }} onKeyDown={(e) => { if (e.key === 'Enter') { setHistoryTab(v); setTab('history'); } }}
              sx={{ display: 'flex', alignItems: 'center', gap: 1, pl: 0.75, pr: 1.5, py: 0.65, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? colour : 'divider', bgcolor: on ? alpha(colour, 0.08) : 'background.paper' }}>
              <Box sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 16 }} /></Box>
              <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{l} · {n}</Typography>
            </Box>
          );
        })}
      </Stack>
      {full && <Stack spacing={1}>{historyList(historyTab)}</Stack>}
    </CardContent></Card>
  );

  return (
    <Box sx={pageSx}>
      <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.02em', mb: 1.5 }}>Driver details</Typography>

      {/* Header */}
      <Card sx={{ ...card, mb: 2, overflow: 'hidden', position: 'relative', background: (t) => `linear-gradient(110deg, ${alpha(t.palette.primary.main, 0.07)} 0%, ${t.palette.background.paper} 55%, ${alpha(t.palette.primary.main, 0.09)} 100%)` }}>
        <Box sx={{ position: 'absolute', right: -60, top: -90, width: 280, height: 280, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }} />
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} sx={{ position: 'relative', px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <IconButton aria-label="Back to drivers" onClick={() => navigate('/fleet/drivers')} sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', color: 'primary.main', boxShadow: '0 6px 16px -12px rgba(0,0,0,.4)' }}><ArrowBackIcon /></IconButton>
            <Avatar src={driver.profilePhotoUrl || undefined} onClick={() => driver.profilePhotoUrl && setPhotoOpen(true)}
              sx={{ width: 84, height: 84, cursor: driver.profilePhotoUrl ? 'zoom-in' : 'default', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main', border: '4px solid', borderColor: 'background.paper', boxShadow: '0 14px 28px -16px rgba(0,0,0,.5)' }}>
              <PersonIcon sx={{ fontSize: 40 }} />
            </Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: { xs: 22, md: 26 }, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{name}</Typography>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.35, borderRadius: 99, bgcolor: alpha(statusColour, 0.12) }}>
                  <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: statusColour }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 850, color: statusColour }}>{pretty(driver.opStatus)}</Typography>
                </Stack>
              </Stack>
              <Stack direction="row" spacing={1.25} alignItems="center" divider={<Box sx={{ width: '1px', height: 14, bgcolor: 'divider' }} />} sx={{ mt: 0.6, color: 'text.secondary' }} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: 14, fontWeight: 650 }}>{driver.employee?.employeeNo ? `Employee ${driver.employee.employeeNo}` : 'External driver'}</Typography>
                <Typography sx={{ fontSize: 14, fontWeight: 650 }}>{workLabel(driver.category)}</Typography>
                {driver.driverCode && <Typography sx={{ fontSize: 14, fontWeight: 650, fontFamily: 'monospace' }}>{driver.driverCode}</Typography>}
              </Stack>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <HeaderFigure icon={PersonIcon} value={stats.trips} label="Trips" colour="#4f46e5" />
            <HeaderFigure icon={DescriptionIcon} value={stats.documents} label="Docs" colour="#2563eb" />
            <HeaderFigure icon={SchoolIcon} value={stats.training} label="Training" colour="#7c3aed" />
            <HeaderFigure icon={HealthAndSafetyIcon} value={stats.sheq} label="SHEQ" colour="#16a34a" />
            <Button variant="contained" disableElevation startIcon={<InsightsIcon />} onClick={() => navigate(`/fleet/drivers/${id}/360`)}
              sx={{ ml: { lg: 1 }, borderRadius: '13px', textTransform: 'none', fontWeight: 850, px: 2.25, py: 1.1, background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>Driver 360</Button>
          </Stack>
        </Stack>
      </Card>

      {/* Tabs, and the reserve-pool status / button */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1} sx={{ flex: 1, overflowX: 'auto', pb: 0.25 }}>
          {TABS.map(([v, l, Icon]) => {
            const on = tab === v;
            return (
              <Button key={v} startIcon={<Icon />} onClick={() => setTab(v)} aria-pressed={on}
                sx={{ flexShrink: 0, borderRadius: '14px', textTransform: 'none', fontWeight: 850, px: 2, py: 1, color: on ? 'primary.contrastText' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper', border: '1px solid', borderColor: on ? 'primary.main' : (t) => alpha(t.palette.primary.main, 0.1), boxShadow: on ? (t) => `0 10px 22px -14px ${t.palette.primary.main}` : 'none', '&:hover': { bgcolor: on ? 'primary.dark' : (t) => alpha(t.palette.primary.main, 0.05) } }}>
                {l}
              </Button>
            );
          })}
        </Stack>
        {inPool && (myRequest
          ? <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.75, py: 1, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.warning.main, 0.1), border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.3), color: 'warning.dark' }}>
              <HourglassIcon sx={{ fontSize: 20 }} /><Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>Requested – waiting for approval</Typography>
            </Stack>
          : poolWords && <Button variant="outlined" startIcon={<SwapHorizIcon />} onClick={openAllocate} sx={{ borderRadius: '14px', textTransform: 'none', fontWeight: 850, px: 2, py: 1 }}>{pool.action === 'REQUEST' ? 'Request driver' : pool.action === 'PICK' ? 'Pick for my truck' : 'Allocate to a truck'}</Button>)}
      </Stack>

      {driver.activeRestriction && (
        <Alert severity="error" sx={{ mb: 2, fontWeight: 700, borderRadius: '16px' }}>
          Assignment blocked — {pretty(driver.activeRestriction.newStatus)}: {driver.activeRestriction.reason}
          {driver.activeRestriction.progressNote ? ` — ${driver.activeRestriction.progressNote}` : ''}
        </Alert>
      )}

      {tab === 'overview' && (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={8}><Stack spacing={2}>{aboutCard}<DriverDocumentsCard driverId={id} driverName={name} compact />{historyCard(false)}</Stack></Grid>
          <Grid item xs={12} lg={4}><Stack spacing={2}>{assignmentCard}{workshopCard}</Stack></Grid>
        </Grid>
      )}
      {tab === 'documents' && (
        <Stack spacing={2}>
          <DriverDocumentsCard driverId={id} driverName={name} />
          <Card sx={card}><CardContent sx={pad}><CardHead icon={DescriptionIcon} title="Other documents" hint="Medical, permits and the rest" /><Stack spacing={1}>{historyList('docs')}</Stack></CardContent></Card>
        </Stack>
      )}
      {tab === 'assignments' && <Grid container spacing={2}><Grid item xs={12} lg={7}>{assignmentCard}</Grid><Grid item xs={12} lg={5}>{workshopCard}</Grid></Grid>}
      {tab === 'history' && historyCard(true)}
      {tab === 'training' && <Card sx={card}><CardContent sx={pad}><CardHead icon={SchoolIcon} title="Training and competencies" /><Stack spacing={1}>{historyList('training')}</Stack></CardContent></Card>}
      {tab === 'sheq' && <Card sx={card}><CardContent sx={pad}><CardHead icon={HealthAndSafetyIcon} title="SHEQ records" hint="Safety, health, environment and quality" /><Stack spacing={1}>{historyList('sheq')}</Stack></CardContent></Card>}

      <DriverExchangeHistory open={truckHistoryOpen} onClose={() => setTruckHistoryOpen(false)} driverId={driver.id} title={name} />

      <AllocateDriverDialog open={allocating} driver={{ ...driver, displayName: name }} vehicles={trucks} isTc={user?.role === 'TRANSPORT_COORDINATOR'} action={pool.action === 'NONE' ? 'ALLOCATE' : pool.action}
        onClose={() => setAllocating(false)} onDone={(msg) => { toast.success(msg); reloadRequests(); setReload((n) => n + 1); }} />

      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        {editing && (
          <>
            <DialogTitle sx={{ fontWeight: 900 }}>Edit {name}</DialogTitle>
            <DialogContent dividers>
              <Grid container spacing={2} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
                {!driver.employeeId && <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Full name" value={editing.externalName} onChange={(e) => setEditing({ ...editing, externalName: e.target.value })} /></Grid>}
                {!driver.employeeId && <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Phone" placeholder="+255…" value={editing.externalPhone} onChange={(e) => setEditing({ ...editing, externalPhone: e.target.value })} /></Grid>}
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="email" label="Email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Date of birth" InputLabelProps={{ shrink: true }} value={editing.dateOfBirth} onChange={(e) => setEditing({ ...editing, dateOfBirth: e.target.value })} /></Grid>
                <Grid item xs={12} sm={6}>
                  <TextField select fullWidth size="small" label="Gender" value={editing.gender} onChange={(e) => setEditing({ ...editing, gender: e.target.value })}>
                    <MenuItem value="">Not set</MenuItem><MenuItem value="MALE">Male</MenuItem><MenuItem value="FEMALE">Female</MenuItem>
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField select fullWidth size="small" label="Nationality" value={editing.nationality} onChange={(e) => setEditing({ ...editing, nationality: e.target.value })}>
                    <MenuItem value="">Not set</MenuItem>{NATIONALITIES.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Licence class" value={editing.licenceClass} onChange={(e) => setEditing({ ...editing, licenceClass: e.target.value })} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Operational name" value={editing.operationalName} onChange={(e) => setEditing({ ...editing, operationalName: e.target.value })} /></Grid>
                {driver.employeeId && <Grid item xs={12}><Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>The name and phone of an employee come from HR and are changed there.</Typography></Grid>}
                {editError && <Grid item xs={12}><Alert severity="error" sx={{ borderRadius: '12px' }}>{editError}</Alert></Grid>}
              </Grid>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button onClick={() => setEditing(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
              <Button variant="contained" disableElevation disabled={savingEdit} onClick={saveEdit} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 850 }}>{savingEdit ? 'Saving…' : 'Save'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Dialog open={photoOpen} onClose={() => setPhotoOpen(false)} maxWidth="sm" PaperProps={{ sx: { borderRadius: '20px', overflow: 'hidden', position: 'relative' } }}>
        <IconButton onClick={() => setPhotoOpen(false)} aria-label="Close photo" sx={{ position: 'absolute', right: 8, top: 8, bgcolor: 'rgba(0,0,0,.45)', color: '#fff', '&:hover': { bgcolor: 'rgba(0,0,0,.6)' } }}><CloseIcon /></IconButton>
        <Box component="img" src={driver.profilePhotoUrl || ''} alt={name} sx={{ display: 'block', maxWidth: '100%', maxHeight: '80vh' }} />
      </Dialog>
    </Box>
  );
}
