/*
 * Move a trip to its next status, wherever the trip is opened from (the
 * Trips page, a dashboard's journey timeline…). One set of rules, one call:
 * POST /fleet/trips/:id/transition.
 */
import { useState } from 'react';
import { Box, Button, Stack, TextField, Typography, alpha } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { useMileagePrompt } from './MileagePaidDialog.jsx';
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

/**
 * The next-status buttons for one trip. Departing asks for the loaded tonnes
 * first, as the journey cannot start without them.
 */
export default function TripStatusActions({ trip, onDone }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [asking, setAsking] = useState(null); // the status waiting for input
  const [tonnes, setTonnes] = useState(trip?.loadedTonnes ? String(trip.loadedTonnes) : '');
  const [busy, setBusy] = useState(false);
  // Starting the journey: ask whether the driver has been paid mileage.
  const mileage = useMileagePrompt();
  const options = nextStatuses(trip?.status);
  if (!trip?.id || !can('fleet.trip.update')) return null;

  const move = async (toStatus) => {
    let loadedTonnes;
    if (toStatus === 'DEPARTED') {
      loadedTonnes = Number(String(tonnes).replace(/,/g, ''));
      if (!Number.isFinite(loadedTonnes) || loadedTonnes <= 0) return toast.error('Enter the actual loaded tonnes before starting the journey');
      if (loadedTonnes > 200) return toast.error('Enter the load in tonnes, not kilograms');
    }
    setBusy(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/transition`, { toStatus, loadedTonnes }, { _silent: true });
      toast.success(`${trip.number || 'Trip'} moved to ${pretty(toStatus)}`);
      setAsking(null);
      if (toStatus === 'DEPARTED') mileage.ask(trip.id);
      onDone?.(toStatus);
    } catch (e) {
      toast.error(e.response?.data?.message || `Could not move the trip to ${pretty(toStatus)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2), bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
      <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 1 }}>
        Status now: <Box component="span" sx={{ color: 'text.primary' }}>{pretty(trip.status)}</Box>
        {options.length ? ' · move it to' : ''}
      </Typography>
      {!options.length ? (
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>This trip has no next step from here. Open the trip for anything else.</Typography>
      ) : asking === 'DEPARTED' ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          <TextField size="small" autoFocus label="Loaded tonnes" value={tonnes} onChange={(e) => setTonnes(e.target.value)} inputProps={{ inputMode: 'decimal' }}
            onKeyDown={(e) => { if (e.key === 'Enter') move('DEPARTED'); }} sx={{ width: { sm: 160 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} />
          <Button variant="contained" disableElevation disabled={busy} onClick={() => move('DEPARTED')} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>Depart</Button>
          <Button disabled={busy} onClick={() => setAsking(null)} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 700 }}>Back</Button>
        </Stack>
      ) : (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {options.map((s, i) => (
            <Button key={s} size="small" disabled={busy} variant={i === 0 ? 'contained' : 'outlined'} disableElevation endIcon={i === 0 ? <ArrowForwardIcon /> : null}
              color={s === 'DELAYED' || s === 'SUSPENDED' ? 'warning' : 'primary'}
              onClick={() => (s === 'DEPARTED' ? setAsking('DEPARTED') : move(s))}
              sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>
              {pretty(s)}
            </Button>
          ))}
        </Stack>
      )}
      {mileage.prompt}
    </Box>
  );
}
