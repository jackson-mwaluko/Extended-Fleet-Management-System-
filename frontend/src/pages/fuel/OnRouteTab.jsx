/*
 * Trucks on the road: their refuel stops, the price at each station, whether
 * the station gives credit or wants cash, and which stops are done.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Card, Collapse, IconButton, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import DoneIcon from '@mui/icons-material/CheckCircleRounded';
import NextIcon from '@mui/icons-material/RadioButtonCheckedRounded';
import TodoIcon from '@mui/icons-material/RadioButtonUncheckedRounded';
import { useApiData } from '../../api/useApiData.js';
import { CountPills, cardSx } from '../finance/modernUi.jsx';
import {
  TERM_LABEL, TERM_TONE, Tag, cap, fmt, fmtDate, litres, money,
} from './_fuelUi.jsx';
import { TripCardsShimmer } from '../../components/common/Shimmer.jsx';

function Stop({ s, next }) {
  const Icon = s.done ? DoneIcon : next ? NextIcon : TodoIcon;
  const term = s.station?.defaultTerm;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ py: 1, borderBottom: '1px dashed', borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}>
      <Icon sx={{ color: s.done ? 'success.main' : next ? 'primary.main' : 'text.disabled' }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={800}>{s.sequence}. {s.station?.name || s.locationName}</Typography>
        <Typography variant="caption" color="text.secondary">{[s.locationName, s.region, s.country].filter(Boolean).join(', ')}</Typography>
      </Box>
      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
        {term && <Tag tone={TERM_TONE[term]}>{TERM_LABEL[term]}</Tag>}
        {s.station?.creditAlert && <Tag tone={s.station.creditAlert === 'OVER' ? 'error' : 'warning'}>credit {s.station.creditAlert === 'OVER' ? 'over limit' : 'nearly used'}</Tag>}
        {term === 'CREDIT' && s.station?.creditAvailable != null && <Typography variant="caption" color="text.secondary">{money(s.station.creditAvailable)} left</Typography>}
      </Stack>
      <Box sx={{ minWidth: 140, textAlign: { sm: 'right' } }}>
        <Typography variant="body2" fontWeight={700}>{s.pricePerLitre ? `${fmt(s.pricePerLitre)} ${s.currency}/L` : 'no price'}</Typography>
        <Typography variant="caption" color="text.secondary">{s.expectedLitres ? `${litres(s.expectedLitres)} · ≈ ${money(s.expectedCost, s.currency)}` : ''}</Typography>
      </Box>
      <Box sx={{ minWidth: 130, textAlign: { sm: 'right' } }}>
        {s.done ? <Typography variant="caption" color="success.main" fontWeight={800}>{litres(s.fill.litres)} on {fmtDate(s.fill.at)}</Typography> : <Typography variant="caption" color="text.secondary">{next ? 'next stop' : 'later'}</Typography>}
      </Box>
    </Stack>
  );
}

function TripCard({ r }) {
  const [open, setOpen] = useState(false);
  const next = r.nextStop;
  return (
    <Card sx={{ ...cardSx, p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <Box sx={{ minWidth: 170 }}>
          <Typography fontWeight={850}>{r.horseReg || '—'} <Typography component="span" variant="caption" color="text.secondary">{r.number}</Typography></Typography>
          <Typography variant="caption" color="text.secondary">{r.driverName || 'No driver'} · {cap(r.status)}</Typography>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700} noWrap>{r.routeName || '—'}</Typography>
          <Typography variant="caption" color="text.secondary">{r.lastLocation ? `Last at ${r.lastLocation}` : 'No location update'}{r.remainingKm != null ? ` · ${fmt(r.remainingKm)} km to go` : ''}{r.tankLitres != null ? ` · ${litres(r.tankLitres)} in tank` : ''}</Typography>
        </Box>
        <Box sx={{ minWidth: 220, p: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.primary.main, next ? 0.06 : 0.02) }}>
          {next ? (
            <>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>Next refuel</Typography>
              <Typography variant="body2" fontWeight={800}>{next.station?.name || next.locationName}</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center">
                {next.station?.defaultTerm && <Tag tone={TERM_TONE[next.station.defaultTerm]}>{TERM_LABEL[next.station.defaultTerm]}</Tag>}
                <Typography variant="caption">{next.pricePerLitre ? `${fmt(next.pricePerLitre)} ${next.currency}/L` : 'no price'}</Typography>
              </Stack>
            </>
          ) : <Typography variant="caption" color="text.secondary">{r.planSource === 'NONE' ? 'No refuel stops planned' : 'All planned stops done'}</Typography>}
        </Box>
        <Stack sx={{ minWidth: 120, textAlign: { md: 'right' } }}>
          <Typography variant="body2" fontWeight={700}>{litres(r.issuedLitres)} issued</Typography>
          <Typography variant="caption" color="text.secondary">{r.stopsDone}/{r.stops.length} stops{r.offPlan.length ? ` · ${r.offPlan.length} off-plan` : ''}</Typography>
        </Stack>
        <IconButton onClick={() => setOpen((x) => !x)} sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: '0.2s' }}><ExpandIcon /></IconButton>
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
          {r.stops.length === 0 && <Typography variant="body2" color="text.secondary">No refuel stops on this trip or its route. Add them on the route or the trip plan.</Typography>}
          {r.stops.map((s) => <Stop key={s.id} s={s} next={next?.id === s.id} />)}
          {r.offPlan.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" color="warning.main" fontWeight={800}>Fills not at a planned stop</Typography>
              {r.offPlan.map((f) => <Typography key={f.id} variant="body2">{f.stationName || 'Unknown station'} · {litres(f.litres)} · {money(f.amount, f.currency)} · {fmtDate(f.at)}</Typography>)}
            </Box>
          )}
        </Box>
      </Collapse>
    </Card>
  );
}

export default function OnRouteTab() {
  const { data, loading, error } = useApiData('/fleet/fuel-module/on-route');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const c = data?.counts || {};
  const rows = useMemo(() => (data?.rows || []).filter((r) => {
    if (filter === 'next' && !r.nextStop) return false;
    if (filter === 'credit' && r.nextStop?.station?.defaultTerm !== 'CREDIT') return false;
    if (filter === 'offplan' && !r.offPlan.length) return false;
    if (filter === 'noplan' && r.planSource !== 'NONE') return false;
    const s = q.trim().toLowerCase();
    return !s || [r.horseReg, r.number, r.driverName, r.routeName].some((x) => String(x || '').toLowerCase().includes(s));
  }), [data, filter, q]);
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <CountPills value={filter} onChange={setFilter} items={[['all', 'On the road', 'primary', c.trips], ['next', 'Refuel ahead', 'info', c.withNextStop], ['credit', 'Next stop on credit', 'secondary', c.creditStops], ['offplan', 'Off-plan fills', 'warning', c.offPlanFills], ['noplan', 'No plan', 'error', c.noPlan]]} />
        <Box sx={{ flex: 1 }} />
        <TextField size="small" placeholder="Truck, trip, driver, route" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && !rows.length && <TripCardsShimmer />}
      {!loading && rows.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No trucks to show.</Typography>}
      {rows.map((r) => <TripCard key={r.tripId} r={r} />)}
    </Stack>
  );
}
