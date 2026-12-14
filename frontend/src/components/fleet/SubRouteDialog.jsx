/*
 * Record a sub route: the client changed the offloading point after the truck
 * left. Shows, before saving, what it does to the trip: distance, revenue,
 * fuel and days. Saving updates the trip straight away (no approval) and tells
 * the managers and the driver. Posts /fleet/trips/:id/sub-routes.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

export const CHARGE_MODES = [
  ['EXTRA_KM', 'Extra km × rate', 'Keep the trip rate and charge the extra km'],
  ['FIXED', 'Fixed amount', 'Keep the trip rate and add one agreed amount'],
  ['RERATE', 'Re-rate whole trip', 'A new total for the whole trip'],
  ['NONE', 'No charge', 'Record it, but do not bill (say why)'],
];

const n = (v) => (v === '' || v == null ? null : Number(v));
const money = (v, cur) => (v == null ? '—' : `${cur} ${Number(v).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);
const signed = (v, unit) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${unit}`);

/** The same sums the server does, for the preview. Exported for the tests. */
export function previewSubRoute(before, f) {
  const prevKm = n(before.distanceKm);
  const newKm = n(f.kmDone) != null && n(f.kmToNewPoint) != null ? n(f.kmDone) + n(f.kmToNewPoint) : n(f.newDistanceKm);
  const extraKm = newKm == null || prevKm == null ? null : Math.round((newKm - prevKm) * 10) / 10;
  const prevRev = n(before.revenue);
  let charge = 0; let newRev = prevRev;
  if (f.chargeMode === 'EXTRA_KM') { charge = Math.max(0, extraKm || 0) * (n(f.ratePerKm) || 0); newRev = (prevRev || 0) + charge; }
  else if (f.chargeMode === 'FIXED') { charge = n(f.chargeAmount) || 0; newRev = (prevRev || 0) + charge; }
  else if (f.chargeMode === 'RERATE') { newRev = n(f.newRevenue); charge = newRev == null ? 0 : newRev - (prevRev || 0); }
  const kmPerLitre = n(before.kmPerLitre);
  const fuel = n(f.extraFuelLitres) != null ? n(f.extraFuelLitres) : extraKm != null && kmPerLitre ? Math.round(extraKm / kmPerLitre) : null;
  return { prevKm, newKm, extraKm, prevRev, newRev, charge, fuel };
}

const blank = () => ({
  toPoint: '', changedAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16), truckLocation: '',
  kmDone: '', kmToNewPoint: '', newDistanceKm: '', chargeMode: 'EXTRA_KM', ratePerKm: '', chargeAmount: '', newRevenue: '',
  extraFuelLitres: '', extraDays: '', newExpectedArrival: '', clientReference: '', requestedBy: '', reason: '',
});

/**
 * @param trip     the plan's trip ({ id, destination, currency, expectedRevenue, kmPerLitre })
 * @param distanceKm the trip's current distance
 * @param onSaved  (plan) => void, with the refreshed trip plan
 */
