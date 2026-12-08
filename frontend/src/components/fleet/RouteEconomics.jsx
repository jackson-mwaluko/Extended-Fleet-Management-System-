/*
 * Route form helpers: the charges on the way (road tolls, toll gates,
 * weighbridges, border fees…), the route's live economics (fuel, cost per
 * km, predicted income and expenses) and the most profitable known path
 * between the two places.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, Grid, IconButton, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import StarIcon from '@mui/icons-material/StarRounded';
import { api } from '../../api/client.js';

export const CHARGE_KINDS = [
  ['TOLL', 'Road toll'], ['TOLL_GATE', 'Toll gate'], ['WEIGHBRIDGE', 'Weighbridge'], ['BORDER_FEE', 'Border fee'],
  ['FACILITATION', 'Clearing & facilitation'], ['ROAD_PERMIT', 'Permit'], ['POLICE_CHARGE', 'Police / authorised charge'],
  ['PARKING', 'Parking'], ['OTHER', 'Other charge'],
];
const BASES = [['PER_TRIP', 'per trip'], ['PER_KM', 'per km'], ['PER_TONNE', 'per tonne'], ['PER_DAY', 'per day'], ['PER_CROSSING', 'per border crossing']];
export const blankCharge = () => ({ code: 'TOLL_GATE', label: '', location: '', basis: 'PER_TRIP', amount: '', currency: 'TZS' });

const n = (v, d = 0) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
const short = (v) => { const x = Number(v || 0); const a = Math.abs(x); return a >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(x / 1e3).toFixed(0)}K` : n(x); };

/** Re-run `fn` a moment after `deps` stop changing. */
function useDebounced(fn, deps, delay = 600) {
  const t = useRef(null);
  useEffect(() => {
    clearTimeout(t.current);
    t.current = setTimeout(fn, delay);
    return () => clearTimeout(t.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Payload the economics / recommendation endpoints need, from the route form. */
export const economicsInput = (form) => ({
  companyId: form.companyId, origin: form.origin, destination: form.destination,
  distanceKm: form.distanceKm ? Number(form.distanceKm) : null, expectedHours: form.expectedHours ? Number(form.expectedHours) : null,
  complianceOperation: form.complianceOperation, borders: form.borders || [],
  mileageRate: form.mileageRate ? Number(form.mileageRate) : null, allowanceRate: form.allowanceRate ? Number(form.allowanceRate) : null,
  currency: form.currency || 'TZS', routeId: form.id || null,
  charges: (form.charges || []).filter((c) => Number(c.amount) > 0).map((c) => ({ ...c, amount: Number(c.amount) })),
  plannedFuelLitres: form.plannedFuelLitres ? Number(form.plannedFuelLitres) : null,
  refuelPoints: (form.refuelPoints || []).filter((p) => Number(p.expectedLitres) > 0).map((p) => ({ stationName: p.stationName, locationName: p.locationName, expectedLitres: Number(p.expectedLitres), pricePerLitre: p.pricePerLitre ? Number(p.pricePerLitre) : null, currency: p.currency || 'TZS' })),
});

/* ── Charges on the way ───────────────────────────────────────────────────── */

export function ChargesEditor({ charges, onChange }) {
  const set = (i, k, v) => onChange(charges.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <Box sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.info.main, 0.35), bgcolor: (t) => alpha(t.palette.info.main, 0.03) }}>
      <Typography variant="subtitle2" fontWeight={800}>Road tolls, toll gates, weighbridges & other charges</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        Every charge a truck pays on this route, with its amount. They cost every trip on the route automatically.
      </Typography>
      <Stack spacing={1}>
        {charges.map((c, i) => (
          <Grid container spacing={1} key={c.id || i} alignItems="center">
            <Grid item xs={6} sm={2.5}><TextField select fullWidth size="small" label="Type" value={c.code} onChange={(e) => set(i, 'code', e.target.value)}>{CHARGE_KINDS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" label="Name / place" placeholder="e.g. Kibaha toll gate" value={c.location || c.label || ''} onChange={(e) => onChange(charges.map((x, j) => (j === i ? { ...x, location: e.target.value, label: e.target.value } : x)))} /></Grid>
            <Grid item xs={5} sm={2}><TextField fullWidth size="small" type="number" label="Amount" value={c.amount} onChange={(e) => set(i, 'amount', e.target.value)} /></Grid>
            <Grid item xs={3} sm={1.5}><TextField select fullWidth size="small" label="Ccy" value={c.currency || 'TZS'} onChange={(e) => set(i, 'currency', e.target.value)}>{['TZS', 'USD', 'ZMW', 'KES', 'CDF'].map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}</TextField></Grid>
            <Grid item xs={4} sm={2.3}><TextField select fullWidth size="small" label="Charged" value={c.basis} onChange={(e) => set(i, 'basis', e.target.value)}>{BASES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={0.7}><IconButton aria-label={`Remove charge ${i + 1}`} onClick={() => onChange(charges.filter((_, j) => j !== i))}><DeleteIcon /></IconButton></Grid>
          </Grid>
        ))}
      </Stack>
      <Button startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => onChange([...charges, blankCharge()])}>Add charge</Button>
    </Box>
  );
}

/* ── Live economics ───────────────────────────────────────────────────────── */

function Line({ label, value, hint, bold, tone }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
      <Typography variant="body2" fontWeight={bold ? 800 : 400}>{label}{hint && <Typography component="span" variant="caption" color="text.secondary"> · {hint}</Typography>}</Typography>
      <Typography variant="body2" fontWeight={bold ? 800 : 600} color={tone} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{value}</Typography>
    </Stack>
  );
}

export function EconomicsPanel({ form, onData }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const input = economicsInput(form);
  const key = JSON.stringify(input);
  useDebounced(async () => {
    if (!input.distanceKm && !input.origin) { setData(null); return; }
    setLoading(true);
    try { const { data: res } = await api.post('/fleet/routes/economics', input, { _silent: true }); setData(res.data); onData?.(res.data); } catch { setData(null); } finally { setLoading(false); }
  }, [key]);
  if (!data && !loading) return null;
  const c = data?.currency || '';
  return (
    <Box sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.35), bgcolor: (t) => alpha(t.palette.success.main, 0.03) }}>
      <Typography variant="subtitle2" fontWeight={800}>Route economics per trip {c && `(${c})`}</Typography>
      {loading && <LinearProgress sx={{ my: 1 }} />}
      {data && (
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} md={6}>
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>EXPENSES</Typography>
              {data.fuel?.litres && data.fuel.cost != null ? (
                <Line label={`Fuel ${n(data.fuel.litres)} L`} hint={`${data.fuel.litresSource}; ${n(data.fuel.pricePerLitre)}/L from ${data.fuel.priceSource}`} value={short(data.costs.fuel)} />
              ) : <Line label="Fuel" value="—" hint={data.fuel?.suggestedLitres ? `about ${n(data.fuel.suggestedLitres)} L needed; no fuel price` : undefined} />}
              {data.driver.map((d) => <Line key={d.label} label={d.label} value={short(d.value)} />)}
              {data.charges.map((ch) => <Line key={`${ch.code}-${ch.label}`} label={ch.label} hint={ch.basis !== 'PER_TRIP' ? `${n(ch.quantity, 1)} × ${n(ch.rate)}` : undefined} value={short(ch.value)} />)}
              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 0.5 }}><Line label="Total expenses" value={short(data.costs.total)} bold /></Box>
              <Line label="Cost per km" value={n(data.costPerKm)} hint={data.fuelCostPerKm ? `fuel ${n(data.fuelCostPerKm)}/km` : undefined} />
            </Stack>
          </Grid>
          <Grid item xs={12} md={6}>
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>PREDICTED INCOME</Typography>
              {data.incomeHidden ? <Typography variant="body2" color="text.secondary">Shown to finance and operations managers.</Typography> : (
                <>
                  <Line label="Expected income" value={data.income?.expected != null ? short(data.income.expected) : '—'} hint={data.income?.source || undefined} bold />
                  {data.income?.low != null && <Line label="Range across client rates" value={`${short(data.income.low)} – ${short(data.income.high)}`} />}
                  <Line label="Revenue per km" value={n(data.revenuePerKm)} />
                  <Line label="Operating contribution" value={data.contribution != null ? short(data.contribution) : '—'} hint={data.marginPct != null ? `${data.marginPct}% margin` : undefined} bold tone={data.contribution < 0 ? 'error.main' : 'success.main'} />
                  <Line label="Break-even income" value={short(data.breakEvenIncome)} />
                  {data.history && <Line label="Past trips between these places" value={n(data.history.trips)} hint={data.history.costPerTrip ? `actual cost ${short(data.history.costPerTrip)}/trip` : undefined} />}
                </>
              )}
            </Stack>
          </Grid>
          {data.warnings?.length > 0 && (
            <Grid item xs={12}><Stack spacing={0.5}>{data.warnings.map((w) => <Alert key={w} severity="info" sx={{ py: 0 }}>{w}</Alert>)}</Stack></Grid>
          )}
        </Grid>
      )}
    </Box>
  );
}

