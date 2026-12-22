/*
 * E-Office meetings: the schedule dialog (people, agenda, repeat, papers), the
 * meeting side panel (replies, papers, minutes and their review) and the
 * minutes editor (attendance, items, decisions, resolutions, action points).
 */
import { AiDraftButton, actionRows, minutesItems } from './aiDraft.jsx';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel,
  IconButton, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import LinkIcon from '@mui/icons-material/LinkRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { TASK_STATUS } from './officeTasks.jsx';
import { FilePicker, PeoplePicker, StoredFiles, day, dayTime, localInput } from './officeShared.jsx';

export const MEETING_STATUS = { SCHEDULED: { label: 'Scheduled', color: 'info' }, HELD: { label: 'Held', color: 'success' }, CANCELLED: { label: 'Cancelled', color: 'secondary' } };
export const MINUTES_STATUS = { NONE: { label: 'No minutes yet', color: 'secondary' }, DRAFT: { label: 'Minutes draft', color: 'warning' }, IN_REVIEW: { label: 'Minutes in review', color: 'info' }, APPROVED: { label: 'Minutes approved', color: 'success' } };
const RESPONSE = { PENDING: { label: 'No reply', color: 'secondary' }, ACCEPTED: { label: 'Attending', color: 'success' }, DECLINED: { label: 'Not attending', color: 'error' } };
const REPEAT = { '': 'Does not repeat', DAILY: 'Every day', WEEKLY: 'Every week', BIWEEKLY: 'Every two weeks', MONTHLY: 'Every month' };
const ATTENDANCE = { PRESENT: 'Present', APOLOGY: 'Apology', ABSENT: 'Absent' };
export const MeetingStatusPill = ({ m }) => (m.status === 'SCHEDULED' && new Date(m.end) < new Date() ? <TonePill style={{ label: 'Ended', color: 'secondary' }} /> : <TonePill style={MEETING_STATUS[m.status] || MEETING_STATUS.SCHEDULED} />);
export const ResponsePill = ({ value }) => <TonePill style={RESPONSE[value] || RESPONSE.PENDING} />;
export const MinutesPill = ({ value }) => <TonePill style={MINUTES_STATUS[value] || MINUTES_STATUS.NONE} />;

const plusHour = (v) => (v ? localInput(new Date(new Date(v).getTime() + 3600000)) : '');
const blankForm = () => {
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(9, 0, 0, 0);
  return { title: '', start: localInput(start), end: plusHour(start), location: '', onlineLink: '', repeat: '', count: 4, agenda: [{ title: '', presenter: '' }], guests: [] };
};

