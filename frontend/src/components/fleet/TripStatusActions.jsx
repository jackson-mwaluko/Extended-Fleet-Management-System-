/*
 * Move a trip to its next status, wherever the trip is opened from (the
 * Trips page, a dashboard's journey timeline…). One set of rules, one call:
 * POST /fleet/trips/:id/transition.
 *
 * Loaded asks for the tonnes on the truck: the trip's expected cost, revenue
 * and profit are worked out from them, and Finance, the fuel officers and the
 * driver are told. Departing waits for Finance to release the driver's
 * mileage; a Super Admin may let the truck go in an emergency, with a reason.
 */
import { useState } from 'react';
import { Alert, Box, Button, Stack, TextField, Typography, alpha } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';

/** The statuses a trip can move to next from where it is now. */
export function nextStatuses(status) {
  const M = {
    ACCEPTED: ['PRE_TRIP_INSPECTION'], PRE_TRIP_INSPECTION: ['READY_FOR_LOADING', 'SUSPENDED'],
    READY_FOR_LOADING: ['LOADING'], LOADING: ['LOADED'], LOADED: ['DEPARTED'], DEPARTED: ['IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED'],
    IN_TRANSIT: ['DELAYED', 'AT_BORDER', 'ARRIVED'], DELAYED: ['IN_TRANSIT', 'ARRIVED'], AT_BORDER: ['IN_TRANSIT', 'ARRIVED'],
    ARRIVED: ['OFFLOADING'], OFFLOADING: ['COMPLETED'],
  };
  return M[status] || [];
}

const pretty = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Tonnes as typed: a number in tonnes, or an error to show. */
export function readTonnes(text) {
  const t = Number(String(text ?? '').replace(/,/g, ''));
  if (!String(text ?? '').trim() || !Number.isFinite(t) || t <= 0) return { error: 'Enter the tonnes loaded on the truck' };
  if (t > 200) return { error: 'Enter the load in tonnes, not kilograms' };
  return { tonnes: t };
}

/** Whether a failed move was the mileage gate (and whether this user may override it). */
export const mileageBlock = (err) => {
  const d = err?.response?.data?.details;
  return d?.code === 'MILEAGE_NOT_RELEASED' ? { message: err.response.data.message, canOverride: !!d.canOverride, amount: d.amount } : null;
};

/** The next-status buttons for one trip. */
export default function TripStatusActions({ trip, onDone }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [asking, setAsking] = useState(null); // the status waiting for input
  const [tonnes, setTonnes] = useState(trip?.loadedTonnes ? String(trip.loadedTonnes) : '');
  const [blocked, setBlocked] = useState(null);
  const [override, setOverride] = useState('');
  const [busy, setBusy] = useState(false);
  const options = nextStatuses(trip?.status);
  if (!trip?.id || !can('fleet.trip.update')) return null;

  const move = async (toStatus, extra = {}) => {
    const body = { toStatus, ...extra };
    if (toStatus === 'LOADED') {
      const t = readTonnes(tonnes);
      if (t.error) return toast.error(t.error);
      body.loadedTonnes = t.tonnes;
    }
    setBusy(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/transition`, body, { _silent: true });
      toast.success(toStatus === 'LOADED'
        ? `${trip.number || 'Trip'} loaded. Finance and the fuel officers have the expected costs; the driver's mileage is with Finance.`
        : `${trip.number || 'Trip'} moved to ${pretty(toStatus)}`);
      setAsking(null); setBlocked(null); setOverride('');
      onDone?.(toStatus);
    } catch (e) {
      const gate = mileageBlock(e);
      if (gate) { setBlocked(gate); setAsking('DEPARTED'); }
      else toast.error(e.response?.data?.message || `Could not move the trip to ${pretty(toStatus)}`);
    } finally {
      setBusy(false);
    }
  };

  const pillSx = { borderRadius: 99, textTransform: 'none', fontWeight: 800 };
  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2), bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
      <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 1 }}>
        Status now: <Box component="span" sx={{ color: 'text.primary' }}>{pretty(trip.status)}</Box>
        {options.length ? ' · move it to' : ''}
      </Typography>
      {!options.length ? (
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>This trip has no next step from here. Open the trip for anything else.</Typography>
      ) : asking === 'LOADED' ? (
        <Stack spacing={1}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField size="small" autoFocus label="Loaded tonnes" value={tonnes} onChange={(e) => setTonnes(e.target.value)} inputProps={{ inputMode: 'decimal' }}
              onKeyDown={(e) => { if (e.key === 'Enter') move('LOADED'); }} sx={{ width: { sm: 160 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} />
            <Button variant="contained" disableElevation disabled={busy} onClick={() => move('LOADED')} sx={pillSx}>Mark loaded</Button>
            <Button disabled={busy} onClick={() => setAsking(null)} sx={{ ...pillSx, fontWeight: 700 }}>Back</Button>
          </Stack>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>The trip&apos;s expected costs, revenue and profit are worked out from the tonnes, and Finance releases the driver&apos;s mileage before the truck leaves.</Typography>
        </Stack>
      ) : asking === 'DEPARTED' && blocked ? (
        <Stack spacing={1}>
          <Alert severity="warning" sx={{ borderRadius: '12px' }}>{blocked.message}</Alert>
          {blocked.canOverride ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <TextField size="small" label="Emergency: reason to let it leave" value={override} onChange={(e) => setOverride(e.target.value)} sx={{ flex: 1, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} />
              <Button variant="contained" color="warning" disableElevation disabled={busy || !override.trim()} onClick={() => move('DEPARTED', { mileageOverride: override.trim() })} sx={pillSx}>Let it leave</Button>
            </Stack>
          ) : null}
          <Box><Button disabled={busy} onClick={() => { setAsking(null); setBlocked(null); }} sx={{ ...pillSx, fontWeight: 700 }}>Back</Button></Box>
        </Stack>
      ) : (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {options.map((s, i) => (
            <Button key={s} size="small" disabled={busy} variant={i === 0 ? 'contained' : 'outlined'} disableElevation endIcon={i === 0 ? <ArrowForwardIcon /> : null}
              color={s === 'DELAYED' || s === 'SUSPENDED' ? 'warning' : 'primary'}
              onClick={() => (s === 'LOADED' ? setAsking('LOADED') : move(s))}
              sx={pillSx}>
              {pretty(s)}
            </Button>
          ))}
        </Stack>
      )}
    </Box>
  );
}
