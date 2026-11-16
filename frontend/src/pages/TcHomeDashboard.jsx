/*
 * Transport Coordinator dashboard — "my trucks, my journeys, my day".
 *
 * The fleet dashboard drawn over one coordinator's allocation. The journey
 * half reads /fleet/dashboard/my-journeys (the same leg-by-leg board as the
 * fleet dashboard, narrowed to the trucks this coordinator answers for); the
 * tasks are the coordinator's desk (/dashboard/my-desk); and "available" means
 * ready by the readiness scan (/fleet/status, already scoped to their trucks).
 *
 * The page paints as soon as the board lands; the readiness scan fills the
 * available trucks in behind it.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, LinearProgress, Skeleton, Stack, Typography, alpha } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import TrackChangesIcon from '@mui/icons-material/TrackChangesOutlined';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ReportProblemIcon from '@mui/icons-material/ReportProblemRounded';
import WavingHandIcon from '@mui/icons-material/WavingHandOutlined';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ResponsiveDialog } from '../components/common/ui.jsx';
import TripTimeline from '../components/fleet/TripTimeline.jsx';
import { Deck, Glass, SlimHeader, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';
import {
  FleetSpotlight, JourneyOverview, JourneyTimeline, LiveTrackingSoon, MetricTile, MoreLink, SectionTitle,
  UtilizationDonut, days,
} from '../components/dashboard/journeyDeck.jsx';
import { operationView, useFleetStatus, useReadinessTripType } from '../components/dashboard/FleetStatusBoard.jsx';
import { prefetchRoute } from '../utils/prefetchRoute.js';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const n = (v) => Number(v || 0);

const PHASE_PILL = {
  LOADING: { label: 'Loading', tone: 'info' },
  TRANSIT: { label: 'In Transit', tone: 'success' },
  BORDER: { label: 'At Border', tone: 'secondary' },
  OFFLOADING: { label: 'Offloading', tone: 'info' },
};

/** How far off a desk item is, said the way a coordinator would: Today, Yesterday, 17 Nov. */
export function whenLabel(at, now = new Date()) {
  if (!at) return null;
  const date = new Date(at);
  const dayOf = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const diff = Math.round((dayOf(date) - dayOf(now)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * The coordinator's trucks as one list: journeys first (the ones moving, worst
 * first), then the trucks standing, so the list always shows every truck.
 */
export function fleetRows(journeys = [], fleet = []) {
  const onJourney = new Set(journeys.map((j) => j.vehicleId).filter(Boolean));
  const moving = [...journeys]
    .sort((a, b) => Number(b.late) - Number(a.late) || (b.progressPct ?? -1) - (a.progressPct ?? -1))
    .map((j) => ({
      key: `J-${j.id}`, journey: j, vehicleId: j.vehicleId, truck: j.truck || j.number, driver: j.driver,
      route: [j.origin, j.destination].filter(Boolean).join(' → ') || j.route || '—',
      pill: j.late ? { label: 'Delayed', tone: 'error' } : PHASE_PILL[j.phase] || PHASE_PILL.TRANSIT,
      progress: j.progressPct,
    }));
  const standing = fleet.filter((v) => !onJourney.has(v.id)).map((v) => ({
    key: `V-${v.id}`, vehicleId: v.id, truck: v.registrationNumber, driver: v.driver, route: 'Not on a journey',
    pill: v.status === 'UNDER_MAINTENANCE' ? { label: 'Maintenance', tone: 'warning' }
      : v.status === 'AVAILABLE' ? { label: 'Available', tone: 'primary' }
        : { label: String(v.status || 'Idle').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), tone: 'info' },
    progress: null,
  }));
  return [...moving, ...standing];
}

/** What is going wrong on my trucks, worst first: journeys past a leg allowance, then holds. */
export function activeAlerts(journeys = [], deskItems = []) {
  const late = journeys.filter((j) => j.late).map((j) => {
    const leg = (j.stages || []).find((s) => s.stage === j.worstStage) || (j.stages || []).find((s) => s.running);
    const what = leg
      ? `${leg.label} delay${leg.targetDays != null ? ` (${days(leg.actualDays)} of ${days(leg.targetDays)})` : ''}`
      : 'Marked delayed';
    return {
      key: `late-${j.id}`, tone: (leg?.overDays ?? 0) >= 1 || j.status === 'DELAYED' ? 'error' : 'warning',
      title: `${j.truck || j.number} – ${what}`, when: leg?.overDays != null && leg.overDays > 0 ? `+${days(leg.overDays)}` : null, journey: j,
    };
  });
  const holds = deskItems.filter((x) => String(x.id).startsWith('hold:')).map((x) => ({
    key: x.id, tone: x.severity === 'CRITICAL' ? 'error' : 'warning', title: `${x.title} – ${x.detail || 'on hold'}`, when: whenLabel(x.at), link: x.link,
  }));
  return [...late, ...holds];
}

export default function TcHomeDashboard() {
  const d = useDeck();
  const navigate = useNavigate();
  const { user } = useAuth();
  const board = useApiData('/fleet/dashboard/my-journeys');
  const desk = useApiData('/dashboard/my-desk');
  const status = useFleetStatus();
  const [openJourney, setOpenJourney] = useState(null);
  const [journeyFilter, setJourneyFilter] = useState('ALL');
  const [spot, setSpot] = useState(null);

  const journeys = useMemo(() => board.data?.journeys || [], [board.data]);
  const fleet = useMemo(() => board.data?.fleet || [], [board.data]);
  const counts = board.data?.counts || {};
  const month = board.data?.month || null;
  const allocation = board.data?.allocation || null;
  const deskItems = useMemo(() => desk.data?.items || [], [desk.data]);
  const loadingBoard = board.loading && !board.data;

  /*
   * Available trucks for the spotlight: the readiness scan's "ready" list once
   * it lands; until then, trucks not on a journey, said plainly as that — not
   * as "ready", which the scan has not confirmed yet.
   */
  const [tripType] = useReadinessTripType();
  const view = operationView(status.data, tripType);
  const readyRows = useMemo(() => {
    if (status.data) return view.lists.ready || [];
    const onJourney = new Set(journeys.map((j) => j.vehicleId));
    return fleet.filter((v) => !onJourney.has(v.id) && v.status === 'AVAILABLE').slice(0, 40).map((v) => ({
      id: v.id, registrationNumber: v.registrationNumber, trailer: v.trailer ? { registrationNumber: v.trailer } : null,
      driver: v.driver ? { name: v.driver } : null, detail: 'Not on a trip right now',
    }));
  }, [status.data, view.lists.ready, journeys, fleet]);

  const rows = useMemo(() => fleetRows(journeys, fleet), [journeys, fleet]);
  const alerts = useMemo(() => activeAlerts(journeys, deskItems), [journeys, deskItems]);
  const tasks = deskItems.filter((x) => !String(x.id).startsWith('hold:'));

  const late = journeys.filter((j) => j.late).length;
  const measuredOnTime = journeys.filter((j) => !j.late && j.configured).length;
  const unmeasured = journeys.filter((j) => !j.late && !j.configured).length;
  const performanceMix = [
    { name: 'On Time', value: measuredOnTime },
    { name: 'Delayed', value: late },
    { name: 'In Progress · no allowances set', value: unmeasured },
  ].filter((x) => x.value > 0);
  const onTimePct = journeys.length ? Math.round(((journeys.length - late) / journeys.length) * 100) : null;
  const calm = Boolean(board.data) && !late && !alerts.length;

  return (
    <Deck label="Transport Coordinator dashboard">
      <SlimHeader
        icon={WavingHandIcon}
        title={user?.firstName ? `${greeting()}, ${user.firstName}` : greeting()}
        lede="Transport Coordinator Dashboard · your trucks, journeys and tasks"
        status={board.data && <StatusPill label={calm ? 'All on track' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={board.refreshing || desk.refreshing}
        onRefresh={() => { board.refresh({ fresh: 1 }); desk.refresh({ fresh: 1 }); status.refresh({ fresh: 1 }); }}
        refreshLabel="Refresh my trucks"
        actions={[
          { label: 'Transport desk', to: '/fleet/my-fleet' },
          { label: 'Trips', to: '/fleet/trips' },
          { label: 'Reports', to: '/fleet/my-fleet/reports' },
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

      {board.error && !board.data && (
        <Glass sx={{ p: 2, mb: 1.5 }}>
          <Typography sx={{ fontWeight: 700 }}>Your journeys could not be loaded.</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{board.error}</Typography>
        </Glass>
      )}

      {/* ── My day in six numbers ─────────────────────────────────────────── */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', lg: 'repeat(6, minmax(0, 1fr))' }, gap: 1.25, mb: 1.75 }}>
        <MetricTile icon={LocalShippingIcon} tone="primary" label="My Trucks" value={allocation?.trucks ?? '—'} loading={loadingBoard}
          detail={allocation?.cover ? `${allocation.permanent} mine · ${allocation.cover} on cover` : `${counts.underMaintenance ?? 0} in maintenance`}
          onClick={() => navigate('/fleet/my-fleet')} />
        <MetricTile icon={PlayCircleIcon} tone="primary" label="Active Journeys" value={counts.journeys ?? 0} loading={loadingBoard}
          detail={`${counts.loading ?? 0} loading · ${counts.inTransit ?? 0} on the road`} onClick={() => navigate('/fleet/trips')} />
        <MetricTile icon={TaskAltIcon} tone="success" label="On Time" value={counts.onTime ?? 0} loading={loadingBoard}
          chip={counts.onTimePct == null ? null : `${counts.onTimePct}%`} detail={counts.onTimePct == null ? 'No journeys open' : 'of my open journeys'}
          onClick={() => navigate('/fleet/turnaround')} />
        <MetricTile icon={WarningIcon} tone={counts.delayed ? 'error' : 'info'} label="Delayed" value={counts.delayed ?? 0} loading={loadingBoard}
          chip={counts.delayedPct == null ? null : `${counts.delayedPct}%`} detail="past a leg allowance" onClick={() => navigate('/fleet/turnaround')} />
        <MetricTile icon={HourglassIcon} tone={counts.atBorder ? 'warning' : 'info'} label="At Border" value={counts.atBorder ?? 0} loading={loadingBoard}
          detail="waiting to clear" onClick={() => navigate('/fleet/trips?status=AT_BORDER')} />
        <MetricTile icon={InventoryIcon} tone="info" label="Offloading" value={counts.offloading ?? 0} loading={loadingBoard}
          detail="at the destination" onClick={() => navigate('/fleet/trips?status=OFFLOADING')} />
      </Box>

      {/* ── The truck in focus, its journey, and the map ──────────────────── */}
      <Box sx={{
        display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
        '@media (min-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr) minmax(0, 1fr)' },
        gap: 2, mb: 2, alignItems: 'stretch',
      }}
      >
        <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, '@media (min-width: 1200px)': { gridColumn: 'auto' }, minWidth: 0 }}>
          <FleetSpotlight
            journeys={journeys}
            readyRows={readyRows}
            loading={board.loading}
            onChange={setSpot}
            onOpen={(item) => (item.journey ? setOpenJourney(item.journey) : navigate(`/fleet/vehicles/${item.vehicleId}`))}
          />
        </Box>
        <JourneyOverview journey={spot?.journey || null} onOpen={setOpenJourney} />
        <LiveTrackingSoon title="Journey Map (My Allocation)" />
      </Box>

      {/* ── My fleet and my tasks ─────────────────────────────────────────── */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 2, mb: 2 }}>
        <MyFleet rows={rows} loading={loadingBoard} onOpen={(row) => (row.journey ? setOpenJourney(row.journey) : navigate(`/fleet/vehicles/${row.vehicleId}`))} onViewAll={() => navigate('/fleet/my-fleet')} />
        <MyTasks tasks={tasks} loading={desk.loading && !desk.data} onOpen={(task) => task.link && navigate(task.link)} onViewAll={() => navigate('/fleet/my-fleet')} />
      </Box>

      {/* ── Turnaround, leg by leg, and what is going wrong ───────────────── */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 2, mb: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <JourneyTimeline journeys={journeys} loading={board.loading} filter={journeyFilter} onFilter={setJourneyFilter} onOpen={setOpenJourney} onViewAll={() => navigate('/fleet/turnaround')} />
        </Box>
        <ActiveAlerts alerts={alerts} onOpen={(alert) => (alert.journey ? setOpenJourney(alert.journey) : alert.link && navigate(alert.link))} onViewAll={() => navigate('/fleet/my-fleet')} />
      </Box>

      {/* ── How my month is going ─────────────────────────────────────────── */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: '1.35fr 1fr 1fr 1fr' }, gap: 2, mb: 2 }}>
        <UtilizationDonut
          title="Journey Performance (My Fleet)"
          mix={performanceMix}
          colors={[d.tone('success'), d.tone('error'), d.tone('info')]}
          centreValue={onTimePct == null ? '—' : `${onTimePct}%`}
          centreCaption="On Time"
          empty="None of your trucks is on a journey right now."
          onSlice={() => navigate('/fleet/turnaround')}
        />
        <BigFigure
          icon={CalendarIcon}
          title="Average TAT"
          value={month?.avgTatDays == null ? '—' : `${Math.round(month.avgTatDays * 10) / 10} Days`}
          change={month?.change?.avgTatDays}
          unit="Days"
          goodWhenUp={false}
          caption={month?.trips ? `${month.trips} journeys started in ${month.label}` : 'No journeys started this month'}
        />
        <BigFigure
          icon={TrackChangesIcon}
          title="Route Compliance"
          value={month?.routeCompliance == null ? '—' : `${month.routeCompliance}%`}
          change={month?.change?.routeCompliance}
          unit="pp"
          caption={month?.routeCompliance == null ? 'No legs measured against allowances yet' : 'legs kept within their allowance'}
        />
        <MyAllocation allocation={allocation} loading={loadingBoard} onOpen={() => navigate('/fleet/my-handovers')} />
      </Box>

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
              {openJourney.vehicleId && (
                <Button size="small" variant="outlined" onClick={() => navigate(`/fleet/vehicles/${openJourney.vehicleId}`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>
                  Open truck
                </Button>
              )}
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

/* ────────────────────────────────────────────────────────────────────────── */

function Count({ children }) {
  return <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({children})</Box>;
}

/** The table's status pill: the same colours as StatusPill, sized for a row. */
function SmallPill({ label, tone }) {
  const d = useDeck();
  const color = d.tone(tone);
  return (
    <Stack direction="row" alignItems="center" spacing={0.6} sx={{
      display: 'inline-flex', px: 1, py: 0.3, borderRadius: 999, maxWidth: '100%',
      bgcolor: alpha(color, d.dark ? 0.2 : 0.1), color, fontSize: d.fs(11), fontWeight: 700,
    }}
    >
      <Box sx={{ width: 7, height: 7, borderRadius: '50%', border: `2px solid ${color}`, flexShrink: 0 }} />
      <Box component="span" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</Box>
    </Stack>
  );
}

function MyFleet({ rows, loading, onOpen, onViewAll, limit = 6 }) {
  const d = useDeck();
  const shown = rows.slice(0, limit);
  const head = { fontSize: d.fs(11.5), fontWeight: 700, color: 'text.secondary' };
  const columns = 'minmax(90px, 1fr) minmax(110px, 1.3fr) minmax(120px, 1.4fr) 112px minmax(110px, 1fr)';
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, minWidth: 0 }}>
      <SectionTitle action={<MoreLink label="View All" onClick={onViewAll} />}>My Fleet <Count>{rows.length}</Count></SectionTitle>
      {loading ? (
        <Stack spacing={1}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={30} />)}</Stack>
      ) : !rows.length ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No trucks are assigned to you yet.</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box sx={{ minWidth: 560 }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: columns, gap: 1.25, px: 1, pb: 0.75, borderBottom: `1px solid ${d.border}` }}>
              {['Truck', 'Driver', 'Route / Journey', 'Status', 'Progress'].map((h) => <Typography key={h} sx={head}>{h}</Typography>)}
            </Box>
            {shown.map((row) => (
              <Box
                key={row.key}
                component="button"
                type="button"
                onClick={() => onOpen(row)}
                sx={{
                  all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer',
                  display: 'grid', gridTemplateColumns: columns, gap: 1.25, alignItems: 'center',
                  px: 1, py: 0.8, borderRadius: '10px', '&:hover': { bgcolor: alpha(d.navy, 0.06) }, ...d.focus,
                }}
              >
                <Stack direction="row" spacing={0.8} alignItems="center" sx={{ minWidth: 0 }}>
                  <LocalShippingIcon sx={{ fontSize: 17, color: d.navy, flexShrink: 0 }} />
                  <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800 }} noWrap>{row.truck}</Typography>
                </Stack>
                <Typography sx={{ fontSize: d.fs(12.5), color: row.driver ? 'text.primary' : 'text.secondary' }} noWrap title={row.driver || ''}>{row.driver || 'No driver'}</Typography>
                <Typography sx={{ fontSize: d.fs(12.5), color: row.journey ? 'text.primary' : 'text.secondary' }} noWrap title={row.route}>{row.route}</Typography>
                <Box><SmallPill label={row.pill.label} tone={row.pill.tone} /></Box>
                {row.progress == null ? (
                  <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>{row.journey ? 'No allowances set' : '—'}</Typography>
                ) : (
                  <Stack direction="row" spacing={1} alignItems="center">
                    <LinearProgress variant="determinate" value={row.progress} color={row.pill.tone === 'error' ? 'error' : 'primary'} sx={{ flex: 1, height: 7, borderRadius: 99 }} />
                    <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, width: 36, textAlign: 'right' }}>{row.progress}%</Typography>
                  </Stack>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      )}
      {rows.length > limit && (
        <Typography sx={{ mt: 1, fontSize: d.fs(11.5), color: 'text.secondary' }}>
          Showing {limit} of {rows.length} — journeys first, delayed at the top.
        </Typography>
      )}
    </Glass>
  );
}

