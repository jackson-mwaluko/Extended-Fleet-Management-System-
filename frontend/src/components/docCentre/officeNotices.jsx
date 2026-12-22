/*
 * E-Office memos, circulars and announcements: the kinds and statuses, the
 * write/edit dialog (audience, acknowledgement, publish and expiry dates,
 * files) and the side panel (read, acknowledge, approve, withdraw, register).
 */
import { AiDraftButton } from './aiDraft.jsx';
import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ROLE_LABELS } from '../../utils/roleLadder.js';
import { Facts, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { FilePicker, PeoplePicker, StoredFiles, day, localInput, stamp } from './officeShared.jsx';

export const NOTICE_KIND = {
  MEMO: { label: 'Memo', color: 'primary' }, DIRECTIVE: { label: 'Management directive', color: 'error' },
  CIRCULAR: { label: 'Circular', color: 'info' }, DEPARTMENT_NOTICE: { label: 'Department notice', color: 'secondary' },
  ANNOUNCEMENT: { label: 'Announcement', color: 'success' }, URGENT: { label: 'Urgent', color: 'error' },
};
export const NOTICE_STATUS = {
  DRAFT: { label: 'Draft', color: 'secondary' }, PENDING_APPROVAL: { label: 'Waiting for approval', color: 'warning' },
  SCHEDULED: { label: 'Scheduled', color: 'info' }, PUBLISHED: { label: 'Published', color: 'success' },
  REJECTED: { label: 'Sent back', color: 'error' }, WITHDRAWN: { label: 'Withdrawn', color: 'secondary' },
};
export const KindPill = ({ kind }) => <TonePill style={NOTICE_KIND[kind] || NOTICE_KIND.MEMO} />;
export const NoticeStatusPill = ({ status, expired }) => <TonePill style={expired && status === 'PUBLISHED' ? { label: 'Expired', color: 'secondary' } : NOTICE_STATUS[status] || NOTICE_STATUS.DRAFT} />;

const EMPTY = { kind: 'MEMO', title: '', body: '', requiresAck: false, publishAt: '', expiresAt: '', audience: { everyone: true, departmentIds: [], roles: [], userIds: [], myTeam: false } };

/** Who it reaches, in words. */
export function audienceText(a = {}, departments = []) {
  if (a.everyone) return 'Everyone in the company';
  const parts = [];
  if (a.departmentIds?.length) parts.push(a.departmentIds.map((id) => departments.find((d) => d.id === id)?.name || 'a department').join(', '));
  if (a.roles?.length) parts.push(a.roles.map((r) => ROLE_LABELS[r] || r).join(', '));
  if (a.myTeam) parts.push('the writer’s team');
  if (a.userIds?.length) parts.push(`${a.userIds.length} named ${a.userIds.length === 1 ? 'person' : 'people'}`);
  return parts.join(' · ') || '—';
}

/** Write a new notice, or change a draft (pass notice). */
export function NoticeDialog({ open, onClose, onDone, notice }) {
  const { toast } = useToast();
  const [opts, setOpts] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [people, setPeople] = useState([]);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError(''); setFiles([]); setPeople([]);
    setForm(notice ? {
      kind: notice.kind, title: notice.title, body: notice.body, requiresAck: notice.requiresAck,
      publishAt: localInput(notice.publishAt), expiresAt: localInput(notice.expiresAt),
      audience: { everyone: false, departmentIds: [], roles: [], userIds: [], myTeam: false, ...(notice.audience || {}) },
    } : EMPTY);
    api.get('/doc-centre/notices/options', { _silent: true }).then((r) => setOpts(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the options.')));
  }, [open, notice]);

  const a = form.audience;
  const setA = (patch) => setForm({ ...form, audience: { ...a, ...patch } });
  const save = async () => {
    setBusy(true); setError('');
    const audience = { ...a, userIds: [...new Set([...(a.userIds || []), ...people.map((p) => p.id)])] };
    try {
      let r;
      const fields = { kind: form.kind, title: form.title, body: form.body, requiresAck: form.requiresAck, publishAt: form.publishAt ? new Date(form.publishAt).toISOString() : null, expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null };
      if (notice) {
        r = await api.patch(`/doc-centre/notices/${notice.id}`, { ...fields, audience }, { _silent: true });
        if (files.length) {
          const body = new FormData();
          files.forEach((f) => body.append('files', f));
          r = await api.post(`/doc-centre/notices/${notice.id}/files`, body, { _silent: true });
        }
      } else {
        const body = new FormData();
        Object.entries(fields).forEach(([k, v]) => { if (v !== null && v !== undefined) body.append(k, String(v)); });
        body.append('audience', JSON.stringify(audience));
        files.forEach((f) => body.append('files', f));
        r = await api.post('/doc-centre/notices', body, { _silent: true });
      }
      toast.success(notice ? 'Draft saved' : 'Draft saved — send it when ready');
      onDone?.(r.data.data);
      onClose();
    } catch (e) { setError(errorText(e, 'It could not be saved.')); } finally { setBusy(false); }
  };
  const hasAudience = a.everyone || a.departmentIds.length || a.roles.length || a.userIds.length || a.myTeam || people.length;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="md" sx={documentDialogSx}>
      <DialogTitle>{notice ? `Change ${notice.number}` : 'Write a memo or circular'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {opts && !opts.isPublisher && <Alert severity="info">After you save the draft, send it to a publisher or your manager to approve. Directives, circulars and notices for everyone need a publisher.</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, requiresAck: e.target.value === 'DIRECTIVE' ? true : form.requiresAck })} sx={{ minWidth: 220 }}>
              {Object.entries(NOTICE_KIND).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}
            </TextField>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required fullWidth inputProps={{ maxLength: 200 }} />
          </Stack>
          <TextField label="Text" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required multiline minRows={8} helperText="Leave a blank line between paragraphs." />
          <AiDraftButton kinds={['MEMO', 'IMPROVE']} initialText={() => form.body}
            onUse={(r) => setForm((f) => ({ ...f, body: (r.paragraphs || []).join('\n\n'), title: f.title.trim() || !r.title ? f.title : r.title.slice(0, 200) }))} />
          <Box>
            <Typography fontWeight={800} sx={{ mb: 1 }}>Who is it for?</Typography>
            <FormControlLabel control={<Checkbox checked={a.everyone} onChange={(e) => setA({ everyone: e.target.checked })} />} label="Everyone in the company" />
            {!a.everyone && (
              <Stack spacing={1.5} sx={{ mt: 1 }}>
                <Autocomplete multiple options={opts?.departments || []} value={(opts?.departments || []).filter((d) => a.departmentIds.includes(d.id))}
                  onChange={(_e, v) => setA({ departmentIds: v.map((d) => d.id) })} getOptionLabel={(d) => d.name} isOptionEqualToValue={(x, y) => x.id === y.id}
                  renderInput={(params) => <TextField {...params} label="Departments" />} />
                <Autocomplete multiple options={Object.keys(ROLE_LABELS)} value={a.roles} onChange={(_e, v) => setA({ roles: v })} getOptionLabel={(r) => ROLE_LABELS[r] || r}
                  renderInput={(params) => <TextField {...params} label="Roles" />} />
                <PeoplePicker multiple label="Named people" value={people} onChange={setPeople} helperText={a.userIds.length ? `${a.userIds.length} already chosen` : undefined} />
                <FormControlLabel control={<Checkbox checked={a.myTeam} onChange={(e) => setA({ myTeam: e.target.checked })} />} label="My team" />
              </Stack>
            )}
          </Box>
          <FormControlLabel control={<Checkbox checked={form.requiresAck} onChange={(e) => setForm({ ...form, requiresAck: e.target.checked })} />} label="Each person must acknowledge that they have read it" />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField type="datetime-local" label="Publish on (optional)" value={form.publishAt} onChange={(e) => setForm({ ...form, publishAt: e.target.value })} InputLabelProps={{ shrink: true }} helperText="Empty: as soon as it is sent (and approved)" sx={{ flex: 1 }} />
            <TextField type="datetime-local" label="Stops showing on (optional)" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          <FilePicker files={files} onChange={setFiles} max={10} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.title.trim() || !form.body.trim() || !hasAudience}>{busy ? 'Saving…' : 'Save draft'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function Register({ id }) {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('pending');
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null);
    api.get(`/doc-centre/notices/${id}/register`, { params: { filter }, _silent: true }).then((r) => setData(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the register.')));
  }, [id, filter]);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>;
  const t = data.totals;
  const done = data.requiresAck ? t.acknowledged : t.read;
  return (
    <Stack spacing={1.5}>
      <Box>
        <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={800}>{data.requiresAck ? 'Acknowledged' : 'Read'}</Typography><Typography variant="body2" fontWeight={800}>{done} of {t.reached}</Typography></Stack>
        <LinearProgress variant="determinate" value={t.reached ? (done / t.reached) * 100 : 0} sx={{ height: 8, borderRadius: 4, mt: 0.75 }} />
        <Typography variant="caption" color="text.secondary">Read by {t.read}{data.requiresAck ? ` · acknowledged by ${t.acknowledged}` : ''}</Typography>
      </Box>
      {data.departments.length > 1 && (
        <Table size="small">
          <TableHead><TableRow><TableCell>Department</TableCell><TableCell align="right">Reached</TableCell><TableCell align="right">Read</TableCell>{data.requiresAck && <TableCell align="right">Acknowledged</TableCell>}</TableRow></TableHead>
          <TableBody>{data.departments.map((d) => <TableRow key={d.department}><TableCell>{d.department}</TableCell><TableCell align="right">{d.reached}</TableCell><TableCell align="right">{d.read}</TableCell>{data.requiresAck && <TableCell align="right">{d.acknowledged}</TableCell>}</TableRow>)}</TableBody>
        </Table>
      )}
      <TextField select size="small" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ maxWidth: 240 }}>
        <MenuItem value="pending">{data.requiresAck ? 'Not acknowledged yet' : 'Not read yet'}</MenuItem>
        <MenuItem value="done">{data.requiresAck ? 'Acknowledged' : 'Read'}</MenuItem>
        <MenuItem value="all">Everyone</MenuItem>
      </TextField>
      {data.people.length ? data.people.map((p) => (
        <Stack key={p.userId} direction="row" justifyContent="space-between" spacing={1}>
          <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={700} noWrap>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.department].filter(Boolean).join(' · ')}</Typography></Box>
          <Typography variant="caption" color={p.acknowledgedAt || (!data.requiresAck && p.readAt) ? 'success.main' : 'text.secondary'} sx={{ whiteSpace: 'nowrap' }}>
            {p.acknowledgedAt ? `Acknowledged ${stamp(p.acknowledgedAt)}` : p.readAt ? `Read ${stamp(p.readAt)}` : p.reminders ? `Reminded ${p.reminders}×` : 'Not opened'}
          </Typography>
        </Stack>
      )) : <Typography variant="body2" color="text.secondary">Nobody here.</Typography>}
    </Stack>
  );
}

