import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Divider,
  Grid, LinearProgress, Stack, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PersonIcon from '@mui/icons-material/PersonOutline';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import CreditCardIcon from '@mui/icons-material/CreditCardOutlined';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { pretty, driverStatusColor } from './_shared.js';
import { pageSx, PageHero, softCard } from './_ui.jsx';

const show = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const dateOnly = (v) => (v ? new Date(v).toLocaleDateString() : '—');
const dateTime = (v) => (v ? new Date(v).toLocaleString() : '—');
const fullName = (e) => (e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : '');
const readinessColor = (s) => (s === 'READY' ? 'success' : s === 'WARNING' ? 'warning' : 'error');

export default function DriverProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [driver, setDriver] = useState(null);   // /fleet/drivers/:id (decorated)
  const [ops, setOps] = useState(null);          // /fleet/drivers/:id/360
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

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
  }, [id]);

  const name = driver?.displayName || driver?.operationalName || fullName(driver?.employee) || driver?.externalName || 'Driver';
  const phone = driver?.displayPhone || driver?.operationalPhone || driver?.employee?.personalPhone || null;
  const vehicle = ops?.vehicle || driver?.assignedVehicle || null;
  const trailer = ops?.trailer || null;
  const trip = ops?.activeTrip || null;
  const readiness = ops?.readiness || null;

  const documents = ops?.history?.documents || driver?.documents || [];
  const training = ops?.history?.training || [];
  const trips = ops?.history?.trips || [];
  const sheq = ops?.history?.sheq || [];
  const statusHistory = driver?.statusHistory || ops?.history?.restrictions || [];
  const workshopAssignments = driver?.workshopAssignments || [];

  const stats = useMemo(() => ({
    trips: trips.length,
    documents: documents.length,
    training: training.length,
    sheq: sheq.length,
  }), [trips, documents, training, sheq]);

  if (loading) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!driver) return <Alert severity="warning">Driver not found.</Alert>;

  return (
    <Box sx={pageSx}>
      <PageHero
        icon={PersonIcon}
        title={name}
        subtitle="Full driver profile — identity, current assignment, documents, training, restrictions, trips and safety in one place."
        action={(
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/drivers')}>Drivers</Button>
            <Button variant="outlined" startIcon={<InsightsIcon />} onClick={() => navigate(`/fleet/drivers/${id}/360`)}>Driver 360</Button>
          </Stack>
        )}
      />

      {driver.activeRestriction && (
        <Alert severity="error" sx={{ mb: 2.5, fontWeight: 700 }}>
          Assignment blocked — {pretty(driver.activeRestriction.newStatus)}: {driver.activeRestriction.reason}
          {driver.activeRestriction.progressNote ? ` — ${driver.activeRestriction.progressNote}` : ''}
        </Alert>
      )}

      {/* Identity band */}
      <Card sx={{
        ...softCard, mb: 2.5, position: 'relative', overflow: 'hidden',
        background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.12)}, ${alpha(t.palette.secondary.main, 0.07)})`,
      }}>
        <Box sx={{ position: 'absolute', top: -70, right: -40, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), filter: 'blur(6px)' }} />
        <CardContent sx={{ position: 'relative', p: { xs: 2.25, md: 3 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ md: 'center' }}>
            <Avatar src={driver.profilePhotoUrl || undefined} sx={{ width: 84, height: 84, boxShadow: (t) => `0 16px 30px -14px ${alpha(t.palette.primary.main, 0.7)}` }}><PersonIcon sx={{ fontSize: 40 }} /></Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="overline" color="text.secondary">{driver.employee?.employeeNo ? `Employee ${driver.employee.employeeNo}` : 'External driver'}</Typography>
              <Typography variant="h5" fontWeight={900} lineHeight={1.05} letterSpacing="-0.02em">{name}</Typography>
              <Stack direction="row" spacing={2} sx={{ mt: 0.75, color: 'text.secondary' }} flexWrap="wrap" useFlexGap>
                {phone && <Stack direction="row" spacing={0.5} alignItems="center"><PhoneIcon sx={{ fontSize: 16 }} /><Typography variant="body2">{phone}</Typography></Stack>}
                {driver.employee?.user?.username && <Typography variant="body2">Login: {driver.employee.user.username}</Typography>}
              </Stack>
            </Box>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip color={driverStatusColor(driver.opStatus)} label={pretty(driver.opStatus)} sx={{ borderRadius: 2, fontWeight: 700 }} />
              {driver.category && <Chip variant="outlined" label={pretty(driver.category)} sx={{ borderRadius: 2 }} />}
              {driver.licenceClass && <Chip variant="outlined" label={`Licence ${driver.licenceClass}`} sx={{ borderRadius: 2 }} />}
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <Grid container spacing={2.25} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><StatCard label="Trips" value={stats.trips} icon={RouteIcon} color="primary" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Documents" value={stats.documents} icon={DescriptionIcon} color="info" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Training records" value={stats.training} icon={SchoolIcon} color="secondary" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="SHEQ records" value={stats.sheq} icon={HealthAndSafetyIcon} color={stats.sheq ? 'warning' : 'success'} /></Grid>
      </Grid>

      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={8}>
          <Stack spacing={2.5}>
            {/* Identity & licence */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={BadgeIcon} title="Driver identity & licence" />
                <Grid container spacing={1.5} sx={{ mt: 0.25 }}>
                  <InfoTile label="Full name" value={name} />
                  <InfoTile label="Operational name" value={driver.operationalName} />
                  <InfoTile label="Phone" value={phone} />
                  <InfoTile label="Category" value={pretty(driver.category)} />
                  <InfoTile label="Licence number" value={driver.licenceNumber} />
                  <InfoTile label="Licence class" value={driver.licenceClass} />
                  <InfoTile label="Licence expiry" value={dateOnly(driver.licenceExpiry)} />
                  <InfoTile label="Passport number" value={driver.passportNumber} />
                  <InfoTile label="Passport expiry" value={dateOnly(driver.passportExpiry)} />
                  <InfoTile label="Operational status" value={pretty(driver.opStatus)} />
                </Grid>
              </CardContent>
            </Card>

            {/* Documents */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={DescriptionIcon} title="Documents" />
                <Stack spacing={1.1} sx={{ mt: 1.5 }}>
                  {documents.length ? documents.map((d) => (
                    <RowLine
                      key={d.id}
                      title={d.title || pretty(d.type || d.documentType) || 'Document'}
                      subtitle={`Expiry: ${dateOnly(d.expiryDate)}`}
                      chip={d.expiryDate ? expiryChip(d.expiryDate) : null}
                    />
                  )) : <Typography variant="body2" color="text.secondary">No documents recorded.</Typography>}
                </Stack>
              </CardContent>
            </Card>

            {/* Training */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={SchoolIcon} title="Training & competencies" />
                <Stack spacing={1.1} sx={{ mt: 1.5 }}>
                  {training.length ? training.map((t) => (
                    <RowLine
                      key={t.id}
                      title={t.title || t.requirement || pretty(t.type) || 'Training'}
                      subtitle={`Expiry: ${dateOnly(t.expiryDate)}`}
                      chip={t.status ? { label: pretty(t.status), color: ['EXPIRED', 'MISSING'].includes(t.status) ? 'error' : t.status === 'EXPIRING' ? 'warning' : 'success' } : (t.expiryDate ? expiryChip(t.expiryDate) : null)}
                    />
                  )) : <Typography variant="body2" color="text.secondary">No training records.</Typography>}
                </Stack>
              </CardContent>
            </Card>

            {/* Trip history */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={RouteIcon} title="Trip history" />
                <Stack spacing={0} sx={{ mt: 1 }}>
                  {trips.length ? trips.map((t, i) => (
                    <Box key={t.id}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 1.1 }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography fontWeight={800} noWrap>{t.number}</Typography>
                          <Typography variant="body2" color="text.secondary" noWrap>{show(t.origin)} → {show(t.destination)}</Typography>
                        </Box>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Chip size="small" label={pretty(t.status)} sx={{ borderRadius: 1.5 }} />
                          <Button size="small" onClick={() => navigate(`/fleet/trips/${t.id}/updates`)}>Open</Button>
                        </Stack>
                      </Stack>
                      {i < trips.length - 1 && <Divider />}
                    </Box>
                  )) : <Typography variant="body2" color="text.secondary">No trip history.</Typography>}
                </Stack>
              </CardContent>
            </Card>

            {/* Status & restriction history */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={HistoryIcon} title="Status & restriction history" />
                <Stack spacing={1.1} sx={{ mt: 1.5 }}>
                  {statusHistory.length ? statusHistory.map((h) => (
                    <Box key={h.id} sx={{ p: 1.25, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                      <Stack direction="row" justifyContent="space-between" spacing={1}>
                        <Typography fontWeight={700}>{pretty(h.actionType)} · {pretty(h.newStatus)}</Typography>
                        <Typography variant="caption" color="text.secondary">{dateTime(h.createdAt)}</Typography>
                      </Stack>
                      {(h.progressNote || h.reason) && <Typography variant="body2" sx={{ mt: 0.25 }}>{h.progressNote || h.reason}</Typography>}
                      {h.resolvedAt && <Typography variant="caption" color="success.main">Resolved {dateOnly(h.resolvedAt)}</Typography>}
                    </Box>
                  )) : <Typography variant="body2" color="text.secondary">No status history.</Typography>}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </Grid>

        <Grid item xs={12} lg={4}>
          <Stack spacing={2.5}>
            {/* Current assignment */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={LocalShippingIcon} title="Current assignment" />
                <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                  <MiniField icon={LocalShippingIcon} label="Assigned truck" value={vehicle?.registrationNumber} onOpen={vehicle?.id ? () => navigate(`/fleet/vehicles/${vehicle.id}`) : null} />
                  <MiniField icon={RvHookupIcon} label="Hooked trailer" value={trailer?.registrationNumber} />
                  <MiniField icon={PersonIcon} label="Coordinator" value={driver.coordinator ? `${driver.coordinator.firstName} ${driver.coordinator.lastName}` : null} />
                  <MiniField icon={RouteIcon} label="Active trip" value={trip?.number} onOpen={trip?.id ? () => navigate(`/fleet/trips/${trip.id}/updates`) : null} />
                </Stack>
              </CardContent>
            </Card>

            {/* Readiness */}
            {readiness && (
              <Card sx={softCard}>
                <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                  <SectionTitle icon={HealthAndSafetyIcon} title="Operational readiness" />
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.5 }}>
                    <Chip color={readinessColor(readiness.status)} label={pretty(readiness.status || 'UNKNOWN')} sx={{ borderRadius: 2, fontWeight: 700 }} />
                    <Typography variant="h6" fontWeight={900}>{readiness.score ?? 0}/100</Typography>
                  </Stack>
                  <LinearProgress variant="determinate" value={readiness.score || 0} color={readinessColor(readiness.status)} sx={{ mt: 1, height: 8, borderRadius: 5 }} />
                  <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                    {(readiness.blockers || []).slice(0, 4).map((b, i) => (
                      <Typography key={`b-${i}`} variant="body2" color="error.main">• {b.reason || b.title}</Typography>
                    ))}
                    {(readiness.warnings || []).slice(0, 3).map((w, i) => (
                      <Typography key={`w-${i}`} variant="body2" color="warning.main">• {w.reason || w.title}</Typography>
                    ))}
                    {!readiness.blockers?.length && !readiness.warnings?.length && <Typography variant="body2" color="success.main">No blockers or warnings.</Typography>}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {/* Bank (only shown if the API returned it — sensitive, may be redacted) */}
            {(driver.bankName || driver.bankAccountNumber) && (
              <Card sx={softCard}>
                <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                  <SectionTitle icon={CreditCardIcon} title="Bank details" />
                  <Grid container spacing={1.5} sx={{ mt: 0.25 }}>
                    <InfoTile label="Bank" value={driver.bankName} />
                    <InfoTile label="Account" value={driver.bankAccountNumber} />
                    <InfoTile label="Branch" value={driver.bankBranch} />
                  </Grid>
                </CardContent>
              </Card>
            )}

            {/* Workshop items */}
            <Card sx={softCard}>
              <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
                <SectionTitle icon={InventoryIcon} title="Workshop items issued" />
                <Stack spacing={1.1} sx={{ mt: 1.5 }}>
                  {workshopAssignments.length ? workshopAssignments.map((r) => (
                    <Box key={r.id} sx={{ p: 1.2, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), borderRadius: 2.5 }}>
                      <Stack direction="row" justifyContent="space-between" spacing={1}>
                        <Typography fontWeight={700}>{r.item?.name}</Typography>
                        <Chip size="small" label={pretty(r.status)} sx={{ borderRadius: 1.5 }} />
                      </Stack>
                      <Typography variant="body2" color="text.secondary">{r.quantityIssued} {r.item?.unit || 'pcs'} issued{r.returnRequired ? ' · Return required' : ''}</Typography>
                    </Box>
                  )) : <Typography variant="body2" color="text.secondary">No Workshop item assigned.</Typography>}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </Grid>
      </Grid>
    </Box>
  );
}

function expiryChip(expiryDate) {
  const days = Math.ceil((new Date(expiryDate) - Date.now()) / 864e5);
  if (Number.isNaN(days)) return null;
  if (days < 0) return { label: 'Expired', color: 'error' };
  if (days <= 30) return { label: `${days}d left`, color: 'warning' };
  return { label: 'Valid', color: 'success' };
}

function SectionTitle({ icon: Icon, title }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center">
      <Box sx={{ width: 36, height: 36, borderRadius: 2.25, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><Icon fontSize="small" /></Box>
      <Typography variant="subtitle1" fontWeight={850}>{title}</Typography>
    </Stack>
  );
}

function InfoTile({ label, value }) {
  return (
    <Grid item xs={12} sm={6}>
      <Box sx={{ p: 1.5, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.02), border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), height: '100%' }}>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="body2" fontWeight={750} sx={{ mt: 0.25, wordBreak: 'break-word' }}>{show(value)}</Typography>
      </Box>
    </Grid>
  );
}

function RowLine({ title, subtitle, chip }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ p: 1.2, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography fontWeight={750} noWrap>{title}</Typography>
        {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {chip && <Chip size="small" color={chip.color} label={chip.label} sx={{ borderRadius: 1.5, flexShrink: 0 }} />}
    </Stack>
  );
}

function MiniField({ icon: Icon, label, value, onOpen }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center">
      <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><Icon fontSize="small" /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="body2" fontWeight={800} noWrap>{show(value)}</Typography>
      </Box>
      {onOpen && value && <Button size="small" onClick={onOpen}>Open</Button>}
    </Stack>
  );
}