function MyTasks({ tasks, loading, onOpen, onViewAll, limit = 5 }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, minWidth: 0 }}>
      <SectionTitle action={<MoreLink label="View All" onClick={onViewAll} />}>My Tasks <Count>{tasks.length}</Count></SectionTitle>
      {loading ? (
        <Stack spacing={1}>{[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={30} />)}</Stack>
      ) : !tasks.length ? (
        <Stack alignItems="center" spacing={0.6} sx={{ py: 2.5, textAlign: 'center' }}>
          <TaskAltIcon sx={{ fontSize: 30, color: 'success.main' }} />
          <Typography sx={{ fontWeight: 700, fontSize: d.fs(13) }}>Nothing waiting on you</Typography>
          <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>Handover invitations, fuel requests and trips to follow up appear here.</Typography>
        </Stack>
      ) : (
        <Stack spacing={0.4}>
          {tasks.slice(0, limit).map((task) => {
            const when = whenLabel(task.at);
            const today = when === 'Today';
            return (
              <Box
                key={task.id}
                component="button"
                type="button"
                onClick={() => onOpen(task)}
                sx={{
                  all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: 1.1, px: 1, py: 0.75, borderRadius: '10px',
                  '&:hover': { bgcolor: alpha(d.navy, 0.06) }, ...d.focus,
                }}
              >
                <Box sx={{ width: 16, height: 16, borderRadius: '5px', border: `1.5px solid ${alpha(d.t.palette.text.primary, 0.3)}`, flexShrink: 0 }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 600 }} noWrap title={task.title}>{task.title}</Typography>
                  {task.detail && <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }} noWrap title={task.detail}>{task.detail}</Typography>}
                </Box>
                {when && (
                  <Box sx={{
                    px: 0.9, py: 0.2, borderRadius: 999, flexShrink: 0, fontSize: d.fs(11), fontWeight: 700,
                    color: today ? 'error.main' : 'text.secondary',
                    bgcolor: today ? alpha(d.tone('error'), 0.1) : 'transparent',
                    border: today ? 'none' : `1px solid ${d.border}`,
                  }}
                  >
                    {when}
                  </Box>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </Glass>
  );
}

function ActiveAlerts({ alerts, onOpen, onViewAll, limit = 5 }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, minWidth: 0, height: '100%' }}>
      <SectionTitle action={<MoreLink label="View All" onClick={onViewAll} />}>
        <Stack direction="row" spacing={0.8} alignItems="center" component="span">
          <ReportProblemIcon sx={{ fontSize: 19, color: alerts.length ? 'error.main' : 'text.disabled' }} />
          <span>Active Alerts <Count>{alerts.length}</Count></span>
        </Stack>
      </SectionTitle>
      {!alerts.length ? (
        <Stack alignItems="center" spacing={0.6} sx={{ py: 2.5, textAlign: 'center' }}>
          <TaskAltIcon sx={{ fontSize: 30, color: 'success.main' }} />
          <Typography sx={{ fontWeight: 700, fontSize: d.fs(13) }}>No alerts on your trucks</Typography>
          <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>Delayed legs and holds on your trucks appear here.</Typography>
        </Stack>
      ) : (
        <Stack spacing={0.4}>
          {alerts.slice(0, limit).map((alert) => (
            <Box
              key={alert.key}
              component="button"
              type="button"
              onClick={() => onOpen(alert)}
              sx={{
                all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 1.1, px: 1, py: 0.8, borderRadius: '10px',
                '&:hover': { bgcolor: alpha(d.tone(alert.tone), 0.07) }, ...d.focus,
              }}
            >
              <WarningIcon sx={{ fontSize: 19, color: `${alert.tone}.main`, flexShrink: 0 }} />
              <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, flex: 1, minWidth: 0 }} noWrap title={alert.title}>{alert.title}</Typography>
              {alert.when && <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: 'text.secondary', flexShrink: 0 }}>{alert.when}</Typography>}
            </Box>
          ))}
          {alerts.length > limit && (
            <Typography sx={{ px: 1, pt: 0.5, fontSize: d.fs(11.5), color: 'text.secondary' }}>+{alerts.length - limit} more</Typography>
          )}
        </Stack>
      )}
    </Glass>
  );
}

