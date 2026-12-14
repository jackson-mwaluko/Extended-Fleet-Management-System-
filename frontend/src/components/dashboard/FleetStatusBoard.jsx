import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, Chip, DialogContent, IconButton, InputAdornment, LinearProgress, Skeleton, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha,
} from '@mui/material';
import { Dialog, DialogTitle } from '../common/ModernDialog.jsx';
import { useNavigate } from 'react-router-dom';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import AltRouteRoundedIcon from '@mui/icons-material/AltRouteRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import ReportGmailerrorredRoundedIcon from '@mui/icons-material/ReportGmailerrorredRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { useApiData } from '../../api/useApiData.js';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import AllocateTruckDialog from '../fleet/AllocateTruckDialog.jsx';
import { Eyebrow, Glass, MixBar, Ring, Stat, useDeck } from './commandUi.jsx';

// Short labels for chips and bars; the API carries the long ones.
export const REASON_SHORT = {
  truckDown: 'Truck down', workshop: 'Workshop', sheq: 'SHEQ hold', noDriver: 'No driver', driverRestricted: 'Driver not cleared',
  noTrailer: 'No trailer', trailerDown: 'Trailer down', truckCompliance: 'Truck docs', trailerCompliance: 'Trailer docs',
  driverDocuments: 'Driver docs', otherHold: 'Other hold',
};
export const REASON_TONE = {
  truckDown: 'error', workshop: 'warning', sheq: 'error', noDriver: 'info', driverRestricted: 'warning',
  noTrailer: 'info', trailerDown: 'warning', truckCompliance: 'error', trailerCompliance: 'error', driverDocuments: 'warning', otherHold: 'secondary',
};
// Readiness depends on the trip type: compliance documents can apply to
// Local trips, Transit trips, or both (e.g. C28 is Transit only).
const TRIP_TYPES = { LOCAL: 'Local', TRANSIT: 'Transit' };
const TRIP_TYPE_KEY = 'fleetops.readinessTripType';
const savedTripType = () => { try { return localStorage.getItem(TRIP_TYPE_KEY) === 'TRANSIT' ? 'TRANSIT' : 'LOCAL'; } catch { return 'LOCAL'; } };

/** Local / Transit choice for readiness, remembered across dashboards. */
export function useReadinessTripType() {
  const [tripType, setTripType] = useState(savedTripType);
  const choose = (value) => {
    if (!value) return;
    setTripType(value);
    try { localStorage.setItem(TRIP_TYPE_KEY, value); } catch { /* storage blocked */ }
  };
  return [tripType, choose];
}

/** Ready / not ready (and why) from /fleet/status for one trip type; on-trip is shared. */
export function operationView(data, tripType) {
  const opData = data?.operations?.[tripType] || null;
  return {
    opData,
    totals: { ...(data?.totals || {}), ...(opData?.totals || {}) },
    lists: { ...(data?.lists || { ready: [], notReady: [], onTrip: [] }), ...(opData?.lists || {}) },
    reasons: opData?.reasons || data?.reasons || [],
  };
}

export function TripTypeToggle({ value, onChange }) {
  return (
    <ToggleButtonGroup size="small" exclusive value={value} onChange={(_e, v) => onChange(v)} aria-label="Trip type"
      sx={{ flexShrink: 0, '& .MuiToggleButton-root': { px: 2, textTransform: 'none', fontWeight: 700, borderRadius: 999 } }}>
      <ToggleButton value="LOCAL">Local trips</ToggleButton>
      <ToggleButton value="TRANSIT">Transit trips</ToggleButton>
    </ToggleButtonGroup>
  );
}

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const n = (v) => Number(v || 0);

function Caption({ children }) {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }} noWrap>{children}</Typography>;
}

