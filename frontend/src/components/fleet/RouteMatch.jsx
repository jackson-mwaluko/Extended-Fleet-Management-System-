/*
 * Under a trip's loading point and destination: the route it will follow (distance,
 * hours, overstay limit, stops), or an offer to create that route. The route is
 * what gives the trip its refuel and rest stops, overstay limit and leg targets.
 */
import { useEffect, useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import AddRoadIcon from '@mui/icons-material/AddRoadOutlined';
import { api } from '../../api/client.js';

export default function RouteMatch({ loadingLocationId, destinationLocationId, from, to }) {
  const [state, setState] = useState({ loading: false, route: null });
  useEffect(() => {
    if (!loadingLocationId || !destinationLocationId) { setState({ loading: false, route: null }); return undefined; }
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    api.get('/fleet/routes/between', { params: { loadingLocationId, destinationLocationId, loadingPoint: from, offloadingPoint: to }, _silent: true })
      .then(({ data }) => { if (alive) setState({ loading: false, route: data.data || null }); })
      .catch(() => { if (alive) setState({ loading: false, route: null, failed: true }); });
    return () => { alive = false; };
  }, [loadingLocationId, destinationLocationId, from, to]);

  if (!loadingLocationId || !destinationLocationId || state.loading || state.failed) return null;
  const r = state.route;
  const tone = r ? '#16a34a' : '#ca8a04';
  const facts = r ? [
    r.distanceKm != null && `${Number(r.distanceKm).toLocaleString()} km`,
    r.expectedHours != null && `${Number(r.expectedHours)} h expected`,
    r.overstayDays != null ? `overstay after ${r.overstayDays} day${r.overstayDays === 1 ? '' : 's'}` : 'no overstay limit set',
    r.refuelPointCount ? `${r.refuelPointCount} refuel point${r.refuelPointCount === 1 ? '' : 's'}` : null,
    r.restStopCount ? `${r.restStopCount} rest stop${r.restStopCount === 1 ? '' : 's'}` : null,
  ].filter(Boolean) : [];
  const create = `/fleet/routes?configure=1&origin=${encodeURIComponent(from || '')}&destination=${encodeURIComponent(to || '')}`;

  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: alpha(tone, 0.3), bgcolor: alpha(tone, 0.06) }}>
      <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.14) }}>{r ? <RouteIcon fontSize="small" /> : <AddRoadIcon fontSize="small" />}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{r ? `Route: ${r.name}` : 'No route between these places yet'}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
          {r ? facts.join(' · ') : 'Without one the trip has no distance, stops, overstay limit or leg targets. You can still save it.'}
        </Typography>
      </Box>
      {!r && <Button size="small" variant="outlined" href={create} target="_blank" rel="noopener" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750, flexShrink: 0 }}>Create route</Button>}
    </Stack>
  );
}
