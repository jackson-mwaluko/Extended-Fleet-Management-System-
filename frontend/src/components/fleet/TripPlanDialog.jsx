/*
 * The Trip Plan for one trip: what it is allowed and expected to meet on the
 * way, beside how it is actually going.
 *
 *   Expected budget     cost, revenue and profit worked out before it leaves
 *   Route & allowance   distance, overstay and warning days, notes
 *   Days per stage      loading → waiting to depart → to border → border → to offloading → offloading → return
 *   Refuel stops        where it fuels and how many litres
 *   Stops & nights      rest points, overnights, weighbridges, checkpoints
 *   Sub routes          the client changed the offloading point after departure
 *   Planned charges     weighbridges, tolls, facilitation… against what was spent, and fines
 *
 * Starts from the trip's route until someone saves it. Every list can grow
 * while the trip runs. The full Trip Report downloads as PDF, Word or Excel.
 *
 * Reads and saves /fleet/trips/:id/plan; the report is /fleet/trips/:id/report.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, DialogContent, IconButton, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import HotelIcon from '@mui/icons-material/HotelOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteOutlined';
import SubRouteDialog from './SubRouteDialog.jsx';
import { RequestDialog } from './TripControlPanel.jsx';
import TripBudgetPanel from './TripBudgetPanel.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';

export const STOP_KINDS = [['REST', 'Rest point'], ['OVERNIGHT', 'Overnight'], ['WEIGHBRIDGE', 'Weighbridge'], ['BORDER', 'Border'], ['CHECKPOINT', 'Checkpoint'], ['OTHER', 'Other']];
export const CHARGE_KINDS = [['WEIGHBRIDGE', 'Weighbridge'], ['TOLL', 'Toll'], ['BORDER_FEE', 'Border fee'], ['FACILITATION', 'Facilitation'], ['PARKING', 'Parking'], ['ROAD_PERMIT', 'Road permit'], ['CUSTOMS', 'Customs'], ['ACCOMMODATION', 'Accommodation'], ['MEALS', 'Meals'], ['LOADING', 'Loading'], ['OFFLOADING', 'Offloading'], ['OTHER', 'Other']];
const STATUS = {
  ON_TIME: ['On time', '#16a34a'], LATE: ['Late', '#dc2626'], BREACHED: ['Over', '#dc2626'], APPROACHING: ['Nearly due', '#d97706'],
  IN_PROGRESS: ['Running', '#2563eb'], NOT_STARTED: ['Not started', '#64748b'], NO_TARGET: ['No plan', '#64748b'],
};
const money = (v, cur = 'TZS') => `${cur} ${Number(v || 0).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
const label = (list, key) => (list.find(([k]) => k === key) || [key, key])[1];

/** The plan as the form edits it (from what the server sent). Exported for the tests. */
export function formFromPlan(data) {
  const p = data?.plan || {};
  return {
    distanceKm: p.distanceKm ?? '',
    overstayDays: p.overstayDays ?? '',
    warningDays: p.warningDays ?? '',
    notes: p.notes || '',
    stages: (p.stages || []).map((s) => ({ stage: s.stage, targetDays: s.targetDays ?? '' })),
    stops: (p.stops || []).map((s) => ({ kind: s.kind || 'REST', locationName: s.locationName || '', country: s.country || '', nights: s.nights ?? 0, notes: s.notes || '' })),
    fuelPoints: (p.fuelPoints || []).map((f) => ({ locationName: f.locationName || '', stationName: f.stationName || '', expectedLitres: f.expectedLitres ?? '' })),
    charges: (p.charges || []).filter((c) => !c.source || c.source === 'MANUAL').map((c) => ({ category: c.category || 'WEIGHBRIDGE', location: c.location || '', description: c.description || '', plannedAmount: c.plannedAmount ?? '', currency: c.currency || 'TZS' })),
  };
}