function BigFigure({ icon: Icon, title, value, change, unit, goodWhenUp = true, caption }) {
  const d = useDeck();
  const hasChange = change != null && change !== 0;
  const good = hasChange && (change > 0) === goodWhenUp;
  const Arrow = change > 0 ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle>{title}</SectionTitle>
      <Stack direction="row" spacing={1.4} alignItems="center">
        <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', color: d.navy, bgcolor: alpha(d.navy, d.dark ? 0.2 : 0.1), flexShrink: 0 }}>
          <Icon sx={{ fontSize: 24 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: d.fs(28), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.05 }}>{value}</Typography>
          {hasChange ? (
            <Stack direction="row" spacing={0.3} alignItems="center" sx={{ color: good ? 'success.main' : 'error.main', mt: 0.3 }}>
              <Arrow sx={{ fontSize: 15 }} />
              <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800 }}>{change > 0 ? '+' : '−'}{Math.abs(change)} {unit}</Typography>
              <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', ml: 0.4 }}>vs last month</Typography>
            </Stack>
          ) : (
            <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', mt: 0.3 }}>No comparison with last month</Typography>
          )}
        </Box>
      </Stack>
      <Typography sx={{ mt: 1.2, fontSize: d.fs(11.5), color: 'text.secondary' }}>{caption}</Typography>
    </Glass>
  );
}

