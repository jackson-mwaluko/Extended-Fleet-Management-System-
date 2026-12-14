/*
 * Overview → Operations Control Centre: where every truck is right now.
 *
 * Top: the six things that need someone (fleet, active trips, delayed,
 * breakdowns, workshop, compliance). Then the fleet as a flow — available,
 * preparing, on the road, delivering — with exceptions set apart, each stage
 * opening its trucks. Last, the trips still waiting for a truck.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Skeleton, DialogContent, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import UpdateIcon from '@mui/icons-material/UpdateOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import AssignmentReturnOutlinedIcon from '@mui/icons-material/AssignmentReturnOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import HubIcon from '@mui/icons-material/HubOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import { useApiData } from '../../api/useApiData.js';
import { Deck, Glass, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useCanOpenPath } from '../../utils/moduleAccess.js';
import { pretty } from './_shared.js';

// `title` is the full name (the dialog heading); `short` is what the stage shows.
export const GROUPS = [
  { key: 'AVAILABLE', title: 'Available', short: 'Available', hint: 'Free for a trip', statuses: [], hex: '#16a34a', icon: CheckCircleOutlineIcon },
  { key: 'PREPARING', title: 'Preparing / Loading', short: 'Preparing', hint: 'Offered, inspected or loading', statuses: ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'], hex: '#f59e0b', icon: Inventory2OutlinedIcon },
  { key: 'ON_ROAD', title: 'On the Road', short: 'On the road', hint: 'Departed, in transit or at a border', statuses: ['DEPARTED', 'IN_TRANSIT', 'AT_BORDER'], hex: '#2563eb', icon: RouteIcon },
  { key: 'DELIVERY', title: 'Delivery / Return', short: 'Delivering', hint: 'Arrived, offloading or returning', statuses: ['ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'], hex: '#7c3aed', icon: AssignmentReturnOutlinedIcon },
  { key: 'EXCEPTION', title: 'Exception / Workshop', short: 'Exceptions', hint: 'Breakdown, workshop, delayed or blocked', statuses: ['DELAYED', 'SUSPENDED'], hex: '#dc2626', icon: WarningIcon },
];
const FLOW = GROUPS.filter((g) => g.key !== 'EXCEPTION');
const EXCEPTION = GROUPS.find((g) => g.key === 'EXCEPTION');

const VEHICLE_HEX = { AVAILABLE: '#16a34a', ASSIGNED: '#0891b2', IN_USE: '#4f46e5', ON_TRIP: '#2563eb', UNDER_MAINTENANCE: '#f59e0b', BREAKDOWN: '#dc2626', ACCIDENT: '#dc2626', SUSPENDED: '#dc2626', OUT_OF_SERVICE: '#dc2626', RETIRED: '#64748b' };
const TRIP_HEX = (s) => GROUPS.find((g) => g.statuses.includes(s))?.hex || '#64748b';

export function cardGroup(card) {
  if (['BREAKDOWN', 'UNDER_MAINTENANCE', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'].includes(card.vehicle.status)
      || card.trip?.status === 'DELAYED' || card.trip?.status === 'SUSPENDED'
      || card.lastUpdate?.breakdown || card.alerts?.criticalIssues > 0) return 'EXCEPTION';
  if (!card.trip) return 'AVAILABLE';
  return GROUPS.find((g) => g.statuses.includes(card.trip.status))?.key || 'PREPARING';
}

const matches = (c, q) => [
  c.vehicle?.registrationNumber, c.driver?.name, c.coordinator?.name, c.trip?.number, c.trip?.origin, c.trip?.destination,
  c.trip?.clientName, c.trip?.cargoDescription,
].some((v) => String(v || '').toLowerCase().includes(q));

/** One stage of the flow: its count, a few of its trucks, and the way in. */
function StageTile({ group, cards, total, onOpen }) {
  const pct = total ? Math.round((cards.length / total) * 100) : 0;
  const Icon = group.icon;
  return (
    <ButtonBase
      onClick={onOpen} aria-label={`${group.short}: ${cards.length} trucks`}
      sx={{
        display: 'flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', width: '100%', height: '100%', p: 1.5, borderRadius: '18px',
        border: '1.5px solid', borderColor: alpha(group.hex, 0.22), bgcolor: alpha(group.hex, 0.05), position: 'relative', overflow: 'hidden',
        transition: 'transform .15s ease, box-shadow .15s ease, border-color .15s ease',
        '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(group.hex, 0.6), boxShadow: `0 16px 30px -20px ${group.hex}` },
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center">
        <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: group.hex, bgcolor: alpha(group.hex, 0.14), flexShrink: 0 }}><Icon sx={{ fontSize: 18 }} /></Box>
        <Typography sx={{ fontSize: 13, fontWeight: 800, color: group.hex, flex: 1 }} noWrap>{group.short}</Typography>
        <Typography sx={{ fontSize: 11.5, fontWeight: 750, color: 'text.secondary' }}>{pct}%</Typography>
      </Stack>
      <Stack direction="row" alignItems="flex-end" justifyContent="space-between" sx={{ mt: 1 }}>
        <Typography sx={{ fontSize: 34, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{cards.length}</Typography>
        <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 64, height: 36, objectFit: 'contain', opacity: cards.length ? 1 : 0.35, filter: cards.length ? 'none' : 'grayscale(1)' }} />
      </Stack>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.5 }} noWrap>{group.hint}</Typography>
      {/* A few of its trucks, so the stage reads as trucks, not a number. */}
      <Stack direction="row" spacing={0.5} sx={{ mt: 1, minHeight: 22, overflow: 'hidden' }}>
        {cards.slice(0, 3).map((c) => (
          <Box key={c.vehicle.id} component="span" sx={{ px: 0.8, py: 0.2, borderRadius: '7px', fontSize: 11, fontWeight: 800, bgcolor: 'background.paper', border: '1px solid', borderColor: alpha(group.hex, 0.25), whiteSpace: 'nowrap' }}>{c.vehicle.registrationNumber}</Box>
        ))}
        {cards.length > 3 && <Box component="span" sx={{ px: 0.6, py: 0.2, fontSize: 11, fontWeight: 800, color: group.hex, whiteSpace: 'nowrap' }}>+{cards.length - 3}</Box>}
        {!cards.length && <Typography sx={{ fontSize: 11.5, color: 'text.disabled', fontStyle: 'italic' }}>None right now</Typography>}
      </Stack>
    </ButtonBase>
  );
}

