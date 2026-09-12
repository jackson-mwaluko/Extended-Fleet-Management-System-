import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Divider, Grid,
  IconButton, InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScannerOutlined';
import UpdateIcon from '@mui/icons-material/UpdateOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import DashboardIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import AssignmentReturnOutlinedIcon from '@mui/icons-material/AssignmentReturnOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { pretty, tripStatusColor, vehicleStatusColor } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';

// `title` is the full descriptive name (used as the dialog heading); `short`
// is what the narrower tile label shows, so it never has to truncate.
const GROUPS = [
  { key: 'AVAILABLE', title: 'Available', short: 'Available', statuses: [], color: 'success', icon: CheckCircleOutlineIcon },
  { key: 'PREPARING', title: 'Preparing / Loading', short: 'Preparing', statuses: ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'], color: 'info', icon: Inventory2OutlinedIcon },
  { key: 'ON_ROAD', title: 'On the Road', short: 'On Road', statuses: ['DEPARTED', 'IN_TRANSIT', 'AT_BORDER'], color: 'primary', icon: RouteIcon },
  { key: 'DELIVERY', title: 'Delivery / Return', short: 'Delivery', statuses: ['ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'], color: 'secondary', icon: AssignmentReturnOutlinedIcon },
  { key: 'EXCEPTION', title: 'Exception / Workshop', short: 'Exceptions', statuses: ['DELAYED', 'SUSPENDED'], color: 'error', icon: WarningIcon },
];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const SUMMARY_META = {
  Fleet: { icon: LocalShippingIcon, color: 'primary' },
  'Active trips': { icon: RouteIcon, color: 'info' },
  Delayed: { icon: WarningIcon, color: 'warning' },
  Breakdowns: { icon: WarningIcon, color: 'error' },
  Workshop: { icon: BuildIcon, color: 'warning' },
  Compliance: { icon: FactCheckIcon, color: 'error' },
};

// Thin wrapper over the shared premium StatCard so this board keeps the same
// look as every other module dashboard instead of its own bespoke tile.
function StatTile({ label, value, hint, onClick }) {
  const meta = SUMMARY_META[label] || { icon: DashboardIcon, color: 'primary' };
  return <StatCard label={label} value={value} hint={hint} icon={meta.icon} color={meta.color} onClick={onClick} />;
}

function cardGroup(card) {
  if (['BREAKDOWN', 'UNDER_MAINTENANCE', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'].includes(card.vehicle.status)
      || card.trip?.status === 'DELAYED' || card.trip?.status === 'SUSPENDED'
      || card.lastUpdate?.breakdown || card.alerts?.criticalIssues > 0) return 'EXCEPTION';
  if (!card.trip) return 'AVAILABLE';
  return GROUPS.find((g) => g.statuses.includes(card.trip.status))?.key || 'PREPARING';
}

export default function FleetControlCentre() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [openGroup, setOpenGroup] = useState(null);
  const [groupQuery, setGroupQuery] = useState('');
  const [unassignedQuery, setUnassignedQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const { data: response } = await api.get('/fleet/operations/control-centre'); setData(response.data); }
    catch (e) { setError(e.response?.data?.message || 'Could not load Fleet Control Centre.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = data?.cards || [];
    if (!q) return rows;
    return rows.filter((c) => [
      c.vehicle?.registrationNumber, c.driver?.name,
      c.coordinator?.name, c.trip?.number, c.trip?.origin, c.trip?.destination,
      c.trip?.clientName, c.trip?.cargoDescription,
    ].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [data, search]);

  const openGroupMeta = GROUPS.find((g) => g.key === openGroup) || null;
  // Based on `filtered` (not the raw list) so the count matches the tile that was clicked.
  const groupTotal = useMemo(() => filtered.filter((c) => cardGroup(c) === openGroup), [filtered, openGroup]);
  const dialogCards = useMemo(() => {
    const q = groupQuery.trim().toLowerCase();
    if (!q) return groupTotal;
    return groupTotal.filter((c) => [
      c.vehicle?.registrationNumber, c.driver?.name,
      c.coordinator?.name, c.trip?.number, c.trip?.origin, c.trip?.destination,
      c.trip?.clientName, c.trip?.cargoDescription,
    ].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [groupTotal, groupQuery]);

  const unassignedTrips = data?.unassignedTrips || [];
  const filteredUnassigned = useMemo(() => {
    const q = unassignedQuery.trim().toLowerCase();
    if (!q) return unassignedTrips;
    return unassignedTrips.filter((trip) => [
      trip.number, trip.status, pretty(trip.status), trip.origin, trip.destination, trip.priority,
    ].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [unassignedTrips, unassignedQuery]);

  // Seed the dialog's own search with whatever is already in the page search
  // box, so the count you see on the tile matches what the dialog opens to.
  const viewGroup = (key) => { setGroupQuery(search); setOpenGroup(key); };
  const closeGroup = () => setOpenGroup(null);
  const goToVehicle = (path) => { closeGroup(); navigate(path); };

  if (loading && !data) return <Box sx={{ minHeight: 420, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>;
  const summary = data?.summary || {};

  return (
    <Box sx={pageSx}>
      <PageHero
        icon={DashboardIcon}
        title="Fleet Operations Control Centre"
        subtitle={data?.responsibilityMeta?.isTransportCoordinator ? 'Operational board for My Trucks plus accepted handover trucks. Permanent ownership remains with the original TC.' : 'One live operational board for trucks, drivers, trips, fuel, compliance and workshop exceptions.'}
        action={(
          <Stack direction="row" spacing={1} flexShrink={0}>
            <Button startIcon={<QrCodeScannerIcon />} onClick={() => navigate('/fleet/qr-scanner')}>Scan QR</Button>
            <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
          </Stack>
        )}
      />

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{error}</Alert>}
      {data?.responsibilityMeta?.isTransportCoordinator && (
        <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 2, p: 1.6, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.info.main, 0.3), bgcolor: (t) => alpha(t.palette.info.main, 0.07) }}>
          <WarningIcon fontSize="small" sx={{ color: 'info.main', mt: 0.2 }} />
          <Typography variant="body2" color="text.secondary">Showing {data.responsibilityMeta.permanentCount || 0} permanent truck(s) and {data.responsibilityMeta.temporaryCount || 0} accepted handover truck(s). Handed-out permanent trucks stay visible to you.</Typography>
        </Stack>
      )}

      {/* Breakpoints target the CONTENT area, not the window — the sidebar eats
          ~270px, so 6-across only kicks in once there's genuinely room for it. */}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Fleet" value={summary.vehicles || 0} hint={`${summary.available || 0} available`} onClick={() => navigate('/fleet/vehicles')} /></Grid>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Active trips" value={summary.activeTrips || 0} hint="Assigned" onClick={() => navigate('/fleet/trips')} /></Grid>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Delayed" value={summary.delayed || 0} hint="Follow-up" onClick={() => navigate('/fleet/trips')} /></Grid>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Breakdowns" value={summary.breakdowns || 0} hint="Reported" onClick={() => navigate('/workshop/issues')} /></Grid>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Workshop" value={summary.maintenance || 0} hint="In workshop" onClick={() => navigate('/workshop/issues')} /></Grid>
        <Grid item xs={6} sm={4} md={3} lg={2.4} xl={2}><StatTile label="Compliance" value={summary.complianceBlocked || 0} hint="Blocked/expired" onClick={() => navigate('/compliance')} /></Grid>
      </Grid>

      <Card sx={{ ...softCard, mb: 2 }}><CardContent sx={{ py: 2.5, px: 3 }}>
        <TextField fullWidth size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search truck, driver, coordinator, trip, client or destination…"
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} />
      </CardContent></Card>

      {/* Each tile is a count only — the truck list lives behind the click,
          in the searchable dialog below, so the board itself never scrolls. */}
      <Grid container spacing={2}>
        {GROUPS.map((group) => {
          const cards = filtered.filter((c) => cardGroup(c) === group.key);
          return (
            <Grid item xs={6} sm={4} md={4} lg={2.4} key={group.key}>
              <StatCard
                label={group.short}
                value={cards.length}
                hint={cards.length ? 'View all →' : 'None right now'}
                icon={group.icon}
                color={group.color}
                onClick={() => viewGroup(group.key)}
              />
            </Grid>
          );
        })}
      </Grid>

      <Dialog open={Boolean(openGroup)} onClose={closeGroup} fullWidth maxWidth="sm" scroll="paper"
        PaperProps={{ sx: { borderRadius: 4, maxHeight: 'calc(100vh - 96px)' } }}>
        {openGroupMeta && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, pb: 1 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography variant="h6" fontWeight={900}>{openGroupMeta.title}</Typography>
                <Chip size="small" label={`${groupTotal.length} truck${groupTotal.length === 1 ? '' : 's'}`} sx={{ borderRadius: 999, fontWeight: 800, bgcolor: (t) => alpha(t.palette[openGroupMeta.color]?.main || t.palette.primary.main, 0.16), color: `${openGroupMeta.color}.main` }} />
              </Stack>
              <IconButton size="small" onClick={closeGroup} aria-label="Close"><CloseIcon fontSize="small" /></IconButton>
            </DialogTitle>
            <Box sx={{ px: 3, pb: 1.5 }}>
              <TextField
                fullWidth size="small" autoFocus value={groupQuery} onChange={(e) => setGroupQuery(e.target.value)}
                placeholder="Search truck, driver, coordinator, trip, client or destination…"
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
              />
            </Box>
            <DialogContent dividers sx={{ pt: 1.5 }}>
              <Stack spacing={1.25}>
                {dialogCards.length === 0 && (
                  <Box sx={{ p: 3, textAlign: 'center' }}>
                    <Typography variant="body2" color="text.secondary">{groupQuery ? 'No trucks match your search.' : 'No trucks in this stage.'}</Typography>
                  </Box>
                )}
                {dialogCards.map((card) => <FleetCard key={card.vehicle.id} card={card} navigate={goToVehicle} />)}
              </Stack>
            </DialogContent>
          </>
        )}
      </Dialog>

      {unassignedTrips.length > 0 && (
        <Card sx={{ ...softCard, mt: 2 }}>
          <CardContent sx={{ p: 2.5 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.25} sx={{ mb: 1.75 }}>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                <Box sx={{
                  width: 40, height: 40, borderRadius: 2.25, display: 'grid', placeItems: 'center',
                  color: 'warning.main', bgcolor: (t) => alpha(t.palette.warning.main, 0.12),
                }}>
                  <AssignmentOutlinedIcon fontSize="small" />
                </Box>
                <Box>
                  <Typography variant="subtitle1" fontWeight={900}>Trips needing dispatch assignment</Typography>
                  <Typography variant="caption" color="text.secondary">{filteredUnassigned.length} of {unassignedTrips.length} shown</Typography>
                </Box>
                <Chip size="small" label={unassignedTrips.length} color="warning" sx={{ borderRadius: 2, fontWeight: 800 }} />
              </Stack>
              <Button size="small" variant="contained" disableElevation endIcon={<ArrowForwardIcon />} onClick={() => navigate('/fleet/trips')} sx={{ borderRadius: 2.5, fontWeight: 700, textTransform: 'none', flexShrink: 0 }}>
                Assign on trips
              </Button>
            </Stack>

            {unassignedTrips.length > 2 && (
              <TextField
                fullWidth
                size="small"
                value={unassignedQuery}
                onChange={(e) => setUnassignedQuery(e.target.value)}
                placeholder="Search trip, status, route…"
                sx={{ mb: 1.75 }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
              />
            )}

            {filteredUnassigned.length === 0 ? (
              <Box sx={{ py: 2.5, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">No trips match your search.</Typography>
              </Box>
            ) : (
              <Grid container spacing={1.25}>
                {filteredUnassigned.map((trip) => (
                  <Grid item xs={12} md={6} key={trip.id}>
                    <UnassignedTripRow trip={trip} onClick={() => navigate('/fleet/trips')} />
                  </Grid>
                ))}
              </Grid>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  );
}

function UnassignedTripRow({ trip, onClick }) {
  const needsTruck = !trip.vehicleId;
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      spacing={1.25}
      onClick={onClick}
      sx={{
        p: 1.75, height: '100%', borderRadius: 3, border: '1px solid',
        borderColor: (t) => alpha(t.palette.warning.main, 0.28),
        bgcolor: (t) => alpha(t.palette.warning.main, 0.04),
        cursor: 'pointer', transition: '.2s ease',
        '&:hover': {
          transform: 'translateY(-2px)',
          borderColor: 'warning.main',
          boxShadow: (t) => `0 14px 28px -18px ${alpha(t.palette.warning.main, 0.45)}`,
        },
      }}
    >
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums' }}>{trip.number}</Typography>
          <Chip size="small" color={tripStatusColor(trip.status)} label={pretty(trip.status)} sx={{ borderRadius: 1.5, fontWeight: 700, height: 22 }} />
          {trip.priority && trip.priority !== 'NORMAL' && (
            <Chip size="small" color="error" variant="outlined" label={pretty(trip.priority)} sx={{ borderRadius: 1.5, fontWeight: 700, height: 22 }} />
          )}
          {needsTruck && <Chip size="small" variant="outlined" color="warning" label="No truck" sx={{ borderRadius: 1.5, fontWeight: 700, height: 22 }} />}
        </Stack>
        <Typography variant="body2" fontWeight={700} sx={{ mt: 0.65, lineHeight: 1.35, whiteSpace: 'normal', wordBreak: 'break-word' }}>
          {trip.origin || '—'} → {trip.destination || '—'}
        </Typography>
      </Box>
      <ArrowForwardIcon fontSize="small" color="action" sx={{ flexShrink: 0 }} />
    </Stack>
  );
}

// Compact operational card: same data as before, presented with tighter
// type and spacing so a lot more trucks are scannable per screen.
function FleetCard({ card, navigate }) {
  const v = card.vehicle; const trip = card.trip; const alertCount = (card.alerts?.expiredDocuments?.length || 0) + (card.alerts?.openIssues || 0) + (card.alerts?.workshopJobs || 0);
  const fuelPct = card.fuel?.allocatedLitres > 0 ? Math.min(100, Math.round((card.fuel.issuedLitres / card.fuel.allocatedLitres) * 100)) : 0;
  return <Card sx={{
    borderRadius: 2.75, border: '1px solid', backgroundImage: 'none', position: 'relative', overflow: 'hidden',
    borderColor: (t) => alertCount ? alpha(t.palette.warning.main, 0.5) : alpha(t.palette.divider, 0.7),
    '&::before': { content: '""', position: 'absolute', insetInlineStart: 0, top: 0, bottom: 0, width: 3, bgcolor: (t) => alertCount ? t.palette.warning.main : alpha(t.palette.text.primary, 0.14) },
    transition: '.18s ease', '&:hover': { transform: 'translateY(-2px)', boxShadow: (t) => `0 14px 28px -18px ${alpha(t.palette.common.black, 0.4)}`, borderColor: (t) => alpha(t.palette.primary.main, 0.35) },
  }}><CardContent sx={{ p: 1.6, pl: 2, '&:last-child': { pb: 1.6 } }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
      <Box onClick={() => navigate(`/fleet/vehicles/${v.id}`)} sx={{ cursor: 'pointer', minWidth: 0 }}>
        <Typography variant="subtitle2" fontWeight={800} color="primary.main" lineHeight={1.25} noWrap>{v.registrationNumber}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap display="block" sx={{ fontSize: 11 }}>{[v.make, v.model].filter(Boolean).join(' ') || 'Vehicle details pending'}</Typography>
      </Box>
      <Chip size="small" color={vehicleStatusColor(v.status)} label={pretty(v.status)} sx={{ borderRadius: 1.25, fontWeight: 700, height: 20, fontSize: 10, flexShrink: 0 }} />
    </Stack>
    {card.responsibility?.type === 'TEMPORARY_HANDOVER' && <Typography variant="caption" display="block" color="info.main" fontWeight={700} sx={{ mt: 0.4, fontSize: 10.5 }}>Handover from {card.responsibility.sourceCoordinatorName}{card.responsibility.endDate ? ` · until ${new Date(card.responsibility.endDate).toLocaleDateString()}` : ''}</Typography>}
    {card.outgoingHandover && <Typography variant="caption" display="block" color="warning.main" fontWeight={700} sx={{ mt: 0.4, fontSize: 10.5 }}>Temp cover by {card.outgoingHandover.temporaryCoordinatorName}{card.outgoingHandover.endDate ? ` · until ${new Date(card.outgoingHandover.endDate).toLocaleDateString()}` : ''}</Typography>}

    <Divider sx={{ my: 1 }} />

    <Stack spacing={0.55}>
      <Line icon={PersonIcon} text={card.driver?.name || 'No driver assigned'} secondary={card.coordinator?.name ? `TC: ${card.coordinator.name}` : 'No coordinator'} muted={!card.driver?.name} />
      <Line icon={LocalShippingIcon} text={card.trailer ? card.trailer.registrationNumber : 'No trailer hooked'} muted={!card.trailer} />
      <Line icon={RouteIcon} text={trip ? `${trip.number} · ${trip.origin || '—'} → ${trip.destination || '—'}` : 'No active trip'} secondary={trip?.clientName || trip?.cargoDescription} muted={!trip} />
      {card.lastUpdate && <Line icon={UpdateIcon} text={`${pretty(card.lastUpdate.status)} · ${card.lastUpdate.location || card.lastUpdate.region || 'Location not entered'}`} secondary={new Date(card.lastUpdate.at).toLocaleString()} />}
    </Stack>

    {trip?.fuelAllocationLitres ? <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.65, fontSize: 10.5 }}>Fuel {Number(card.fuel.issuedLitres || 0).toLocaleString()} / {Number(card.fuel.allocatedLitres || 0).toLocaleString()} L issued ({fuelPct}%)</Typography> : null}

    {(trip || alertCount > 0) && (
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.85 }}>
        {trip && <Chip size="small" color={tripStatusColor(trip.status)} label={pretty(trip.status)} sx={{ borderRadius: 1.25, fontWeight: 700, height: 19, fontSize: 10 }} />}
        {trip && !trip.safetyCleared && <Chip size="small" color="warning" label="Safety pending" sx={{ borderRadius: 1.25, height: 19, fontSize: 10 }} />}
        {trip && trip.priority !== 'NORMAL' && <Chip size="small" color="error" label={pretty(trip.priority)} sx={{ borderRadius: 1.25, height: 19, fontSize: 10 }} />}
        {alertCount > 0 && (
          <Chip size="small" variant="outlined" color="warning" icon={<WarningIcon sx={{ fontSize: 12 }} />}
            label={`${card.alerts.expiredDocuments.length} docs · ${card.alerts.openIssues} issues · ${card.alerts.workshopJobs} jobs`}
            sx={{ borderRadius: 1.25, height: 19, fontSize: 10, fontWeight: 700 }} />
        )}
      </Stack>
    )}

    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1, pt: 0.85, borderTop: '1px dashed', borderColor: 'divider' }}>
      <Button size="small" onClick={() => navigate(`/fleet/vehicles/${v.id}`)} sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 700, fontSize: 11, minWidth: 0, px: 1, py: 0.25 }}>Profile</Button>
      {trip && <Button size="small" onClick={() => navigate(`/fleet/trips/${trip.id}/updates`)} sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 700, fontSize: 11, minWidth: 0, px: 1, py: 0.25 }}>Trip updates</Button>}
      {v.qrToken && <Button size="small" onClick={() => navigate(`/fleet/qr-details/${encodeURIComponent(v.qrToken)}`)} sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 700, fontSize: 11, minWidth: 0, px: 1, py: 0.25 }}>QR</Button>}
    </Stack>
  </CardContent></Card>;
}

function Line({ icon: Icon, text, secondary, muted = false }) {
  return <Stack direction="row" spacing={0.9} alignItems="flex-start">
    <Icon sx={{ fontSize: 15, mt: 0.2, opacity: muted ? 0.55 : 1 }} color="action" />
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" fontWeight={muted ? 500 : 650} color={muted ? 'text.disabled' : 'text.primary'} fontStyle={muted ? 'italic' : 'normal'} noWrap title={text} sx={{ display: 'block', fontSize: 11.5, lineHeight: 1.3 }}>{text}</Typography>
      {secondary && <Typography variant="caption" color="text.secondary" display="block" noWrap title={secondary} sx={{ fontSize: 10, lineHeight: 1.3 }}>{secondary}</Typography>}
    </Box>
  </Stack>;
}