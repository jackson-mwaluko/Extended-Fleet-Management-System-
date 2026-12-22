/*
 * E-Office service desk: statuses, the new-request dialog (department, then
 * what you need; categories with their own process send you there) and the
 * request side panel used by requesters, approvers and the department.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardActionArea, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import OpenIcon from '@mui/icons-material/OpenInNewRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, PillTabs, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { PRIORITY, PriorityPill } from './officeTasks.jsx';
import { FilePicker, StoredFiles, stamp } from './officeShared.jsx';

export const SR_STATUS = {
  SUBMITTED: { label: 'Submitted', color: 'info' }, ASSIGNED: { label: 'Assigned', color: 'primary' },
  IN_PROGRESS: { label: 'In progress', color: 'warning' }, AWAITING_INFORMATION: { label: 'Waiting for information', color: 'warning' },
  AWAITING_APPROVAL: { label: 'Waiting for approval', color: 'secondary' }, RESOLVED: { label: 'Resolved', color: 'success' },
  CLOSED: { label: 'Closed', color: 'secondary' }, REOPENED: { label: 'Reopened', color: 'error' }, REJECTED: { label: 'Rejected', color: 'error' },
};
export const DEPARTMENT_LABEL = { ICT: 'ICT', ADMINISTRATION: 'Administration', HR: 'Human Resources', FINANCE: 'Finance', LEGAL: 'Legal' };
export function RequestStatusPill({ r }) {
  if (r.overdue) return <TonePill style={{ label: 'Overdue', color: 'error' }} />;
  return <TonePill style={SR_STATUS[r.status] || SR_STATUS.SUBMITTED} />;
}
const hoursText = (h) => (h % 24 === 0 && h >= 24 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);

/** Ask a department for something. */
export function NewRequestDialog({ open, onClose, onDone }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [opts, setOpts] = useState(null);
  const [dept, setDept] = useState('ICT');
  const [cat, setCat] = useState(null);
  const [form, setForm] = useState({ subject: '', description: '', priority: 'NORMAL' });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCat(null); setFiles([]); setError(''); setForm({ subject: '', description: '', priority: 'NORMAL' });
    api.get('/doc-centre/service-desk/categories', { _silent: true }).then((r) => setOpts(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the request types.')));
  }, [open]);

  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('categoryId', cat.code);
      Object.entries(form).forEach(([k, v]) => body.append(k, v));
      files.forEach((f) => body.append('files', f));
      const r = await api.post('/doc-centre/service-requests', body, { _silent: true });
      toast.success(r.data.data.status === 'AWAITING_APPROVAL' ? 'Sent to your manager for approval' : `Sent to ${DEPARTMENT_LABEL[cat.department]}`);
      onDone?.(r.data.data);
      onClose();
    } catch (e) { setError(errorText(e, 'The request could not be sent.')); } finally { setBusy(false); }
  };
  const list = (opts?.categories || []).filter((c) => c.department === dept);

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="md" sx={documentDialogSx}>
      <DialogTitle>{cat ? cat.name : 'New service request'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!opts && !error && <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box>}
          {opts && !cat && (
            <>
              <PillTabs value={dept} onChange={setDept} tabs={opts.departments.map((d) => ({ key: d.key, label: d.label }))} />
              <Grid container spacing={1.5}>
                {list.map((c) => (
                  <Grid item xs={12} sm={6} key={c.code}>
                    <Card variant="outlined" sx={{ borderRadius: '14px', height: '100%' }}>
                      <CardActionArea sx={{ p: 1.75, height: '100%', alignItems: 'flex-start' }} onClick={() => (c.routeLink ? (onClose(), navigate(c.routeLink)) : setCat(c))}>
                        <Stack direction="row" spacing={1} alignItems="center"><Typography fontWeight={800}>{c.name}</Typography>{c.routeLink && <OpenIcon fontSize="small" color="action" />}</Stack>
                        <Typography variant="body2" color="text.secondary">{c.description}</Typography>
                        {!c.routeLink && <Typography variant="caption" color="text.secondary">Answer within {hoursText(c.responseHours)} · done within {hoursText(c.resolutionHours)}{c.approvalRequired ? ' · your manager approves first' : ''}</Typography>}
                      </CardActionArea>
                    </Card>
                  </Grid>
                ))}
              </Grid>
            </>
          )}
          {cat && (
            <>
              <Alert severity="info">{DEPARTMENT_LABEL[cat.department]} answers within {hoursText(cat.responseHours)} and aims to finish within {hoursText(cat.resolutionHours)} (sooner for high and urgent).{cat.approvalRequired ? ' Your manager approves it first.' : ''}</Alert>
              <TextField label="Subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required inputProps={{ maxLength: 200 }} />
              <TextField label="Details" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required multiline minRows={5} />
              <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} sx={{ maxWidth: 240 }}>
                {Object.entries(PRIORITY).map(([k, p]) => <MenuItem key={k} value={k}>{p.label}</MenuItem>)}
              </TextField>
              <FilePicker files={files} onChange={setFiles} max={5} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {cat && <Button onClick={() => setCat(null)} disabled={busy} sx={{ mr: 'auto' }}>Back</Button>}
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        {cat && <Button variant="contained" onClick={save} disabled={busy || !form.subject.trim() || !form.description.trim()}>{busy ? 'Sending…' : 'Send request'}</Button>}
      </DialogActions>
    </Dialog>
  );
}

