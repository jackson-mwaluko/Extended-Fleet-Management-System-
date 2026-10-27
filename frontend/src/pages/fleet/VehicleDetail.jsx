import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, AlertTitle, Box, Button, Card, CardContent, Chip, Divider, Grid, LinearProgress,
  Stack, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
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
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { money, pretty, vehicleStatusColor } from './_shared.js';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';
import AllocateTruckDialog from '../../components/fleet/AllocateTruckDialog.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';

const show = (v) => v === null || v === undefined || v === '' ? '—' : v;
const ownerLabel = (v) => v.ownerName || pretty(v.ownershipType) || 'Not recorded';

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function VehicleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [ops, setOps] = useState(null); // hooked trailer / assigned driver / active trip
  const [holds, setHolds] = useState([]); // SHEQ cases blocking this truck from new trips
  const { can } = useFleetPermissions();
  const reloadOps = () => api.get(`/fleet/vehicles/${id}/360`, { _silent: true }).then((r) => setOps(r.data?.data)).catch(() => {});
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/fleet/vehicles/${id}/maintenance-history`)
      .then((r) => setData(r.data?.data))
      .catch((e) => setError(e.response?.data?.message || 'Could not load vehicle history'));
    // Operational hookup context is best-effort: a failure here must not block
    // the maintenance view, so it is fetched silently and shown when available.
    api.get(`/fleet/vehicles/${id}/360`, { _silent: true })
      .then((r) => setOps(r.data?.data))
      .catch(() => setOps(null));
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
  return <Box sx={pageSx}>
    <PageHero
      title={v.registrationNumber}
      subtitle="Truck profile, maintenance history, safety findings, Workshop costs and service planning."
      action={<Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap><Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/vehicles')} sx={btnSx}>Vehicles</Button><Button variant="outlined" startIcon={<InsightsIcon />} onClick={() => navigate(`/fleet/vehicles/${id}/360`)} sx={btnSx}>Truck 360</Button><Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportReport('pdf')} sx={btnSx}>PDF</Button><Button variant="outlined" onClick={() => exportReport('docx')} sx={btnSx}>Word</Button><Button variant="outlined" onClick={() => exportReport('xlsx')} sx={btnSx}>Excel</Button></Stack>}
    />

    {/* Identity band — feature card with a subtle brand gradient + orb */}
    <Card sx={{
      ...softCard, mb: 2.5, position: 'relative', overflow: 'hidden',
      background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.12)}, ${alpha(t.palette.secondary.main, 0.07)})`,
    }}>
      <Box sx={{ position: 'absolute', top: -70, right: -40, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), filter: 'blur(6px)' }} />
      <CardContent sx={{ position: 'relative', p: { xs: 2.25, md: 3 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ md: 'center' }}>
          <Box sx={{ width: 72, height: 72, borderRadius: 3.5, bgcolor: 'primary.main', color: 'primary.contrastText', display: 'grid', placeItems: 'center', boxShadow: (t) => `0 16px 30px -14px ${alpha(t.palette.primary.main, 0.7)}`, flexShrink: 0 }}><LocalShippingIcon sx={{ fontSize: 38 }} /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="overline" color="text.secondary">Make &amp; model</Typography>
            <Typography variant="h5" fontWeight={900} lineHeight={1.2} letterSpacing="-0.02em">{[v.make, v.model].filter(Boolean).join(' ') || 'Vehicle details pending'}</Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mt: 0.5 }}>{[v.year, v.colour].filter(Boolean).join(' · ') || 'Year and colour not recorded'}</Typography>
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Tooltip title="The truck's own status (not broken down or in the workshop)">
              <Chip color={vehicleStatusColor(v.status)} label={`Truck: ${pretty(v.status)}`} sx={{ borderRadius: 2, fontWeight: 700 }} />
            </Tooltip>
            {readiness && !ops?.activeTrip && (
              <Chip
                color={readyForTrip ? 'success' : 'error'}
                variant={readyForTrip ? 'filled' : 'outlined'}
                label={readyForTrip ? 'Ready for a trip' : 'Not ready for a trip'}
                sx={{ borderRadius: 2, fontWeight: 700 }}
              />
            )}
            <Chip variant="outlined" label={`Chassis: ${v.chassisNumber || 'Not set'}`} sx={{ borderRadius: 2 }} />
            <Chip variant="outlined" label={`Owner: ${ownerLabel(v)}`} sx={{ borderRadius: 2 }} />
          </Stack>
        </Stack>
      </CardContent>
    </Card>

    {holds.length > 0 && (
      <Alert severity="error" icon={<HealthAndSafetyIcon />} sx={{ mb: 2.5, borderRadius: 3, alignItems: 'center' }}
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
      <Alert severity="warning" sx={{ mb: 2.5, borderRadius: 3 }}>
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

    {/* Current hookup & crew — trailer, driver and active trip at a glance */}
    <HookupCard ops={ops} navigate={navigate} vehicle={v} canAllocate={can('fleet.trip.update')} readyForTrip={!readiness || readyForTrip} onAllocated={reloadOps} />

    <Grid container spacing={2.25} sx={{ mb: 2.5 }}>
      <Grid item xs={6} md={3}><StatCard label="Workshop jobs" value={s.totalJobs} hint={`${s.openJobs} open`} onClick={() => navigate('/workshop/issues')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Maintenance cost" value={money(s.totalCost, s.currency)} hint="Recorded jobs" /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Downtime" value={`${s.downtimeHours} hrs`} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Due service tasks" value={s.dueMaintenancePlans} hint="Preventive maintenance" onClick={() => navigate('/workshop/maintenance-plans')} /></Grid>
    </Grid>

    <Grid container spacing={2.5}>
      <Grid item xs={12} lg={8}>
        <Stack spacing={2.5}>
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

          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={EngineeringIcon} title="Maintenance and safety timeline" />
              <Stack spacing={1.25} sx={{ mt: 1.75 }}>
                {data.timeline.map((x) => <Stack key={x.id} direction="row" spacing={1.5} sx={{ p: 1.5, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: 2.25, display: 'grid', placeItems: 'center', bgcolor: x.type === 'SAFETY_INSPECTION' ? 'warning.main' : 'primary.main', color: '#fff', flexShrink: 0 }}>{x.type === 'SAFETY_INSPECTION' ? <HealthAndSafetyIcon fontSize="small" /> : <BuildIcon fontSize="small" />}</Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.75}><Typography fontWeight={750}>{x.title}</Typography><Chip size="small" label={pretty(x.status)} sx={{ borderRadius: 1.5 }} /></Stack>
                    <Typography variant="body2" color="text.secondary">{x.detail || 'No additional details'}</Typography>
                    <Typography variant="caption" color="text.disabled">{new Date(x.at).toLocaleString()}{x.cost != null ? ` · ${money(x.cost, s.currency)}` : ''}</Typography>
                  </Box>
                </Stack>)}
                {!data.timeline.length && <Alert severity="info">No maintenance history recorded yet.</Alert>}
              </Stack>
            </CardContent>
          </Card>
        </Stack>
      </Grid>

      <Grid item xs={12} lg={4}>
        <Stack spacing={2.5}>
          <Card sx={softCard}>
            <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
              <SectionTitle icon={BuildIcon} title="Preventive maintenance plans" />
              <Stack spacing={1.2} sx={{ mt: 1.5 }}>
                {data.plans.map((p) => {
                  const due = data.duePlans.some((d) => d.id === p.id);
                  return <Box key={p.id}>
                    <Stack direction="row" justifyContent="space-between" spacing={1}><Typography variant="body2" fontWeight={700}>{p.taskName}</Typography><Chip size="small" color={due ? 'error' : 'success'} label={due ? 'Due' : 'Scheduled'} sx={{ borderRadius: 1.5 }} /></Stack>
                    <Typography variant="caption" color="text.secondary">Every {p.intervalKm ? `${p.intervalKm.toLocaleString()} km` : ''}{p.intervalKm && p.intervalDays ? ' / ' : ''}{p.intervalDays ? `${p.intervalDays} days` : ''}</Typography>
                    <LinearProgress variant="determinate" value={due ? 100 : 45} color={due ? 'error' : 'primary'} sx={{ mt: 0.6, borderRadius: 4, height: 6 }} />
                    <Divider sx={{ mt: 1.2 }} />
                  </Box>;
                })}
                {!data.plans.length && <Typography variant="body2" color="text.secondary">No preventive plans configured.</Typography>}
              </Stack>
            </CardContent>
          </Card>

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
        </Stack>
      </Grid>
    </Grid>
  </Box>;
}

function SectionTitle({ icon: Icon, title }) {
  return <Stack direction="row" spacing={1.1} alignItems="center"><Box sx={{ width: 36, height: 36, borderRadius: 2.25, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><Icon fontSize="small" /></Box><Typography variant="subtitle1" fontWeight={850}>{title}</Typography></Stack>;
}

function InfoTile({ label, value }) {
  return <Grid item xs={12} sm={6}><Box sx={{ p: 1.5, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.02), border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), height: '100%' }}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={750} sx={{ mt: 0.25, wordBreak: 'break-word' }}>{show(value)}</Typography></Box></Grid>;
}

// Compact "who / what is on this truck right now" panel. When a trailer is
// hooked it is shown alongside the assigned driver (with a shortcut into the
// dedicated driver profile) and the active trip.
function HookupCard({ ops, navigate, vehicle, canAllocate, readyForTrip, onAllocated }) {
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
            <Box sx={{ p: 1.75, borderRadius: 3, height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><RvHookupIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Hooked trailer</Typography>
              </Stack>
              {trailer ? (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="h6" fontWeight={850}>{trailer.registrationNumber}</Typography>
                  {trailer.status && <Chip size="small" label={pretty(trailer.status)} sx={{ borderRadius: 1.5 }} />}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">No trailer hooked</Typography>
              )}
            </Box>
          </Grid>

          {/* Driver */}
          <Grid item xs={12} md={4}>
            <Box sx={{ p: 1.75, borderRadius: 3, height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><PersonIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Assigned driver</Typography>
              </Stack>
              {driverName ? (
                <Box>
                  <Typography variant="h6" fontWeight={850} sx={{ lineHeight: 1.15 }}>{driverName}</Typography>
                  {driverPhone && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.25, color: 'text.secondary' }}><PhoneIcon sx={{ fontSize: 15 }} /><Typography variant="body2">{driverPhone}</Typography></Stack>}
                  {driver?.licenceNumber && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>Licence {driver.licenceNumber}</Typography>}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">No driver assigned</Typography>
              )}
            </Box>
          </Grid>

          {/* Active trip */}
          <Grid item xs={12} md={4}>
            <Box sx={{ p: 1.75, borderRadius: 3, height: '100%', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><RouteIcon fontSize="small" /></Box>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Active trip</Typography>
              </Stack>
              {trip ? (
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="h6" fontWeight={850}>{trip.number}</Typography>
                    {trip.status && <Chip size="small" label={pretty(trip.status)} sx={{ borderRadius: 1.5 }} />}
                  </Stack>
                  <Button size="small" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ ...btnSx, mt: 0.5, px: 0 }}>Open trip</Button>
                </Box>
              ) : (
                <Box>
                  <Typography variant="body2" color="text.secondary">No active trip</Typography>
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