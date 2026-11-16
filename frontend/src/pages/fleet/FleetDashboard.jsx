/*
 * Fleet dashboard — the fleet's command centre.
 *
 * It answers three questions in order, top to bottom:
 *   where is every journey right now (the tiles, the featured truck, the
 *   timeline), what should someone do about it (alerts, readiness, TC load),
 *   and how is the month going (utilization, turnaround, routes).
 *
 * The journey half reads /fleet/dashboard/journeys, which measures each leg
 * with the same engine as the TAT report; the readiness half reads
 * /fleet/status, because a truck's stored status is not kept up to date by
 * trips. Nothing here computes a figure the reports would disagree with.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Grid, Typography, Stack, LinearProgress, Skeleton } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import AssignmentIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import BarChartIcon from '@mui/icons-material/BarChartOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import TripTimeline from '../../components/fleet/TripTimeline.jsx';
import { Deck, Glass, SignalButton, SlimHeader, StatusPill } from '../../components/dashboard/commandUi.jsx';
import {
  FleetSpotlight, JourneyOverview, JourneyTimeline, LiveTrackingSoon,
  MetricTile, MonthPerformance, QuickActions, TopRoutes, UtilizationDonut,
} from '../../components/dashboard/journeyDeck.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { TripTypeToggle, TruckListDialog, TrucksAndDriversPanel, operationView, useFleetStatus, useReadinessTripType } from '../../components/dashboard/FleetStatusBoard.jsx';

const COLORS = ['#6366f1', '#34d399', '#fbbf24', '#fb7185', '#a78bfa', '#22d3ee'];

export default function FleetDashboard() {
  const navigate = useNavigate();
  const { data, loading } = useApiData('/fleet/dashboard');
  const board = useApiData('/fleet/dashboard/journeys');
  // Truck and driver positions come from live trips (/fleet/status); the stored
  // vehicle/driver status fields are not kept up to date by trips.
  const fleet = useFleetStatus();
  const [tcCapacity, setTcCapacity] = useState([]);
  const [tripType, chooseTripType] = useReadinessTripType();
  const [truckList, setTruckList] = useState(null);
  const [showAllTcPressure, setShowAllTcPressure] = useState(false);
  const [journeyFilter, setJourneyFilter] = useState('ALL');
  const [openJourney, setOpenJourney] = useState(null);
  /*
   * The page paints as soon as ANY of its three reads lands. The readiness
   * scan (/fleet/status) evaluates every truck's documents and can take many
   * seconds on a cold cache; holding the journeys and the tiles back for it
   * made the whole dashboard look frozen. Each readiness panel now waits on
   * its own, and says it is still checking.
   */
  const showSkeleton = useDelayedLoading(!data && !board.data && !fleet.data && (loading || board.loading || fleet.loading));
  const readinessPending = !fleet.data;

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
  const onTripRows = view.lists.onTrip || [];
  const t = data?.trips || {};
  const a = data?.alerts || {};
  const readyRows = view.lists.ready || [];
  const reasons = view.reasons.filter((r) => r.primary > 0).sort((x, y) => y.primary - x.primary);

  const journeys = useMemo(() => board.data?.journeys || [], [board.data]);
  const counts = board.data?.counts || {};
  const month = board.data?.month || null;
  // Whatever truck the spotlight is on; the journey overview follows it.
  const [spot, setSpot] = useState(null);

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
  // Not "calm" until readiness has actually been read: a fleet is not
  // running smoothly just because the scan has not finished.
  const calm = Boolean(data) && Boolean(fleet.data) && attention === 0 && tcPressureCount === 0;

  const quickActions = [
    { label: 'New Trip', icon: AddRoundedIcon, onClick: () => navigate('/fleet/trips?new=1') },
    { label: 'Assign Truck', icon: AssignmentIcon, tone: 'info', onClick: () => navigate('/fleet/handovers') },
    { label: 'Configure Route', icon: RouteIcon, tone: 'secondary', onClick: () => navigate('/fleet/routes') },
    { label: 'Set TAT', icon: TimerIcon, tone: 'warning', onClick: () => navigate('/fleet/routes') },
    { label: 'Reports', icon: BarChartIcon, tone: 'success', onClick: () => navigate('/fleet/reports') },
  ];

  return (
    <Deck label="Fleet dashboard">
      <SlimHeader
        icon={InsightsIcon}
        title="FleetOps Command Centre"
        lede="Real-time fleet operations, journeys and performance"
        status={data && (readinessPending
          ? <StatusPill label="Checking readiness" tone="info" pulse />
          : <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />)}
        actions={[
          { label: 'Control centre', to: '/fleet/control-centre' },
          { label: 'Turnaround', to: '/fleet/turnaround' },
          { label: 'Reports', to: '/fleet/reports' },
        ].map((link) => (
          <Button
            key={link.label}
            size="small"
            onClick={() => navigate(link.to)}
            onPointerEnter={() => prefetchRoute(link.to)}
            sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, fontSize: 12.5, px: 1.4, minWidth: 0 }}
          >
            {link.label}
          </Button>
        ))}
      />

      {showSkeleton ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(7, 1fr)' }, gap: 1.25 }}>
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} variant="rounded" height={88} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : (
        <>
          {/* ── Local or transit comes first: it decides what "ready" means
              for every readiness figure further down the page. ── */}
          {view.opData && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                Readiness for <b>{tripWord} trips</b> — only compliance documents set for {tripWord} trips count.
              </Typography>
              <TripTypeToggle value={tripType} onChange={chooseTripType} />
            </Stack>
          )}

          {/* ── Where the fleet stands, in seven numbers on one line ───────── */}
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)', lg: 'repeat(7, minmax(0, 1fr))' },
            gap: 1.25, mb: 1.75,
          }}
          >
            <MetricTile
              icon={LocalShippingIcon} tone="info" label="Total Trucks" value={readinessPending ? counts.trucks ?? '—' : fs.fleet ?? counts.trucks ?? 0}
              onClick={go('/fleet/vehicles')}
              detail={readinessPending ? 'Checking readiness…' : `${fs.ready ?? 0} ready · ${fs.notReady ?? 0} not ready`}
            />
            <MetricTile
              icon={RouteIcon} tone="primary" label="In Transit" value={counts.inTransit ?? 0}
              onClick={go('/fleet/trips?status=IN_TRANSIT')} loading={board.loading && !board.data}
              detail={`${counts.journeys ?? 0} journeys open`}
            />
            <MetricTile
              icon={TaskAltIcon} tone="success" label="On Time" value={counts.onTime ?? 0}
              chip={counts.onTimePct == null ? null : `${counts.onTimePct}%`}
              onClick={go('/fleet/turnaround')} loading={board.loading && !board.data}
              detail={counts.onTimePct == null ? 'No journeys to measure' : 'of open journeys'}
            />
            <MetricTile
              icon={WarningIcon} tone={counts.delayed ? 'error' : 'info'} label="Delayed" value={counts.delayed ?? 0}
              chip={counts.delayedPct == null ? null : `${counts.delayedPct}%`}
              onClick={go('/fleet/turnaround')} loading={board.loading && !board.data}
              detail={counts.delayedPct == null ? '—' : 'past a leg allowance'}
            />
            <MetricTile
              icon={HourglassIcon} tone={counts.atBorder ? 'warning' : 'info'} label="At Border" value={counts.atBorder ?? 0}
              onClick={go('/fleet/trips?status=AT_BORDER')} loading={board.loading && !board.data}
              detail={`${counts.loading ?? 0} still loading`}
            />
            <MetricTile
              icon={InventoryIcon} tone="info" label="Offloading" value={counts.offloading ?? 0}
              onClick={go('/fleet/trips?status=OFFLOADING')} loading={board.loading && !board.data}
              detail={`${t.completed ?? 0} completed`}
            />
            <MetricTile
              icon={BuildIcon} tone={counts.underMaintenance ? 'warning' : 'info'} label="Under Maintenance" value={counts.underMaintenance ?? 0}
              onClick={go('/fleet/vehicles')} loading={board.loading && !board.data}
              detail="out of the fleet today"
            />
          </Box>

          {/* ── The journey in focus ───────────────────────────────────────── */}
          <Box sx={{
            display: 'grid',
            // Truck, overview and tracking share one row, as in the design. The
            // truck only takes a row of its own on screens too narrow for three.
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '@media (min-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr) minmax(0, 1fr)' },
            gap: 2, mb: 2, alignItems: 'stretch',
          }}
          >
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, '@media (min-width: 1200px)': { gridColumn: 'auto' }, minWidth: 0 }}>
              <FleetSpotlight
                journeys={journeys}
                readyRows={readyRows}
                loading={board.loading || fleet.loading}
                onChange={setSpot}
                onOpen={(item) => (item.journey ? setOpenJourney(item.journey) : navigate(`/fleet/vehicles/${item.vehicleId}`))}
              />
            </Box>
            <JourneyOverview journey={spot?.journey || null} onOpen={setOpenJourney} />
            <LiveTrackingSoon />
          </Box>

          {/* ── The whole board, and what to act on ────────────────────────── */}
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={12} lg={8}>
              <JourneyTimeline
                journeys={journeys}
                loading={board.loading}
                filter={journeyFilter}
                onFilter={setJourneyFilter}
                onOpen={setOpenJourney}
                onViewAll={() => navigate('/fleet/trips')}
              />
            </Grid>
            <Grid item xs={12} lg={4}>
              <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.2 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.02em' }}>
                    Alerts &amp; Notifications <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({attention + Number(counts.delayed || 0)})</Box>
                  </Typography>
                  <Box component="button" type="button" onClick={() => navigate('/fleet/operations-control-tower')} sx={{ all: 'unset', cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'primary.main', '&:hover': { textDecoration: 'underline' } }}>View All →</Box>
                </Stack>
                <Stack>
                  <SignalButton label="Safety inspections blocked" value={Number(a.safetyBlocked || 0)} severity={Number(a.safetyBlocked || 0) ? 'critical' : 'healthy'} onClick={() => navigate('/compliance')} />
                  <SignalButton label="New emergency reports" value={Number(a.emergenciesNew || 0)} severity={Number(a.emergenciesNew || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/emergencies')} />
                  <SignalButton label="Licences expiring within 30 days" value={Number(a.expiringDocs || 0)} severity={Number(a.expiringDocs || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/compliance')} />
                  <SignalButton label="Trucks not ready for a trip" value={Number(fs.notReady || 0)} severity={Number(fs.notReady || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/operations-control-tower')} />
                  <SignalButton label="Trips waiting for a truck" value={Number(fs.tripsWaiting || 0)} severity={Number(fs.tripsWaiting || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/trips')} />
                  <SignalButton label="Journeys past a leg allowance" value={Number(counts.delayed || 0)} severity={Number(counts.delayed || 0) ? 'warning' : 'healthy'} onClick={() => navigate('/fleet/turnaround')} />
                </Stack>
              </Glass>
            </Grid>
          </Grid>

          {/* ── How the month is going ─────────────────────────────────────── */}
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: '1.2fr 1.3fr 1fr 1fr' },
            gap: 2, mb: 2,
          }}
          >
            <UtilizationDonut
              title="Fleet Utilization"
              mix={fleetMix}
              colors={COLORS}
              centreValue={`${utilizationPct}%`}
              centreCaption="Utilization"
              empty={readinessPending ? 'Checking which trucks are ready…' : 'No trucks in this company.'}
              onSlice={(part) => navigate(part.name === 'On trip' ? '/fleet/trips' : '/fleet/vehicles')}
            />
            <MonthPerformance month={month} onOpen={() => navigate('/fleet/turnaround')} />
            <TopRoutes routes={month?.topRoutes || []} onOpen={() => navigate('/fleet/routes')} />
            <QuickActions actions={quickActions} />
          </Box>

          {readinessPending ? (
            <Glass sx={{ p: { xs: 2, md: 2.4 }, mb: 2 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Trucks and drivers</Typography>
              <Typography sx={{ mt: 0.5, mb: 1.5, fontSize: 12.5, color: 'text.secondary' }}>
                Checking every truck, trailer and driver against its documents. This can take a little while the first time.
              </Typography>
              <LinearProgress sx={{ height: 6, borderRadius: 99 }} />
            </Glass>
          ) : (
            <TrucksAndDriversPanel data={fleet.data} tripType={tripType} onShow={setTruckList} onDriversWithoutTruck={() => navigate('/fleet/drivers')} />
          )}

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

          <Glass sx={{ p: { xs: 2, md: 2.4 } }}>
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

      {openJourney && (
        <ResponsiveDialog open onClose={() => setOpenJourney(null)} maxWidth="sm" fullWidth>
          <Box sx={{ p: 2.5 }}>
            <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1.5 }}>
              <Typography variant="h6" fontWeight={800}>{openJourney.truck || 'Trip'} · {openJourney.number}</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                {[openJourney.origin, openJourney.destination].filter(Boolean).join(' → ') || openJourney.route || ''}
              </Typography>
            </Stack>
            <TripTimeline tripId={openJourney.id} highlightStage={openJourney.worstStage} />
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              <Button size="small" variant="contained" disableElevation onClick={() => navigate(`/fleet/trips/${openJourney.id}/updates`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>
                Trip updates
              </Button>
              <Button size="small" variant="text" onClick={() => setOpenJourney(null)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>
                Close
              </Button>
            </Stack>
          </Box>
        </ResponsiveDialog>
      )}
    </Deck>
  );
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