function MyAllocation({ allocation, loading, onOpen }) {
  const d = useDeck();
  const trucks = n(allocation?.trucks);
  const max = allocation?.max ? n(allocation.max) : null;
  const pct = max ? Math.min(100, Math.round((n(allocation?.permanent) / max) * 100)) : null;
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<MoreLink label="Handovers" onClick={onOpen} />}>My Allocation</SectionTitle>
      {loading ? <Skeleton variant="rounded" height={70} /> : (
        <>
          <Stack direction="row" spacing={1.4} alignItems="center">
            <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', color: d.navy, bgcolor: alpha(d.navy, d.dark ? 0.2 : 0.1), flexShrink: 0 }}>
              <LocalShippingIcon sx={{ fontSize: 24 }} />
            </Box>
            <Box>
              <Typography sx={{ fontSize: d.fs(24), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.05 }}>{trucks} Trucks</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Assigned to me</Typography>
            </Box>
          </Stack>
          {pct != null && (
            <>
              <LinearProgress variant="determinate" value={pct} color={pct >= 100 ? 'error' : pct >= 80 ? 'warning' : 'primary'} sx={{ mt: 1.6, height: 8, borderRadius: 99 }} />
              <Typography sx={{ mt: 0.7, fontSize: d.fs(11.5), color: 'text.secondary' }}>
                {allocation.permanent} of {max} permanent places used
              </Typography>
            </>
          )}
          {(n(allocation?.cover) > 0 || n(allocation?.handedOut) > 0) && (
            <Typography sx={{ mt: 0.4, fontSize: d.fs(11.5), color: 'text.secondary' }}>
              {[n(allocation.cover) ? `${allocation.cover} covering for a colleague` : null, n(allocation.handedOut) ? `${allocation.handedOut} handed to a colleague` : null].filter(Boolean).join(' · ')}
            </Typography>
          )}
        </>
      )}
    </Glass>
  );
}
