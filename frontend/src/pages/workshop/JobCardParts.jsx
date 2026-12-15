/*
 * The upgraded job card's panels: labour per technician, estimate vs actual,
 * the final inspection before the truck goes to SHEQ, tyres and batteries
 * fitted on the job, and reporting a breakdown on a trip (with an emergency
 * roadside repair going through the purchase approval chain).
 */
import { useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, DialogContent, FormControlLabel, IconButton, LinearProgress, MenuItem, Stack, Switch, TextField, Typography, alpha,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import CalculateIcon from '@mui/icons-material/CalculateOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import TireIcon from '@mui/icons-material/TireRepairOutlined';
import CarCrashIcon from '@mui/icons-material/CarCrashOutlined';
import FuelIcon from '@mui/icons-material/LocalGasStationOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';

const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const errText = (e, fallback) => e?.response?.data?.message || fallback;
const btn = { textTransform: 'none', fontWeight: 800, borderRadius: '10px' };
const paper = { sx: { borderRadius: '18px' } };
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Each technician's hours at a rate; while there are lines, the job's labour cost is their total. */
export function LabourPanel({ job, Panel, canEdit, onChanged }) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(null);
  const techs = useApiData('/workshop/technicians', { params: { companyId: job.companyId }, enabled: !!adding });
  const lines = job.labour || [];
  const sum = job.labourSummary || { hours: 0, cost: 0 };
  const rate = job.jobCardSettings?.labourRate || 0;
  const closed = job.status === 'RELEASED';
  const save = async () => {
    try {
      await api.post(`/workshop/jobs/${job.id}/labour`, {
        technicianId: adding.internal ? adding.tech?.id || null : null, technicianName: adding.internal ? adding.tech?.name || adding.name : adding.name || null,
        internal: adding.internal, hours: Number(adding.hours), rate: adding.rate === '' ? null : Number(adding.rate), workDate: adding.workDate || null, notes: adding.notes || null,
      }, { _silent: true });
      toast.success('Labour recorded'); setAdding(null); onChanged();
    } catch (e) { toast.error(errText(e, 'Could not record the labour')); }
  };
  const remove = async (id) => {
    try { await api.delete(`/workshop/jobs/${job.id}/labour/${id}`, { _silent: true }); toast.success('Labour line removed'); onChanged(); } catch (e) { toast.error(errText(e, 'Could not remove it')); }
  };
  return (
    <Panel icon={EngineeringIcon} title="Labour" action={lines.length ? <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{sum.hours} h · {money(sum.cost, job.currency)}</Typography> : null}>
      <Stack spacing={0.75}>
        {lines.map((l) => (
          <Stack key={l.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{l.technicianName}{l.internal ? '' : ' · outside garage'}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{Number(l.hours)} h × {money(l.rate, job.currency)} · {day(l.workDate)}{l.notes ? ` · ${l.notes}` : ''}</Typography>
            </Box>
            <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{money(l.cost, job.currency)}</Typography>
            {canEdit && !closed && <IconButton size="small" aria-label={`Remove labour by ${l.technicianName}`} onClick={() => remove(l.id)}><DeleteOutlineIcon fontSize="small" /></IconButton>}
          </Stack>
        ))}
        {!lines.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{Number(job.labourCost) ? `Labour entered as a total: ${money(job.labourCost, job.currency)}. Record each technician's hours to replace it.` : 'No labour recorded yet.'}</Typography>}
      </Stack>
      {canEdit && !closed && !adding && <Button size="small" startIcon={<AddIcon />} onClick={() => setAdding({ internal: true, tech: null, name: '', hours: '', rate: '', workDate: '', notes: '' })} sx={{ ...btn, mt: 1 }}>Record hours</Button>}
      {adding && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          <FormControlLabel control={<Switch size="small" checked={adding.internal} onChange={(e) => setAdding({ ...adding, internal: e.target.checked })} />} label={<Typography sx={{ fontSize: 13 }}>{adding.internal ? 'Our technician' : "Outside garage's labour (billed by the garage)"}</Typography>} />
          {adding.internal ? (
            <Autocomplete size="small" options={techs.data || []} value={adding.tech} onChange={(_, v) => setAdding({ ...adding, tech: v })} loading={techs.loading}
              getOptionLabel={(o) => o.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id} groupBy={(o) => (o.workshop ? 'Workshop' : 'Others')}
              renderOption={(props, o) => <li {...props} key={o.id}><Box><Typography variant="body2" fontWeight={700}>{o.name}</Typography><Typography variant="caption" color="text.secondary">{[o.position, o.department].filter(Boolean).join(' · ')}</Typography></Box></li>}
              renderInput={(p) => <TextField {...p} label="Technician" />} />
          ) : <TextField size="small" label="Garage / description" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />}
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="number" label="Hours" value={adding.hours} onChange={(e) => setAdding({ ...adding, hours: e.target.value })} inputProps={{ min: 0, step: 0.25 }} sx={{ flex: 1 }} />
            <TextField size="small" type="number" label="Rate per hour" placeholder={String(rate)} value={adding.rate} onChange={(e) => setAdding({ ...adding, rate: e.target.value })} helperText={adding.rate === '' ? `Default ${money(rate, job.currency)}` : ' '} sx={{ flex: 1 }} />
            <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={adding.workDate} onChange={(e) => setAdding({ ...adding, workDate: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField size="small" label="What was done (optional)" value={adding.notes} onChange={(e) => setAdding({ ...adding, notes: e.target.value })} />
          <Stack direction="row" spacing={1}>
            <Button variant="contained" disableElevation disabled={!(Number(adding.hours) > 0) || (adding.internal ? !adding.tech : false)} onClick={save} sx={btn}>Save</Button>
            <Button onClick={() => setAdding(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
          </Stack>
        </Stack>
      )}
    </Panel>
  );
}

/** What the repair should cost against what it costs so far. */
export function EstimatePanel({ job, Panel, canEdit, onChanged }) {
  const { toast } = useToast();
  const [edit, setEdit] = useState(null);
  const v = job.variance;
  const est = job.estimate;
  const save = async () => {
    try {
      await api.put(`/workshop/jobs/${job.id}/estimate`, { labourHours: edit.labourHours || 0, labourCost: edit.labourCost === '' ? null : edit.labourCost, partsCost: edit.partsCost || 0, outsideCost: edit.outsideCost || 0, notes: edit.notes || null }, { _silent: true });
      toast.success('Estimate saved'); setEdit(null); onChanged();
    } catch (e) { toast.error(errText(e, 'Could not save the estimate')); }
  };
  const pct = v && v.estimate.total > 0 ? Math.min(150, (v.actual.total / v.estimate.total) * 100) : 0;
  return (
    <Panel icon={CalculateIcon} title="Estimate vs actual"
      action={canEdit && job.status !== 'RELEASED' ? <Button size="small" onClick={() => setEdit({ labourHours: est?.labourHours ?? '', labourCost: est?.labourCost ?? '', partsCost: est?.partsCost ?? '', outsideCost: est?.outsideCost ?? '', notes: est?.notes || '' })} sx={btn}>{est ? 'Revise' : 'Estimate'}</Button> : null}>
      {v ? (
        <Box>
          <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13 }}>Estimate{est.revision > 1 ? ` (rev. ${est.revision})` : ''}</Typography><Typography sx={{ fontSize: 13, fontWeight: 800 }}>{money(v.estimate.total, job.currency)}</Typography></Stack>
          <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13 }}>Actual so far</Typography><Typography sx={{ fontSize: 13, fontWeight: 800 }}>{money(v.actual.total, job.currency)}</Typography></Stack>
          <LinearProgress variant="determinate" value={Math.min(100, pct)} color={v.over ? 'error' : pct > 90 ? 'warning' : 'success'} sx={{ my: 1, height: 8, borderRadius: 4 }} />
          <Typography sx={{ fontSize: 12.5, color: v.over ? 'error.main' : 'text.secondary', fontWeight: v.over ? 800 : 500 }}>
            {v.diff > 0 ? `${money(v.diff, job.currency)} over` : `${money(-v.diff, job.currency)} under`}{v.pct != null ? ` (${v.pct > 0 ? '+' : ''}${v.pct}%)` : ''}{v.over ? ` · past the ${v.tolerancePct}% tolerance` : ''}
          </Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>
            Labour {money(v.actual.labourCost, job.currency)} of {money(v.estimate.labourCost, job.currency)} · parts {money(v.actual.partsCost, job.currency)} of {money(v.estimate.partsCost + v.estimate.outsideCost, job.currency)}
          </Typography>
        </Box>
      ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No estimate yet. Estimate after diagnosis to track the repair against it.</Typography>}
      {edit && (
        <Dialog open onClose={() => setEdit(null)} maxWidth="xs" fullWidth PaperProps={paper}>
          <DialogTitle sx={{ fontWeight: 850 }}>Repair estimate</DialogTitle>
          <DialogContent>
            <Stack spacing={1.25} sx={{ pt: 1 }}>
              <Stack direction="row" spacing={1}>
                <TextField size="small" type="number" label="Labour hours" value={edit.labourHours} onChange={(e) => setEdit({ ...edit, labourHours: e.target.value })} sx={{ flex: 1 }} />
                <TextField size="small" type="number" label="Labour cost" value={edit.labourCost} placeholder={String(Number(edit.labourHours || 0) * (job.jobCardSettings?.labourRate || 0))} onChange={(e) => setEdit({ ...edit, labourCost: e.target.value })} helperText="Blank: hours × rate" sx={{ flex: 1 }} />
              </Stack>
              <TextField size="small" type="number" label="Parts" value={edit.partsCost} onChange={(e) => setEdit({ ...edit, partsCost: e.target.value })} />
              <TextField size="small" type="number" label="Outside work (garage, machining)" value={edit.outsideCost} onChange={(e) => setEdit({ ...edit, outsideCost: e.target.value })} />
              <TextField size="small" label="Notes" multiline value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setEdit(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
            <Button variant="contained" disableElevation onClick={save} sx={btn}>Save estimate</Button>
          </DialogActions>
        </Dialog>
      )}
    </Panel>
  );
}

/** The workshop's own checks and road test before the job is completed and goes to SHEQ. */
export function InspectionPanel({ job, Panel, canEdit, onChanged }) {
  const { toast } = useToast();
  const fi = job.finalInspection;
  const needsFreshInspection = !!job.completion?.needsFreshInspection;
  const currentInspection = needsFreshInspection ? null : fi;
  const items = job.jobCardSettings?.inspectionItems || [];
  const [form, setForm] = useState(null);
  const open = () => setForm({
    items: Object.fromEntries(items.map((i) => [i.code, currentInspection?.items?.find((x) => x.code === i.code)?.ok ?? false])),
    roadTest: needsFreshInspection ? null : fi?.roadTest ?? true,
    odometer: fi?.odometer ?? '', engineHours: fi?.engineHours ?? '', notes: currentInspection?.notes || '',
  });
  const save = async () => {
    try {
      const { data } = await api.post(`/workshop/jobs/${job.id}/final-inspection`, {
        items: items.map((i) => ({ code: i.code, ok: !!form.items[i.code] })), roadTest: form.roadTest,
        odometer: form.odometer === '' ? null : Number(form.odometer), engineHours: form.engineHours === '' ? null : Number(form.engineHours), notes: form.notes || null,
      }, { _silent: true });
      toast.success(data.data.finalInspection?.passed ? 'Inspection passed: the job can be completed' : 'Inspection recorded: not passed yet');
      setForm(null); onChanged();
    } catch (e) { toast.error(errText(e, 'Could not record the inspection')); }
  };
  const inspectable = ['UNDER_REPAIR', 'WAITING_FOR_PARTS', 'AWAITING_PAYMENT', 'TESTING', 'DIAGNOSIS'].includes(job.status);
  return (
    <Panel icon={FactCheckIcon} title="Final inspection"
      action={canEdit && inspectable ? <Button size="small" onClick={open} sx={btn}>{fi ? 'Inspect again' : 'Inspect'}</Button> : null}>
      {fi ? (
        <Box>
          {needsFreshInspection
            ? <Chip size="small" color="warning" label="Fresh inspection required" sx={{ fontWeight: 800 }} />
            : <Chip size="small" color={fi.passed ? 'success' : 'error'} label={fi.passed ? 'Passed' : 'Not passed'} sx={{ fontWeight: 800 }} />}
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.75 }}>
            {day(fi.at)}{fi.roadTest === true ? ' · road test passed' : fi.roadTest === false ? ' · road test failed' : ''}{fi.odometer != null ? ` · ${Number(fi.odometer).toLocaleString()} km` : ''}{fi.engineHours != null ? ` · ${Number(fi.engineHours).toLocaleString()} h` : ''}
          </Typography>
          {!fi.passed && fi.failed?.length > 0 && <Typography sx={{ fontSize: 12.5, color: 'error.main', mt: 0.5 }}>Failed: {fi.failed.join(', ')}</Typography>}
          {fi.notes && <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>{fi.notes}</Typography>}
        </Box>
      ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{job.jobCardSettings?.requireFinalInspection === false ? 'Optional for this company.' : 'Needed before the job can be completed and sent to SHEQ.'}</Typography>}
      {form && (
        <Dialog open onClose={() => setForm(null)} maxWidth="sm" fullWidth PaperProps={paper}>
          <DialogTitle sx={{ fontWeight: 850 }}>Final inspection · {job.jobNumber}</DialogTitle>
          <DialogContent>
            <Stack sx={{ pt: 0.5 }}>
              {items.map((i) => (
                <FormControlLabel key={i.code} control={<Checkbox checked={!!form.items[i.code]} onChange={(e) => setForm({ ...form, items: { ...form.items, [i.code]: e.target.checked } })} />} label={<Typography sx={{ fontSize: 14 }}>{i.label}</Typography>} />
              ))}
              <TextField select size="small" label="Road test" value={form.roadTest === null ? 'NONE' : form.roadTest ? 'PASS' : 'FAIL'} onChange={(e) => setForm({ ...form, roadTest: e.target.value === 'NONE' ? null : e.target.value === 'PASS' })} sx={{ mt: 1.5 }}>
                <MenuItem value="PASS">Passed</MenuItem><MenuItem value="FAIL">Failed</MenuItem><MenuItem value="NONE">Not needed for this job</MenuItem>
              </TextField>
              <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                <TextField size="small" type="number" label="Odometer (km)" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: e.target.value })} sx={{ flex: 1 }} />
                <TextField size="small" type="number" label="Hour meter (h)" value={form.engineHours} onChange={(e) => setForm({ ...form, engineHours: e.target.value })} sx={{ flex: 1 }} />
              </Stack>
              <TextField size="small" label="Notes" multiline value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} sx={{ mt: 1.25 }} />
              {items.some((i) => !form.items[i.code]) && <Alert severity="warning" sx={{ mt: 1.5 }}>Every check must pass before the job can be completed.</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setForm(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
            <Button variant="contained" disableElevation onClick={save} sx={btn}>Record inspection</Button>
          </DialogActions>
        </Dialog>
      )}
    </Panel>
  );
}

