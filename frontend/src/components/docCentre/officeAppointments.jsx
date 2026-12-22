/*
 * E-Office Book Appointment: the free-slot picker (shared with the public
 * visitor page), the "Book appointment" dialog and the appointment drawer.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';

export const APPT_STATUS = {
  PENDING: { label: 'Waiting for answer', color: 'warning' }, ACCEPTED: { label: 'Confirmed', color: 'success' },
  PROPOSED: { label: 'New time suggested', color: 'info' }, DECLINED: { label: 'Declined', color: 'error' },
  CANCELLED: { label: 'Cancelled', color: 'secondary' }, COMPLETED: { label: 'Met', color: 'success' },
  NO_SHOW: { label: 'Did not come', color: 'error' }, EXPIRED: { label: 'Expired', color: 'secondary' },
};
export const MODE_LABEL = { IN_PERSON: 'In person', ONLINE: 'Online', PHONE: 'Phone call' };
export const when = (d) => new Date(d).toLocaleString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dayLabel = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
export function ApptStatusPill({ status }) { return <TonePill style={APPT_STATUS[status] || { label: status, color: 'primary' }} />; }

/** days = [{ date, slots: [{ start, time }] }]; value = chosen slot start. */
export function SlotPicker({ days, value, onChange, loading, emptyText = 'No free times in these days.' }) {
  const [day, setDay] = useState(null);
  useEffect(() => { setDay(days?.[0]?.date || null); }, [days]);
  if (loading) return <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={28} /></Box>;
  if (!days?.length) return <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{emptyText}</Typography>;
  const current = days.find((d) => d.date === day) || days[0];
  return (
    <Box>
      <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', pb: 1 }}>
        {days.map((d) => (
          <Chip key={d.date} label={`${dayLabel(d.date)} · ${d.slots.length}`} color={d.date === current.date ? 'primary' : 'default'} variant={d.date === current.date ? 'filled' : 'outlined'} onClick={() => setDay(d.date)} sx={{ fontWeight: 700, flexShrink: 0 }} />
        ))}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 0.75, mt: 0.5 }}>
        {current.slots.map((s) => (
          <Button key={s.start} size="small" variant={value === s.start ? 'contained' : 'outlined'} onClick={() => onChange(s.start)} sx={{ fontWeight: 800 }}>{s.time}</Button>
        ))}
      </Box>
    </Box>
  );
}

