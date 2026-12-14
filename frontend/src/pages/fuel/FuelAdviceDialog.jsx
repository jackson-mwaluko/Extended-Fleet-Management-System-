/*
 * Fuel stop advice for one route: how many litres to buy at each refuel stop
 * for the least cost, keeping the tank above the reserve and within its size,
 * next to the route's current plan. Pick a truck to use its tank, or set the
 * fuel it leaves with. "Use these litres" saves them as the route's plan
 * (needs the route fuel permission); "Explain with AI" asks the assistant.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, DialogContent, LinearProgress, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AssistantIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { askAi } from '../../components/ai/AiAssistant.jsx';
import { btnSx, errorText, fmt, litres, money } from './_fuelUi.jsx';

/** The route plan body that saves the advised litres, keeping every stop's details (pure). */
export function planWithAdvice(route, advice) {
  const byId = new Map(advice.plan.stops.map((s) => [s.key, s.litres]));
  const refuelPoints = (route.refuelPoints || []).map((p) => ({
    id: p.id, locationName: p.locationName || p.stationName || '', stationId: p.stationId || null, stationName: p.stationName || null,
    region: p.region || null, country: p.country || null, distanceFromOriginKm: p.distanceFromOriginKm, notes: p.notes || null,
    expectedLitres: byId.has(p.id) ? byId.get(p.id) : p.expectedLitres,
  }));
  const pointsLitres = refuelPoints.reduce((t, p) => t + (Number(p.expectedLitres) || 0), 0);
  // Keep the route's total unless the stops now need more than it.
  const planned = route.plannedFuelLitres == null ? null : Math.max(Number(route.plannedFuelLitres), Math.round(pointsLitres * 10) / 10);
  return { plannedFuelLitres: planned, refuelPoints };
}

export default function FuelAdviceDialog({ route, canEdit, onClose, onSaved }) {
  const { toast } = useToast();
  const [start, setStart] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!route) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const { data: res } = await api.get(`/fleet/fuel-module/routes/${route.id}/advice`, { params: start === '' ? {} : { startLitres: start }, _silent: true });
        if (live) setData(res.data);
      } catch (e) { if (live) { setData(null); setError(errorText(e, 'Could not work out the advice')); } } finally { if (live) setLoading(false); }
    }, start === '' ? 0 : 500);
    return () => { live = false; clearTimeout(t); };
  }, [route, start]);

  const use = async () => {
    setSaving(true);
    try {
      await api.put(`/fleet/fuel-module/routes/${route.id}`, planWithAdvice(route, data), { _silent: true });
      toast.success('Route fuel plan updated with the advised litres');
      onSaved?.(); onClose();
    } catch (e) { toast.error(errorText(e, 'Could not save the plan')); } finally { setSaving(false); }
  };

  const ccy = data?.route?.currency || 'TZS';
  const a = data?.assumptions;
  const changed = data?.plan?.stops?.some((s) => Math.abs((s.litres || 0) - (s.currentLitres || 0)) >= 0.1);
  return (
    // disableEnforceFocus: "Explain with AI" opens the assistant beside this dialog and must take the keyboard.
    <Dialog open={!!route} onClose={onClose} maxWidth="md" fullWidth disableEnforceFocus>
      <DialogTitle sx={{ fontWeight: 850 }}>{`Fuel stop advice · ${route?.name || ''}`}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">Litres to buy at each refuel stop for the least cost: buy only enough to reach a cheaper stop, fill where the next stops are dearer, and never drop below the reserve or above the tank.</Typography>
          {loading && <LinearProgress />}
          {error && <Alert severity="warning">{error}</Alert>}
          {data && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {[`${fmt(data.route.distanceKm)} km at ${fmt(data.route.kmPerL, 2)} km/L (${litres(a.tripLitres)})`, a.tankLitres ? `tank ${litres(a.tankLitres)} (${a.tankSource})` : 'tank size unknown', `reserve ${a.reservePct}% (${litres(a.reserveLitres)})`].join(' · ')}
                </Typography>
                <TextField size="small" label="Leaves with (L)" value={start === '' ? a.startLitres : start} onChange={(e) => setStart(e.target.value.replace(/[^\d.]/g, ''))} sx={{ width: 150 }} helperText={start === '' ? a.startSource : 'entered'} />
              </Stack>
              <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
                <Table size="small" sx={{ '& td, & th': { whiteSpace: 'nowrap', px: 1 } }}>
                  <TableHead><TableRow>{['Stop', 'Km', `Price (${ccy}/L)`, 'Plan now', 'Advised', 'Arrive with', 'Leave with', 'Cost'].map((h, i) => <TableCell key={h} align={i ? 'right' : 'left'}>{h}</TableCell>)}</TableRow></TableHead>
                  <TableBody>
                    {data.plan.stops.map((s) => (
                      <TableRow key={s.key}>
                        <TableCell><Typography variant="body2" fontWeight={700}>{s.name}</Typography></TableCell>
                        <TableCell align="right">{fmt(s.km)}</TableCell>
                        <TableCell align="right">{fmt(s.price)}</TableCell>
                        <TableCell align="right">{litres(s.currentLitres)}</TableCell>
                        <TableCell align="right"><Typography variant="body2" fontWeight={800}>{litres(s.litres)}</Typography></TableCell>
                        <TableCell align="right">{litres(s.arriveLitres)}</TableCell>
                        <TableCell align="right">{litres(s.departLitres)}</TableCell>
                        <TableCell align="right">{money(Math.round(s.cost), ccy)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell colSpan={3}><Typography variant="body2" fontWeight={800}>Total bought on the way</Typography></TableCell>
                      <TableCell align="right">{litres(data.current.litres)}</TableCell>
                      <TableCell align="right"><Typography variant="body2" fontWeight={800}>{litres(data.advised.litres)}</Typography></TableCell>
                      <TableCell colSpan={2} align="right"><Typography variant="caption" color="text.secondary">{`arrives with ${litres(data.plan.arriveEndLitres)}`}</Typography></TableCell>
                      <TableCell align="right"><Typography variant="body2" fontWeight={800}>{money(Math.round(data.advised.cost), ccy)}</Typography></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
              {data.savingPerLitre != null && (
                <Alert severity={data.savingPerLitre > 0 ? 'success' : 'info'}>
                  {data.savingPerLitre > 0
                    ? `About ${money(data.savingPerLitre, ccy)} less per litre than the current plan (${money(data.advised.pricePerLitre, ccy)} against ${money(data.current.pricePerLitre, ccy)} a litre).`
                    : 'The current plan already buys at the best prices on this route.'}
                </Alert>
              )}
              {[...data.plan.warnings, ...data.caveats].map((w) => <Alert key={w} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
              <Typography variant="caption" color="text.secondary">Only the route&apos;s own refuel stops are considered: FleetOps does not know detours, opening hours or credit at stations.</Typography>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {data && <Button startIcon={<AssistantIcon />} onClick={() => askAi(`Explain the fuel stop advice for route ${route.name}: where should trucks buy fuel and why, how much it saves against the current plan, and what data is missing or uncertain.`)} sx={btnSx}>Explain with AI</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} sx={btnSx}>Close</Button>
        {canEdit && <Button variant="contained" onClick={use} disabled={!data || saving || !changed || data.plan.warnings.length > 0} sx={btnSx}>{saving ? 'Saving…' : 'Use these litres'}</Button>}
      </DialogActions>
    </Dialog>
  );
}
