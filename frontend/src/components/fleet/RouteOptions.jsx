/*
 * Route options for a shipment: every saved route between the loading point
 * and the destination, costed on its own fuel plan (litres at each refuel
 * stop's price), charges and driver pay, priced on this client's rate. Marks
 * the recommended (best contribution), lowest-cost and earliest-arrival
 * routes, shows each one's difference from the recommended, and lets
 * dispatch pick one. "Explain with AI" asks the assistant to explain the
 * trade-off and give revenue advice. Dispatch decides.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import StarIcon from '@mui/icons-material/StarRounded';
import AssistantIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { api } from '../../api/client.js';
import { askAi } from '../ai/AiAssistant.jsx';

const n = (v, d = 0) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
const short = (v) => { const x = Number(v || 0); const a = Math.abs(x); return a >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(x / 1e3).toFixed(0)}K` : n(x); };
const signed = (v, unit = '') => (v ? `${v > 0 ? '+' : '−'}${short(Math.abs(v))}${unit}` : null);
const hours = (days) => (days == null ? null : Math.round(days * 24 * 10) / 10);

/** Each option's differences from the recommended one (pure). */
export function versusRecommended(paths, recommendedId) {
  const best = paths.find((p) => p.routeId === recommendedId);
  if (!best) return {};
  const out = {};
  for (const p of paths) {
    if (p === best) continue;
    const cost = (p.economics?.costs?.total ?? 0) - (best.economics?.costs?.total ?? 0);
    const time = p.score?.days != null && best.score?.days != null ? hours(p.score.days) - hours(best.score.days) : null;
    const contribution = p.score?.contribution != null && best.score?.contribution != null ? p.score.contribution - best.score.contribution : null;
    out[p.routeId] = { cost, hours: time == null ? null : Math.round(time * 10) / 10, contribution };
  }
  return out;
}

export default function RouteOptions({ origin, destination, companyId, clientId, clientName, selectedRouteId, onPick }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!origin || !destination) { setData(null); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const { data: res } = await api.post('/fleet/routes/recommend', { origin, destination, companyId, clientId: clientId || null }, { _silent: true });
        if (live) setData(res.data);
      } catch (e) {
        if (live) { setData(null); setError(e?.response?.data?.message || 'Could not compare routes'); }
      } finally { if (live) setLoading(false); }
    }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [origin, destination, companyId, clientId]);

  if (!origin || !destination) return null;
  const paths = (data?.paths || []).filter((p) => p.routeId);
  const diff = versusRecommended(paths, data?.recommended?.routeId);
  const explain = () => askAi(`Compare the saved routes from ${origin} to ${destination}${clientName ? ` for a shipment for ${clientName}` : ''}. Which should we use and why (cost, time, fuel, contribution)? Is the rate enough to cover the cost, and what should we review to earn more on this lane?`);

  return (
    <Box sx={{ p: 1.5, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, 0.03) }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="subtitle2" fontWeight={800} sx={{ flex: 1 }}>{`Route options: ${origin} → ${destination}`}</Typography>
        {paths.length > 0 && <Button size="small" startIcon={<AssistantIcon />} onClick={explain}>Explain with AI</Button>}
      </Stack>
      {loading && <LinearProgress sx={{ my: 1 }} />}
      {error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
      {data && !paths.length && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>No saved route between these places yet. Add each path (via a different road or border) as a route in Fleet → Routes to compare them here.</Typography>}
      {data?.recommended && paths.length > 1 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{`Recommended: ${data.recommended.name}. ${data.recommended.reasons.join('. ')}.`}</Typography>
      )}
      <Stack spacing={0.75} sx={{ mt: 1 }}>
        {paths.map((p) => {
          const e = p.economics || {};
          const tags = [
            data.recommended?.routeId === p.routeId && ['Recommended', 'success'],
            paths.length > 1 && data.cheapest?.routeId === p.routeId && ['Lowest cost', 'primary'],
            paths.length > 1 && data.fastest?.routeId === p.routeId && ['Earliest arrival', 'info'],
          ].filter(Boolean);
          const d = diff[p.routeId];
          const picked = selectedRouteId === p.routeId;
          return (
            <Box key={p.routeId} sx={{ p: 1, borderRadius: '10px', border: '1px solid', borderColor: picked ? 'primary.main' : 'divider', bgcolor: picked ? (t) => alpha(t.palette.primary.main, 0.06) : 'transparent' }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                    {data.recommended?.routeId === p.routeId && <StarIcon fontSize="small" color="success" />}
                    <Typography variant="body2" fontWeight={800}>{p.name}</Typography>
                    {tags.map(([label, color]) => <Chip key={label} size="small" color={color} variant="outlined" label={label} />)}
                    <Chip size="small" variant="outlined" label={p.score?.basis === 'ACTUAL' ? `${e.history?.trips} past trips` : 'modelled'} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {[
                      e.distanceKm && `${n(e.distanceKm)} km`,
                      p.score?.days != null && `${hours(p.score.days)} h`,
                      e.fuel?.litres && `${n(e.fuel.litres)} L fuel${p.refuelStops ? ` · ${p.refuelStops} stop${p.refuelStops === 1 ? '' : 's'}` : ''}`,
                      e.fuel?.pricePerLitre && `${n(e.fuel.pricePerLitre)}/L`,
                      e.costs && `fuel ${short(e.costs.fuel)}`,
                      e.costs && `cost ${short(e.costs.total)}`,
                    ].filter(Boolean).join(' · ')}
                  </Typography>
                  {d && (
                    <Typography variant="caption" display="block">
                      {['vs recommended:', signed(d.cost, ' cost'), d.hours ? `${d.hours > 0 ? '+' : '−'}${Math.abs(d.hours)} h` : null, !data.incomeHidden && signed(d.contribution, ' contribution')].filter(Boolean).join(' ')}
                    </Typography>
                  )}
                </Box>
                {!data.incomeHidden && (
                  <Box sx={{ textAlign: { sm: 'right' } }}>
                    <Typography variant="body2" fontWeight={800} color={p.score?.contribution < 0 ? 'error.main' : 'success.main'} sx={{ whiteSpace: 'nowrap' }}>{p.score?.contribution != null ? `${short(p.score.contribution)} / trip` : '—'}</Typography>
                    {p.score?.perDay != null && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{`${short(p.score.perDay)} per truck-day`}</Typography>}
                  </Box>
                )}
                {onPick && <Button size="small" variant={picked ? 'contained' : 'outlined'} onClick={() => onPick(p.routeId)} disabled={picked}>{picked ? 'Selected' : 'Use this route'}</Button>}
              </Stack>
              {(e.warnings || []).length > 0 && <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 0.25 }}>{e.warnings.join(' · ')}</Typography>}
            </Box>
          );
        })}
      </Stack>
      {paths.length > 0 && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{`Costs use each route's fuel plan at its refuel stops' prices, its charges and driver pay${data?.paths?.[0]?.economics?.income?.source ? `; income from ${data.paths[0].economics.income.source}` : ''}. Check the delivery window and truck time before choosing.`}</Typography>}
    </Box>
  );
}