/** A colleague books one of someone's free slots. */
export function BookDialog({ open, onClose, onDone }) {
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [hosts, setHosts] = useState([]);
  const [host, setHost] = useState(null);
  const [slots, setSlots] = useState(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [form, setForm] = useState({ start: '', subject: '', purpose: '', mode: 'IN_PERSON' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (open) { setHost(null); setSlots(null); setForm({ start: '', subject: '', purpose: '', mode: 'IN_PERSON' }); setError(''); } }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => api.get('/doc-centre/appointments/hosts', { params: { q: q || undefined }, _silent: true }).then((r) => setHosts(r.data.data)).catch(() => setHosts([])), 300);
    return () => clearTimeout(t);
  }, [open, q]);
  useEffect(() => {
    if (!host) { setSlots(null); return; }
    setLoadingSlots(true); setForm((f) => ({ ...f, start: '' }));
    api.get(`/doc-centre/appointments/hosts/${host.id}/slots`, { params: { days: 14 }, _silent: true })
      .then((r) => setSlots(r.data.data)).catch((e) => setError(errorText(e, 'Could not load free times.'))).finally(() => setLoadingSlots(false));
  }, [host]);

  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.post('/doc-centre/appointments', { hostId: host.id, ...form }, { _silent: true });
      toast.success(`Request sent to ${host.name}`); onDone?.(); onClose();
    } catch (e) {
      setError(errorText(e, 'The request could not be sent.'));
      if (e?.response?.status === 409) setHost({ ...host }); // reload the free times
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" sx={documentDialogSx}>
      <DialogTitle>Book appointment</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Autocomplete options={hosts} value={host} onChange={(_e, v) => setHost(v)} filterOptions={(x) => x}
            getOptionLabel={(p) => p.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            onInputChange={(_e, v, reason) => { if (reason === 'input') setQ(v); }}
            renderOption={(props, p) => (<li {...props} key={p.id}><Box><Typography fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.department].filter(Boolean).join(' · ') || ' '}{p.bookable ? '' : ' · not taking appointments'}</Typography></Box></li>)}
            renderInput={(params) => <TextField {...params} label="Who do you want to see?" placeholder="Search by name or job" />} />
          {host && (
            <Box>
              <Typography variant="body2" fontWeight={800} sx={{ mb: 1 }}>Choose a free time{slots?.slotMinutes ? ` (${slots.slotMinutes} min)` : ''}</Typography>
              {slots && !slots.enabled ? <Alert severity="info">{host.name} is not taking appointments at the moment.</Alert>
                : <SlotPicker days={slots?.days} loading={loadingSlots} value={form.start} onChange={(start) => setForm({ ...form, start })} emptyText="No free times in the next two weeks." />}
              {slots?.location && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Usually meets at {slots.location}</Typography>}
            </Box>
          )}
          <TextField label="What is it about?" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required inputProps={{ maxLength: 200 }} />
          <TextField label="Details (optional)" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} multiline minRows={2} />
          <TextField select label="How" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            {Object.entries(MODE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !host || !form.start || !form.subject.trim()}>{busy ? 'Sending…' : 'Send request'}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** The appointment drawer: details and the answers each side can give. */
export function AppointmentPanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [a, setA] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null); // 'accept' | 'decline' | 'propose' | 'cancel'
  const [form, setForm] = useState({ note: '', location: '', meetingLink: '', start: '' });

  useEffect(() => {
    setA(null); setError(''); setMode(null);
    if (!id) return;
    api.get(`/doc-centre/appointments/${id}`, { _silent: true }).then((r) => setA(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the appointment.')));
  }, [id]);

  const post = async (path, body, done) => {
    setBusy(true); setError('');
    try { const r = await api.post(`/doc-centre/appointments/${id}/${path}`, body, { _silent: true }); setA(r.data.data); setMode(null); onChanged?.(); toast.success(done); }
    catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  const begin = (m) => { setMode(m); setForm({ note: '', location: a?.location || '', meetingLink: a?.meetingLink || '', start: '' }); };
  const can = a?.can || {};
  const other = a ? (a.role === 'HOST' ? a.requester : a.host) : null;

  return (
    <SidePanel open={!!id} onClose={onClose} title={a ? a.number : 'Appointment'} width={500}
      actions={a && !mode && (can.respond || can.answerProposal || can.cancel || can.close) ? (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ width: '100%' }}>
          {can.respond && <Button variant="contained" color="success" onClick={() => begin('accept')}>Accept</Button>}
          {can.respond && <Button variant="outlined" onClick={() => begin('propose')}>Suggest another time</Button>}
          {can.respond && <Button color="error" onClick={() => begin('decline')}>Decline</Button>}
          {can.answerProposal && <Button variant="contained" color="success" disabled={busy} onClick={() => post('answer', { accept: true }, 'New time accepted')}>Accept new time</Button>}
          {can.answerProposal && <Button color="error" disabled={busy} onClick={() => post('answer', { accept: false }, 'Appointment cancelled')}>Decline new time</Button>}
          {can.close && <Button variant="contained" disabled={busy} onClick={() => post('close', { outcome: 'COMPLETED' }, 'Recorded as met')}>We met</Button>}
          {can.close && <Button disabled={busy} onClick={() => post('close', { outcome: 'NO_SHOW' }, 'Recorded as did not come')}>Did not come</Button>}
          {can.cancel && !can.respond && <Button color="error" onClick={() => begin('cancel')}>Cancel appointment</Button>}
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!a && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {a && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 19, overflowWrap: 'anywhere' }}>{a.subject}</Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
              <ApptStatusPill status={a.status} />{a.external && <TonePill style={{ label: 'Visitor', color: 'info' }} />}
            </Stack>
          </Box>
          <Facts rows={[
            ['When', when(a.start)],
            a.status === 'PROPOSED' && ['Suggested', when(a.proposedStart)],
            [a.role === 'HOST' ? 'Visitor' : 'Seeing', other?.name],
            a.external && a.requester?.organisation && ['Organisation', a.requester.organisation],
            a.external && ['Contact', [a.requester?.email, a.requester?.phone].filter(Boolean).join(' · ')],
            ['How', MODE_LABEL[a.mode]], a.location && ['Where', a.location],
            a.meetingLink && ['Link', <a key="l" href={a.meetingLink} target="_blank" rel="noreferrer">{a.meetingLink}</a>],
            a.purpose && ['Details', a.purpose], a.responseNote && ['Note', a.responseNote], a.cancelReason && ['Why cancelled', a.cancelReason],
          ]} />
          {mode && (
            <Stack spacing={1.5} sx={{ p: 2, borderRadius: '14px', bgcolor: 'action.hover' }}>
              <Typography fontWeight={800}>{{ accept: 'Confirm the appointment', decline: 'Decline the request', propose: 'Suggest another time', cancel: 'Cancel the appointment' }[mode]}</Typography>
              {mode === 'accept' && <TextField size="small" label="Where" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />}
              {mode === 'accept' && a.mode === 'ONLINE' && <TextField size="small" label="Meeting link" value={form.meetingLink} onChange={(e) => setForm({ ...form, meetingLink: e.target.value })} />}
              {mode === 'propose' && <TextField size="small" type="datetime-local" label="New time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} InputLabelProps={{ shrink: true }} />}
              <TextField size="small" label={mode === 'cancel' ? 'Reason' : 'Note (optional)'} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} multiline minRows={2} />
              <Stack direction="row" spacing={1}>
                <Button variant="contained" color={['decline', 'cancel'].includes(mode) ? 'error' : 'primary'} disabled={busy || (mode === 'propose' && !form.start)}
                  onClick={() => (mode === 'cancel'
                    ? post('cancel', { reason: form.note }, 'Appointment cancelled')
                    : post('respond', { decision: { accept: 'ACCEPT', decline: 'DECLINE', propose: 'PROPOSE' }[mode], note: form.note, location: form.location, meetingLink: form.meetingLink, start: form.start ? new Date(form.start).toISOString() : undefined },
                      { accept: 'Appointment confirmed', decline: 'Request declined', propose: 'New time suggested' }[mode]))}>
                  {busy ? 'Saving…' : 'Confirm'}
                </Button>
                <Button onClick={() => setMode(null)} disabled={busy}>Back</Button>
              </Stack>
            </Stack>
          )}
        </Stack>
      )}
    </SidePanel>
  );
}