/** Tyres and batteries fitted or removed on this job card. */
export function ComponentsPanel({ job, Panel }) {
  const events = job.componentEvents || [];
  if (!events.length) return null;
  const LABEL = { FITTED: 'Fitted', REMOVED: 'Removed', SCRAPPED: 'Scrapped', INSPECTED: 'Inspected', RETREADED: 'Retreaded', REGISTERED: 'Registered' };
  return (
    <Panel icon={TireIcon} title="Tyres & batteries on this job">
      <Stack spacing={0.5}>
        {events.map((e) => (
          <Typography key={e.id} sx={{ fontSize: 13 }}>
            {LABEL[e.action] || e.action} {e.componentType === 'TYRE' ? 'tyre' : 'battery'} <b>{e.serialNumber}</b>{e.position ? ` at ${e.position.replace(/_/g, ' ').toLowerCase()}` : ''}{e.odometer != null ? ` · ${Number(e.odometer).toLocaleString()} km` : ''}{e.toStatus && e.action !== 'FITTED' ? ` → ${e.toStatus.toLowerCase()}` : ''}
          </Typography>
        ))}
      </Stack>
    </Panel>
  );
}

/** On a breakdown's job card: where, on which trip, and the emergency roadside purchase. */
export function BreakdownBanner({ job }) {
  const b = job.breakdown;
  if (!b) return null;
  const pr = job.breakdownPurchase;
  return (
    <Alert severity="error" icon={<CarCrashIcon />} sx={{ mb: 2, borderRadius: '14px' }}>
      <strong>Breakdown at {b.location}</strong>{b.tripNumber ? ` on trip ${b.tripNumber}` : ''} · {day(b.reportedAt)}
      {b.roadside && <Typography variant="body2">Roadside repair{b.garage ? ` by ${b.garage}` : ''}{b.estimatedCost ? ` · about ${money(b.estimatedCost, b.currency)}` : ''}{pr ? ` · emergency purchase ${pr.number}: ${String(pr.status).toLowerCase().replace(/_/g, ' ')}` : ''}</Typography>}
      {b.note && <Typography variant="caption" display="block">{b.note}</Typography>}
    </Alert>
  );
}

