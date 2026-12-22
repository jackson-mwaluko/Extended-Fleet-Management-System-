/*
 * E-Office resource booking: kinds and statuses, the booking dialog (with the
 * day's free and taken times), the booking side panel (move, cancel,
 * approve) and the resource set-up dialog for administrators.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel,
  Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { PeoplePicker, dayTime, stamp } from './officeShared.jsx';

export const KIND = {
  MEETING_ROOM: 'Meeting room', BOARDROOM: 'Boardroom', TRAINING_ROOM: 'Training room', PROJECTOR: 'Projector',
  PRESENTATION: 'Presentation equipment', EQUIPMENT: 'Shared equipment', VEHICLE: 'Pool vehicle', OTHER: 'Other',
};
export const RES_STATUS = {
  PENDING: { label: 'Waiting for approval', color: 'warning' }, CONFIRMED: { label: 'Booked', color: 'success' },
  REJECTED: { label: 'Not approved', color: 'error' }, CANCELLED: { label: 'Cancelled', color: 'secondary' },
};
export const ReservationStatusPill = ({ status }) => <TonePill style={RES_STATUS[status] || RES_STATUS.PENDING} />;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const REPEAT = { NONE: 'Does not repeat', DAILY: 'Every day', WEEKLY: 'Every week', BIWEEKLY: 'Every two weeks', MONTHLY: 'Every month' };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const time = (d) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** The instant of a local date and HH:mm (pure). */
export const at = (date, hhmm) => new Date(`${date}T${hhmm}:00`);

/** Booking a resource: when, what for, how many, repeat. Shows what is already taken that day. */
export function BookingDialog({ resource, open, onClose, onDone, meetingId }) {
  const { toast } = useToast();
  const vehicle = resource?.kind === 'VEHICLE';
  const [form, setForm] = useState({});
  const [taken, setTaken] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setError('');
    setForm({ title: '', date: today(), endDate: today(), from: '09:00', to: '10:00', attendees: '', notes: '', repeat: 'NONE', count: 4 });
  }, [open, resource?.id]);
  useEffect(() => {
    if (!open || !resource || !form.date) return;
    setTaken(null);
    api.get(`/doc-centre/resources/${resource.id}/availability`, { params: { date: form.date, days: vehicle ? 7 : 1 }, _silent: true })
      .then((r) => setTaken(r.data.data)).catch(() => setTaken({ taken: [] }));
  }, [open, resource, form.date, vehicle]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const start = form.date && form.from ? at(form.date, form.from) : null;
  const end = (vehicle ? form.endDate : form.date) && form.to ? at(vehicle ? form.endDate : form.date, form.to) : null;
  const clash = useMemo(() => (taken?.taken || []).find((t) => start && end && new Date(t.start) < end && new Date(t.end) > start), [taken, start, end]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/doc-centre/reservations', {
        resourceId: resource.id, title: form.title, notes: form.notes || undefined, attendees: form.attendees || undefined,
        startsAt: start.toISOString(), endsAt: end.toISOString(), repeat: form.repeat, count: Number(form.count) || undefined, meetingId,
      }, { _silent: true });
      const n = r.data.data.reservations.length;
      toast.success(r.data.data.status === 'PENDING' ? `Sent for approval${n > 1 ? ` (${n} bookings)` : ''}` : `Booked${n > 1 ? ` (${n} times)` : ''}`);
      onDone?.(r.data.data.reservations[0]); onClose();
    } catch (e) { setError(errorText(e, 'Could not book it.')); } finally { setBusy(false); }
  };
  if (!resource) return null;
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Book {resource.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {resource.needsApproval && <Alert severity="info">{resource.admin ? `${resource.admin.name} approves` : 'An administrator approves'} bookings of this {KIND[resource.kind]?.toLowerCase() || 'resource'}.</Alert>}
          {taken?.vehicle && <Alert severity="warning">{taken.vehicle}</Alert>}
          <TextField label="What it is for" required value={form.title || ''} onChange={set('title')} inputProps={{ maxLength: 200 }} />
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={vehicle ? 6 : 4}><TextField fullWidth type="date" label={vehicle ? 'Collect on' : 'Date'} value={form.date || ''} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate }))} InputLabelProps={{ shrink: true }} /></Grid>
            <Grid item xs={6} sm={vehicle ? 6 : 4}><TextField fullWidth type="time" label="From" value={form.from || ''} onChange={set('from')} InputLabelProps={{ shrink: true }} /></Grid>
            {vehicle && <Grid item xs={12} sm={6}><TextField fullWidth type="date" label="Return on" value={form.endDate || ''} onChange={set('endDate')} InputLabelProps={{ shrink: true }} /></Grid>}
            <Grid item xs={6} sm={vehicle ? 6 : 4}><TextField fullWidth type="time" label={vehicle ? 'Return by' : 'To'} value={form.to || ''} onChange={set('to')} InputLabelProps={{ shrink: true }} /></Grid>
          </Grid>
          <Typography variant="caption" color="text.secondary">
            Bookable {(resource.openDays || []).map((d) => WEEKDAYS[d]).join(', ')}{vehicle ? '' : `, ${resource.openFrom}–${resource.openTo}`}; at most {resource.maxHours} hours.
          </Typography>
          <Box>
            <Typography variant="body2" fontWeight={800} gutterBottom>Already taken{vehicle ? ' this week' : ' that day'}</Typography>
            {!taken ? <CircularProgress size={18} /> : !taken.taken.length ? <Typography variant="body2" color="success.main">Nothing — it is free.</Typography> : (
              <Stack spacing={0.5}>
                {taken.taken.map((t, i) => (
                  <Typography key={i} variant="body2" color={t.kind === 'UNAVAILABLE' ? 'error.main' : 'text.secondary'}>
                    {vehicle ? `${stamp(t.start)} – ${stamp(t.end)}` : `${time(t.start)} – ${time(t.end)}`} · {t.kind === 'UNAVAILABLE' ? `Unavailable: ${t.title}` : `${t.title}${t.by ? ` (${t.by})` : ''}${t.status === 'PENDING' ? ' — waiting for approval' : ''}`}
                  </Typography>
                ))}
              </Stack>
            )}
            {clash && <Alert severity="warning" sx={{ mt: 1 }}>The time you chose overlaps a booking or unavailable time.</Alert>}
          </Box>
          <Grid container spacing={1.5}>
            {!vehicle && <Grid item xs={12} sm={4}><TextField fullWidth type="number" label="People" value={form.attendees || ''} onChange={set('attendees')} inputProps={{ min: 1, max: resource.capacity || undefined }} helperText={resource.capacity ? `Holds ${resource.capacity}` : ' '} /></Grid>}
            <Grid item xs={12} sm={vehicle ? 8 : 5}><TextField select fullWidth label="Repeat" value={form.repeat || 'NONE'} onChange={set('repeat')}>{Object.entries(REPEAT).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}</TextField></Grid>
            {form.repeat !== 'NONE' && <Grid item xs={12} sm={vehicle ? 4 : 3}><TextField fullWidth type="number" label="Times" value={form.count} onChange={set('count')} inputProps={{ min: 2, max: 12 }} /></Grid>}
          </Grid>
          <TextField label="Notes (optional)" multiline minRows={2} value={form.notes || ''} onChange={set('notes')} inputProps={{ maxLength: 1000 }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.title?.trim() || !start || !end || !!clash}>{resource.needsApproval ? 'Ask to book' : 'Book'}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** One booking: details, move, cancel, approve or turn down. */