/** Schedule a meeting, or change one (pass meeting). */
export function MeetingDialog({ open, onClose, onDone, meeting }) {
  const { toast } = useToast();
  const [form, setForm] = useState(blankForm);
  const [people, setPeople] = useState([]);
  const [chair, setChair] = useState(null);
  const [secretary, setSecretary] = useState(null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [busyPeople, setBusyPeople] = useState([]);

  useEffect(() => {
    if (!open) return;
    setError(''); setFiles([]); setBusyPeople([]);
    if (meeting) {
      setForm({ title: meeting.title, start: localInput(meeting.start), end: localInput(meeting.end), location: meeting.location || '', onlineLink: meeting.onlineLink || '', repeat: '', count: 4, agenda: meeting.agenda?.length ? meeting.agenda : [{ title: '', presenter: '' }], guests: meeting.guests || [] });
      setPeople(meeting.participants.filter((p) => p.userId !== meeting.organizer?.id).map((p) => ({ id: p.userId, name: p.name, jobTitle: p.jobTitle })));
      setChair(meeting.chair); setSecretary(meeting.secretary);
    } else { setForm(blankForm()); setPeople([]); setChair(null); setSecretary(null); }
  }, [open, meeting]);

  // Who is already busy then.
  useEffect(() => {
    if (!open || !people.length || !form.start || !form.end) { setBusyPeople([]); return undefined; }
    const t = setTimeout(() => api.post('/doc-centre/meetings/clashes', { start: new Date(form.start).toISOString(), end: new Date(form.end).toISOString(), participantIds: people.map((p) => p.id), exceptId: meeting?.id }, { _silent: true })
      .then((r) => setBusyPeople(r.data.data.busy || [])).catch(() => setBusyPeople([])), 400);
    return () => clearTimeout(t);
  }, [open, people, form.start, form.end, meeting]);

  const setAgenda = (i, patch) => setForm({ ...form, agenda: form.agenda.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const save = async () => {
    setBusy(true); setError('');
    const fields = {
      title: form.title, start: new Date(form.start).toISOString(), end: new Date(form.end).toISOString(), location: form.location, onlineLink: form.onlineLink,
      agenda: form.agenda.filter((a) => a.title.trim()), guests: form.guests.filter((g) => g.name?.trim()),
      participantIds: people.map((p) => p.id), chairId: chair?.id || null, secretaryId: secretary?.id || null,
    };
    try {
      if (meeting) {
        await api.patch(`/doc-centre/meetings/${meeting.id}`, fields, { _silent: true });
        if (files.length) { const b = new FormData(); files.forEach((f) => b.append('files', f)); await api.post(`/doc-centre/meetings/${meeting.id}/files`, b, { _silent: true }); }
        toast.success('Meeting changed — everyone was told');
        onDone?.({ id: meeting.id });
      } else {
        const body = new FormData();
        for (const [k, v] of Object.entries(fields)) { if (v !== null && v !== '') body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v)); }
        if (form.repeat) { body.append('repeat', form.repeat); body.append('count', String(form.count)); }
        files.forEach((f) => body.append('files', f));
        const r = await api.post('/doc-centre/meetings', body, { _silent: true });
        const list = r.data.data.meetings;
        toast.success(list.length > 1 ? `${list.length} meetings scheduled — invitations sent` : 'Meeting scheduled — invitations sent');
        onDone?.(list[0]);
      }
      onClose();
    } catch (e) { setError(errorText(e, 'The meeting could not be saved.')); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="md" sx={documentDialogSx}>
      <DialogTitle>{meeting ? `Change ${meeting.number}` : 'Schedule a meeting'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required inputProps={{ maxLength: 200 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="datetime-local" label="Starts" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value, end: form.end && new Date(form.end) > new Date(e.target.value) ? form.end : plusHour(e.target.value) })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <TextField type="datetime-local" label="Ends" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          {!meeting && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Repeat" value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })} sx={{ flex: 1 }}>
                {Object.entries(REPEAT).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
              {form.repeat && <TextField type="number" label="How many meetings" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} inputProps={{ min: 2, max: 12 }} sx={{ flex: 1 }} helperText="2 to 12" />}
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Place" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} sx={{ flex: 1 }} placeholder="Boardroom, 2nd floor" />
            <TextField label="Online link" value={form.onlineLink} onChange={(e) => setForm({ ...form, onlineLink: e.target.value })} sx={{ flex: 1 }} placeholder="https://…" />
          </Stack>
          <PeoplePicker multiple label="Invite" value={people} onChange={setPeople} />
          {!!busyPeople.length && <Alert severity="warning">Busy then: {busyPeople.map((b) => `${b.name} (${b.why})`).join(', ')}</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <Box sx={{ flex: 1 }}><PeoplePicker label="Chair (approves the minutes)" value={chair} onChange={setChair} helperText="Empty: you chair it" /></Box>
            <Box sx={{ flex: 1 }}><PeoplePicker label="Secretary (writes the minutes)" value={secretary} onChange={setSecretary} helperText="Empty: you or the chair write them" /></Box>
          </Stack>
          <Box>
            <Typography fontWeight={800} sx={{ mb: 1 }}>Agenda</Typography>
            <Stack spacing={1}>
              {form.agenda.map((a, i) => (
                <Stack key={i} direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ width: 22, fontWeight: 800 }}>{i + 1}.</Typography>
                  <TextField size="small" placeholder="Item" value={a.title} onChange={(e) => setAgenda(i, { title: e.target.value })} sx={{ flex: 2 }} />
                  <TextField size="small" placeholder="Presenter" value={a.presenter || ''} onChange={(e) => setAgenda(i, { presenter: e.target.value })} sx={{ flex: 1 }} />
                  <IconButton aria-label="Remove item" onClick={() => setForm({ ...form, agenda: form.agenda.filter((_x, j) => j !== i) })}><DeleteIcon /></IconButton>
                </Stack>
              ))}
              <Button startIcon={<AddIcon />} onClick={() => setForm({ ...form, agenda: [...form.agenda, { title: '', presenter: '' }] })} sx={{ alignSelf: 'flex-start' }}>Add item</Button>
            </Stack>
          </Box>
          <Box>
            <Typography fontWeight={800} sx={{ mb: 1 }}>Guests from outside</Typography>
            <Stack spacing={1}>
              {form.guests.map((g, i) => (
                <Stack key={i} direction="row" spacing={1} alignItems="center">
                  <TextField size="small" placeholder="Name" value={g.name} onChange={(e) => setForm({ ...form, guests: form.guests.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} sx={{ flex: 1 }} />
                  <TextField size="small" placeholder="Organisation" value={g.organisation || ''} onChange={(e) => setForm({ ...form, guests: form.guests.map((x, j) => (j === i ? { ...x, organisation: e.target.value } : x)) })} sx={{ flex: 1 }} />
                  <IconButton aria-label="Remove guest" onClick={() => setForm({ ...form, guests: form.guests.filter((_x, j) => j !== i) })}><DeleteIcon /></IconButton>
                </Stack>
              ))}
              <Button startIcon={<AddIcon />} onClick={() => setForm({ ...form, guests: [...form.guests, { name: '', organisation: '' }] })} sx={{ alignSelf: 'flex-start' }}>Add guest</Button>
            </Stack>
          </Box>
          <FilePicker files={files} onChange={setFiles} max={10} label="Attach papers" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.title.trim() || !form.start || !form.end || (!form.location.trim() && !form.onlineLink.trim())}>{busy ? 'Saving…' : meeting ? 'Save and tell everyone' : 'Schedule and invite'}</Button>
      </DialogActions>
    </Dialog>
  );
}

const lines = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}${Math.random()}`);

/** Write the minutes: attendance, then one block per agenda item. */
export function MinutesDialog({ open, onClose, meeting, onSaved }) {
  const { toast } = useToast();
  const [items, setItems] = useState([]);
  const [notes, setNotes] = useState('');
  const [attendance, setAttendance] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !meeting) return;
    setError('');
    const m = meeting.minutes;
    setItems(m?.items?.length ? m.items.map((it) => ({ ...it, decisionsText: (it.decisions || []).join('\n'), resolutionsText: (it.resolutions || []).join('\n'), actions: (it.actions || []).map((a) => ({ ...a, dueDate: a.dueDate ? a.dueDate.slice(0, 10) : '' })) }))
      : (meeting.agenda?.length ? meeting.agenda : [{ title: '' }]).map((a, i) => ({ title: a.title, agendaIndex: meeting.agenda?.length ? i : null, discussion: '', decisionsText: '', resolutionsText: '', actions: [] })));
    setNotes(m?.notes || '');
    setAttendance(Object.fromEntries(meeting.participants.map((p) => [p.userId, p.attendance || (p.response === 'DECLINED' ? 'APOLOGY' : 'PRESENT')])));
  }, [open, meeting]);

  const setItem = (i, patch) => setItems(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const setAction = (i, k, patch) => setItem(i, { actions: items[i].actions.map((a, j) => (j === k ? { ...a, ...patch } : a)) });
  const save = async (submit) => {
    setBusy(true); setError('');
    try {
      const minutes = { notes, items: items.filter((it) => it.title.trim()).map((it) => ({ title: it.title, agendaIndex: it.agendaIndex ?? null, discussion: it.discussion, decisions: lines(it.decisionsText), resolutions: lines(it.resolutionsText), actions: it.actions.filter((a) => a.title.trim()).map((a) => ({ key: a.key, title: a.title, assigneeId: a.assigneeId, dueDate: a.dueDate || null })) })) };
      let r = await api.put(`/doc-centre/meetings/${meeting.id}/minutes`, { minutes, attendance }, { _silent: true });
      if (submit) r = await api.post(`/doc-centre/meetings/${meeting.id}/minutes/submit`, null, { _silent: true });
      toast.success(submit ? 'Minutes sent for review' : 'Minutes saved');
      onSaved?.(r.data.data);
      onClose();
    } catch (e) { setError(errorText(e, 'The minutes could not be saved.')); } finally { setBusy(false); }
  };
  if (!meeting) return null;
  const actionsMissingOwner = items.some((it) => it.actions.some((a) => a.title.trim() && !a.assigneeId));
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="lg" sx={documentDialogSx}>
      <DialogTitle>Minutes — {meeting.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {meeting.minutesStatus === 'IN_REVIEW' && <Alert severity="info">These minutes are in review. Your changes are shown to the reviewers at once.</Alert>}
          <Box>
            <Typography fontWeight={800} sx={{ mb: 1 }}>Attendance</Typography>
            <Stack spacing={0.75}>
              {meeting.participants.map((p) => (
                <Stack key={p.userId} direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ flex: 1 }} noWrap>{p.name}</Typography>
                  <TextField select size="small" value={attendance[p.userId] || 'PRESENT'} onChange={(e) => setAttendance({ ...attendance, [p.userId]: e.target.value })} sx={{ width: 160 }} inputProps={{ 'aria-label': `Attendance of ${p.name}` }}>
                    {Object.entries(ATTENDANCE).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                  </TextField>
                </Stack>
              ))}
            </Stack>
          </Box>
          <AiDraftButton kinds={['MINUTES', 'ACTION_POINTS']} agenda={(meeting.agenda || []).map((x) => x.title).filter(Boolean)}
            initialText={() => [notes, ...items.map((it) => [it.title, it.discussion].filter(Boolean).join(': '))].filter((x) => x && x.trim()).join('\n')}
            onUse={(r, kind) => {
              if (kind === 'MINUTES') {
                const drafted = minutesItems(r, meeting, newKey);
                const hasContent = items.some((it) => it.discussion?.trim() || it.decisionsText?.trim() || it.actions.length);
                setItems(hasContent ? [...items, ...drafted] : drafted);
                if (r.notes?.length) setNotes((n) => [n, ...r.notes.map((x) => `Check: ${x}`)].filter(Boolean).join('\n'));
              } else {
                const rows = actionRows(r, meeting, newKey);
                const last = items.length - 1;
                setItems(last < 0 ? [{ title: 'Action points', agendaIndex: null, discussion: '', decisionsText: '', resolutionsText: '', actions: rows }]
                  : items.map((it, j) => (j === last ? { ...it, actions: [...it.actions, ...rows] } : it)));
              }
            }} />
          {items.map((it, i) => (
            <Box key={i} sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: '14px' }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
                <Typography fontWeight={900}>{i + 1}.</Typography>
                <TextField size="small" fullWidth label="Item" value={it.title} onChange={(e) => setItem(i, { title: e.target.value })} />
                <IconButton aria-label="Remove item" onClick={() => setItems(items.filter((_x, j) => j !== i))}><DeleteIcon /></IconButton>
              </Stack>
              <Stack spacing={1.5}>
                <TextField label="Discussion" value={it.discussion || ''} onChange={(e) => setItem(i, { discussion: e.target.value })} multiline minRows={3} />
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
                  <TextField label="Decisions (one per line)" value={it.decisionsText} onChange={(e) => setItem(i, { decisionsText: e.target.value })} multiline minRows={2} sx={{ flex: 1 }} />
                  <TextField label="Resolutions (one per line)" value={it.resolutionsText} onChange={(e) => setItem(i, { resolutionsText: e.target.value })} multiline minRows={2} sx={{ flex: 1 }} />
                </Stack>
                <Typography variant="body2" fontWeight={800}>Action points</Typography>
                {it.actions.map((a, k) => (
                  <Stack key={a.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" placeholder="What must be done" value={a.title} onChange={(e) => setAction(i, k, { title: e.target.value })} sx={{ flex: 2 }} />
                    <TextField select size="small" label="By" value={a.assigneeId || ''} onChange={(e) => setAction(i, k, { assigneeId: e.target.value })} sx={{ flex: 1, minWidth: 160 }}>
                      {meeting.participants.map((p) => <MenuItem key={p.userId} value={p.userId}>{p.name}</MenuItem>)}
                    </TextField>
                    <TextField size="small" type="date" label="Due" value={a.dueDate || ''} onChange={(e) => setAction(i, k, { dueDate: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: 170 }} />
                    <IconButton aria-label="Remove action point" onClick={() => setItem(i, { actions: it.actions.filter((_x, j) => j !== k) })}><DeleteIcon /></IconButton>
                  </Stack>
                ))}
                <Button size="small" startIcon={<AddIcon />} onClick={() => setItem(i, { actions: [...it.actions, { key: newKey(), title: '', assigneeId: '', dueDate: '' }] })} sx={{ alignSelf: 'flex-start' }}>Add action point</Button>
              </Stack>
            </Box>
          ))}
          <Button startIcon={<AddIcon />} onClick={() => setItems([...items, { title: '', agendaIndex: null, discussion: '', decisionsText: '', resolutionsText: '', actions: [] }])} sx={{ alignSelf: 'flex-start' }}>Add item</Button>
          <TextField label="Other notes" value={notes} onChange={(e) => setNotes(e.target.value)} multiline minRows={2} />
          {actionsMissingOwner && <Alert severity="warning">Every action point needs someone to do it.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="outlined" onClick={() => save(false)} disabled={busy || actionsMissingOwner}>Save draft</Button>
        {meeting.minutesStatus !== 'IN_REVIEW' && <Button variant="contained" onClick={() => save(true)} disabled={busy || actionsMissingOwner || !items.some((it) => it.title.trim())}>Save and send for review</Button>}
      </DialogActions>
    </Dialog>
  );
}

function MinutesView({ m }) {
  if (!m.minutes?.items?.length) return <Typography variant="body2" color="text.secondary">No minutes yet.</Typography>;
  return (
    <Stack spacing={1.75}>
      {m.minutes.items.map((it, i) => (
        <Box key={i}>
          <Typography fontWeight={900}>{i + 1}. {it.title}</Typography>
          {it.discussion && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>{it.discussion}</Typography>}
          {!!it.decisions?.length && <><Typography variant="body2" fontWeight={800} sx={{ mt: 1 }}>Decisions</Typography><Box component="ul" sx={{ my: 0, pl: 3 }}>{it.decisions.map((d, k) => <li key={k}><Typography variant="body2">{d}</Typography></li>)}</Box></>}
          {!!it.resolutions?.length && <><Typography variant="body2" fontWeight={800} sx={{ mt: 1 }}>Resolutions</Typography><Box component="ol" sx={{ my: 0, pl: 3 }}>{it.resolutions.map((d, k) => <li key={k}><Typography variant="body2">{d}</Typography></li>)}</Box></>}
          {!!it.actions?.length && (
            <Stack spacing={0.75} sx={{ mt: 1 }}>
              <Typography variant="body2" fontWeight={800}>Action points</Typography>
              {it.actions.map((a) => (
                <Box key={a.key} sx={{ pl: 1.5, borderLeft: 3, borderColor: a.task?.status === 'DONE' ? 'success.main' : 'warning.main' }}>
                  <Typography variant="body2" fontWeight={700}>{a.title}</Typography>
                  <Typography variant="caption" color="text.secondary">{a.assignee?.name || '—'}{a.dueDate ? ` · due ${day(a.dueDate)}` : ''}</Typography>
                  {a.task && (
                    <Stack direction="row" spacing={1} alignItems="center">
                      <LinearProgress variant="determinate" value={a.task.progress} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                      <TonePill style={TASK_STATUS[a.task.status] || TASK_STATUS.TODO} />
                    </Stack>
                  )}
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      ))}
      {m.minutes.notes && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.minutes.notes}</Typography>}
    </Stack>
  );
}

/** The meeting drawer. */
export function MeetingPanel({ id, onClose, onChanged }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [m, setM] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [writing, setWriting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [wholeSeries, setWholeSeries] = useState(false);

  const load = () => api.get(`/doc-centre/meetings/${id}`, { _silent: true }).then((r) => setM(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the meeting.')));
  useEffect(() => { setM(null); setError(''); setNote(''); setCancelling(false); if (id) load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { const r = await fn(); if (r?.data?.data?.id) setM(r.data.data); else await load(); onChanged?.(); if (done) toast.success(done); setNote(''); return r; }
    catch (e) { setError(errorText(e, 'That did not work.')); return null; } finally { setBusy(false); }
  };
  const compose = async () => {
    const r = await run(() => api.post(`/doc-centre/meetings/${id}/minutes/compose`, null, { _silent: true }));
    if (r?.data?.data?.composedId) navigate(`/doc-centre/compose/${r.data.data.composedId}`);
  };
  const addPapers = (list) => { const b = new FormData(); Array.from(list).slice(0, 10).forEach((f) => b.append('files', f)); run(() => api.post(`/doc-centre/meetings/${id}/files`, b, { _silent: true }), 'Papers added'); };
  const can = m?.can || {};
  const reviewed = m ? m.participants.filter((p) => p.reviewedAt).length : 0;

  return (
    <SidePanel open={!!id} onClose={onClose} title={m ? m.number : 'Meeting'} width={620}
      actions={m && (can.respond || can.edit || can.writeMinutes || can.submitMinutes || can.reviewMinutes || can.approveMinutes || can.composeMinutes) ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          {(can.returnMinutes || cancelling) && <TextField size="small" fullWidth placeholder={cancelling ? 'Why it is cancelled (optional)' : 'What to fix (needed to send back)'} value={note} onChange={(e) => setNote(e.target.value)} />}
          {cancelling && m.seriesId && <FormControlLabel control={<Checkbox checked={wholeSeries} onChange={(e) => setWholeSeries(e.target.checked)} />} label="Also cancel the later meetings of this series" />}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.respond && m.myResponse !== 'ACCEPTED' && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/respond`, { response: 'ACCEPTED' }, { _silent: true }), 'You will attend')}>Attend</Button>}
            {can.respond && m.myResponse !== 'DECLINED' && <Button variant="outlined" color="error" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/respond`, { response: 'DECLINED' }, { _silent: true }), 'Organiser told you cannot attend')}>Cannot attend</Button>}
            {can.writeMinutes && <Button variant="contained" disabled={busy} onClick={() => setWriting(true)}>{m.minutesStatus === 'NONE' ? 'Write minutes' : 'Edit minutes'}</Button>}
            {can.submitMinutes && <Button variant="outlined" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/minutes/submit`, null, { _silent: true }), 'Sent for review')}>Send for review</Button>}
            {can.reviewMinutes && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/minutes/review`, null, { _silent: true }), 'Thank you — marked as reviewed')}>The minutes are right</Button>}
            {can.approveMinutes && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/minutes/approve`, null, { _silent: true }), 'Minutes approved — action points sent as tasks')}>Approve minutes</Button>}
            {can.returnMinutes && <Button color="error" disabled={busy || !note.trim()} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/minutes/return`, { note }, { _silent: true }), 'Sent back to the writer')}>Send back</Button>}
            {can.composeMinutes && <Button variant="outlined" disabled={busy} onClick={compose}>{m.minutesComposedId ? 'Open signed copy' : 'Prepare copy for signing'}</Button>}
            {can.edit && !cancelling && <Button variant="outlined" disabled={busy} onClick={() => setEditing(true)}>Change</Button>}
            {can.cancel && (cancelling
              ? <><Button color="error" variant="contained" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/meetings/${id}/cancel`, { reason: note || undefined, wholeSeries }, { _silent: true }), 'Meeting cancelled — everyone was told').then(() => setCancelling(false))}>Cancel meeting</Button><Button onClick={() => setCancelling(false)}>Keep it</Button></>
              : <Button color="error" disabled={busy} onClick={() => setCancelling(true)}>Cancel meeting</Button>)}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!m && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {m && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 20, overflowWrap: 'anywhere' }}>{m.title}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <MeetingStatusPill m={m} />{m.myResponse && can.respond && <ResponsePill value={m.myResponse} />}<MinutesPill value={m.minutesStatus} />
            </Stack>
          </Box>
          {m.status === 'CANCELLED' && <Alert severity="warning">Cancelled{m.cancelReason ? `: ${m.cancelReason}` : ''}</Alert>}
          <Facts rows={[
            ['When', `${dayTime(m.start)} – ${new Date(m.end).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`],
            ['Where', m.location || '—'],
            m.onlineLink && ['Online', <Button key="l" size="small" startIcon={<LinkIcon />} href={m.onlineLink} target="_blank" rel="noopener noreferrer" sx={{ px: 0 }}>Join</Button>],
            ['Organiser', m.organizer?.name], ['Chair', (m.chair || m.organizer)?.name], ['Secretary', m.secretary?.name || '—'],
            ['Replies', `${m.counts.accepted} attending · ${m.counts.declined} not · ${m.counts.pending} no reply`],
          ]} />
          {!!m.agenda.length && (
            <Box>
              <Typography variant="body2" fontWeight={800}>Agenda</Typography>
              <Box component="ol" sx={{ my: 0.5, pl: 3 }}>{m.agenda.map((a, i) => <li key={i}><Typography variant="body2">{a.title}{a.presenter ? ` — ${a.presenter}` : ''}</Typography></li>)}</Box>
            </Box>
          )}
          <Box>
            <Typography variant="body2" fontWeight={800}>People</Typography>
            <Stack spacing={0.5} sx={{ mt: 0.5 }}>
              {m.participants.map((p) => (
                <Stack key={p.userId} direction="row" justifyContent="space-between" spacing={1}>
                  <Typography variant="body2" noWrap>{p.name}</Typography>
                  <Stack direction="row" spacing={0.5}>{p.attendance ? <TonePill style={{ label: ATTENDANCE[p.attendance], color: p.attendance === 'PRESENT' ? 'success' : 'secondary' }} /> : <ResponsePill value={p.response} />}</Stack>
                </Stack>
              ))}
              {m.guests.map((g, i) => <Typography key={i} variant="body2" color="text.secondary">{g.name}{g.organisation ? ` (${g.organisation})` : ''} — guest</Typography>)}
            </Stack>
          </Box>
          <Box>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Typography variant="body2" fontWeight={800}>Papers</Typography>
              {can.addFiles && <Button size="small" component="label" startIcon={<AddIcon />}>Add<input hidden type="file" multiple onChange={(e) => addPapers(e.target.files || [])} /></Button>}
            </Stack>
            <StoredFiles files={m.files} urlOf={(f) => `/doc-centre/meetings/${id}/files/${f.index}`} onError={setError} />
          </Box>
          {m.minutesStatus !== 'NONE' && (
            <>
              <Divider />
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography fontWeight={900}>Minutes</Typography>
                {m.minutesStatus === 'IN_REVIEW' && <Typography variant="caption" color="text.secondary">Reviewed by {reviewed} of {m.participants.length}</Typography>}
                {m.minutesStatus === 'APPROVED' && <Typography variant="caption" color="text.secondary">Approved by {m.minutesApprovedBy?.name} · {day(m.minutesApprovedAt)}</Typography>}
              </Stack>
              <MinutesView m={m} />
            </>
          )}
        </Stack>
      )}
      <MeetingDialog open={editing} meeting={m} onClose={() => setEditing(false)} onDone={() => { load(); onChanged?.(); }} />
      <MinutesDialog open={writing} meeting={m} onClose={() => setWriting(false)} onSaved={(d) => { if (d?.id) setM(d); onChanged?.(); }} />
    </SidePanel>
  );
}