/** The request drawer. */
export function RequestPanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [internal, setInternal] = useState(false);
  const [assignee, setAssignee] = useState('');

  useEffect(() => {
    setR(null); setError(''); setNote(''); setMessage(''); setInternal(false); setAssignee('');
    if (!id) return;
    api.get(`/doc-centre/service-requests/${id}`, { _silent: true }).then((x) => setR(x.data.data)).catch((e) => setError(errorText(e, 'Could not open the request.')));
  }, [id]);

  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { const x = await fn(); setR(x.data.data); onChanged?.(); if (done) toast.success(done); setNote(''); return true; }
    catch (e) { setError(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };
  const status = (s, done) => run(() => api.post(`/doc-centre/service-requests/${id}/status`, { status: s, note: note || undefined }, { _silent: true }), done);
  const can = r?.can || {};
  const anyAction = can.decide || can.assign || can.work || can.close || can.reopen;

  return (
    <SidePanel open={!!id} onClose={onClose} title={r ? r.number : 'Service request'} width={580}
      actions={r && anyAction ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          <TextField size="small" fullWidth multiline maxRows={4} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={can.decide ? 'Note (needed to reject)' : can.work ? 'What was done, what you need, or why it is rejected' : 'What is still wrong (needed to reopen)'} />
          {can.assign && (
            <Stack direction="row" spacing={1}>
              <TextField select size="small" label="Assign to" value={assignee} onChange={(e) => setAssignee(e.target.value)} sx={{ flex: 1 }}>
                {r.handlers.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}{h.jobTitle ? ` — ${h.jobTitle}` : ''}</MenuItem>)}
              </TextField>
              <Button variant="outlined" disabled={busy || !assignee} onClick={() => run(() => api.post(`/doc-centre/service-requests/${id}/assign`, { assigneeId: assignee }, { _silent: true }), 'Assigned')}>Assign</Button>
            </Stack>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.decide && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/service-requests/${id}/decide`, { approve: true, note: note || undefined }, { _silent: true }), 'Approved')}>Approve</Button>}
            {can.decide && <Button color="error" disabled={busy || !note.trim()} onClick={() => run(() => api.post(`/doc-centre/service-requests/${id}/decide`, { approve: false, note }, { _silent: true }), 'Not approved')}>Do not approve</Button>}
            {can.assign && !r.assignee && <Button variant="outlined" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/service-requests/${id}/assign`, {}, { _silent: true }), 'It is yours')}>Take it</Button>}
            {can.work && !['IN_PROGRESS'].includes(r.status) && <Button variant="outlined" disabled={busy} onClick={() => status('IN_PROGRESS', 'Started')}>Start</Button>}
            {can.work && <Button variant="contained" color="success" disabled={busy || !note.trim()} onClick={() => status('RESOLVED', 'Resolved — the requester was told')}>Resolve</Button>}
            {can.work && r.status !== 'AWAITING_INFORMATION' && <Button disabled={busy || !note.trim()} onClick={() => status('AWAITING_INFORMATION', 'Asked the requester')}>Ask for information</Button>}
            {can.work && <Button color="error" disabled={busy || !note.trim()} onClick={() => status('REJECTED', 'Rejected')}>Reject</Button>}
            {can.close && <Button variant="contained" color="success" disabled={busy} onClick={() => status('CLOSED', 'Closed — thank you')}>It is fixed — close</Button>}
            {can.reopen && <Button color="error" disabled={busy || !note.trim()} onClick={() => status('REOPENED', 'Reopened')}>Reopen</Button>}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!r && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {r && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 19, overflowWrap: 'anywhere' }}>{r.subject}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <RequestStatusPill r={r} /><PriorityPill value={r.priority} /><TonePill style={{ label: `${r.departmentLabel} · ${r.categoryName}`, color: 'info' }} />
            </Stack>
          </Box>
          {r.status === 'AWAITING_INFORMATION' && r.requester && can.comment && !can.work && <Alert severity="warning">The department needs more information. Answer below.</Alert>}
          {r.resolution && ['RESOLVED', 'CLOSED'].includes(r.status) && <Alert severity="success">Resolved: {r.resolution}</Alert>}
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.description}</Typography>
          <Facts rows={[
            ['From', r.requester?.name], ['Handled by', r.assignee?.name || 'Not assigned yet'], r.approver && ['Approver', `${r.approver.name}${r.approvedAt ? ' (approved)' : ''}`],
            ['Sent', stamp(r.createdAt)], ['Answer by', <span key="a" style={{ color: r.responseLate ? '#d32f2f' : undefined }}>{stamp(r.responseDueAt)}</span>],
            ['Done by', <span key="d" style={{ color: r.overdue ? '#d32f2f' : undefined }}>{stamp(r.resolutionDueAt)}</span>],
          ]} />
          <Box>
            <Typography variant="body2" fontWeight={800}>Files</Typography>
            <StoredFiles files={r.files} urlOf={(f) => `/doc-centre/service-requests/${id}/files/${f.index}`} onError={setError} />
          </Box>
          <Divider />
          <Box>
            <Typography variant="body2" fontWeight={800} sx={{ mb: 1 }}>Conversation</Typography>
            <Stack spacing={1.25}>
              {r.comments.map((c) => (
                <Box key={c.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: c.kind === 'INTERNAL' ? 'warning.main' : c.kind === 'COMMENT' ? 'primary.main' : 'divider' }}>
                  <Typography variant="caption" color="text.secondary">{c.by?.name || 'Someone'} · {stamp(c.at)}{c.kind === 'INTERNAL' ? ' · internal note' : ''}</Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontStyle: c.kind === 'STATUS' ? 'italic' : 'normal' }}>{c.body}</Typography>
                </Box>
              ))}
            </Stack>
            {can.comment && (
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                <Stack direction="row" spacing={1}>
                  <TextField size="small" fullWidth placeholder="Write a message" value={message} onChange={(e) => setMessage(e.target.value)} multiline maxRows={4} />
                  <Button variant="outlined" disabled={busy || !message.trim()} onClick={() => run(() => api.post(`/doc-centre/service-requests/${id}/comments`, { body: message, internal }, { _silent: true })).then((ok) => ok && setMessage(''))}>Send</Button>
                </Stack>
                {can.internal && <FormControlLabel control={<Checkbox size="small" checked={internal} onChange={(e) => setInternal(e.target.checked)} />} label="Internal note (only the department sees it)" />}
              </Stack>
            )}
          </Box>
        </Stack>
      )}
    </SidePanel>
  );
}