export function ReservationPanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [b, setB] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [moving, setMoving] = useState(null);
  useEffect(() => {
    setB(null); setError(''); setNote(''); setMoving(null);
    if (!id) return;
    api.get(`/doc-centre/reservations/${id}`, { _silent: true }).then((r) => setB(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the booking.')));
  }, [id]);
  const reload = () => api.get(`/doc-centre/reservations/${id}`, { _silent: true }).then((r) => setB(r.data.data)).catch(() => null);
  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { await fn(); await reload(); onChanged?.(); if (done) toast.success(done); setNote(''); setMoving(null); return true; }
    catch (e) { setError(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };
  const can = b?.can || {};
  const local = (d) => new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return (
    <SidePanel open={!!id} onClose={onClose} title={b ? b.number : 'Booking'} width={520}
      actions={b && (can.cancel || can.decide || can.reschedule) ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          {(can.decide || can.cancel) && <TextField size="small" fullWidth value={note} onChange={(e) => setNote(e.target.value)} placeholder={can.decide ? 'Note (needed to turn it down)' : 'Reason (optional; needed for someone else\'s booking)'} />}
          {moving && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="datetime-local" label="Start" value={moving.start} onChange={(e) => setMoving((m) => ({ ...m, start: e.target.value }))} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
              <TextField size="small" type="datetime-local" label="End" value={moving.end} onChange={(e) => setMoving((m) => ({ ...m, end: e.target.value }))} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            </Stack>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.decide && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/reservations/${id}/decide`, { approve: true, note: note || undefined, wholeSeries: !!b.seriesId }, { _silent: true }), 'Approved — they were told')}>Approve{b.seriesId ? ' all' : ''}</Button>}
            {can.decide && <Button color="error" disabled={busy || !note.trim()} onClick={() => run(() => api.post(`/doc-centre/reservations/${id}/decide`, { approve: false, note, wholeSeries: !!b.seriesId }, { _silent: true }), 'Turned down')}>Turn down</Button>}
            {can.reschedule && !moving && <Button variant="outlined" disabled={busy} onClick={() => setMoving({ start: local(b.startsAt), end: local(b.endsAt) })}>Move</Button>}
            {moving && <Button variant="contained" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/reservations/${id}/move`, { startsAt: new Date(moving.start).toISOString(), endsAt: new Date(moving.end).toISOString() }, { _silent: true }), 'Moved')}>Save the new time</Button>}
            {can.cancel && <Button color="error" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/reservations/${id}/cancel`, { reason: note || undefined }, { _silent: true }), 'Cancelled')}>Cancel booking</Button>}
            {can.cancel && b.seriesId && <Button color="error" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/reservations/${id}/cancel`, { reason: note || undefined, wholeSeries: true }, { _silent: true }), 'This and later bookings cancelled')}>Cancel this and later</Button>}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!b && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {b && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 19, overflowWrap: 'anywhere' }}>{b.resource?.name}: {b.title}</Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 1 }}><ReservationStatusPill status={b.status} /><TonePill style={{ label: KIND[b.resource?.kind] || 'Resource', color: 'info' }} /></Stack>
          </Box>
          <Facts rows={[
            ['When', `${dayTime(b.startsAt)} – ${b.resource?.kind === 'VEHICLE' ? dayTime(b.endsAt) : time(b.endsAt)}`], ['Where', b.resource?.location || '—'],
            ['Booked by', b.by?.name], b.attendees && ['People', b.attendees], ['Administrator', b.resource?.admin?.name || 'Resource administrators'],
            b.decidedBy && ['Decided by', `${b.decidedBy.name}${b.decidedAt ? `, ${stamp(b.decidedAt)}` : ''}`], b.decisionNote && ['Note', b.decisionNote],
            b.cancelledBy && ['Cancelled by', `${b.cancelledBy.name}${b.cancelReason ? ` — ${b.cancelReason}` : ''}`], b.seriesId && ['Repeats', 'Part of a series'],
          ]} />
          {b.notes && <><Divider /><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{b.notes}</Typography></>}
        </Stack>
      )}
    </SidePanel>
  );
}