export default function FleetControlCentre() {
  const navigate = useNavigate();
  const canOpen = useCanOpenPath();
  const [search, setSearch] = useState('');
  const [openGroup, setOpenGroup] = useState(null);
  const [groupQuery, setGroupQuery] = useState('');
  const [unassignedQuery, setUnassignedQuery] = useState('');

  // Read-through cache: the board is painted from the last known snapshot on a
  // revisit and refreshed quietly behind it.
  const { data, loading, refreshing, error, refresh } = useApiData('/fleet/operations/control-centre');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = data?.cards || [];
    return q ? rows.filter((c) => matches(c, q)) : rows;
  }, [data, search]);
  const byGroup = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g.key, filtered.filter((c) => cardGroup(c) === g.key)])), [filtered]);

  const openGroupMeta = GROUPS.find((g) => g.key === openGroup) || null;
  const groupTotal = openGroup ? byGroup[openGroup] || [] : [];
  const dialogCards = useMemo(() => {
    const q = groupQuery.trim().toLowerCase();
    return q ? groupTotal.filter((c) => matches(c, q)) : groupTotal;
  }, [groupTotal, groupQuery]);

  const unassignedTrips = data?.unassignedTrips || [];
  const filteredUnassigned = useMemo(() => {
    const q = unassignedQuery.trim().toLowerCase();
    if (!q) return unassignedTrips;
    return unassignedTrips.filter((trip) => [
      trip.number, trip.status, pretty(trip.status), trip.origin, trip.destination, trip.priority,
    ].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [unassignedTrips, unassignedQuery]);

  // Seed the dialog's own search with the page search, so the count on the stage matches what opens.
  const viewGroup = (key) => { setGroupQuery(search); setOpenGroup(key); };
  const closeGroup = () => setOpenGroup(null);
  const goToVehicle = (path) => { closeGroup(); navigate(path); };

  const isCoordinator = Boolean(data?.responsibilityMeta?.isTransportCoordinator);
  const summary = data?.summary || {};
  const pressure = Number(summary.delayed || 0) + Number(summary.breakdowns || 0) + Number(summary.maintenance || 0) + Number(summary.complianceBlocked || 0);
  const calm = Boolean(data) && pressure === 0;
  const total = filtered.length;

  return (
    <Deck label="Operations control centre">
      <PageTitle
        icon={HubIcon} title="Operations Control Centre"
        lede={isCoordinator
          ? 'Your trucks, plus accepted handovers. Permanent ownership stays with the original coordinator.'
          : calm ? 'Trucks, trips, fuel and workshop exceptions are quiet.' : 'Where every truck is right now, and what needs someone.'}
      >
        {data && <StatusPill label={calm ? 'Running smoothly' : `${pressure} need${pressure === 1 ? 's' : ''} a look`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        <Tooltip title="Refresh"><span><IconButton aria-label="Refresh control centre" onClick={() => refresh({ fresh: 1 })} disabled={loading || refreshing} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18, animation: refreshing ? 'ccSpin 1s linear infinite' : 'none', '@keyframes ccSpin': { to: { transform: 'rotate(360deg)' } } }} /></IconButton></span></Tooltip>
      </PageTitle>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '16px' }}>{error}</Alert>}
      {isCoordinator && (
        <Glass sx={{ px: 2, py: 1.25, mb: 1.75 }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Showing {data.responsibilityMeta.permanentCount || 0} permanent truck(s) and {data.responsibilityMeta.temporaryCount || 0} accepted handover truck(s). Handed-out permanent trucks stay visible to you.
          </Typography>
        </Glass>
      )}

      {/* ── What needs someone ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(6, minmax(0, 1fr))' } }}>
        <FigureTile icon={LocalShippingIcon} color="#4f46e5" value={data ? summary.vehicles || 0 : null} label={`Fleet · ${summary.available || 0} free`} hint="Every truck; open the register" onClick={() => navigate('/fleet/vehicles')} />
        <FigureTile icon={RouteIcon} color="#0891b2" value={data ? summary.activeTrips || 0 : null} label="Active trips" hint="Trips with a truck assigned" onClick={() => navigate('/fleet/trips')} />
        <FigureTile icon={WarningIcon} color="#f59e0b" value={data ? summary.delayed || 0 : null} label="Delayed" hint="Trips marked delayed" onClick={() => navigate('/fleet/trips')} />
        <FigureTile icon={ReportProblemIcon} color="#dc2626" value={data ? summary.breakdowns || 0 : null} label="Breakdowns" hint="Reported breakdowns" onClick={() => navigate('/workshop/issues')} />
        <FigureTile icon={BuildIcon} color="#ea580c" value={data ? summary.maintenance || 0 : null} label="In workshop" hint="Trucks under maintenance" onClick={() => navigate('/workshop/issues')} />
        <FigureTile icon={FactCheckIcon} color={summary.complianceBlocked ? '#dc2626' : '#16a34a'} value={data ? summary.complianceBlocked || 0 : null} label="Compliance blocked" hint="Expired or blocked documents" onClick={canOpen('/compliance') ? () => navigate('/compliance') : () => navigate('/fleet/vehicles?notReady=1')} />
      </Box>

      {/* ── Where the fleet is ── */}
      <Glass sx={{ p: { xs: 1.5, md: 2 }, mb: 1.75 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Box>
            <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Where the fleet is</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{total} truck{total === 1 ? '' : 's'}{search.trim() ? ' match your search' : ''} · open a stage for its trucks</Typography>
          </Box>
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Truck, driver, coordinator, trip, client…"
            sx={{ width: { xs: '100%', md: 340 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
        </Stack>

        {/* The whole fleet in one bar, coloured by stage. */}
        <Box sx={{ display: 'flex', height: 12, borderRadius: 99, overflow: 'hidden', bgcolor: (t) => alpha(t.palette.text.primary, 0.06), mb: 0.9 }} role="img"
          aria-label={GROUPS.map((g) => `${g.short} ${byGroup[g.key].length}`).join(', ')}>
          {total > 0 && GROUPS.map((g) => byGroup[g.key].length > 0 && (
            <Tooltip key={g.key} title={`${g.short}: ${byGroup[g.key].length}`}>
              <Box sx={{ width: `${(byGroup[g.key].length / total) * 100}%`, minWidth: 6, bgcolor: g.hex, transition: 'width .4s ease' }} />
            </Tooltip>
          ))}
        </Box>
        <Stack direction="row" spacing={1.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.75 }}>
          {GROUPS.map((g) => (
            <Stack key={g.key} direction="row" spacing={0.6} alignItems="center">
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: g.hex }} />
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{g.short} <b>{byGroup[g.key].length}</b></Typography>
            </Stack>
          ))}
        </Stack>

        {loading && !data ? (
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(5, 1fr)' } }}>{GROUPS.map((g) => <Skeleton key={g.key} variant="rounded" height={150} sx={{ borderRadius: '18px' }} />)}</Box>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.25, alignItems: 'stretch', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))', lg: 'minmax(0,1fr) 18px minmax(0,1fr) 18px minmax(0,1fr) 18px minmax(0,1fr) minmax(0,1fr)' } }}>
            {FLOW.map((g, i) => [
              <StageTile key={g.key} group={g} cards={byGroup[g.key]} total={total} onOpen={() => viewGroup(g.key)} />,
              i < FLOW.length - 1 && (
                <Box key={`${g.key}-arrow`} aria-hidden sx={{ display: { xs: 'none', lg: 'grid' }, placeItems: 'center', color: 'text.disabled' }}><ChevronRightIcon /></Box>
              ),
            ])}
            <Box sx={{ gridColumn: { xs: '1 / -1', md: 'span 4', lg: 'auto' }, pl: { lg: 1 }, borderLeft: { lg: '1px dashed' }, borderColor: { lg: 'divider' } }}>
              <StageTile group={EXCEPTION} cards={byGroup.EXCEPTION} total={total} onOpen={() => viewGroup('EXCEPTION')} />
            </Box>
          </Box>
        )}
      </Glass>

      <Dialog open={Boolean(openGroup)} onClose={closeGroup} fullWidth maxWidth="md" scroll="paper"
        PaperProps={{ sx: { borderRadius: '22px', maxHeight: 'calc(100vh - 96px)' } }}>
        {openGroupMeta && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, pb: 1 }}>
              <Stack direction="row" alignItems="center" spacing={1.1}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: openGroupMeta.hex, bgcolor: alpha(openGroupMeta.hex, 0.12) }}><openGroupMeta.icon fontSize="small" /></Box>
                <Typography sx={{ fontSize: 18, fontWeight: 900 }}>{openGroupMeta.title}</Typography>
                <SoftPill label={`${groupTotal.length} truck${groupTotal.length === 1 ? '' : 's'}`} color={openGroupMeta.hex} />
              </Stack>
              <IconButton size="small" onClick={closeGroup} aria-label="Close"><CloseIcon fontSize="small" /></IconButton>
            </DialogTitle>
            <Box sx={{ px: 3, pb: 1.5 }}>
              <TextField fullWidth size="small" autoFocus value={groupQuery} onChange={(e) => setGroupQuery(e.target.value)}
                placeholder="Search truck, driver, coordinator, trip, client or destination…"
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
            </Box>
            <DialogContent dividers sx={{ pt: 1.5, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : 'transparent') }}>
              {dialogCards.length === 0 ? (
                <Box sx={{ p: 3, textAlign: 'center' }}><Typography variant="body2" color="text.secondary">{groupQuery ? 'No trucks match your search.' : 'No trucks in this stage.'}</Typography></Box>
              ) : (
                <Box sx={{ display: 'grid', gap: 1.1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                  {dialogCards.map((card) => <FleetCard key={card.vehicle.id} card={card} navigate={goToVehicle} />)}
                </Box>
              )}
            </DialogContent>
          </>
        )}
      </Dialog>

      {unassignedTrips.length > 0 && (
        <Glass sx={{ p: { xs: 1.5, md: 2 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.25} sx={{ mb: 1.5 }}>
            <Stack direction="row" spacing={1.1} alignItems="center">
              <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: '#f59e0b', bgcolor: alpha('#f59e0b', 0.12) }}><AssignmentOutlinedIcon fontSize="small" /></Box>
              <Box>
                <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Trips waiting for a truck <Box component="span" sx={{ color: '#f59e0b' }}>({unassignedTrips.length})</Box></Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{filteredUnassigned.length} of {unassignedTrips.length} shown</Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center">
              {unassignedTrips.length > 2 && (
                <TextField size="small" value={unassignedQuery} onChange={(e) => setUnassignedQuery(e.target.value)} placeholder="Search trip, status, route…"
                  sx={{ width: { xs: '100%', sm: 240 } }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
              )}
              <Button variant="contained" disableElevation endIcon={<ArrowForwardIcon />} onClick={() => navigate('/fleet/trips')} sx={{ borderRadius: '12px', fontWeight: 800, textTransform: 'none', flexShrink: 0, height: 38 }}>Assign on trips</Button>
            </Stack>
          </Stack>
          {filteredUnassigned.length === 0 ? (
            <Box sx={{ py: 2.5, textAlign: 'center' }}><Typography variant="body2" color="text.secondary">No trips match your search.</Typography></Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, 1fr)' } }}>
              {filteredUnassigned.map((trip) => <UnassignedTripRow key={trip.id} trip={trip} onClick={() => navigate('/fleet/trips')} />)}
            </Box>
          )}
        </Glass>
      )}
    </Deck>
  );
}