export default function SubRouteDialog({ open, onClose, trip, distanceKm, onSaved }) {
  const { toast } = useToast();
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [useTotal, setUseTotal] = useState(false);
  useEffect(() => { if (open) { setF(blank()); setUseTotal(false); } }, [open]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const cur = trip?.currency || 'TZS';
  const p = useMemo(() => previewSubRoute({ distanceKm, revenue: trip?.expectedRevenue, kmPerLitre: trip?.kmPerLitre }, useTotal ? { ...f, kmDone: '', kmToNewPoint: '' } : { ...f, newDistanceKm: '' }), [f, useTotal, distanceKm, trip]);

  const missing = !f.toPoint.trim() ? 'Enter the new offloading point'
    : p.newKm == null ? (useTotal ? 'Enter the new total distance' : 'Enter the km already driven and the km to the new point')
      : f.chargeMode === 'EXTRA_KM' && f.ratePerKm === '' ? 'Enter the rate per km'
        : f.chargeMode === 'FIXED' && f.chargeAmount === '' ? 'Enter the amount'
          : f.chargeMode === 'RERATE' && f.newRevenue === '' ? 'Enter the new total'
            : f.chargeMode === 'NONE' && !f.reason.trim() ? 'Say why there is no charge' : '';

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...f, ...(useTotal ? { kmDone: '', kmToNewPoint: '' } : { newDistanceKm: '' }) };
      const r = await api.post(`/fleet/trips/${trip.id}/sub-routes`, body, { _silent: true });
      toast.success(`Sub route recorded: the trip now offloads at ${f.toPoint.trim()}`);
      onSaved?.(r.data.data.plan);
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the sub route'); }
    finally { setSaving(false); }
  };

  const field = (k, label, extra = {}) => <TextField size="small" label={label} value={f[k]} onChange={set(k)} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} {...extra} />;
  const num = { type: 'number', inputProps: { min: 0 } };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900, pb: 0.5 }}>Record a sub route</DialogTitle>
      <Typography sx={{ px: 3, fontSize: 13, color: 'text.secondary' }}>The client changed where to offload after the truck left. The trip keeps its number; this change and what it costs are kept with it.</Typography>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {/* Where */}
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {field('fromPoint', 'Was going to', { value: trip?.destination || '—', disabled: true })}
            {field('toPoint', 'New offloading point *', { autoFocus: true })}
            {field('changedAt', 'When the client changed it', { type: 'datetime-local', InputLabelProps: { shrink: true } })}
            {field('truckLocation', 'Where the truck was then')}
            {field('clientReference', 'Client reference (email, letter…)')}
            {field('requestedBy', 'Asked by (client contact)')}
          </Box>

          {/* Distance */}
          <Box>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 850 }}>Distance</Typography>
              <Button size="small" onClick={() => setUseTotal((v) => !v)} sx={{ textTransform: 'none', fontWeight: 750 }}>{useTotal ? 'Enter km driven + km to go instead' : 'Enter the new total instead'}</Button>
            </Stack>
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0,1fr))' } }}>
              {useTotal ? field('newDistanceKm', 'New total distance (km)', num) : <>
                {field('kmDone', 'Km already driven', num)}
                {field('kmToNewPoint', 'Km from there to the new point', num)}
              </>}
              <Box sx={{ alignSelf: 'center', px: 1 }}>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Trip distance</Typography>
                <Typography sx={{ fontSize: 15, fontWeight: 850 }}>{p.prevKm ?? '—'} → {p.newKm ?? '—'} km <Box component="span" sx={{ color: (p.extraKm || 0) > 0 ? 'warning.main' : 'success.main' }}>({signed(p.extraKm, 'km')})</Box></Typography>
              </Box>
            </Box>
          </Box>

          {/* Charge */}
          <Box>
            <Typography sx={{ fontSize: 14, fontWeight: 850, mb: 1 }}>Charge to the client</Typography>
            <Box role="radiogroup" aria-label="Charge" sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))' }, mb: 1.25 }}>
              {CHARGE_MODES.map(([k, label, hint]) => {
                const on = f.chargeMode === k;
                return (
                  <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => setF((x) => ({ ...x, chargeMode: k }))}
                    sx={{ flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', p: 1.1, borderRadius: '12px', border: '1.5px solid', borderColor: on ? 'primary.main' : 'divider', bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.06) : 'transparent') }}>
                    <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{label}</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{hint}</Typography>
                  </ButtonBase>
                );
              })}
            </Box>
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              {f.chargeMode === 'EXTRA_KM' && field('ratePerKm', `Rate per extra km (${cur})`, num)}
              {f.chargeMode === 'FIXED' && field('chargeAmount', `Sub route charge (${cur})`, num)}
              {f.chargeMode === 'RERATE' && field('newRevenue', `New total for the whole trip (${cur})`, num)}
              {field('reason', f.chargeMode === 'NONE' ? 'Why no charge *' : 'Notes', f.chargeMode === 'NONE' ? {} : {})}
            </Box>
          </Box>

          {/* Fuel and time */}
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0,1fr))' } }}>
            {field('extraFuelLitres', 'Extra fuel (L)', { type: 'number', placeholder: p.fuel == null ? '' : String(p.fuel), helperText: p.fuel != null && f.extraFuelLitres === '' ? `Worked out: ${signed(p.fuel, 'L')} (minus = less)` : 'Minus for a shorter trip', InputLabelProps: { shrink: true } })}
            {field('extraDays', 'Extra days allowed', { ...num, helperText: 'Added to the overstay allowance' })}
            {field('newExpectedArrival', 'New ETA', { type: 'datetime-local', InputLabelProps: { shrink: true } })}
          </Box>

          {/* What changes */}
          <Box sx={{ p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2) }}>
            <Typography sx={{ fontSize: 13, fontWeight: 850, mb: 1 }}>What this changes on the trip</Typography>
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))' } }}>
              {[
                ['Offloading point', f.toPoint.trim() || '—'],
                ['Distance', `${p.newKm ?? '—'} km (${signed(p.extraKm, 'km')})`],
                ['Revenue', f.chargeMode === 'NONE' ? `${money(p.prevRev, cur)} (no change)` : `${money(p.newRev, cur)} (${p.charge >= 0 ? '+' : ''}${money(p.charge, cur)})`],
                ['Fuel', p.fuel == null ? 'No change' : signed(p.fuel, 'L')],
              ].map(([k, v]) => (
                <Box key={k}><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography><Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{v}</Typography></Box>
              ))}
            </Box>
          </Box>
          <Alert severity="info" sx={{ borderRadius: '12px' }}>Saving changes the trip now. Transport and Operations Managers and the driver are told.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {missing && <Typography sx={{ flex: 1, fontSize: 12.5, color: 'text.secondary' }}>{missing}</Typography>}
        <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none', fontWeight: 750 }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving || !!missing} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{saving ? 'Saving…' : 'Record sub route'}</Button>
      </DialogActions>
    </Dialog>
  );
}