function Section({ icon: Icon, color, title, sub, action, children }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 850 }}>{title}</Typography>
          {sub && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{sub}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

const small = { '& .MuiOutlinedInput-root': { borderRadius: '10px' } };

/**
 * @param tripId   the trip to plan
 * @param open     shown or not
 * @param canEdit  may change the plan (the server checks again)
 */
export default function TripPlanDialog({ tripId, open, onClose, canEdit = true }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [exclusion, setExclusion] = useState(null);
  const [subOpen, setSubOpen] = useState(false);

  const load = useCallback(async () => {
    if (!tripId) return;
    setError('');
    try {
      const r = await api.get(`/fleet/trips/${tripId}/plan`, { _silent: true });
      setData(r.data.data); setForm(formFromPlan(r.data.data));
    } catch (e) { setError(e.response?.data?.message || 'Could not load the trip plan'); }
  }, [tripId]);
  useEffect(() => { if (open) { setData(null); setForm(null); load(); } }, [open, load]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setRow = (list, i, key, value) => setForm((f) => ({ ...f, [list]: f[list].map((r, j) => (j === i ? { ...r, [key]: value } : r)) }));
  const addRow = (list, row) => setForm((f) => ({ ...f, [list]: [...f[list], row] }));
  const removeRow = (list, i) => setForm((f) => ({ ...f, [list]: f[list].filter((_, j) => j !== i) }));

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        ...form,
        stops: form.stops.filter((s) => s.locationName.trim()),
        fuelPoints: form.fuelPoints.filter((f) => f.locationName.trim()),
        charges: form.charges.filter((c) => c.plannedAmount !== ''),
      };
      const r = await api.put(`/fleet/trips/${tripId}/plan`, body, { _silent: true });
      setData(r.data.data); setForm(formFromPlan(r.data.data));
      toast.success('Trip plan saved');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the trip plan'); }
    finally { setSaving(false); }
  };

  const report = async (format) => {
    setBusy(format);
    try {
      const r = await api.get(`/fleet/trips/${tripId}/report`, { params: { format }, responseType: 'blob', _silent: true });
      downloadBlob(r.data, `trip-report-${data?.trip?.shipmentNumber || data?.trip?.number || tripId}.${format}`);
    } catch (e) { toast.error(await blobErrorMessage(e, 'Could not create the trip report')); }
    finally { setBusy(''); }
  };

  const t = data?.trip;
  const cur = t?.currency || 'TZS';
  const stageInfo = new Map((data?.plan?.stages || []).map((s) => [s.stage, s]));
  const ro = !canEdit;
  const addBtn = (onClick, text) => !ro && <Button size="small" startIcon={<AddIcon />} onClick={onClick} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{text}</Button>;
  const del = (list, i) => !ro && <Tooltip title="Remove"><IconButton size="small" aria-label="Remove" onClick={() => removeRow(list, i)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth PaperProps={{ sx: { borderRadius: '20px', bgcolor: (th) => (th.palette.mode === 'light' ? '#f8fafc' : 'background.default') } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ px: 2.5, py: 2, borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Trip Plan{t ? ` · ${t.shipmentNumber || t.number}` : ''}</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }} noWrap>
            {t ? [t.truck, t.driver, `${t.origin || '—'} → ${t.destination || '—'}`, data.route?.name].filter(Boolean).join(' · ') : 'Loading…'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mr: 0.5 }}>Trip report</Typography>
          {[['pdf', 'PDF', PictureAsPdfIcon, '#dc2626'], ['docx', 'Word', DescriptionIcon, '#2563eb'], ['xlsx', 'Excel', TableChartIcon, '#16a34a']].map(([fmt, text, Icon, c]) => (
            <Button key={fmt} size="small" variant="outlined" disabled={!data || !!busy} onClick={() => report(fmt)} startIcon={busy === fmt ? <CircularProgress size={14} /> : <Icon sx={{ color: c }} />}
              sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px', borderColor: 'divider', color: 'text.primary' }}>{text}</Button>
          ))}
          <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
      </Stack>

      <DialogContent sx={{ p: { xs: 1.5, md: 2.5 } }}>
        {error && <Alert severity="error" sx={{ borderRadius: '12px' }}>{error}</Alert>}
        {!form && !error && <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress /></Stack>}
        {form && (
          <Stack spacing={1.75}>
            {!data.plan.saved && <Alert severity="info" sx={{ borderRadius: '12px' }}>This plan comes from the route. Change anything for this trip and save; the route itself stays as it is.</Alert>}

            <TripBudgetPanel budget={data.budget} tonnes={data.budget?.loadedTonnes ?? null} />

            {/* ── Route and allowance ── */}
            <Section icon={RouteIcon} color="#4f46e5" title="Route and allowance" sub={data.route ? `Route ${data.route.name}${data.route.distanceKm ? ` · ${data.route.distanceKm} km` : ''}` : 'Custom route'}>
              <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0,1fr)) 2fr' } }}>
                <TextField size="small" type="number" label="Distance (km)" value={form.distanceKm} onChange={(e) => set('distanceKm', e.target.value)} disabled={ro} sx={small} />
                <TextField size="small" type="number" label="Overstay after (days)" value={form.overstayDays} onChange={(e) => set('overstayDays', e.target.value)} disabled={ro} sx={small}
                  helperText={data.actual.overstay?.status ? `Now: ${String(data.actual.overstay.status).replace(/_/g, ' ').toLowerCase()}` : ' '} />
                <TextField size="small" type="number" label="Warn after (days)" value={form.warningDays} onChange={(e) => set('warningDays', e.target.value)} disabled={ro} sx={small} />
                <TextField size="small" label="Notes for this trip" value={form.notes} onChange={(e) => set('notes', e.target.value)} disabled={ro} sx={small} />
              </Box>
            </Section>

            {/* ── Sub routes: the client changed the offloading point after departure ── */}
            <Section icon={AltRouteIcon} color="#db2777" title="Sub routes"
              sub={data.subRoutes?.length ? `Sold as ${data.trip.originalDestination || '—'} · ${data.trip.originalDistanceKm ?? '—'} km · now ${t.destination || '—'} · ${data.plan.distanceKm ?? '—'} km` : 'When the client changes where to offload after the truck has left'}
              action={canEdit && !['COMPLETED', 'CANCELLED', 'CLOSED', 'OFFLOADED', 'DELIVERED'].includes(t.status) && (
                <Button size="small" startIcon={<AltRouteIcon />} onClick={() => setSubOpen(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Record sub route</Button>
              )}>
              {!data.subRoutes?.length ? (
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No sub routes. The trip still offloads at {t.destination || '—'}.</Typography>
              ) : (
                <Stack spacing={1}>
                  {data.subRoutes.map((r) => (
                    <Box key={r.id} sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between">
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{r.sequence}. {r.fromPoint || '—'} → {r.toPoint}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                            {[new Date(r.changedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), r.truckLocation && `truck at ${r.truckLocation}`, r.clientReference, r.requestedBy && `asked by ${r.requestedBy}`].filter(Boolean).join(' · ')}
                          </Typography>
                        </Box>
                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                          {[
                            [`${r.extraKm == null ? '—' : `${r.extraKm > 0 ? '+' : ''}${r.extraKm}`} km`, '#2563eb'],
                            [r.chargeMode === 'NONE' ? 'No charge' : r.chargeMode === 'RERATE' ? `Re-rated ${money(r.newRevenue, r.currency)}` : `+${money(r.chargeAmount, r.currency)}`, r.chargeMode === 'NONE' ? '#64748b' : '#16a34a'],
                            ...(r.extraFuelLitres != null ? [[`${r.extraFuelLitres > 0 ? '+' : ''}${r.extraFuelLitres} L`, '#0891b2']] : []),
                            ...(r.extraDays ? [[`+${r.extraDays} days`, '#d97706']] : []),
                          ].map(([text, c]) => <Box key={text} component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 12, fontWeight: 800, color: c, bgcolor: alpha(c, 0.1) }}>{text}</Box>)}
                        </Stack>
                      </Stack>
                      {r.reason && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{r.reason}</Typography>}
                    </Box>
                  ))}
                </Stack>
              )}
            </Section>

            {/* ── Days per stage ── */}
            <Section icon={TimelineIcon} color="#0891b2" title="Days per stage" sub="How long each stage may take, from loading onwards, beside what it actually took">
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: `repeat(${Math.min(form.stages.length || 1, 4)}, minmax(0,1fr))` } }}>
                {form.stages.map((s, i) => {
                  const info = stageInfo.get(s.stage) || {};
                  const [stText, stColor] = STATUS[info.status] || STATUS.NOT_STARTED;
                  return (
                    <Box key={s.stage} sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{info.label || s.stage}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 1 }} noWrap title={info.description}>{info.description}</Typography>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <TextField size="small" type="number" label="Planned days" value={s.targetDays} onChange={(e) => setRow('stages', i, 'targetDays', e.target.value)} disabled={ro} sx={{ ...small, width: 120 }} inputProps={{ min: 0, step: 0.5 }} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Actual</Typography>
                          <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{info.actualDays == null ? '—' : `${Math.round(info.actualDays * 10) / 10} d`}</Typography>
                        </Box>
                      </Stack>
                      <Box component="span" sx={{ display: 'inline-block', mt: 0.75, px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: stColor, bgcolor: alpha(stColor, 0.1) }}>{stText}</Box>
                    </Box>
                  );
                })}
              </Box>
            </Section>

            <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, alignItems: 'start' }}>
              {/* ── Refuel stops ── */}
              <Section icon={LocalGasStationIcon} color="#16a34a" title="Refuel stops"
                sub={`Planned ${data.totals.plannedFuelLitres} L · issued so far ${data.actual.fuelIssuedLitres} L`}
                action={addBtn(() => addRow('fuelPoints', { locationName: '', stationName: '', expectedLitres: '' }), 'Add stop')}>
                <Stack spacing={1}>
                  {form.fuelPoints.map((f, i) => (
                    <Stack key={i} direction="row" spacing={1} alignItems="center">
                      <TextField size="small" label="Place" value={f.locationName} onChange={(e) => setRow('fuelPoints', i, 'locationName', e.target.value)} disabled={ro} sx={{ ...small, flex: 1.2 }} />
                      <TextField size="small" label="Station" value={f.stationName} onChange={(e) => setRow('fuelPoints', i, 'stationName', e.target.value)} disabled={ro} sx={{ ...small, flex: 1 }} />
                      <TextField size="small" type="number" label="Litres" value={f.expectedLitres} onChange={(e) => setRow('fuelPoints', i, 'expectedLitres', e.target.value)} disabled={ro} sx={{ ...small, width: 100 }} />
                      {del('fuelPoints', i)}
                    </Stack>
                  ))}
                  {!form.fuelPoints.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No refuel stops planned.</Typography>}
                </Stack>
              </Section>

              {/* ── Stops and nights ── */}
              <Section icon={HotelIcon} color="#7c3aed" title="Rest points, overnights and stops" sub={`${data.totals.plannedNights} night${data.totals.plannedNights === 1 ? '' : 's'} on the road planned`}
                action={addBtn(() => addRow('stops', { kind: 'REST', locationName: '', country: '', nights: 0, notes: '' }), 'Add stop')}>
                <Stack spacing={1}>
                  {form.stops.map((s, i) => (
                    <Stack key={i} direction="row" spacing={1} alignItems="center">
                      <TextField select size="small" label="Kind" value={s.kind} onChange={(e) => setRow('stops', i, 'kind', e.target.value)} disabled={ro} sx={{ ...small, width: 140 }}>
                        {STOP_KINDS.map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                      </TextField>
                      <TextField size="small" label="Place" value={s.locationName} onChange={(e) => setRow('stops', i, 'locationName', e.target.value)} disabled={ro} sx={{ ...small, flex: 1 }} />
                      <TextField size="small" type="number" label="Nights" value={s.nights} onChange={(e) => setRow('stops', i, 'nights', e.target.value)} disabled={ro} sx={{ ...small, width: 84 }} inputProps={{ min: 0 }} />
                      {del('stops', i)}
                    </Stack>
                  ))}
                  {!form.stops.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No stops planned.</Typography>}
                </Stack>
              </Section>
            </Box>

            {/* ── Planned charges ── */}
            <Section icon={PaidIcon} color="#d97706" title="Planned charges" sub="Weighbridges, tolls, border fees, facilitation and more: what the trip should pay on the way"
              action={addBtn(() => addRow('charges', { category: 'WEIGHBRIDGE', location: '', description: '', plannedAmount: '', currency: cur }), 'Add charge')}>
              <Stack spacing={1}>
                {data.plan.charges?.filter((c) => c.source && c.source !== 'MANUAL').map((c) => (
                  <Stack key={c.id} direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ flex: 1 }}>{[c.description || c.category, c.location, c.currency, c.plannedAmount].filter(Boolean).join(' ')}</Typography>
                    <Typography variant="caption">{c.source === 'ROUTE_TEMPLATE' ? 'Route standard' : 'Estimated'}</Typography>
                    {!ro && c.templateId && data.plan.canExcludeCharges && (
                      <Button disabled={c.exclusionPending} size="small" onClick={() => setExclusion({ chargeId: c.id, label: c.description || c.category, blocks: 'EXPENSE_PLAN' })}>
                        Request exclusion
                      </Button>
                    )}
                  </Stack>
                ))}
                {data.plan.exclusions?.map((ex) => <Alert key={ex.id} severity="info">{ex.status === 'APPROVED' ? 'Approved exclusion' : 'Exclusion pending'} - {ex.reason}</Alert>)}
                {form.charges.map((c, i) => (
                  <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField select size="small" label="Kind" value={c.category} onChange={(e) => setRow('charges', i, 'category', e.target.value)} disabled={ro} sx={{ ...small, width: { sm: 160 } }}>
                      {CHARGE_KINDS.map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                    </TextField>
                    <TextField size="small" label="Where" value={c.location} onChange={(e) => setRow('charges', i, 'location', e.target.value)} disabled={ro} sx={{ ...small, flex: 1 }} />
                    <TextField size="small" label="Details" value={c.description} onChange={(e) => setRow('charges', i, 'description', e.target.value)} disabled={ro} sx={{ ...small, flex: 1.3 }} />
                    <TextField size="small" type="number" label={`Amount (${c.currency || cur})`} value={c.plannedAmount} onChange={(e) => setRow('charges', i, 'plannedAmount', e.target.value)} disabled={ro} sx={{ ...small, width: { sm: 150 } }} />
                    {del('charges', i)}
                  </Stack>
                ))}
                {!form.charges.length && !data.plan.charges?.some((c) => c.source && c.source !== 'MANUAL') && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No charges planned.</Typography>}
              </Stack>
              {/* Planned against spent, and fines */}
              <Box sx={{ mt: 1.5, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))' } }}>
                {[['Planned', data.totals.plannedCharges, '#d97706'], ['Spent so far', data.totals.spent, data.totals.spent > data.totals.plannedCharges && data.totals.plannedCharges ? '#dc2626' : '#16a34a'], ['Fines', data.totals.fines, data.totals.fines ? '#dc2626' : '#64748b'], ['Expenses recorded', data.actual.expenses.length, '#64748b']].map(([k, v, c], idx) => (
                  <Box key={k} sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha(c, 0.07) }}>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{k}</Typography>
                    <Typography sx={{ fontSize: 15, fontWeight: 900, color: c }}>{idx === 3 ? v : money(v, cur)}</Typography>
                  </Box>
                ))}
              </Box>
              {!!data.totals.chargeCompare.length && (
                <Box sx={{ mt: 1.25 }}>
                  {data.totals.chargeCompare.map((r) => (
                    <Stack key={r.category} direction="row" justifyContent="space-between" sx={{ py: 0.5, borderBottom: '1px dashed', borderColor: 'divider', fontSize: 13 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 750 }}>{label(CHARGE_KINDS, r.category)}</Typography>
                      <Typography sx={{ fontSize: 13 }}>{money(r.planned, cur)} planned · <b style={{ color: r.spent > r.planned ? '#dc2626' : undefined }}>{money(r.spent, cur)} spent</b></Typography>
                    </Stack>
                  ))}
                </Box>
              )}
            </Section>
          </Stack>
        )}
      </DialogContent>

      {form && (
        <DialogActions sx={{ px: 2.5, py: 1.5, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Typography sx={{ flex: 1, fontSize: 12, color: 'text.secondary' }}>{data.plan.updatedAt ? `Last changed ${new Date(data.plan.updatedAt).toLocaleString('en-GB')}` : 'Not changed yet: showing the route\'s plan'}</Typography>
          <Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 750 }}>Close</Button>
          {canEdit && <Button variant="contained" disableElevation onClick={save} disabled={saving} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{saving ? 'Saving…' : 'Save plan'}</Button>}
        </DialogActions>
      )}
      {exclusion && <RequestDialog item={exclusion} tripId={tripId} onClose={() => setExclusion(null)}
        onSent={() => {
          setData((prev) => ({ ...prev, plan: { ...prev.plan, charges: prev.plan.charges.map((c) =>
            c.id === exclusion.chargeId ? { ...c, exclusionPending: true } : c) } }));
          setExclusion(null);
          toast.success('Exclusion sent for approval');
        }} />}
      {data && (
        <SubRouteDialog open={subOpen} onClose={() => setSubOpen(false)} trip={data.trip} distanceKm={data.plan.distanceKm}
          onSaved={(plan) => { setData(plan); setForm(formFromPlan(plan)); }} />
      )}
    </Dialog>
  );
}