function BarRow({ label, hint, value, max, color, onClick }) {
  const d = useDeck();
  return (
    <ButtonBase onClick={onClick} disabled={!value} sx={{ ...d.focus, width: '100%', display: 'block', textAlign: 'left', px: 1.25, py: 0.9, borderRadius: '14px', '&:hover': { bgcolor: d.subtle }, opacity: value ? 1 : 0.55 }}>
      <Stack direction="row" alignItems="baseline" justifyContent="space-between" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }} noWrap>{label}</Typography>
          {hint && <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{hint}</Typography>}
        </Box>
        <Typography sx={{ fontSize: d.fs(16), fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: value ? color : 'text.secondary' }}>{value}</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={max ? Math.min(100, (value / max) * 100) : 0}
        sx={{ mt: 0.6, height: 6, borderRadius: 99, bgcolor: d.track, '& .MuiLinearProgress-bar': { bgcolor: color, borderRadius: 99 } }} />
    </ButtonBase>
  );
}

function TruckRow({ row, kind, onOpen, onAllocate }) {
  const d = useDeck();
  const meta = [row.driver?.name || (row.driver ? 'Driver' : 'No driver'), row.trailer?.registrationNumber ? `Trailer ${row.trailer.registrationNumber}` : 'No trailer'];
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 1.25, py: 1, borderRadius: '14px', '&:hover': { bgcolor: d.subtle } }}>
      <ButtonBase onClick={() => onOpen(row)} sx={{ ...d.focus, flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '10px' }}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 800 }} noWrap>{row.registrationNumber}</Typography>
            {row.company && <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }} noWrap>· {row.company}</Typography>}
          </Stack>
          {kind === 'onTrip' ? (
            <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }} noWrap>
              {row.trip.number} · {pretty(row.trip.status)} · {row.trip.from || '—'} → {row.trip.to || '—'}
            </Typography>
          ) : (
            <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }} noWrap>{meta.join(' · ')}</Typography>
          )}
          {kind === 'notReady' && (
            // The exact blockers ("Driver licence number not recorded"), not
            // just their category; hover shows what to do about each one.
            <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
              {(row.blockers?.length ? row.blockers : row.reasons.map((r) => ({ key: r, title: REASON_SHORT[r] || r }))).map((b, i) => (
                <Tooltip key={`${b.key}-${b.code || i}`} title={b.reason || ''} disableInteractive>
                  <Box sx={{ px: 0.8, minHeight: 20, borderRadius: 999, display: 'inline-flex', alignItems: 'center', fontSize: d.fs(11), fontWeight: 700,
                    color: d.tone(REASON_TONE[b.key]), bgcolor: alpha(d.tone(REASON_TONE[b.key]), 0.1) }}>{b.title}</Box>
                </Tooltip>
              ))}
            </Stack>
          )}
        </Box>
      </ButtonBase>
      {kind === 'ready' && onAllocate ? (
        <Button size="small" variant="outlined" onClick={() => onAllocate(row)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>Allocate</Button>
      ) : kind === 'onTrip' && row.openTrips > 1 ? (
        <Chip size="small" color="error" label={`${row.openTrips} open trips`} />
      ) : kind === 'onTrip' && row.trip.status === 'DELAYED' ? (
        <Chip size="small" color="error" label="Delayed" />
      ) : <ChevronRightRoundedIcon sx={{ color: 'text.secondary', flexShrink: 0 }} />}
    </Stack>
  );
}

