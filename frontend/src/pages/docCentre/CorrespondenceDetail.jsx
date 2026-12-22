/*
 * One correspondence item: its details and scans, who it was circulated to
 * and what they did, and its record. The people it is waiting for acknowledge
 * it or mark their action done; its owner and the registry circulate it,
 * change it, add scans, write or register a reply, and close it.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import DocPageIcon from '@mui/icons-material/MailOutlineRounded';
import { DocumentEmpty, DocumentHeader, DocumentWorkspace, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ROLE_LABELS, roleLabel } from '../../utils/roleLadder.js';
import { AuthImage, PdfPages, PersonPicker, downloadPdf, errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { CLASSIFICATION_LABEL, CorrStatusChip, DIRECTION_LABEL, PRIORITY_LABEL, PURPOSE_LABEL, RegisterDialog, StageChip } from './Correspondence.jsx';

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const EVENT = {
  REGISTERED: 'Registered', UPDATED: 'Details changed', FILES_ADDED: 'Scans added', ROUTED: 'Circulated', READ: 'Opened', ACKNOWLEDGED: 'Acknowledged',
  ACTION_DONE: 'Action done', CLOSED: 'Closed', REOPENED: 'Reopened', REPLIED: 'Reply registered', REPLY_STARTED: 'Reply started',
  DISPATCHED: 'Dispatched', ARCHIVED: 'Archived', ESCALATED: 'Escalated',
  LEGAL_HOLD: 'Put on legal hold', HOLD_RELEASED: 'Legal hold released', DISPOSED: 'Disposed of',
};

export default function CorrespondenceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null); // route | done | close | edit | reply | dispatch
  const [fileTab, setFileTab] = useState(0);

  const load = useCallback(() => api.get(`/doc-centre/correspondence/${id}`, { _silent: true }).then((r) => setC(r.data.data))
    .catch((e) => setError(errorText(e, 'This item could not be opened.'))), [id]);
  useEffect(() => { load(); }, [load]);

  const post = async (path, body = {}, okText) => {
    try { const r = await api.post(`/doc-centre/correspondence/${id}/${path}`, body, { _silent: true }); setC(r.data.data); if (okText) toast.success(okText); return true; }
    catch (e) { toast.error(errorText(e, 'That did not work.')); return false; }
  };
  const addFiles = async (list) => {
    if (!list?.length) return;
    const body = new FormData(); [...list].forEach((f) => body.append('files', f));
    try { const r = await api.post(`/doc-centre/correspondence/${id}/files`, body, { _silent: true, timeout: 180000 }); setC(r.data.data); toast.success('Scans added.'); }
    catch (e) { toast.error(errorText(e, 'Could not add the scans.')); }
  };
  const startReply = async () => {
    try { const r = await api.post(`/doc-centre/correspondence/${id}/reply`, {}, { _silent: true }); navigate(`/doc-centre/compose/${r.data.data.composedId}`); }
    catch (e) { toast.error(errorText(e, 'Could not start the reply.')); }
  };

  if (error) return <Alert severity="warning" action={<Button onClick={() => navigate('/doc-centre/correspondence')}>Back</Button>}>{error}</Alert>;
  if (!c) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  const file = c.files[fileTab];
  const filePath = file && `/doc-centre/correspondence/${id}/files/${file.index}`;

  return (
    <DocumentWorkspace>
      <DocumentHeader icon={DocPageIcon} title={c.subject} backLabel="Correspondence"
        onBack={() => navigate('/doc-centre/correspondence')}
        reference={<>{c.number} · {c.company?.name}</>}
        actions={(
          <>
            {c.me.canManage && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {c.status !== 'CLOSED' && <Button variant="contained" disableElevation onClick={() => setDialog('route')} sx={{ textTransform: 'none', fontWeight: 800 }}>Circulate</Button>}
                {c.direction === 'INCOMING' && c.status !== 'CLOSED' && <Button variant="outlined" onClick={startReply} sx={{ textTransform: 'none' }}>Write a reply</Button>}
                {c.direction === 'INCOMING' && <Button variant="outlined" onClick={() => setDialog('reply')} sx={{ textTransform: 'none' }}>Register the reply</Button>}
                {c.me.canDispatch && <Button variant="outlined" onClick={() => setDialog('dispatch')} sx={{ textTransform: 'none' }}>Record dispatch</Button>}
                {c.me.canArchive && <Button variant="outlined" onClick={() => post('archive', {}, 'Archived.')} sx={{ textTransform: 'none' }}>Archive</Button>}
                <Button onClick={() => setDialog('edit')} sx={{ textTransform: 'none' }}>Edit</Button>
                {c.status === 'CLOSED'
                  ? <Button onClick={() => post('reopen', {}, 'Reopened.')} sx={{ textTransform: 'none' }}>Reopen</Button>
                  : <Button color="inherit" onClick={() => setDialog('close')} sx={{ textTransform: 'none' }}>Close</Button>}
              </Stack>
            )}
          </>
        )}>
        <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
          <Chip size="small" variant="outlined" label={DIRECTION_LABEL[c.direction]} />
          <CorrStatusChip status={c.status} />
          {c.stage && <StageChip stage={c.stage} />}
          <Chip size="small" variant="outlined" label={pretty(c.category)} />
          {c.priority && c.priority !== 'NORMAL' && <Chip size="small" variant="outlined" color={c.priority === 'URGENT' ? 'error' : c.priority === 'HIGH' ? 'warning' : 'default'} label={`${PRIORITY_LABEL[c.priority]} priority`} />}
          {c.classification && c.classification !== 'INTERNAL' ? <Chip size="small" variant="outlined" label={CLASSIFICATION_LABEL[c.classification]} /> : c.confidential && <Chip size="small" variant="outlined" label="Confidential" />}
          {c.legalHold && <Chip size="small" color="secondary" label="Legal hold" />}
          {c.disposedAt && <Chip size="small" color="error" label={`Disposed ${day(c.disposedAt)}`} />}
        </Stack>
      </DocumentHeader>

      {c.me.waitingFor.length > 0 && (
        <Alert severity="warning" icon={false} action={(
          <Stack direction="row" spacing={1}>
            {c.me.canComplete && <Button variant="contained" disableElevation onClick={() => setDialog('done')} sx={{ textTransform: 'none', fontWeight: 800 }}>Mark done</Button>}
            {c.me.canAcknowledge && <Button variant="contained" disableElevation onClick={() => post('acknowledge', {}, 'Acknowledged.')} sx={{ textTransform: 'none', fontWeight: 800 }}>I have read it</Button>}
          </Stack>
        )}>
          {c.me.waitingFor.map((w, i) => (
            <Typography key={i} variant="body2"><b>{PURPOSE_LABEL[w.purpose]}</b>{w.instructions ? `: ${w.instructions}` : ''}{w.dueDate ? ` (by ${day(w.dueDate)})` : ''}</Typography>
          ))}
        </Alert>
      )}
      {c.disposedAt && <Alert severity="info">Its scans were destroyed under the retention rules ({c.disposalReason}). The register entry and its record remain.</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Stack spacing={2}>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Typography fontWeight={900} gutterBottom>Details</Typography>
                <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '130px 1fr', rowGap: 0.75, columnGap: 1.5, '& dt': { color: 'text.secondary', fontSize: 13 }, '& dd': { m: 0, fontSize: 14 } }}>
                  {c.direction !== 'INTERNAL' && <><dt>{c.direction === 'INCOMING' ? 'From' : 'To'}</dt><dd>{c.partyName}{c.partyAddress ? <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{c.partyAddress}</Typography> : null}</dd></>}
                  {c.partyReference && <><dt>Their reference</dt><dd>{c.partyReference}</dd></>}
                  {c.letterDate && <><dt>Letter date</dt><dd>{day(c.letterDate)}</dd></>}
                  <dt>{c.direction === 'INCOMING' ? 'Received' : c.direction === 'OUTGOING' ? 'Sent' : 'Issued'}</dt><dd>{day(c.registeredAt)}{c.channel ? ` · ${pretty(c.channel)}` : ''}</dd>
                  {c.direction === 'OUTGOING' && <><dt>Dispatched</dt><dd>{c.dispatchedAt ? `${day(c.dispatchedAt)}${c.dispatchMethod ? ` · ${pretty(c.dispatchMethod)}` : ''}${c.dispatchReference ? ` · ${c.dispatchReference}` : ''}${c.dispatchedBy ? ` · by ${c.dispatchedBy}` : ''}` : 'Not yet'}</dd></>}
                  {c.instructions && <><dt>Instructions</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{c.instructions}</dd></>}
                  <dt>Owner</dt><dd>{c.owner?.name || '—'}</dd>
                  <dt>Registered by</dt><dd>{c.registeredBy}</dd>
                  {c.replyNeeded && <><dt>Reply by</dt><dd>{day(c.dueDate)}</dd></>}
                  {c.department && <><dt>Department</dt><dd>{c.department.name}</dd></>}
                  {c.signDocument && <><dt>Signed document</dt><dd><Button size="small" sx={{ p: 0, textTransform: 'none' }} onClick={() => navigate(`/doc-centre/documents/${c.signDocument.id}`)}>{c.signDocument.number}</Button></dd></>}
                  {c.inReplyTo && <><dt>In reply to</dt><dd><Button size="small" sx={{ p: 0, textTransform: 'none' }} onClick={() => navigate(`/doc-centre/correspondence/${c.inReplyTo.id}`)}>{c.inReplyTo.number}</Button></dd></>}
                  {c.replies.length > 0 && <><dt>Replies</dt><dd>{c.replies.map((r) => <Button key={r.id} size="small" sx={{ p: 0, mr: 1, textTransform: 'none' }} onClick={() => navigate(`/doc-centre/correspondence/${r.id}`)}>{r.number}</Button>)}</dd></>}
                </Box>
                {c.summary && <Typography variant="body2" sx={{ mt: 1.5, whiteSpace: 'pre-wrap' }}>{c.summary}</Typography>}
              </CardContent>
            </Card>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Typography fontWeight={900} gutterBottom>Circulation</Typography>
                {!c.circulation.length ? <Typography variant="body2" color="text.secondary">Not circulated yet.</Typography> : (
                  <Stack spacing={1}>
                    {c.circulation.map((r) => (
                      <Box key={r.id}>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="body2" fontWeight={800} sx={{ flex: 1 }}>{r.user}</Typography>
                          <Chip size="small" variant="outlined" label={PURPOSE_LABEL[r.purpose]} />
                          <Chip size="small" color={r.completedAt ? 'success' : r.readAt ? 'info' : 'default'} variant={r.completedAt || r.readAt ? 'filled' : 'outlined'}
                            label={r.completedAt ? (r.purpose === 'ACTION' ? 'Done' : 'Acknowledged') : r.readAt ? 'Opened' : 'Not opened'} />
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          From {r.sentBy} · {when(r.sentAt)}{r.dueDate ? ` · due ${day(r.dueDate)}` : ''}{r.instructions ? ` · “${r.instructions}”` : ''}
                        </Typography>
                        {r.note && <Typography variant="caption" sx={{ display: 'block' }}>Done: {r.note}</Typography>}
                      </Box>
                    ))}
                  </Stack>
                )}
              </CardContent>
            </Card>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography fontWeight={900}>Record</Typography>
                  {c.recordIntact ? <Chip size="small" color="success" variant="outlined" icon={<VerifiedIcon />} label="Unbroken" /> : <Chip size="small" color="error" icon={<WarningIcon />} label="Changed outside FleetOps" />}
                </Stack>
                <Stack spacing={0.75} sx={{ mt: 1.25 }}>
                  {[...c.events].reverse().map((e) => (
                    <Typography key={e.id} variant="body2"><b>{EVENT[e.action] || pretty(e.action)}</b> · {e.by} <Typography component="span" variant="caption" color="text.secondary">{when(e.at)}</Typography></Typography>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </Grid>
        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ px: 1, borderBottom: 1, borderColor: 'divider' }}>
              <Tabs aria-label="Attached files" value={c.files.length ? Math.min(fileTab, c.files.length - 1) : false} onChange={(_e, v) => setFileTab(v)} variant="scrollable" sx={{ flex: { xs: '1 1 100%', sm: 1 }, minHeight: 44 }}>
                {c.files.map((f) => <Tab key={f.index} label={f.name} sx={{ textTransform: 'none', minHeight: 44, maxWidth: 220 }} />)}
              </Tabs>
              {file && !file.disposed && <Button size="small" onClick={() => downloadPdf(`${filePath}?download=1`, file.name).catch(() => toast.error('Download failed'))} sx={{ textTransform: 'none' }}>Download</Button>}
              {c.me.canManage && <Button size="small" component="label" startIcon={<UploadIcon />} sx={{ textTransform: 'none' }}>Add scans<input hidden multiple type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => addFiles(e.target.files)} /></Button>}
            </Stack>
            <Box sx={{ bgcolor: 'action.hover', p: { xs: 1, sm: 2 }, minHeight: 200 }}>
              {!file ? <DocumentEmpty icon={DocPageIcon} title="No scans attached." />
                : file.disposed ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>Destroyed under the retention rules.</Typography>
                  : file.type === 'application/pdf' ? <PdfPages path={filePath} />
                    : <AuthImage path={filePath} alt={file.name} sx={{ mx: 'auto', maxHeight: 900 }} />}
            </Box>
          </Card>
        </Grid>
      </Grid>

      {dialog === 'route' && <RouteDialog c={c} onClose={() => setDialog(null)} onDone={(d) => { setC(d); setDialog(null); toast.success('Circulated.'); }} />}
      {dialog === 'done' && <NoteDialog title="Mark your action done" label="What was done?" required onClose={() => setDialog(null)} onSave={async (note) => { if (await post('complete', { note }, 'Marked done.')) setDialog(null); }} />}
      {dialog === 'close' && <NoteDialog title="Close (file) this item" label="Note (optional)" onClose={() => setDialog(null)} onSave={async (note) => { if (await post('close', { note }, 'Closed.')) setDialog(null); }} />}
      {dialog === 'dispatch' && <DispatchDialog onClose={() => setDialog(null)} onSave={async (body) => { if (await post('dispatch', body, 'Dispatch recorded.')) setDialog(null); }} />}
      {dialog === 'edit' && <EditDialog c={c} onClose={() => setDialog(null)} onDone={(d) => { setC(d); setDialog(null); }} />}
      {dialog === 'reply' && <RegisterDialog initial={{ direction: 'OUTGOING', inReplyToId: c.id, subject: `RE: ${c.subject}`, partyName: c.partyName || '', partyAddress: c.partyAddress || '', category: c.category, confidential: c.confidential }}
        onClose={() => setDialog(null)} onDone={(r) => { setDialog(null); navigate(`/doc-centre/correspondence/${r.id}`); }} />}
    </DocumentWorkspace>
  );
}

const DISPATCH_METHOD = { HAND: 'By hand', POST: 'Post', EMAIL: 'Email', COURIER: 'Courier', PORTAL: 'Portal', OTHER: 'Other' };
function DispatchDialog({ onClose, onSave }) {
  const [form, setForm] = useState({ method: 'COURIER', reference: '', at: new Date().toISOString().slice(0, 10) });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Record the dispatch</DialogTitle>
      <DialogContent>
        <Stack spacing={1.75} sx={{ pt: 1 }}>
          <TextField select size="small" label="Sent by" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            {Object.entries(DISPATCH_METHOD).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Tracking or reference number (optional)" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} inputProps={{ maxLength: 120 }} />
          <TextField size="small" type="date" label="Sent on" InputLabelProps={{ shrink: true }} value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy} onClick={async () => { setBusy(true); await onSave({ method: form.method, reference: form.reference || undefined, at: form.at || undefined }); setBusy(false); }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function NoteDialog({ title, label, required, onClose, onSave }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{title}</DialogTitle>
      <DialogContent><TextField autoFocus fullWidth label={label} multiline minRows={3} value={note} onChange={(e) => setNote(e.target.value)} sx={{ mt: 1 }} inputProps={{ maxLength: 1000 }} /></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Back</Button>
        <Button variant="contained" disableElevation disabled={busy || (required && !note.trim())} onClick={async () => { setBusy(true); await onSave(note); setBusy(false); }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function RouteDialog({ c, onClose, onDone }) {
  const [to, setTo] = useState('PEOPLE');
  const [people, setPeople] = useState([]);
  const [departmentId, setDepartmentId] = useState('');
  const [role, setRole] = useState('');
  const [departments, setDepartments] = useState([]);
  const [purpose, setPurpose] = useState('ACTION');
  const [instructions, setInstructions] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/departments', { params: { limit: 500 }, _silent: true }).then((r) => setDepartments(Array.isArray(r.data.data) ? r.data.data : [])).catch(() => null); }, []);
  const ready = to === 'PEOPLE' ? people.length > 0 : to === 'DEPARTMENT' ? !!departmentId : !!role;
  const send = async () => {
    setBusy(true); setError('');
    const body = { purpose, instructions, dueDate: dueDate || undefined, ...(to === 'PEOPLE' ? { userIds: people.map((p) => p.id) } : to === 'DEPARTMENT' ? { departmentId } : { role }) };
    try { const r = await api.post(`/doc-centre/correspondence/${c.id}/route`, body, { _silent: true }); onDone(r.data.data); }
    catch (e) { setError(errorText(e, 'Could not circulate it.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Circulate {c.number}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select size="small" label="Purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {Object.entries(PURPOSE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <Tabs value={to} onChange={(_e, v) => setTo(v)} sx={{ minHeight: 38 }}>
            <Tab value="PEOPLE" label="People" sx={{ textTransform: 'none', minHeight: 38 }} />
            <Tab value="DEPARTMENT" label="A department" sx={{ textTransform: 'none', minHeight: 38 }} />
            <Tab value="ROLE" label="A role" sx={{ textTransform: 'none', minHeight: 38 }} />
          </Tabs>
          {to === 'PEOPLE' && (
            <Box>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                {people.map((p) => <Chip key={p.id} label={p.name} onDelete={() => setPeople((x) => x.filter((y) => y.id !== p.id))} />)}
              </Stack>
              <PersonPicker companyId={c.company?.id} exclude={people.map((p) => p.id)} label="Add a person" onPick={(p) => setPeople((x) => [...x, p])} />
            </Box>
          )}
          {to === 'DEPARTMENT' && (
            <TextField select size="small" label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} helperText="Everyone in it, at this company.">
              {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
          )}
          {to === 'ROLE' && (
            <TextField select size="small" label="Role" value={role} onChange={(e) => setRole(e.target.value)} helperText="Everyone with this role, at this company.">
              {Object.keys(ROLE_LABELS).map((r) => <MenuItem key={r} value={r}>{roleLabel(r)}</MenuItem>)}
            </TextField>
          )}
          <TextField size="small" label="Instructions (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
          {purpose !== 'INFORMATION' && <TextField size="small" type="date" label="Due by (optional)" InputLabelProps={{ shrink: true }} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={send} disabled={!ready || busy}>Circulate</Button>
      </DialogActions>
    </Dialog>
  );
}

function EditDialog({ c, onClose, onDone }) {
  const [form, setForm] = useState({ subject: c.subject, partyName: c.partyName || '', partyReference: c.partyReference || '', summary: c.summary || '', replyNeeded: c.replyNeeded, dueDate: c.dueDate ? c.dueDate.slice(0, 10) : '', priority: c.priority || 'NORMAL', classification: c.classification || (c.confidential ? 'CONFIDENTIAL' : 'INTERNAL'), instructions: c.instructions || '' });
  const [owner, setOwner] = useState(c.owner);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p) => setForm((f) => ({ ...f, ...p }));
  const save = async () => {
    setBusy(true); setError('');
    try { const r = await api.patch(`/doc-centre/correspondence/${c.id}`, { ...form, dueDate: form.dueDate || null, ownerId: owner?.id || null }, { _silent: true }); onDone(r.data.data); }
    catch (e) { setError(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Edit {c.number}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.75} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField size="small" label="Subject" value={form.subject} onChange={(e) => set({ subject: e.target.value })} />
          {c.direction !== 'INTERNAL' && <TextField size="small" label={c.direction === 'INCOMING' ? 'From' : 'To'} value={form.partyName} onChange={(e) => set({ partyName: e.target.value })} />}
          {c.direction !== 'INTERNAL' && <TextField size="small" label="Their reference" value={form.partyReference} onChange={(e) => set({ partyReference: e.target.value })} />}
          <TextField size="small" label="Summary" value={form.summary} onChange={(e) => set({ summary: e.target.value })} multiline minRows={2} />
          <Box>
            <Typography variant="body2" sx={{ mb: 0.5 }}>Owner: {owner?.name || 'none'}</Typography>
            {owner ? <Button size="small" onClick={() => setOwner(null)}>Change</Button> : <PersonPicker companyId={c.company?.id} label="Choose the owner" onPick={setOwner} />}
          </Box>
          {c.direction === 'INCOMING' && (
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField select size="small" label="Needs a reply" value={form.replyNeeded ? 'yes' : 'no'} onChange={(e) => set({ replyNeeded: e.target.value === 'yes' })} sx={{ width: 160 }}>
                <MenuItem value="yes">Yes</MenuItem><MenuItem value="no">No</MenuItem>
              </TextField>
              {form.replyNeeded && <TextField size="small" type="date" label="Reply by" InputLabelProps={{ shrink: true }} value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />}
            </Stack>
          )}
          <TextField size="small" label="Instructions (what must be done with it)" value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} multiline minRows={2} />
          <Stack direction="row" spacing={1}>
            <TextField select size="small" fullWidth label="Priority" value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
              {Object.entries(PRIORITY_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
            <TextField select size="small" fullWidth label="Classification" value={form.classification} onChange={(e) => set({ classification: e.target.value })}
              helperText={form.classification === 'RESTRICTED' ? 'Only the people on it' : form.classification === 'CONFIDENTIAL' ? 'Only the people it is given to, and the Super Admin' : ' '}>
              {Object.entries(CLASSIFICATION_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.subject.trim()}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