const EMPTY = { kind: 'MEETING_ROOM', name: '', location: '', capacity: '', description: '', facilities: [], needsApproval: false, openFrom: '08:00', openTo: '18:00', openDays: [1, 2, 3, 4, 5], maxHours: 4, active: true, vehicleId: '', admin: null };

/** Adding or changing a resource (administrators). */
export function ResourceDialog({ open, resource, options, onClose, onDone }) {
  const { toast } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [facility, setFacility] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setError(''); setFacility('');
    setForm(resource ? { ...EMPTY, ...resource, capacity: resource.capacity ?? '', vehicleId: resource.vehicleId || '', admin: resource.admin || null } : EMPTY);
  }, [open, resource]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const vehicle = form.kind === 'VEHICLE';
  const save = async () => {
    setBusy(true); setError('');
    const body = {
      kind: form.kind, name: form.name, location: form.location, capacity: form.capacity === '' ? null : Number(form.capacity), description: form.description,
      facilities: form.facilities, needsApproval: form.needsApproval, openFrom: form.openFrom, openTo: form.openTo, openDays: form.openDays,
      maxHours: Number(form.maxHours), active: form.active, adminId: form.admin?.id || null, vehicleId: vehicle ? form.vehicleId : undefined,
    };
    try {
      const r = resource ? await api.patch(`/doc-centre/resources/${resource.id}`, body, { _silent: true }) : await api.post('/doc-centre/resources', body, { _silent: true });
      toast.success(resource ? 'Saved' : 'Added — people can book it now'); onDone?.(r.data.data); onClose();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{resource ? `Change ${resource.name}` : 'Add a room or resource'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Kind" value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value, maxHours: e.target.value === 'VEHICLE' ? 72 : f.maxHours }))}>{Object.entries(KIND).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}</TextField>
          {vehicle && (
            <TextField select label="Fleet vehicle" required value={form.vehicleId} onChange={set('vehicleId')} helperText="Pool vehicles come from Fleet: Fleet's status and trips decide when it is free.">
              {(options?.vehicles || []).map((v) => <MenuItem key={v.id} value={v.id}>{v.registrationNumber}{v.make ? ` · ${v.make} ${v.model || ''}` : ''} ({String(v.status).toLowerCase().replace(/_/g, ' ')})</MenuItem>)}
            </TextField>
          )}
          <TextField label="Name" required={!vehicle} value={form.name} onChange={set('name')} inputProps={{ maxLength: 120 }} helperText={vehicle ? 'Leave empty to use the registration' : ' '} />
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={8}><TextField fullWidth label="Location" value={form.location || ''} onChange={set('location')} placeholder="e.g. Head office, 2nd floor" /></Grid>
            <Grid item xs={12} sm={4}><TextField fullWidth type="number" label={vehicle ? 'Seats' : 'Capacity'} value={form.capacity} onChange={set('capacity')} inputProps={{ min: 1 }} /></Grid>
          </Grid>
          <Box>
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Facilities" value={facility} onChange={(e) => setFacility(e.target.value)} placeholder="e.g. Screen, Video call, Whiteboard" sx={{ flex: 1 }}
                onKeyDown={(e) => { if (e.key === 'Enter' && facility.trim()) { e.preventDefault(); setForm((f) => ({ ...f, facilities: [...new Set([...f.facilities, facility.trim()])] })); setFacility(''); } }} />
              <Button disabled={!facility.trim()} onClick={() => { setForm((f) => ({ ...f, facilities: [...new Set([...f.facilities, facility.trim()])] })); setFacility(''); }}>Add</Button>
            </Stack>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>{form.facilities.map((x) => <Chip key={x} size="small" label={x} onDelete={() => setForm((f) => ({ ...f, facilities: f.facilities.filter((y) => y !== x) }))} />)}</Stack>
          </Box>
          <Box>
            <Typography variant="body2" fontWeight={800}>Can be booked on</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {WEEKDAYS.map((w, i) => <FormControlLabel key={w} control={<Checkbox size="small" checked={form.openDays.includes(i)} onChange={(e) => setForm((f) => ({ ...f, openDays: e.target.checked ? [...f.openDays, i].sort() : f.openDays.filter((d) => d !== i) }))} />} label={w} />)}
            </Stack>
          </Box>
          <Grid container spacing={1.5}>
            {!vehicle && <Grid item xs={6} sm={4}><TextField fullWidth type="time" label="From" value={form.openFrom} onChange={set('openFrom')} InputLabelProps={{ shrink: true }} /></Grid>}
            {!vehicle && <Grid item xs={6} sm={4}><TextField fullWidth type="time" label="To" value={form.openTo} onChange={set('openTo')} InputLabelProps={{ shrink: true }} /></Grid>}
            <Grid item xs={12} sm={vehicle ? 12 : 4}><TextField fullWidth type="number" label="Longest booking (hours)" value={form.maxHours} onChange={set('maxHours')} inputProps={{ min: 1, max: 336 }} /></Grid>
          </Grid>
          <PeoplePicker label="Responsible administrator" value={form.admin} onChange={(admin) => setForm((f) => ({ ...f, admin }))} helperText="Approves bookings (if needed) and can mark it unavailable" />
          <FormControlLabel control={<Switch checked={form.needsApproval} onChange={(e) => setForm((f) => ({ ...f, needsApproval: e.target.checked }))} />} label="Bookings need the administrator's approval" />
          {resource && <FormControlLabel control={<Switch checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />} label="People can book it" />}
          <TextField label="Description (optional)" multiline minRows={2} value={form.description || ''} onChange={set('description')} inputProps={{ maxLength: 1000 }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || (!vehicle && !form.name.trim()) || (vehicle && !form.vehicleId)}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Marking a resource unavailable (maintenance etc.). Bookings inside it are cancelled. */
export function UnavailableDialog({ resource, open, onClose, onDone }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ start: '', end: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setForm({ start: '', end: '', reason: '' }); setError(''); } }, [open]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post(`/doc-centre/resources/${resource.id}/unavailable`, { startsAt: new Date(form.start).toISOString(), endsAt: new Date(form.end).toISOString(), reason: form.reason }, { _silent: true });
      toast.success(r.data.data.cancelled ? `Marked unavailable — ${r.data.data.cancelled} booking(s) cancelled and their people told` : 'Marked unavailable');
      onDone?.(); onClose();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  if (!resource) return null;
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{resource.name} unavailable</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField type="datetime-local" label="From" value={form.start} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <TextField type="datetime-local" label="To" value={form.end} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <TextField label="Why" required value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. Maintenance, repairs, reserved for the board" inputProps={{ maxLength: 300 }} />
          <Alert severity="warning">Bookings in this time are cancelled and the people who made them are told.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color="warning" disableElevation onClick={save} disabled={busy || !form.start || !form.end || !form.reason.trim()}>Mark unavailable</Button>
      </DialogActions>
    </Dialog>
  );
}