export function TruckListDialog({ view, onClose, onOpen, onAllocate }) {
  const d = useDeck();
  const [q, setQ] = useState('');
  useEffect(() => { setQ(''); }, [view?.title]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s || !view) return view?.rows || [];
    return view.rows.filter((r) => [r.registrationNumber, r.driver?.name, r.trailer?.registrationNumber, r.company, r.trip?.number, r.trip?.from, r.trip?.to]
      .some((x) => String(x || '').toLowerCase().includes(s)));
  }, [view, q]);
  return (
    <Dialog open={!!view} onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography sx={{ fontWeight: 800, fontSize: d.fs(17) }}>{view?.title}</Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>{view?.rows.length || 0} trucks{view?.hint ? ` · ${view.hint}` : ''}</Typography>
        <IconButton onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }} aria-label="Close"><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ px: 1.25 }}>
        <TextField fullWidth size="small" placeholder="Search truck, driver, trailer or trip…" value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> }}
          sx={{ mb: 1, px: 0.5, '& .MuiOutlinedInput-root': { borderRadius: 999 } }} />
        {rows.slice(0, 300).map((row) => <TruckRow key={row.id} row={row} kind={view.kind} onOpen={onOpen} onAllocate={onAllocate} />)}
        {!rows.length && <Typography sx={{ py: 4, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No trucks match</Typography>}
      </DialogContent>
    </Dialog>
  );
}

// One plain-language line: a count, what it means, and the trucks behind it.
function ExplainRow({ count, title, text, tone, indent = false, onClick }) {
  return (
    <Box component="button" type="button" onClick={onClick} sx={{
      all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1.5,
      ml: indent ? { xs: 2, sm: 4 } : 0, px: 1.5, py: 1.1, borderRadius: '14px',
      bgcolor: (th) => alpha(th.palette[tone].main, 0.07), '&:hover': { bgcolor: (th) => alpha(th.palette[tone].main, 0.13) },
      '&:focus-visible': { outline: (th) => `2px solid ${th.palette[tone].main}` },
    }}>
      <Typography sx={{ minWidth: 52, fontSize: 22, fontWeight: 800, letterSpacing: '-0.03em', color: `${tone}.main`, fontVariantNumeric: 'tabular-nums' }}>{count}</Typography>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{title}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{text}</Typography>
      </Box>
      <ChevronRightRoundedIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
    </Box>
  );
}

/**
 * Every truck in scope in one plain line each — on a trip (and any with no
 * driver), parked and ready, parked and blocked with a driver waiting, parked
 * with no driver. Counted from the truck lists so the numbers always add up.
 * For a TC the scope is their own trucks plus accepted handovers.
 */
export function TrucksAndDriversPanel({ data, tripType, onShow, onDriversWithoutTruck = null }) {
  if (!data) return null;
  const { lists } = operationView(data, tripType);
  const onTrip = lists.onTrip || [];
  const ready = lists.ready || [];
  const notReady = lists.notReady || [];
  const mine = data.scope === 'MY_TRUCKS';
  const word = tripType === 'TRANSIT' ? 'transit' : 'local';
  const driving = new Set(onTrip.map((r) => r.driver?.id).filter(Boolean)).size;
  const noDriverOnTrip = onTrip.filter((r) => !r.driver?.id);
  const blockedWithDriver = notReady.filter((r) => r.driver?.id);
  const blockedNoDriver = notReady.filter((r) => !r.driver?.id);
  const assets = data.assets || {};
  const driversWithoutTruck = mine ? 0 : Math.max(0, Number(assets.drivers || 0) - Number(assets.assignedDrivers || 0));
  const total = onTrip.length + ready.length + notReady.length;
  return (
    <Glass sx={{ p: { xs: 2, md: 2.4 }, mb: 2 }}>
      <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{mine ? 'My trucks and drivers right now' : 'Trucks and drivers right now'}</Typography>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.5 }}>
        {total} {mine ? 'trucks (yours and any handed over to you)' : 'trucks'}: {onTrip.length} on a trip and {ready.length + notReady.length} parked. Tap a line to see the trucks.
      </Typography>
      <Stack spacing={1}>
        <ExplainRow tone="info" count={onTrip.length} title="On a trip" text={`${driving} drivers are driving them.`}
          onClick={() => onShow({ kind: 'onTrip', title: 'Trucks on a trip', rows: onTrip })} />
        {noDriverOnTrip.length > 0 && (
          <ExplainRow tone="error" count={noDriverOnTrip.length} title="On a trip with no driver recorded" indent
            text="Add the driver on the trip or the truck so you know who is driving."
            onClick={() => onShow({ kind: 'onTrip', title: 'On a trip with no driver recorded', rows: noDriverOnTrip })} />
        )}
        <ExplainRow tone="success" count={ready.length} title={`Parked and ready for ${word} trips`}
          text="Driver, trailer and documents are in order. These drivers can be sent out today."
          onClick={() => onShow({ kind: 'ready', title: `Ready for ${word} trips`, rows: ready })} />
        <ExplainRow tone="warning" count={blockedWithDriver.length} title="Parked and blocked, driver waiting"
          text="The driver is there but the truck cannot go yet (trailer, documents, workshop or a hold). Fix the truck to put the driver to work."
          onClick={() => onShow({ kind: 'notReady', title: 'Blocked, driver waiting', rows: blockedWithDriver })} />
        <ExplainRow tone="warning" count={blockedNoDriver.length} title="Parked with no driver" text="Assign a driver to use these trucks."
          onClick={() => onShow({ kind: 'notReady', title: 'Parked with no driver', rows: blockedNoDriver })} />
        {driversWithoutTruck > 0 && onDriversWithoutTruck && (
          <ExplainRow tone="info" count={driversWithoutTruck} title="Drivers with no truck" text="Active drivers not assigned to any truck." onClick={onDriversWithoutTruck} />
        )}
      </Stack>
    </Glass>
  );
}