function UnassignedTripRow({ trip, onClick }) {
  const needsTruck = !trip.vehicleId;
  return (
    <ButtonBase onClick={onClick} sx={{
      justifyContent: 'space-between', gap: 1.25, p: 1.4, borderRadius: '14px', textAlign: 'left', border: '1px solid',
      borderColor: alpha('#f59e0b', 0.28), bgcolor: alpha('#f59e0b', 0.04), transition: '.18s ease',
      '&:hover': { transform: 'translateY(-2px)', borderColor: '#f59e0b', boxShadow: `0 14px 28px -18px ${alpha('#f59e0b', 0.6)}` },
    }}>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: 13.5, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{trip.number}</Typography>
          <SoftPill label={pretty(trip.status)} color={TRIP_HEX(trip.status)} />
          {trip.priority && trip.priority !== 'NORMAL' && <SoftPill label={pretty(trip.priority)} color="#dc2626" />}
          {needsTruck && <SoftPill label="No truck" color="#f59e0b" />}
        </Stack>
        <Typography sx={{ mt: 0.6, fontSize: 13, fontWeight: 700, lineHeight: 1.35, wordBreak: 'break-word' }}>{trip.origin || '—'} → {trip.destination || '—'}</Typography>
      </Box>
      <ArrowForwardIcon fontSize="small" sx={{ color: 'text.disabled', flexShrink: 0 }} />
    </ButtonBase>
  );
}

