import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Grid, Typography, Stack, LinearProgress, Skeleton } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { Deck, Glass, Hero, SignalButton, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { TripTypeToggle, TruckListDialog, TrucksAndDriversPanel, operationView, useFleetStatus, useReadinessTripType } from '../../components/dashboard/FleetStatusBoard.jsx';

const COLORS = ['#6366f1', '#34d399', '#fbbf24', '#fb7185', '#a78bfa', '#22d3ee'];

export default function FleetDashboard() {
  const navigate = useNavigate();
  const { data, loading } = useApiData('/fleet/dashboard');
  // Truck and driver positions come from live trips (/fleet/status); the stored
  // vehicle/driver status fields are not kept up to date by trips.
  const fleet = useFleetStatus();
  const [tcCapacity, setTcCapacity] = useState([]);
  const [tripType, chooseTripType] = useReadinessTripType();
  const [truckList, setTruckList] = useState(null);
  const [showAllTcPressure, setShowAllTcPressure] = useState(false);
  const showSkeleton = useDelayedLoading((loading && !data) || (fleet.loading && !fleet.data));

  useEffect(() => {
    api.get('/fleet/coordinators/capacity', { _silent: true })
      .then((capacity) => setTcCapacity(capacity.data?.data || []))
      .catch(() => setTcCapacity([]));
  }, []);

  const go = (path) => () => navigate(path);

  // Ready / not ready depend on the trip type: documents can be Local-only, Transit-only or both.
  const view = operationView(fleet.data, tripType);
  const fs = view.totals;
  const tripWord = tripType === 'TRANSIT' ? 'transit' : 'local';
  const assets = fleet.data?.assets || {};
  const onTripRows = view.lists.onTrip || [];
  const t = data?.trips || {};
  const a = data?.alerts || {};
  const driversOnTrip = new Set(onTripRows.map((r) => r.driver?.id).filter(Boolean)).size;
  const readyRows = view.lists.ready || [];
  const blockedWithDriver = (view.lists.notReady || []).filter((r) => r.driver?.id);
  const reasons = view.reasons.filter((r) => r.primary > 0).sort((x, y) => y.primary - x.primary);
  // On trip + ready + one slice per main "not ready" reason; adds up to the fleet.
  const fleetMix = [
    { name: 'On trip', value: Number(fs.onTrip || 0) },
    { name: 'Ready for allocation', value: Number(fs.ready || 0) },
    ...reasons.slice(0, 3).map((r) => ({ name: `Not ready · ${r.label.split(' (')[0]}`, value: r.primary })),
    { name: 'Not ready · other', value: reasons.slice(3).reduce((sum, r) => sum + r.primary, 0) },
  ].filter((x) => x.value > 0);

  const totalFleet = Math.max(0, Number(fs.fleet || 0));
  const utilizationPct = Number(fs.onTripPercent || 0);
  const availabilityPct = Number(fs.readyPercent || 0);
  const delayedPct = Number(fs.openTrips || 0) ? Math.round((Number(t.delayed || 0) / Math.max(1, Number(fs.openTrips || 0))) * 100) : 0;
  const assignedPermanent = tcCapacity.reduce((sum, row) => sum + Number(row.assigned || 0), 0);
  const unallocatedTrucks = Math.max(0, totalFleet - assignedPermanent);
  const pressuredTcRows = tcCapacity.filter((row) => Number(row.remaining || 0) <= 0 || Number(row.utilizationPct ?? ((row.assigned || 0) / Math.max(1, row.max || 1) * 100)) >= 80);
  const tcPressureCount = pressuredTcRows.length;
  const sortedTcCapacity = [...tcCapacity].sort((left, right) => (right.utilizationPct || 0) - (left.utilizationPct || 0));
  const shownTcCapacity = showAllTcPressure
    ? [...pressuredTcRows].sort((left, right) => (right.utilizationPct || 0) - (left.utilizationPct || 0))
    : sortedTcCapacity.slice(0, 6);
  const attention = Number(fs.notReady || 0) + Number(a.safetyBlocked || 0) + Number(a.emergenciesNew || 0) + Number(a.expiringDocs || 0) + Number(t.delayed || 0);
  const calm = Boolean(data) && attention === 0 && tcPressureCount === 0;

  return (
    <Deck label="Fleet dashboard">
      <Hero
        kicker="Fleet operations"
        title="Fleet dashboard"
        lede={calm ? 'Trucks, trips and coordinator load are quiet.' : 'Trucks, trips, and where the fleet needs attention.'}
        status={data && <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        links={[
          { label: 'Control centre', onClick: () => navigate('/fleet/control-centre'), onPointerEnter: () => prefetchRoute('/fleet/control-centre') },
          { label: 'Reports', onClick: () => navigate('/fleet/reports'), onPointerEnter: () => prefetchRoute('/fleet/reports') },
        ]}
      />

      {showSkeleton ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <>
          {view.opData && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                Readiness for <b>{tripWord} trips</b> — only compliance documents set for {tripWord} trips count.
              </Typography>
              <TripTypeToggle value={tripType} onChange={chooseTripType} />
            </Stack>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
            <Stat icon={LocalShippingIcon} tone="info" label="Total trucks" value={fs.fleet ?? 0} onClick={go('/fleet/vehicles')} detail={<Hint>{fs.ready ?? 0} ready · {fs.notReady ?? 0} not ready{view.opData ? ` (${tripWord})` : ''}</Hint>} />
            <Stat icon={RouteIcon} tone="info" label="Open trips" value={fs.openTrips ?? 0} onClick={go('/fleet/trips')} detail={<Hint tone={fs.trucksWithSeveralTrips ? 'error' : undefined}>on {fs.onTrip ?? 0} trucks{fs.trucksWithSeveralTrips ? ` · ${fs.trucksWithSeveralTrips} trucks have 2+` : ''}</Hint>} />
            <Stat icon={PersonIcon} tone="info" label="Drivers driving" value={driversOnTrip} onClick={go('/fleet/drivers')} detail={<Hint>{readyRows.length} ready to go · {blockedWithDriver.length} waiting on blocked trucks</Hint>} />
            <Stat icon={TaskAltIcon} tone={Number(t.delayed || 0) ? 'warning' : 'info'} label="Completed trips" value={t.completed ?? 0} onClick={go('/fleet/trips')} detail={<Hint tone={Number(t.delayed || 0) ? 'warning' : undefined}>{t.delayed ?? 0} delayed</Hint>} />
          </Box>

          <TrucksAndDriversPanel data={fleet.data} tripType={tripType} onShow={setTruckList} onDriversWithoutTruck={() => navigate('/fleet/drivers')} />

          <Glass sx={{ p: { xs: 2, md: 2.4 }, mb: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Fleet health pulse</Typography>
              <Box component="button" type="button" onClick={() => {
                setShowAllTcPressure(true);
                document.getElementById('tc-workload-pressure')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }} sx={{ all: 'unset', cursor: 'pointer', borderRadius: 999, '&:focus-visible': { outline: '2px solid', outlineColor: 'warning.main', outlineOffset: 3 } }}>
                <StatusPill label={`${tcPressureCount} TC${tcPressureCount === 1 ? '' : 's'} near or full`} tone={tcPressureCount ? 'warning' : 'success'} />
              </Box>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
              <HealthMeter label="Fleet utilization" value={utilizationPct} detail={`${fs.onTrip || 0} trucks on a trip`} tone={!totalFleet ? 'info' : utilizationPct >= 85 ? 'warning' : 'primary'} onClick={() => setTruckList({ kind: 'onTrip', title: 'Trucks currently on trips', rows: onTripRows })} />
              <HealthMeter label={view.opData ? `Ready for ${tripWord} trips` : 'Ready for allocation'} value={availabilityPct} detail={`${fs.ready || 0} trucks free with driver, trailer & documents`} tone={!totalFleet ? 'info' : availabilityPct < 20 ? 'warning' : 'success'} onClick={() => setTruckList({ kind: 'ready', title: `Ready for ${tripWord} trips`, rows: readyRows })} />
              <HealthMeter label="Trip delay rate" value={delayedPct} detail={`${t.delayed || 0} delayed`} tone={!Number(t.active || 0) ? 'info' : delayedPct >= 20 ? 'error' : delayedPct ? 'warning' : 'success'} onClick={() => navigate('/fleet/trips?status=DELAYED')} />
              <Box component="button" type="button" onClick={() => navigate('/fleet/vehicles?coordinatorId=UNASSIGNED')} sx={{ all: 'unset', boxSizing: 'border-box', p: 1.6, borderRadius: '16px', bgcolor: (th) => alpha(th.palette.text.primary, 0.035), height: '100%', cursor: 'pointer', '&:hover': { bgcolor: (th) => alpha(th.palette.warning.main, 0.09) }, '&:focus-visible': { outline: '2px solid', outlineColor: 'warning.main', outlineOffset: 2 } }}>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Trucks without permanent TC</Typography>
                <Stack direction="row" alignItems="baseline" spacing={0.6} sx={{ mt: 0.6 }}>
                  <Typography sx={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.04em', lineHeight: 1 }}>{unallocatedTrucks}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>of {totalFleet}</Typography>
                </Stack>
                <Typography sx={{ mt: 0.8, fontSize: 12, color: !totalFleet ? 'text.secondary' : unallocatedTrucks ? 'warning.main' : 'success.main' }}>
                  {!totalFleet ? 'No trucks to assign' : unallocatedTrucks ? 'Allocate before dispatch pressure' : 'All trucks assigned'}
                </Typography>
              </Box>
            </Box>
          </Glass>

          <Grid container spacing={2}>
            <Grid item xs={12} md={5}>
              <Glass
                onClick={() => navigate('/fleet/vehicles')}
                sx={{ height: '100%', minHeight: 360, p: 2.4, cursor: 'pointer', display: 'flex', flexDirection: 'column', transition: 'transform .18s ease', '&:hover': { transform: 'translateY(-3px)' } }}
              >
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Fleet availability</Typography>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>{fs.fleet || 0} trucks</Typography>
                </Stack>
                {fleetMix.length ? (
                  <Grid container alignItems="center" sx={{ flex: 1 }}>
                    <Grid item xs={7}>
                      <Box sx={{ height: 230 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={fleetMix} dataKey="value" nameKey="name" innerRadius={56} outerRadius={88} paddingAngle={4} cornerRadius={8} stroke="none">
                              {fleetMix.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                            </Pie>
                            <Tooltip contentStyle={{ borderRadius: 14, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' }} />
                          </PieChart>
                        </ResponsiveContainer>
                      </Box>
                    </Grid>
                    <Grid item xs={5}>
                      <Stack spacing={0.75}>
                        {fleetMix.map((x, i) => (
                          <Stack key={x.name} direction="row" alignItems="center" justifyContent="space-between" spacing={0.7} sx={{ p: 0.9, borderRadius: '12px', bgcolor: alpha(COLORS[i % COLORS.length], 0.1) }}>
                            <Stack direction="row" alignItems="center" spacing={0.7} sx={{ minWidth: 0 }}>
                              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: COLORS[i % COLORS.length], flexShrink: 0 }} />
                              <Typography sx={{ fontSize: 12 }} noWrap>{x.name}</Typography>
                            </Stack>
                            <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{x.value}</Typography>
                          </Stack>
                        ))}
                      </Stack>
                    </Grid>
                  </Grid>
                ) : <Typography sx={{ mt: 3, color: 'text.secondary', fontWeight: 600 }}>No trucks in this company.</Typography>}
              </Glass>
            </Grid>
            <Grid item xs={12} md={7}>
              <Glass sx={{ minHeight: { md: 360 }, p: 2.4 }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em', mb: 1 }}>Attention needed</Typography>
                <Stack>
                  <SignalButton label="Safety inspections blocked" value={Number(a.safetyBlocked || 0)} severity={Number(a.safetyBlocked || 0) ? 'critical' : 'healthy'} onClick={() => navigate('/compliance')} />
                  <SignalButton label="New emergency reports" value={Number(a.emergenciesNew || 0)} severity={Number(a.emergenciesNew || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/emergencies')} />
                  <SignalButton label="Licences expiring within 30 days" value={Number(a.expiringDocs || 0)} severity={Number(a.expiringDocs || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/compliance')} />
                  <SignalButton label="Trucks not ready for a trip" value={Number(fs.notReady || 0)} severity={Number(fs.notReady || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/operations-control-tower')} />
                  <SignalButton label="Trips waiting for a truck" value={Number(fs.tripsWaiting || 0)} severity={Number(fs.tripsWaiting || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/trips')} />
                  <SignalButton label="Trips delayed" value={Number(t.delayed || 0)} severity={Number(t.delayed || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/trips')} />
                </Stack>
              </Glass>
            </Grid>
          </Grid>

          <Glass sx={{ mt: 2, p: { xs: 2, md: 2.4 } }}>
            <Stack id="tc-workload-pressure" direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5} sx={{ scrollMarginTop: 88 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>TC workload pressure</Typography>
              <Button
                size="small"
                variant="contained"
                disableElevation
                onPointerEnter={() => prefetchRoute('/fleet/handovers')}
                onClick={() => navigate('/fleet/handovers')}
                endIcon={<ArrowForwardIcon />}
                sx={{ borderRadius: 999, fontWeight: 700, textTransform: 'none', px: 2 }}
              >
                Balance assignments
              </Button>
            </Stack>
            {tcCapacity.length ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5, mt: 2 }}>
                {shownTcCapacity.map((row) => {
                  const pct = Math.min(100, Number(row.utilizationPct ?? ((row.assigned || 0) / Math.max(1, row.max || 1) * 100)));
                  const pressure = row.remaining <= 0 ? 'error' : pct >= 80 ? 'warning' : 'success';
                  return (
                    <Box key={row.id} onClick={() => navigate(`/fleet/vehicles?coordinatorId=${encodeURIComponent(row.id)}`)} role="link" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); navigate(`/fleet/vehicles?coordinatorId=${encodeURIComponent(row.id)}`); } }} sx={{ p: 1.6, borderRadius: '16px', bgcolor: (th) => alpha(th.palette.text.primary, 0.035), cursor: 'pointer', '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.08) }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                      <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="center">
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 700 }} noWrap>{row.name}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{row.truckLimitSource || 'GLOBAL'}</Typography>
                        </Box>
                        <Typography sx={{ fontSize: 12, fontWeight: 700, color: `${pressure}.main`, flexShrink: 0 }}>{row.remaining ?? 0} left</Typography>
                      </Stack>
                      <Stack direction="row" justifyContent="space-between" sx={{ mt: 1.5, mb: 0.6 }}>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Assigned</Typography>
                        <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{row.assigned || 0} / {row.max || 0}</Typography>
                      </Stack>
                      <LinearProgress variant="determinate" value={pct} color={pressure} sx={{ height: 8, borderRadius: 99, bgcolor: (th) => alpha(th.palette[pressure].main, 0.12) }} />
                    </Box>
                  );
                })}
              </Box>
            ) : <Typography sx={{ mt: 2, color: 'text.secondary', fontWeight: 600 }}>No TC capacity data yet.</Typography>}
          </Glass>
        </>
      )}
      <TruckListDialog view={truckList} onClose={() => setTruckList(null)} onOpen={(row) => navigate(`/fleet/vehicles/${row.id}`)} />
    </Deck>
  );
}

function Hint({ children, tone }) {
  return <Typography sx={{ fontSize: 12, color: tone ? `${tone}.main` : 'text.secondary' }} noWrap>{children}</Typography>;
}

function HealthMeter({ label, value, detail, tone = 'primary', onClick }) {
  const pct = Math.max(0, Math.min(100, Number(value || 0)));
  return (
    <Box component="button" type="button" onClick={onClick} sx={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', textAlign: 'left', p: 1.6, borderRadius: '16px', bgcolor: (th) => alpha(th.palette.text.primary, 0.035), height: '100%', cursor: 'pointer', '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.075) }, '&:focus-visible': { outline: '2px solid', outlineColor: `${tone}.main`, outlineOffset: 2 } }}>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
        <Typography sx={{ fontSize: 12, fontWeight: 700, color: `${tone}.main` }}>{pct}%</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={pct} color={tone} sx={{ height: 8, borderRadius: 99, my: 1.1, bgcolor: (th) => alpha(th.palette[tone].main, 0.12) }} />
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{detail}</Typography>
    </Box>
  );
}