/** The page owns the request so its Refresh button and lede share one result. */
export function useFleetStatus() {
  return useApiData('/fleet/status');
}

/**
 * Live fleet picture shared by the executive, TM/OM and TC homes:
 * on trip / ready for a new allocation / not ready (and why).
 * `status` is the result of useFleetStatus().
 */
export default function FleetStatusBoard({ status, scopeLabel = 'fleet', showCompanies = true }) {
  const d = useDeck();
  const navigate = useNavigate();
  const { can } = useFleetPermissions();
  const { data, loading, refresh } = status;
  const [view, setView] = useState(null);
  const [allocating, setAllocating] = useState(null);
  const [tripType, chooseTripType] = useReadinessTripType();

  if (loading && !data) {
    return (
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={112} sx={{ borderRadius: '22px' }} />)}
      </Box>
    );
  }
  if (!data) return null;

  // Ready / not-ready (and why) for the chosen trip type; on-trip is the same for both.
  const { opData, totals: t, lists, reasons: allReasons } = operationView(data, tripType);
  const a = data.assets || {};
  const reasons = allReasons.filter((r) => r.value > 0).sort((x, y) => y.value - x.value);
  const tripWord = opData ? TRIP_TYPES[tripType].toLowerCase() : 'new';
  const other = tripType === 'LOCAL' ? 'TRANSIT' : 'LOCAL';
  const otherReady = data.operations?.[other]?.totals?.ready;
  const stages = data.stages || [];
  const maxReason = Math.max(1, ...reasons.map((r) => r.value));
  const maxStage = Math.max(1, ...stages.map((s) => s.value));
  const topReason = reasons[0];
  const mine = data.scope === 'MY_TRUCKS';
  const canAllocate = can('fleet.trip.update');

  const openTruck = (row) => navigate(`/fleet/vehicles/${row.id}`);
  const show = (kind, title, rows, hint) => setView({ kind, title, rows, hint });
  const stageRows = (key) => lists.onTrip.filter((r) => r.stage === key);
  const reasonRows = (key) => lists.notReady.filter((r) => r.reasons.includes(key));

  const mix = [
    { key: 'onTrip', label: 'On trip', value: n(t.onTrip), color: d.navy },
    { key: 'ready', label: 'Ready', value: n(t.ready), color: d.tone('success') },
    { key: 'notReady', label: 'Not ready', value: n(t.notReady), color: d.tone('warning') },
  ];
  const facts = [
    ['Trailers hooked', `${n(a.hookedTrailers)}/${n(mine ? a.trucks : a.trailers)}`],
    ['Drivers on trucks', `${n(a.trucks) - n(a.trucksWithoutDriver)}/${n(a.trucks)}`],
    ['Delayed trips', n(t.delayed)],
    ['Trips waiting for a truck', n(t.tripsWaiting)],
  ];

  return (
    <Box sx={{ mb: 2 }}>
      {data.operations && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>
            Readiness for <b>{TRIP_TYPES[tripType].toLowerCase()} trips</b> — only documents set for {TRIP_TYPES[tripType].toLowerCase()} trips count.
            {otherReady != null ? ` ${otherReady} ready for ${TRIP_TYPES[other].toLowerCase()} trips.` : ''}
          </Typography>
          <TripTypeToggle value={tripType} onChange={chooseTripType} />
        </Stack>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Stat delay={0} icon={LocalShippingRoundedIcon} tone="info" label={mine ? 'My trucks' : 'Trucks in service'} value={n(t.fleet)}
          onClick={() => navigate(mine ? '/fleet/my-fleet' : '/fleet')}
          detail={<Caption>{mine ? `${n(a.hookedTrailers)} trailers · ${n(a.assignedDrivers)} drivers` : `${n(a.trailers)} trailers · ${n(a.drivers)} drivers`}</Caption>} />
        <Stat delay={40} icon={AltRouteRoundedIcon} tone="info" label="On trip" value={n(t.onTrip)}
          onClick={() => show('onTrip', 'Trucks on a trip', lists.onTrip)}
          detail={<Caption>{n(t.onTripPercent)}% of {scopeLabel} · {n(t.openTrips)} open trips{t.delayed ? ` · ${t.delayed} delayed` : ''}</Caption>} />
        <Stat delay={80} icon={TaskAltRoundedIcon} tone={t.ready ? 'success' : 'warning'} label={opData ? `Ready · ${TRIP_TYPES[tripType]}` : 'Ready for allocation'} value={n(t.ready)}
          onClick={() => show('ready', `Ready for a ${tripWord} trip`, lists.ready, 'driver, trailer, documents and no holds')}
          detail={<Caption>Driver + trailer + documents OK</Caption>} />
        <Stat delay={120} icon={ReportGmailerrorredRoundedIcon} tone={t.notReady ? 'warning' : 'success'} label={opData ? `Not ready · ${TRIP_TYPES[tripType]}` : 'Not ready'} value={n(t.notReady)}
          onClick={() => show('notReady', `Not ready for a ${tripWord} trip`, lists.notReady)}
          detail={<Caption>{topReason ? `Most: ${REASON_SHORT[topReason.key]} (${topReason.value})` : 'Nothing blocking'}</Caption>} />
      </Box>

      <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
          <Ring value={n(t.readyPercent)} caption="ready" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Eyebrow>{mine ? 'My trucks right now' : 'Fleet right now'}</Eyebrow>
            <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>
              {n(t.ready)} truck{n(t.ready) === 1 ? '' : 's'} ready for a {tripWord} trip
            </Typography>
            <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 600 }}>
              {n(t.onTrip)} on a trip, {n(t.notReady)} parked but blocked{topReason ? ` — mostly ${REASON_SHORT[topReason.key].toLowerCase()}` : ''}. Ready means not on any trip, driver assigned, trailer hooked, truck/trailer/driver documents valid and no workshop or SHEQ hold.
            </Typography>
            <MixBar parts={mix} empty="No trucks in scope" />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 250 } }}>
            {facts.map(([label, value]) => (
              <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{label}</Typography>
                <Typography sx={{ mt: 0.35, fontSize: d.fs(19), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      </Glass>

      <TrucksAndDriversPanel data={data} tripType={tripType} onShow={setView} onDriversWithoutTruck={mine ? null : () => navigate('/fleet/drivers')} />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mb: 2, alignItems: 'start' }}>
        <Glass>
          <Box sx={{ px: 2.25, pt: 2, pb: 0.75 }}>
            <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Why trucks are not ready</Typography>
            <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>A truck can have more than one reason · tap to see them</Typography>
          </Box>
          <Box sx={{ px: 1, pb: 1.25 }}>
            {reasons.length ? reasons.map((r) => (
              <BarRow key={r.key} label={REASON_SHORT[r.key]} hint={r.label} value={r.value} max={maxReason} color={d.tone(REASON_TONE[r.key])}
                onClick={() => show('notReady', REASON_SHORT[r.key], reasonRows(r.key), r.label)} />
            )) : <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>Every parked truck is ready</Typography>}
          </Box>
        </Glass>

        <Glass>
          <Box sx={{ px: 2.25, pt: 2, pb: 0.75 }}>
            <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>On trip by stage</Typography>
            <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{n(t.onTrip)} trucks on open trips</Typography>
          </Box>
          <Box sx={{ px: 1, pb: 1.25 }}>
            {stages.map((s) => (
              <BarRow key={s.key} label={s.label} value={s.value} max={maxStage} color={s.key === 'suspended' ? d.tone('error') : d.navy}
                onClick={() => show('onTrip', s.label, stageRows(s.key))} />
            ))}
          </Box>
        </Glass>

        <Glass>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ px: 2.25, pt: 2, pb: 0.75 }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Ready for allocation</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{canAllocate ? 'Allocate straight to a trip' : 'Free trucks you can dispatch'}</Typography>
            </Box>
            {lists.ready.length > 6 && (
              <ButtonBase onClick={() => show('ready', `Ready for a ${tripWord} trip`, lists.ready)} sx={{ ...d.focus, borderRadius: 2, px: 1, py: 0.5, fontSize: d.fs(12.5), fontWeight: 700, color: d.navy }}>
                All {lists.ready.length}
              </ButtonBase>
            )}
          </Stack>
          <Box sx={{ px: 1, pb: 1.25 }}>
            {lists.ready.slice(0, 6).map((row) => <TruckRow key={row.id} row={row} kind="ready" onOpen={openTruck} onAllocate={canAllocate ? setAllocating : null} />)}
            {!lists.ready.length && <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No truck is free and ready right now</Typography>}
          </Box>
        </Glass>
      </Box>

      {showCompanies && (data.companies || []).length > 1 && (
        <Glass sx={{ mb: 2, p: { xs: 2, md: 2.25 } }}>
          <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>By company</Typography>
          <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.5 }}>On trip · ready · not ready</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 1.5 }}>
            {data.companies.map((c) => (
              <Box key={c.id} sx={{ p: 1.5, borderRadius: '16px', bgcolor: d.subtle }}>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
                  <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }} noWrap>{c.name}</Typography>
                  <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{c.fleet} trucks</Typography>
                </Stack>
                <MixBar parts={[
                  { key: 'onTrip', label: 'On trip', value: c.onTrip, color: d.navy },
                  { key: 'ready', label: 'Ready', value: tripType === 'TRANSIT' && c.readyTransit != null ? c.readyTransit : c.ready, color: d.tone('success') },
                  { key: 'notReady', label: 'Not ready', value: tripType === 'TRANSIT' && c.notReadyTransit != null ? c.notReadyTransit : c.notReady, color: d.tone('warning') },
                ]} empty="No trucks" />
              </Box>
            ))}
          </Box>
        </Glass>
      )}

      <TruckListDialog view={view} onClose={() => setView(null)} onOpen={openTruck} onAllocate={canAllocate ? (row) => { setView(null); setAllocating(row); } : null} />
      <AllocateTruckDialog open={!!allocating} onClose={() => setAllocating(null)} vehicle={allocating}
        trailer={allocating?.trailer} driver={allocating?.driver ? { displayName: allocating.driver.name } : null}
        onDone={() => refresh({ fresh: 1 })} />
    </Box>
  );
}