/** Report a breakdown: the truck (or its trip), where, what happened, and any roadside repair cost. */
export function BreakdownDialog({ vehicles = [], onClose, onDone }) {
  const { toast } = useToast();
  const [f, setF] = useState({ vehicle: null, location: '', description: '', safetyCritical: false, roadside: false, garage: '', estimatedCost: '' });
  const [busy, setBusy] = useState(false);
  const ready = f.vehicle && f.location.trim() && f.description.trim() && (!f.roadside || Number(f.estimatedCost) >= 0);
  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/workshop/breakdowns', {
        vehicleId: f.vehicle.id, companyId: f.vehicle.companyId, location: f.location, description: f.description, safetyCritical: f.safetyCritical,
        roadside: f.roadside, garage: f.roadside ? f.garage || null : null, estimatedCost: f.roadside && f.estimatedCost !== '' ? Number(f.estimatedCost) : null,
      }, { _silent: true });
      toast.success(data.data.purchase ? `${data.data.job.jobNumber} opened · emergency purchase ${data.data.purchase.number} sent for approval` : `${data.data.job.jobNumber} opened`);
      onDone(data.data.job);
    } catch (e) { toast.error(errText(e, 'Could not report the breakdown')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={paper}>
      <DialogTitle sx={{ fontWeight: 850 }}>Report a breakdown</DialogTitle>
      <DialogContent>
        <Stack spacing={1.25} sx={{ pt: 1 }}>
          <Autocomplete size="small" options={vehicles} value={f.vehicle} onChange={(_, v) => setF({ ...f, vehicle: v })}
            getOptionLabel={(o) => o.registrationNumber || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="Truck" helperText="Its current trip is linked automatically" />} />
          <TextField size="small" label="Where is the truck?" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          <TextField size="small" label="What happened?" multiline minRows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <FormControlLabel control={<Switch checked={f.safetyCritical} onChange={(e) => setF({ ...f, safetyCritical: e.target.checked })} />} label="Safety critical (brakes, steering, fire…)" />
          <FormControlLabel control={<Switch checked={f.roadside} onChange={(e) => setF({ ...f, roadside: e.target.checked })} />} label="A roadside garage will repair it" />
          {f.roadside && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Garage" value={f.garage} onChange={(e) => setF({ ...f, garage: e.target.value })} sx={{ flex: 1 }} />
              <TextField size="small" type="number" label="Expected cost (TZS)" value={f.estimatedCost} onChange={(e) => setF({ ...f, estimatedCost: e.target.value })} sx={{ flex: 1 }} />
            </Stack>
          )}
          {f.roadside && Number(f.estimatedCost) > 0 && <Alert severity="info">An emergency purchase requisition is raised for the repair. An emergency approver can approve it straight away.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" color="error" disableElevation disabled={!ready || busy} onClick={submit} sx={btn}>Report breakdown</Button>
      </DialogActions>
    </Dialog>
  );
}