/* ── Most profitable path ─────────────────────────────────────────────────── */

export function PathRecommendation({ form, onOpenRoute }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const ready = form.origin && form.destination;
  const draft = economicsInput(form);
  const key = JSON.stringify([form.origin, form.destination, draft.distanceKm, draft.charges, draft.borders, draft.expectedHours, draft.mileageRate, draft.allowanceRate]);
  useDebounced(async () => {
    if (!ready) { setData(null); return; }
    setLoading(true);
    try { const { data: res } = await api.post('/fleet/routes/recommend', { origin: form.origin, destination: form.destination, companyId: form.companyId, draft: form.id ? null : draft }, { _silent: true }); setData(res.data); } catch { setData(null); } finally { setLoading(false); }
  }, [key], 800);
  if (!ready) return null;
  const paths = (data?.paths || []).filter((p) => p.routeId !== form.id);
  return (
    <Box sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, 0.03) }}>
      <Typography variant="subtitle2" fontWeight={800}>Most profitable path from {form.origin} to {form.destination}</Typography>
      {loading && <LinearProgress sx={{ my: 1 }} />}
      {data && !paths.length && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>No other saved route between these places yet. Enter the distance and charges to see this route’s economics; add each alternative path (via a different border or road) as its own route to compare them.</Typography>
      )}
      {data?.recommended && paths.length > 0 && (
        <Alert icon={<StarIcon />} severity="success" sx={{ my: 1 }}>
          <Typography variant="body2" fontWeight={800}>Recommended: {data.recommended.name}</Typography>
          {data.recommended.reasons.map((r) => <Typography key={r} variant="caption" display="block">{r}</Typography>)}
        </Alert>
      )}
      <Stack spacing={0.75}>
        {paths.map((p) => {
          const best = data.recommended && (p.routeId ? p.routeId === data.recommended.routeId : p.draft && data.recommended.draft);
          const e = p.economics;
          return (
            <Stack key={p.routeId || 'draft'} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ p: 1, borderRadius: 2, border: '1px solid', borderColor: best ? 'success.main' : 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  {best && <StarIcon fontSize="small" color="success" />}
                  <Typography variant="body2" fontWeight={800} noWrap>{p.name}</Typography>
                  <Chip size="small" variant="outlined" label={p.score.basis === 'ACTUAL' ? `${e.history.trips} trips` : 'modelled'} />
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {[e.distanceKm && `${n(e.distanceKm)} km`, p.score.days && `${p.score.days} days`, p.borders.length ? `${p.borders.length} border${p.borders.length > 1 ? 's' : ''}` : 'no border', e.costPerKm && `${n(e.costPerKm)}/km`, `cost ${short(e.costs.total)}`].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
              {!data.incomeHidden && <Typography variant="body2" fontWeight={800} color={p.score.contribution < 0 ? 'error.main' : 'success.main'} sx={{ whiteSpace: 'nowrap' }}>{p.score.contribution != null ? `${short(p.score.contribution)} / trip` : '—'}</Typography>}
              {p.routeId && onOpenRoute && <Button size="small" onClick={() => onOpenRoute(p.routeId)}>Open</Button>}
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}