/** The notice drawer: text, files, acknowledgement and, for the writer and approver, the workflow and register. */
export function NoticePanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [n, setN] = useState(null);
  const [opts, setOpts] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [approverId, setApproverId] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [showRegister, setShowRegister] = useState(false);

  const load = () => api.get(`/doc-centre/notices/${id}`, { _silent: true }).then((r) => setN(r.data.data)).catch((e) => setError(errorText(e, 'Could not open it.')));
  useEffect(() => {
    setN(null); setError(''); setNote(''); setApproverId(''); setShowRegister(false);
    if (id) load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if ((n?.can?.submit || n?.can?.register) && !opts) api.get('/doc-centre/notices/options', { _silent: true }).then((r) => setOpts(r.data.data)).catch(() => null);
  }, [n, opts]);

  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { const r = await fn(); if (r?.data?.data?.id) setN(r.data.data); onChanged?.(); if (done) toast.success(done); setNote(''); return true; }
    catch (e) { setError(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };
  const can = n?.can || {};
  return (
    <SidePanel open={!!id} onClose={onClose} title={n ? n.number : 'Notice'} width={600}
      actions={n && (can.acknowledge || can.submit || can.decide || can.withdraw) ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          {(can.decide || can.withdraw) && <TextField size="small" fullWidth placeholder={can.decide ? 'Note to the writer (needed to send back)' : 'Why it is withdrawn (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />}
          {can.submit && opts && !opts.isPublisher && (
            <TextField select size="small" label="Send for approval to" value={approverId} onChange={(e) => setApproverId(e.target.value)}>
              {(opts.approvers || []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}{p.jobTitle ? ` — ${p.jobTitle}` : ''}{p.publisher ? '' : ' (manager)'}</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.acknowledge && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/notices/${id}/acknowledge`, null, { _silent: true }), 'Acknowledged')}>I have read and understood</Button>}
            {can.submit && <Button variant="contained" disabled={busy || (opts && !opts.isPublisher && !approverId)} onClick={() => run(() => api.post(`/doc-centre/notices/${id}/submit`, { approverId: approverId || undefined }, { _silent: true }), opts?.isPublisher ? 'Sent' : 'Sent for approval')}>{opts?.isPublisher ? (n.publishAt && new Date(n.publishAt) > new Date() ? 'Schedule' : 'Publish now') : 'Send for approval'}</Button>}
            {can.edit && <Button variant="outlined" disabled={busy} onClick={() => setEditing(true)}>Change</Button>}
            {can.edit && n.status === 'DRAFT' && <Button color="error" disabled={busy} onClick={() => run(async () => { await api.delete(`/doc-centre/notices/${id}`, { _silent: true }); onClose(); }, 'Draft deleted')}>Delete</Button>}
            {can.decide && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/notices/${id}/decide`, { approve: true, note: note || undefined }, { _silent: true }), 'Approved')}>Approve</Button>}
            {can.decide && <Button color="error" disabled={busy || !note.trim()} onClick={() => run(() => api.post(`/doc-centre/notices/${id}/decide`, { approve: false, note }, { _silent: true }), 'Sent back')}>Send back</Button>}
            {can.withdraw && <Button color="error" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/notices/${id}/withdraw`, { note: note || undefined }, { _silent: true }), 'Withdrawn')}>Withdraw</Button>}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!n && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {n && (
        <Stack spacing={2}>
          <Box>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              <KindPill kind={n.kind} />
              {(can.register || n.status !== 'PUBLISHED') && <NoticeStatusPill status={n.status} expired={n.expired} />}
              {n.requiresAck && (n.mine?.acknowledgedAt ? <TonePill style={{ label: `Acknowledged ${day(n.mine.acknowledgedAt)}`, color: 'success' }} /> : <TonePill style={{ label: 'Acknowledgement needed', color: 'warning' }} />)}
            </Stack>
            <Typography sx={{ fontWeight: 900, fontSize: 20, overflowWrap: 'anywhere' }}>{n.title}</Typography>
            <Typography variant="caption" color="text.secondary">{n.author?.name}{n.publishedAt ? ` · ${stamp(n.publishedAt)}` : ''}</Typography>
          </Box>
          {n.decisionNote && n.status === 'REJECTED' && <Alert severity="warning">Sent back: {n.decisionNote}</Alert>}
          <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}>{n.body}</Typography>
          <Box>
            <Typography variant="body2" fontWeight={800}>Attachments</Typography>
            <StoredFiles files={n.files} urlOf={(f) => `/doc-centre/notices/${id}/files/${f.index}`} onError={setError} />
          </Box>
          {can.register && (
            <>
              <Divider />
              <Facts rows={[
                ['For', audienceText(n.audience, opts?.departments || [])], ['Approver', n.approver?.name], n.publishAt && ['Publish on', stamp(n.publishAt)], n.expiresAt && ['Stops showing', stamp(n.expiresAt)],
              ]} />
              {n.status !== 'DRAFT' && n.status !== 'PENDING_APPROVAL' && (
                showRegister ? <Register id={id} /> : <Button variant="outlined" onClick={() => setShowRegister(true)}>Who has read it</Button>
              )}
            </>
          )}
        </Stack>
      )}
      <NoticeDialog open={editing} notice={n} onClose={() => setEditing(false)} onDone={() => { load(); onChanged?.(); }} />
    </SidePanel>
  );
}
