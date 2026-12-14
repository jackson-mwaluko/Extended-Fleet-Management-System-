import { useCallback, useEffect, useMemo, useState } from 'react';
import TruckBookingBanner from '../../components/fleet/TruckBookingBanner.jsx';
import { useNavigate, useParams } from 'react-router-dom';
import DriverDocumentsCard from '../../components/fleet/DriverDocumentsCard.jsx';
import AssetComplianceDocs from '../../components/compliance/AssetComplianceDocs.jsx';
import DriverTestPanel from '../../components/sheq/DriverTestPanel.jsx';
import AllocateDriverDialog from '../../components/fleet/AllocateDriverDialog.jsx';
import { POOL_ACTION, usePoolMode, usePoolRequests } from '../../components/fleet/PoolRequests.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, DialogContent, Divider, IconButton, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import PersonIcon from '@mui/icons-material/PersonOutline';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import ErrorIcon from '@mui/icons-material/ErrorRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { MiniStat } from '../../components/dashboard/commandUi.jsx';
import { pageSx } from './_ui.jsx';
import { pretty, tripStatusColor } from './_shared.js';

const nm = (x) => (x ? [x.firstName, x.middleName, x.lastName].filter(Boolean).join(' ') : '');
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString() : '—');
const daysUntil = (v) => (v ? Math.ceil((new Date(v).getTime() - Date.now()) / 86400000) : null);
const READINESS = {
  READY: { label: 'Ready', color: 'success' },
  WARNING: { label: 'Ready · warning', color: 'warning' },
};