const ACTION_LOOK = { REGISTERED: '#64748b', FITTED: '#4f46e5', REMOVED: '#d97706', INSPECTED: '#0891b2', SCRAPPED: '#dc2626', STATUS: '#64748b' };

/** One tyre's or battery's life: every fit, removal and inspection, and the km it ran on each truck. */
export function ComponentHistoryDialog({ type, id, onClose }) {
  const { data, loading } = useApiData(`/workshop/components/${type}/${id}/history`);
  const h = data || {};
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={paper}>
      <DialogTitle sx={{ fontWeight: 850 }}>{type === 'tyre' ? 'Tyre' : 'Battery'} {h.component?.serialNumber || ''} — history</DialogTitle>
      <DialogContent>
        {loading && <LinearProgress sx={{ mb: 1 }} />}
        {!loading && (
          <Stack spacing={1.25}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${h.fittings || 0} fitting${h.fittings === 1 ? '' : 's'}`} />
              <Chip size="small" label={`${Number(h.totalKm || 0).toLocaleString()} km run`} />
              {h.component?.status && <Chip size="small" label={h.component.status.replace(/_/g, ' ').toLowerCase()} />}
            </Stack>
            {(h.events || []).map((e) => (
              <Box key={e.id} sx={{ p: 1, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip size="small" label={e.action.toLowerCase()} sx={{ fontWeight: 800, color: ACTION_LOOK[e.action] || '#64748b', bgcolor: alpha(ACTION_LOOK[e.action] || '#64748b', 0.12) }} />
                  <Typography sx={{ fontSize: 13, fontWeight: 750 }}>{[e.registrationNumber, e.position].filter(Boolean).join(' · ') || '—'}</Typography>
                  <Box sx={{ flex: 1 }} />
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{day(e.createdAt)}</Typography>
                </Stack>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>
                  {[e.odometer != null && `${Number(e.odometer).toLocaleString()} km`, e.treadDepthMm != null && `tread ${e.treadDepthMm} mm`, e.jobNumber, e.userName, e.notes].filter(Boolean).join(' · ') || ' '}
                </Typography>
              </Box>
            ))}
            {!(h.events || []).length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No history yet.</Typography>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose} sx={btn}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Fuel the workshop used on this job (road tests, engine runs): kept apart from trip fuel. */
export function WorkshopFuelPanel({ job, Panel, canEdit, onChanged }) {
  const { toast } = useToast();
  const [form, setForm] = useState(null);
  const lines = job.workshopFuel || [];
  const closed = job.status === 'RELEASED';
  if (!lines.length && (!canEdit || closed)) return null;
  const total = lines.reduce((s, l) => s + Number(l.totalAmount || 0), 0);
  const litres = lines.reduce((s, l) => s + Number(l.litres || 0), 0);
  const save = async () => {
    try {
      await api.post(`/workshop/jobs/${job.id}/fuel`, form.depotId
        ? { depotId: form.depotId, litres: Number(form.litres), odometer: form.odometer || null }
        : { litres: Number(form.litres), pricePerLitre: Number(form.pricePerLitre), odometer: form.odometer || null, stationName: form.stationName || null }, { _silent: true });
      toast.success('Workshop fuel recorded'); setForm(null); onChanged();
    } catch (e) { toast.error(errText(e, 'Could not record the fuel')); }
  };
  const remove = async (id) => {
    try { await api.delete(`/workshop/jobs/${job.id}/fuel/${id}`, { _silent: true }); toast.success('Fuel line removed'); onChanged(); } catch (e) { toast.error(errText(e, 'Could not remove it')); }
  };
  return (
    <Panel icon={FuelIcon} title="Workshop fuel" action={lines.length ? <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{Math.round(litres * 100) / 100} L · {money(total, job.currency)}</Typography> : null}>
      <Stack spacing={0.5}>
        {lines.map((l) => (
          <Stack key={l.id} direction="row" spacing={1} alignItems="center">
            <Typography sx={{ fontSize: 13, flex: 1 }}>{Number(l.litres)} L × {money(l.pricePerLitre, l.currency)} · {day(l.filledAt)}{l.stationName ? ` · ${l.stationName}` : ''}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{money(l.totalAmount, l.currency)}</Typography>
            {canEdit && !closed && !l.reconciled && <IconButton size="small" aria-label="Remove fuel line" onClick={() => remove(l.id)}><DeleteOutlineIcon fontSize="small" /></IconButton>}
          </Stack>
        ))}
        {!lines.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Fuel used for road tests or engine runs. It is kept out of trip fuel figures.</Typography>}
      </Stack>
      {canEdit && !closed && !form && <Button size="small" startIcon={<AddIcon />} onClick={() => setForm({ depotId: '', litres: '', pricePerLitre: '', odometer: '', stationName: '' })} sx={{ ...btn, mt: 1 }}>Record fuel</Button>}
      {form && (
        <Stack spacing={1} sx={{ mt: 1.25 }}>
          {(job.fuelDepots || []).length > 0 && (
            <TextField select size="small" label="Where from" value={form.depotId} onChange={(e) => setForm({ ...form, depotId: e.target.value })}
              helperText={form.depotId ? 'Taken out of depot stock at its average cost' : 'Bought (station, cash or card)'}>
              <MenuItem value="">Bought</MenuItem>
              {job.fuelDepots.map((d) => <MenuItem key={d.id} value={d.id}>{d.name} · {Math.round(Number(d.balanceL))} L in stock</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="number" label="Litres" value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} sx={{ flex: 1 }} />
            {!form.depotId && <TextField size="small" type="number" label="Price per litre" value={form.pricePerLitre} onChange={(e) => setForm({ ...form, pricePerLitre: e.target.value })} sx={{ flex: 1 }} />}
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="number" label="Odometer (optional)" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: e.target.value })} sx={{ flex: 1 }} />
            {!form.depotId && <TextField size="small" label="Where (optional)" value={form.stationName} onChange={(e) => setForm({ ...form, stationName: e.target.value })} sx={{ flex: 1 }} />}
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button variant="contained" disableElevation disabled={!(Number(form.litres) > 0) || (!form.depotId && form.pricePerLitre === '')} onClick={save} sx={btn}>Save</Button>
            <Button onClick={() => setForm(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
          </Stack>
        </Stack>
      )}
    </Panel>
  );
}

/** The insurance claim this repair is on, if any. */
export function InsuranceClaimBanner({ job }) {
  const c = job.insuranceClaim;
  if (!c) return null;
  return (
    <Alert severity="info" icon={<ShieldIcon />} sx={{ mb: 2, borderRadius: '14px' }}
      action={<Button size="small" href={`/compliance/insurance?claim=${c.id}`} sx={btn}>Open claim</Button>}>
      <strong>Insurance claim {c.number}</strong>{c.insurerClaimRef ? ` (insurer ref ${c.insurerClaimRef})` : ''} · {String(c.status).toLowerCase().replace(/_/g, ' ')}
      {(c.excess != null || c.approvedAmount != null) && (
        <Typography variant="body2">{[c.assessedAmount != null && `assessed ${money(c.assessedAmount, c.currency)}`, c.approvedAmount != null && `approved ${money(c.approvedAmount, c.currency)}`, c.excess != null && `excess ${money(c.excess, c.currency)}`].filter(Boolean).join(' · ')}</Typography>
      )}
      <Typography variant="caption" display="block">The claim uses this job card's estimate as the repair quotation and its costs as the repair cost.</Typography>
    </Alert>
  );
}

const STAGE_LABELS = {
  REPORTED: 'Reported', REVIEWED: 'Reviewed', ASSIGNED: 'Assigned', DIAGNOSIS: 'Diagnosis', AWAITING_APPROVAL: 'Awaiting approval',
  WAITING_FOR_PARTS: 'Waiting for parts', UNDER_REPAIR: 'Under repair', AWAITING_PAYMENT: 'Waiting for garage payment', COMPLETED: 'Awaiting SHEQ test', TESTING: 'SHEQ testing',
};

/** The company's job card rules: labour rate, estimate tolerance, the final inspection checklist and stage time limits. */
export function JobCardSettingsDialog({ companyId = null, onClose }) {
  const { toast } = useToast();
  const { data, loading } = useApiData('/workshop/settings/job-card', { params: companyId ? { companyId } : null });
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const v = f || (data ? { ...data, inspectionItems: (data.inspectionItems || []).map((i) => ({ ...i })), stageLimitsHours: { ...(data.stageLimitsHours || {}) } } : null);
  const set = (patch) => setF({ ...v, ...patch });
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/workshop/settings/job-card', {
        ...(companyId ? { companyId } : {}),
        labourRate: Number(v.labourRate) || 0, estimateTolerancePct: Number(v.estimateTolerancePct) || 0, requireFinalInspection: !!v.requireFinalInspection,
        inspectionItems: v.inspectionItems.filter((i) => String(i.label || '').trim()),
        stageLimitsHours: Object.fromEntries(Object.entries(v.stageLimitsHours).map(([k, h]) => [k, Number(h) || 0])),
      }, { _silent: true });
      toast.success('Job card settings saved'); onClose(true);
    } catch (e) { toast.error(errText(e, 'Could not save the settings')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={() => onClose(false)} maxWidth="sm" fullWidth PaperProps={paper}>
      <DialogTitle sx={{ fontWeight: 850 }}>Job card settings</DialogTitle>
      <DialogContent>
        {(loading || !v) ? <LinearProgress /> : (
          <Stack spacing={1.5} sx={{ pt: 1 }}>
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="number" label="Labour rate per hour" value={v.labourRate} onChange={(e) => set({ labourRate: e.target.value })} sx={{ flex: 1 }} />
              <TextField size="small" type="number" label="Estimate tolerance (%)" value={v.estimateTolerancePct} onChange={(e) => set({ estimateTolerancePct: e.target.value })} sx={{ flex: 1 }} helperText="Over this, the Workshop Manager is told" />
            </Stack>
            <FormControlLabel control={<Switch checked={!!v.requireFinalInspection} onChange={(e) => set({ requireFinalInspection: e.target.checked })} />} label="A passed final inspection is needed before a job goes to SHEQ" />
            <Typography sx={{ fontWeight: 800, fontSize: 14 }}>Final inspection checklist</Typography>
            {v.inspectionItems.map((it, n) => (
              <Stack key={it.code || n} direction="row" spacing={1} alignItems="center">
                <TextField size="small" fullWidth label={`Check ${n + 1}`} value={it.label} onChange={(e) => set({ inspectionItems: v.inspectionItems.map((x, k) => (k === n ? { ...x, label: e.target.value } : x)) })} />
                <IconButton size="small" aria-label={`Remove check ${n + 1}`} onClick={() => set({ inspectionItems: v.inspectionItems.filter((_, k) => k !== n) })}><DeleteOutlineIcon fontSize="small" /></IconButton>
              </Stack>
            ))}
            <Button size="small" startIcon={<AddIcon />} onClick={() => set({ inspectionItems: [...v.inspectionItems, { code: `ITEM_${Date.now()}`, label: '' }] })} sx={{ ...btn, alignSelf: 'flex-start' }}>Add a check</Button>
            <Typography sx={{ fontWeight: 800, fontSize: 14 }}>Time allowed in each stage (hours)</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: -1 }}>Over the limit, the stage's owners are told; at twice the limit, the General Manager and Operations too. 0 turns a stage off.</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' }, gap: 1 }}>
              {Object.keys(STAGE_LABELS).map((k) => (
                <TextField key={k} size="small" type="number" label={STAGE_LABELS[k]} value={v.stageLimitsHours[k] ?? ''} onChange={(e) => set({ stageLimitsHours: { ...v.stageLimitsHours, [k]: e.target.value } })} />
              ))}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={() => onClose(false)} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !v} onClick={save} sx={btn}>Save settings</Button>
      </DialogActions>
    </Dialog>
  );
}