/** One truck in a stage: plate and picture, who drives it, what it is doing, what is wrong. */
function FleetCard({ card, navigate }) {
  const v = card.vehicle; const trip = card.trip;
  const alertCount = (card.alerts?.expiredDocuments?.length || 0) + (card.alerts?.openIssues || 0) + (card.alerts?.workshopJobs || 0);
  const fuelPct = card.fuel?.allocatedLitres > 0 ? Math.min(100, Math.round((card.fuel.issuedLitres / card.fuel.allocatedLitres) * 100)) : 0;
  const linkSx = { borderRadius: '8px', textTransform: 'none', fontWeight: 750, fontSize: 11.5, minWidth: 0, px: 1, py: 0.25 };
  return (
    <Box sx={{
      p: 1.4, borderRadius: '16px', border: '1px solid', bgcolor: 'background.paper',
      borderColor: alertCount ? alpha('#f59e0b', 0.5) : 'divider', transition: '.18s ease',
      '&:hover': { transform: 'translateY(-1px)', boxShadow: (t) => `0 14px 28px -20px ${alpha(t.palette.common.black, 0.45)}` },
    }}>
      <Stack direction="row" spacing={1.1} alignItems="center">
        <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 48, height: 32, objectFit: 'contain', flexShrink: 0 }} />
        <Box onClick={() => navigate(`/fleet/vehicles/${v.id}`)} sx={{ cursor: 'pointer', minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 14.5, fontWeight: 850, lineHeight: 1.25 }} noWrap>{v.registrationNumber}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{[v.make, v.model].filter(Boolean).join(' ') || 'Details pending'}</Typography>
        </Box>
        <SoftPill label={pretty(v.status)} color={VEHICLE_HEX[v.status] || '#64748b'} />
      </Stack>
      {card.responsibility?.type === 'TEMPORARY_HANDOVER' && <Typography sx={{ mt: 0.6, fontSize: 11, fontWeight: 750, color: '#0891b2' }}>Handover from {card.responsibility.sourceCoordinatorName}{card.responsibility.endDate ? ` · until ${new Date(card.responsibility.endDate).toLocaleDateString()}` : ''}</Typography>}
      {card.outgoingHandover && <Typography sx={{ mt: 0.6, fontSize: 11, fontWeight: 750, color: '#f59e0b' }}>Temp cover by {card.outgoingHandover.temporaryCoordinatorName}{card.outgoingHandover.endDate ? ` · until ${new Date(card.outgoingHandover.endDate).toLocaleDateString()}` : ''}</Typography>}

      <Stack spacing={0.5} sx={{ mt: 1, pt: 1, borderTop: '1px dashed', borderColor: 'divider' }}>
        <Line icon={PersonIcon} text={card.driver?.name || 'No driver assigned'} secondary={card.coordinator?.name ? `TC: ${card.coordinator.name}` : 'No coordinator'} muted={!card.driver?.name} />
        <Line icon={LocalShippingIcon} text={card.trailer ? card.trailer.registrationNumber : 'No trailer hooked'} muted={!card.trailer} />
        <Line icon={RouteIcon} text={trip ? `${trip.number} · ${trip.origin || '—'} → ${trip.destination || '—'}` : 'No active trip'} secondary={trip?.clientName || trip?.cargoDescription} muted={!trip} />
        {card.lastUpdate && <Line icon={UpdateIcon} text={`${pretty(card.lastUpdate.status)} · ${card.lastUpdate.location || card.lastUpdate.region || 'Location not entered'}`} secondary={new Date(card.lastUpdate.at).toLocaleString()} />}
      </Stack>

      {trip?.fuelAllocationLitres ? <Typography sx={{ mt: 0.6, fontSize: 11, color: 'text.secondary' }}>Fuel {Number(card.fuel.issuedLitres || 0).toLocaleString()} / {Number(card.fuel.allocatedLitres || 0).toLocaleString()} L issued ({fuelPct}%)</Typography> : null}

      {(trip || alertCount > 0) && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.85 }}>
          {trip && <SoftPill label={pretty(trip.status)} color={TRIP_HEX(trip.status)} />}
          {trip && !trip.safetyCleared && <SoftPill label="Safety pending" color="#f59e0b" />}
          {trip && trip.priority !== 'NORMAL' && <SoftPill label={pretty(trip.priority)} color="#dc2626" />}
          {alertCount > 0 && <SoftPill label={`${card.alerts.expiredDocuments.length} docs · ${card.alerts.openIssues} issues · ${card.alerts.workshopJobs} jobs`} color="#f59e0b" />}
        </Stack>
      )}

      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <Button size="small" onClick={() => navigate(`/fleet/vehicles/${v.id}`)} sx={linkSx}>Profile</Button>
        {trip && <Button size="small" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={linkSx}>Trip updates</Button>}
        {v.qrToken && <Button size="small" onClick={() => navigate(`/fleet/qr-details/${encodeURIComponent(v.qrToken)}`)} sx={linkSx}>QR</Button>}
      </Stack>
    </Box>
  );
}

function Line({ icon: Icon, text, secondary, muted = false }) {
  return <Stack direction="row" spacing={0.9} alignItems="flex-start">
    <Icon sx={{ fontSize: 15, mt: 0.2, opacity: muted ? 0.55 : 1 }} color="action" />
    <Box sx={{ minWidth: 0 }}>
      <Typography noWrap title={text} sx={{ display: 'block', fontSize: 12, lineHeight: 1.35, fontWeight: muted ? 500 : 650, color: muted ? 'text.disabled' : 'text.primary', fontStyle: muted ? 'italic' : 'normal' }}>{text}</Typography>
      {secondary && <Typography noWrap title={secondary} sx={{ display: 'block', fontSize: 10.5, lineHeight: 1.3, color: 'text.secondary' }}>{secondary}</Typography>}
    </Box>
  </Stack>;
}