function Panel({ icon: Icon, title, action, children }) {
  return (
    <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: 2, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Icon sx={{ fontSize: 18, color: 'text.secondary' }} />
          <Typography sx={{ fontSize: 14.5, fontWeight: 750 }}>{title}</Typography>
        </Stack>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

function Field({ label, value }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
      <Typography sx={{ fontSize: 13.5, fontWeight: 650, overflowWrap: 'anywhere' }}>{value || '—'}</Typography>
    </Box>
  );
}

function ExpiryChip({ date }) {
  const days = daysUntil(date);
  if (days == null) return <Chip size="small" variant="outlined" label="No expiry" sx={{ height: 20, fontSize: 11 }} />;
  if (days < 0) return <Chip size="small" color="error" label={`Expired ${fmtDate(date)}`} sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />;
  if (days <= 30) return <Chip size="small" color="warning" variant="outlined" label={`${days}d left`} sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />;
  return <Chip size="small" color="success" variant="outlined" label={`Valid · ${fmtDate(date)}`} sx={{ height: 20, fontSize: 11 }} />;
}

/** One row in the "Action required" list. */
function ActionItem({ level, title, detail, action }) {
  const error = level === 'error';
  const Icon = error ? ErrorIcon : WarningIcon;
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '10px', bgcolor: (t) => alpha(t.palette[error ? 'error' : 'warning'].main, 0.07), border: '1px solid', borderColor: (t) => alpha(t.palette[error ? 'error' : 'warning'].main, 0.25) }}>
      <Icon sx={{ fontSize: 20, color: error ? 'error.main' : 'warning.main', flexShrink: 0 }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{title}</Typography>
        {detail && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{detail}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

export default function Driver360() {
  const { id } = useParams();
  const nav = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [showAllTrips, setShowAllTrips] = useState(false);
  // Reserve pool: Pick / Request / Allocate, as the admin set it.
  const { user } = useAuth();
  const pool = usePoolMode();
  const { rows: poolRequests, reload: reloadRequests } = usePoolRequests(true);
  const [allocating, setAllocating] = useState(false);
  const [trucks, setTrucks] = useState([]);
  // A driver with a truck but no login: create one here (then Chat works).
  const { can } = useFleetPermissions();
  const canCreateLogin = can('fleet.driver.manage') || can('fleet.driver.password.reset') || can('fleet.driver.pool.manage');
  const [credentials, setCredentials] = useState(null);
  const [creating, setCreating] = useState(false);
  const createLogin = async () => {
    setCreating(true);
    try {
      const { data: r } = await api.post(`/fleet/drivers/${id}/create-login`, {}, { _silent: true });
      setCredentials({ username: r.data.loginIdentifier, temporaryPassword: r.data.temporaryPassword });
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not create a login for this driver'); }
    finally { setCreating(false); }
  };
  const openAllocate = async () => {
    setAllocating(true);
    try { const { data: r } = await api.get('/fleet/vehicles', { _silent: true }); setTrucks(Array.isArray(r?.data) ? r.data : []); } catch { setTrucks([]); }
  };

  const load = useCallback(() => {
    setError('');
    api.get(`/fleet/drivers/${id}/360`)
      .then((r) => setData(r.data?.data))
      .catch((e) => setError(e.response?.data?.message || 'Unable to load Driver 360.'));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const d = data?.driver || {};
  const e = data?.employee || {};
  const r = data?.readiness;
  const history = data?.history || {};
  const driverName = d.displayName || d.operationalName || nm(e) || d.externalName || 'Driver';
  const phone = d.operationalPhone || e.personalPhone || d.externalPhone || null;
  const readiness = r ? (READINESS[r.status] || { label: pretty(r.status), color: 'error' }) : null;

  // Everything someone has to do something about, most serious first.
  const actions = useMemo(() => {
    if (!data) return [];
    const items = [];
    for (const b of r?.blockers || []) items.push({ level: 'error', title: b.title || pretty(b.code), detail: b.reason, source: b.source });
    for (const w of r?.warnings || []) items.push({ level: 'warning', title: w.title || pretty(w.code), detail: w.reason, source: w.source });
    const covered = new Set(items.map((i) => `${i.title} ${i.detail}`.toLowerCase()));
    const add = (item) => { if (![...covered].some((c) => c.includes(item.title.toLowerCase()))) items.push(item); };
    if (!d.licenceNumber) add({ level: 'warning', title: 'Licence number missing', detail: 'Add the driving licence number on the driver record.' });
    else {
      const days = daysUntil(d.licenceExpiry);
      if (days != null && days < 0) add({ level: 'error', title: 'Licence expired', detail: `Expired on ${fmtDate(d.licenceExpiry)}.` });
      else if (days != null && days <= 30) add({ level: 'warning', title: 'Licence expiring', detail: `Expires in ${days} days (${fmtDate(d.licenceExpiry)}).` });
    }
    for (const doc of history.documents || []) {
      const days = daysUntil(doc.expiryDate);
      if (days != null && days <= 30) add({ level: days < 0 ? 'error' : 'warning', title: `${pretty(doc.type)} ${days < 0 ? 'expired' : 'expiring'}`, detail: days < 0 ? `Expired on ${fmtDate(doc.expiryDate)}.` : `Expires in ${days} days.` });
    }
    for (const t of history.training || []) {
      if (['EXPIRED', 'EXPIRING'].includes(t.status) || (daysUntil(t.expiryDate) ?? 99) <= 30) add({ level: t.status === 'EXPIRED' || (daysUntil(t.expiryDate) ?? 0) < 0 ? 'error' : 'warning', title: `Training: ${t.trainingName}`, detail: t.expiryDate ? `Expiry ${fmtDate(t.expiryDate)} · ${pretty(t.status)}` : pretty(t.status) });
    }
    return items.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  }, [data, r, d, history]);

  const openChat = async () => {
    try {
      const res = await api.post(`/fleet/my-fleet/drivers/${d.id}/message-thread`, {}, { _silent: true });
      nav(`/fleet/messages?thread=${res.data.data.id}`);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not open driver chat'); }
  };

  if (!data && !error) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={pageSx}><Alert severity="error" action={<Button onClick={load}>Retry</Button>} sx={{ borderRadius: '12px' }}>{error}</Alert></Box>;

  const trips = history.trips || [];
  const shownTrips = showAllTrips ? trips : trips.slice(0, 6);
  const trip = data.activeTrip;
  const btn = { borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 34 };

  return (
    <Box sx={pageSx}>
      <TruckBookingBanner driverId={id} sx={{ mb: 1.5 }} />
      {/* Header: identity, status and quick actions in one band */}
      <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: { xs: 1.5, md: 2 }, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
            <Tooltip title="Back"><IconButton onClick={() => nav(-1)} size="small" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '8px' }}><ArrowBackIcon fontSize="small" /></IconButton></Tooltip>
            <Avatar src={d.profilePhotoUrl || e.profilePhotoUrl || undefined} sx={{ width: 52, height: 52 }}><PersonIcon /></Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>Driver 360</Typography>
              <Typography sx={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.01em', lineHeight: 1.2 }}>{driverName}</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                <Chip size="small" label={pretty(d.opStatus || 'UNKNOWN')} color={['ACTIVE', 'AVAILABLE', 'ON_TRIP'].includes(d.opStatus) ? 'success' : 'warning'} sx={{ height: 22, fontWeight: 700 }} />
                {readiness && <Chip size="small" variant="outlined" color={readiness.color} label={`Truck ${readiness.label.toLowerCase()}`} sx={{ height: 22, fontWeight: 700 }} />}
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{e.jobTitle || 'Driver'} · {phone || 'No phone recorded'}</Typography>
              </Stack>
            </Box>
          </Stack>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            <Button variant="contained" disableElevation startIcon={<PhoneIcon />} disabled={!phone} component={phone ? 'a' : 'button'} href={phone ? `tel:${String(phone).replace(/\s+/g, '')}` : undefined} sx={btn}>Call</Button>
            {/* Chat needs a truck and a login: no truck, no chat; a truck but no login, create one first. */}
            {d.assignedVehicleId && (e.userId
              ? <Button variant="outlined" startIcon={<ForumIcon />} onClick={openChat} sx={btn}>Chat</Button>
              : canCreateLogin
                ? <Button variant="outlined" startIcon={creating ? <CircularProgress size={14} /> : <PersonAddIcon />} disabled={creating} onClick={createLogin} sx={btn}>Create login</Button>
                : <Tooltip title="This driver has no login yet, so chat is not possible"><span><Button variant="outlined" startIcon={<ForumIcon />} disabled sx={btn}>Chat</Button></span></Tooltip>)}
            {data.vehicle?.id && <Button variant="outlined" startIcon={<LocalShippingIcon />} onClick={() => nav(`/fleet/vehicles/${data.vehicle.id}/360`)} sx={btn}>Truck 360</Button>}
            {d.category === 'RESERVE' && !d.assignedVehicleId && (poolRequests.some((r) => r.driverId === d.id && r.status === 'PENDING' && r.requestedById === user?.id)
              ? <Chip icon={<HourglassIcon />} color="warning" label="Requested · waiting for approval" sx={{ fontWeight: 800, height: 36 }} />
              : POOL_ACTION[pool.action] && <Button variant="outlined" startIcon={<AssignmentIndIcon />} onClick={openAllocate} sx={btn}>{pool.action === 'REQUEST' ? 'Request driver' : pool.action === 'PICK' ? 'Pick for my truck' : 'Allocate to a truck'}</Button>)}
          </Stack>
        </Stack>
      </Box>

      {/* Action required: the first thing to read */}
      <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => (actions.some((a) => a.level === 'error') ? alpha(t.palette.error.main, 0.4) : actions.length ? alpha(t.palette.warning.main, 0.45) : t.palette.divider), borderRadius: '14px', p: 2, mb: 1.5 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: actions.length ? 1.25 : 0 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            {actions.length ? <WarningIcon sx={{ color: actions.some((a) => a.level === 'error') ? 'error.main' : 'warning.main' }} /> : <CheckCircleIcon sx={{ color: 'success.main' }} />}
            <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{actions.length ? `Action required (${actions.length})` : 'Nothing needs action'}</Typography>
          </Stack>
          {!actions.length && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Driver, truck, documents and training are all in order.</Typography>}
        </Stack>
        {!!actions.length && (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 1 }}>
            {actions.map((a, i) => (
              <ActionItem
                key={`${a.title}-${i}`}
                {...a}
                action={a.source && ['VEHICLE', 'TRAILER', 'VEHICLE_COMPLIANCE', 'WORKSHOP'].includes(String(a.source).toUpperCase()) && data.vehicle?.id
                  ? <Button size="small" onClick={() => nav(`/fleet/vehicles/${data.vehicle.id}/360`)} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>Open truck</Button>
                  : null}
              />
            ))}
          </Box>
        )}
      </Box>

      {/* Key numbers */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mb: 1.5 }}>
        <MiniStat icon={LocalShippingIcon} tone={r ? (r.score >= 80 ? 'success' : r.score >= 60 ? 'warning' : 'error') : 'info'} label="Truck readiness" hint={data.vehicle?.registrationNumber || 'No truck assigned'} value={r ? `${r.score}/100` : '—'} />
        <MiniStat icon={RouteIcon} label="Trips" hint={trip ? `On ${trip.number}` : 'No active trip'} value={trips.length} />
        <MiniStat icon={DescriptionIcon} tone={(history.documents || []).some((x) => (daysUntil(x.expiryDate) ?? 99) < 0) ? 'error' : 'info'} label="Documents" hint={`${(history.training || []).length} training records`} value={(history.documents || []).length} />
        <MiniStat icon={HealthAndSafetyIcon} tone={(history.sheq || []).length ? 'warning' : 'success'} label="Safety reports" hint="SHEQ records" value={(history.sheq || []).length} />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.15fr 1fr' }, gap: 1.5, alignItems: 'start' }}>
        <Stack spacing={1.5} sx={{ minWidth: 0 }}>
          <Panel icon={BadgeIcon} title="Current assignment">
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5 }}>
              <Field label="Truck" value={data.vehicle?.registrationNumber} />
              <Field label="Trailer" value={data.trailer?.registrationNumber} />
              <Field label="Licence" value={[d.licenceNumber, d.licenceClass].filter(Boolean).join(' · ')} />
              <Field label="Passport" value={[d.passportNumber, d.passportExpiry ? `exp. ${new Date(d.passportExpiry).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : null].filter(Boolean).join(' · ')} />
              <Field label="Active trip" value={trip?.number} />
              <Field label="Route" value={trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : null} />
              <Field label="Trip status" value={trip ? pretty(trip.status) : null} />
            </Box>
            {r && (
              <Box sx={{ mt: 1.5 }}>
                <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Truck readiness</Typography><Typography sx={{ fontSize: 12, fontWeight: 800 }}>{r.score}/100</Typography></Stack>
                <LinearProgress variant="determinate" value={r.score || 0} color={r.score >= 80 ? 'success' : r.score >= 60 ? 'warning' : 'error'} sx={{ height: 6, borderRadius: 3, mt: 0.5 }} />
              </Box>
            )}
            {trip && <Button size="small" startIcon={<RouteIcon />} onClick={() => nav(`/fleet/trips/${trip.id}/updates`)} sx={{ mt: 1, textTransform: 'none', fontWeight: 700, px: 0 }}>Open active trip</Button>}
          </Panel>

          <Panel icon={RouteIcon} title={`Trip history (${trips.length})`} action={trips.length > 6 && <Button size="small" onClick={() => setShowAllTrips((v) => !v)} sx={{ textTransform: 'none', fontWeight: 700 }}>{showAllTrips ? 'Show fewer' : `Show all ${trips.length}`}</Button>}>
            {trips.length ? shownTrips.map((t, i) => (
              <Box key={t.id}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} onClick={() => nav(`/fleet/trips/${t.id}/updates`)} sx={{ py: 0.9, px: 0.5, mx: -0.5, borderRadius: '8px', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{t.origin || '—'} → {t.destination || '—'}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{t.number} · {fmtDate(t.createdAt)}</Typography>
                  </Box>
                  <Chip size="small" color={tripStatusColor(t.status)} label={pretty(t.status)} sx={{ height: 20, fontSize: 11, fontWeight: 700, flexShrink: 0 }} />
                </Stack>
                {i < shownTrips.length - 1 && <Divider />}
              </Box>
            )) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No trip history yet.</Typography>}
          </Panel>
        </Stack>

        <Stack spacing={1.5} sx={{ minWidth: 0 }}>
          <DriverDocumentsCard driverId={id} driverName={data?.driver?.displayName || 'driver'} stacked />
          <AssetComplianceDocs ownerType="DRIVER" id={id} title="Driver compliance documents" />
          <DriverTestPanel driverId={id} />
          <Panel icon={DescriptionIcon} title="Documents & training">
            {(history.documents || []).length || (history.training || []).length ? (
              <Stack spacing={0.75}>
                {(history.documents || []).map((doc) => (
                  <Stack key={doc.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}><DescriptionIcon sx={{ fontSize: 16, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13 }} noWrap>{pretty(doc.type)}{doc.number ? ` · ${doc.number}` : ''}</Typography></Stack>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
                      {doc.fileUrl && <Typography component="a" href={doc.fileUrl} target="_blank" rel="noreferrer" sx={{ fontSize: 12.5, fontWeight: 800, color: 'primary.main', textDecoration: 'none' }}>View file</Typography>}
                      <ExpiryChip date={doc.expiryDate} />
                    </Stack>
                  </Stack>
                ))}
                {(history.training || []).map((t) => (
                  <Stack key={t.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}><SchoolIcon sx={{ fontSize: 16, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13 }} noWrap>{t.trainingName}</Typography></Stack>
                    <ExpiryChip date={t.expiryDate} />
                  </Stack>
                ))}
              </Stack>
            ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No documents or training recorded yet.</Typography>}
          </Panel>

          <Panel icon={HealthAndSafetyIcon} title={`Safety (${(history.sheq || []).length})`}>
            {(history.sheq || []).length ? (
              <Stack spacing={0.75}>
                {history.sheq.slice(0, 6).map((s) => (
                  <Stack key={s.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 650 }} noWrap>{s.categoryLabel || pretty(s.categoryCode) || 'Report'}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{s.reportNumber} · {fmtDate(s.createdAt)}</Typography>
                    </Box>
                    <Chip size="small" variant="outlined" color={['MAJOR', 'CRITICAL'].includes(s.severity) ? 'error' : 'default'} label={pretty(s.severity)} sx={{ height: 20, fontSize: 11 }} />
                  </Stack>
                ))}
              </Stack>
            ) : <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: 'success.main' }}><CheckCircleIcon sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: 13 }}>No safety records.</Typography></Stack>}
          </Panel>

          {!!(history.restrictions || []).length && (
            <Panel icon={HistoryIcon} title="Status history">
              <Stack spacing={0.75}>
                {history.restrictions.slice(0, 5).map((h) => (
                  <Box key={h.id}>
                    <Typography sx={{ fontSize: 13, fontWeight: 650 }}>{h.previousStatus ? `${pretty(h.previousStatus)} → ` : ''}{pretty(h.newStatus)}</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{fmtDate(h.effectiveFrom)} · {h.reason}</Typography>
                  </Box>
                ))}
              </Stack>
            </Panel>
          )}

          <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: 1.5 }}>
            <OperationalThread entityType="DRIVER" entityId={d.id} companyId={d.companyId} sourceModule="FLEET" title="Driver operational conversation" />
          </Box>
        </Stack>
      </Box>
      <Dialog open={!!credentials} onClose={() => setCredentials(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Login created</DialogTitle>
        <DialogContent dividers>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1.5 }}>Give these to the driver. The password must be changed at first sign-in, and it is shown only now.</Typography>
          {credentials && [['Username', credentials.username], ['Temporary password', credentials.temporaryPassword]].map(([k, v]) => (
            <Stack key={k} direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 1.25, mb: 1, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
              <Box><Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{k}</Typography><Typography sx={{ fontSize: 15, fontWeight: 850, fontFamily: 'monospace' }}>{v}</Typography></Box>
              <Button size="small" onClick={() => { try { navigator.clipboard?.writeText(v); toast.success(`${k} copied`); } catch { /* no clipboard */ } }} sx={{ textTransform: 'none', fontWeight: 800 }}>Copy</Button>
            </Stack>
          ))}
        </DialogContent>
        <DialogActions><Button variant="contained" disableElevation onClick={() => setCredentials(null)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Done</Button></DialogActions>
      </Dialog>
      <AllocateDriverDialog open={allocating} driver={{ ...d, displayName: d.displayName || 'driver' }} vehicles={trucks} isTc={user?.role === 'TRANSPORT_COORDINATOR'} action={pool.action === 'NONE' ? 'ALLOCATE' : pool.action}
        onClose={() => setAllocating(false)} onDone={(msg) => { toast.success(msg); reloadRequests(); load(); }} />
    </Box>
  );
}
