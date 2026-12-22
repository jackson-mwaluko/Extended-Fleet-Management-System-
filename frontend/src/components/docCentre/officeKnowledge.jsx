/*
 * E-Office knowledge centre: kinds and statuses, the document dialog
 * (details, who it is for, dates, text and files), the new-version dialog
 * and the side panel used by readers (read, acknowledge, versions, related)
 * and by owners and approvers (send for approval, approve, register).
 */
import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, PillTabs, SidePanel, TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { FilePicker, StoredFiles, day, stamp } from './officeShared.jsx';

export const KB_CATEGORY = {
  POLICY: 'Company policy', SOP: 'SOP', HANDBOOK: 'Employee handbook', GUIDELINE: 'Departmental guideline', TRAINING: 'Training material',
  FORM: 'Form', TEMPLATE: 'Business template', DIRECTIVE: 'Management directive', FAQ: 'FAQ',
};
export const KB_STATUS = {
  DRAFT: { label: 'Draft', color: 'secondary' }, PUBLISHED: { label: 'Published', color: 'success' }, RETIRED: { label: 'Withdrawn', color: 'secondary' },
  EXPIRED: { label: 'Expired', color: 'error' }, PENDING_APPROVAL: { label: 'Waiting for approval', color: 'warning' }, REJECTED: { label: 'Sent back', color: 'error' },
  SUPERSEDED: { label: 'Replaced', color: 'secondary' },
};
export const KbStatusPill = ({ status }) => <TonePill style={KB_STATUS[status] || KB_STATUS.DRAFT} />;
const dateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** New document, or its details (title, kind, who it is for, dates, related). The text lives in versions. */
export function KnowledgeDialog({ open, doc, options, onClose, onDone }) {
  const { toast } = useToast();
  const [form, setForm] = useState({});
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setError(''); setFiles([]);
    setForm(doc ? {
      title: doc.title, category: doc.category, summary: doc.summary || '', departmentIds: doc.departmentIds || [], relatedIds: doc.relatedIds || [], tags: doc.tags || [],
      requiresAck: !!doc.requiresAck, effectiveDate: dateInput(doc.effectiveDate), reviewDate: dateInput(doc.reviewDate), expiryDate: dateInput(doc.expiryDate),
    } : { title: '', category: 'POLICY', summary: '', departmentIds: [], relatedIds: [], tags: [], requiresAck: true, effectiveDate: '', reviewDate: '', expiryDate: '', body: '', changeNote: '' });
  }, [open, doc]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const depts = options?.departments || [];
  const others = (options?.documents || []).filter((d) => d.id !== doc?.id);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const meta = { ...form, effectiveDate: form.effectiveDate || null, reviewDate: form.reviewDate || null, expiryDate: form.expiryDate || null };
      let r;
      if (doc) r = await api.patch(`/doc-centre/knowledge/${doc.id}`, meta, { _silent: true });
      else {
        const fd = new FormData();
        for (const [k, v] of Object.entries(meta)) if (v !== null && v !== undefined) fd.append(k, Array.isArray(v) ? JSON.stringify(v) : String(v));
        files.forEach((f) => fd.append('files', f));
        r = await api.post('/doc-centre/knowledge', fd, { _silent: true });
      }
      toast.success(doc ? 'Saved' : 'Draft saved — send it for approval when ready'); onDone?.(r.data.data); onClose();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{doc ? `Details of ${doc.number}` : 'New knowledge document'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={8}><TextField fullWidth label="Title" required value={form.title || ''} onChange={set('title')} inputProps={{ maxLength: 200 }} /></Grid>
            <Grid item xs={12} sm={4}><TextField select fullWidth label="Kind" value={form.category || 'POLICY'} onChange={set('category')}>{Object.entries(KB_CATEGORY).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}</TextField></Grid>
          </Grid>
          <TextField label="Summary" multiline minRows={2} value={form.summary || ''} onChange={set('summary')} inputProps={{ maxLength: 1000 }} />
          <Autocomplete multiple options={depts} getOptionLabel={(d) => d.name} value={depts.filter((d) => (form.departmentIds || []).includes(d.id))} onChange={(_e, v) => setForm((f) => ({ ...f, departmentIds: v.map((d) => d.id) }))}
            renderInput={(p) => <TextField {...p} label="For departments" helperText="Leave empty for the whole company" />} />
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={4}><TextField fullWidth type="date" label="Takes effect" value={form.effectiveDate || ''} onChange={set('effectiveDate')} InputLabelProps={{ shrink: true }} /></Grid>
            <Grid item xs={12} sm={4}><TextField fullWidth type="date" label="Review by" value={form.reviewDate || ''} onChange={set('reviewDate')} InputLabelProps={{ shrink: true }} helperText="The owner is reminded 2 weeks before" /></Grid>
            <Grid item xs={12} sm={4}><TextField fullWidth type="date" label="Expires" value={form.expiryDate || ''} onChange={set('expiryDate')} InputLabelProps={{ shrink: true }} /></Grid>
          </Grid>
          <Autocomplete multiple freeSolo options={[]} value={form.tags || []} onChange={(_e, v) => setForm((f) => ({ ...f, tags: v.slice(0, 15) }))}
            renderTags={(v, getProps) => v.map((t, i) => <Chip size="small" label={t} {...getProps({ index: i })} key={t} />)}
            renderInput={(p) => <TextField {...p} label="Tags" placeholder="Type and press Enter" />} />
          <Autocomplete multiple options={others} getOptionLabel={(d) => `${d.title} (${d.number})`} value={others.filter((d) => (form.relatedIds || []).includes(d.id))} onChange={(_e, v) => setForm((f) => ({ ...f, relatedIds: v.map((d) => d.id) }))}
            renderInput={(p) => <TextField {...p} label="Related documents" />} />
          <FormControlLabel control={<Checkbox checked={!!form.requiresAck} onChange={(e) => setForm((f) => ({ ...f, requiresAck: e.target.checked }))} />} label="Everyone it is for must read and acknowledge it" />
          {!doc && (
            <>
              <Divider />
              <TextField label="Text" multiline minRows={8} value={form.body || ''} onChange={set('body')} helperText="Write it here, attach the document, or both." />
              <FilePicker files={files} onChange={setFiles} max={10} label="Attach the document" />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.title?.trim()}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Writing the next version (or changing the draft one). */
export function VersionDialog({ open, doc, onClose, onDone }) {
  const { toast } = useToast();
  const base = doc?.draft || doc?.current;
  const [form, setForm] = useState({});
  const [keep, setKeep] = useState([]);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || !doc) return;
    setError(''); setFiles([]);
    setForm({ body: base?.body || '', changeNote: base && ['DRAFT', 'REJECTED'].includes(base.status) ? base.changeNote || '' : '', significant: base && ['DRAFT', 'REJECTED'].includes(base.status) ? base.significant : true });
    setKeep((base?.files || []).map((f) => f.index));
  }, [open, doc, base]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const fd = new FormData();
      fd.append('body', form.body); fd.append('changeNote', form.changeNote); fd.append('significant', String(!!form.significant)); fd.append('keepFiles', JSON.stringify(keep));
      files.forEach((f) => fd.append('files', f));
      const r = await api.post(`/doc-centre/knowledge/${doc.id}/draft`, fd, { _silent: true });
      toast.success('Version saved — send it for approval when ready'); onDone?.(r.data.data); onClose();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  if (!doc) return null;
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{base && ['DRAFT', 'REJECTED'].includes(base.status) ? `Version ${base.version}` : 'New version'} of {doc.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Text" multiline minRows={10} value={form.body || ''} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
          {!!base?.files?.length && (
            <Box>
              <Typography variant="body2" fontWeight={800}>Keep these files</Typography>
              {base.files.map((f) => <FormControlLabel key={f.index} control={<Checkbox size="small" checked={keep.includes(f.index)} onChange={(e) => setKeep((k) => (e.target.checked ? [...k, f.index] : k.filter((x) => x !== f.index)))} />} label={f.name} />)}
            </Box>
          )}
          <FilePicker files={files} onChange={setFiles} max={10} label="Attach files" />
          <TextField label="What changed" value={form.changeNote || ''} onChange={(e) => setForm((f) => ({ ...f, changeNote: e.target.value }))} inputProps={{ maxLength: 500 }} />
          <FormControlLabel control={<Checkbox checked={!!form.significant} onChange={(e) => setForm((f) => ({ ...f, significant: e.target.checked }))} />}
            label={doc.requiresAck ? 'Significant change: everyone must acknowledge it again' : 'Significant change'} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy}>Save version</Button>
      </DialogActions>
    </Dialog>
  );
}

/** A knowledge document: read it, acknowledge it, see its versions; owners and approvers manage it. */
export function KnowledgePanel({ id, onClose, onChanged, options, onEdit, onVersion, onOpen }) {
  const { toast } = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('read');
  const [note, setNote] = useState('');
  const [approver, setApprover] = useState('');
  const [reg, setReg] = useState(null);
  const [old, setOld] = useState(null);
  const load = () => api.get(`/doc-centre/knowledge/${id}`, { _silent: true }).then((r) => setD(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the document.')));
  useEffect(() => {
    setD(null); setError(''); setTab('read'); setNote(''); setReg(null); setOld(null); setApprover('');
    if (id) load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab !== 'register' || !id) return;
    api.get(`/doc-centre/knowledge/${id}/register`, { params: { filter: 'all' }, _silent: true }).then((r) => setReg(r.data.data)).catch(() => setReg({ people: [], totals: {} }));
  }, [tab, id]);
  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { const r = await fn(); if (r?.data?.data?.id) setD(r.data.data); else await load(); onChanged?.(); if (done) toast.success(done); setNote(''); return true; }
    catch (e) { setError(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };
  const can = d?.can || {};
  const shown = old || d?.current;
  const tabs = [{ key: 'read', label: 'Read' }, { key: 'versions', label: 'Versions' }, ...(can.register ? [{ key: 'register', label: 'Acknowledged by' }] : [])];
  return (
    <SidePanel open={!!id} onClose={onClose} title={d ? d.number : 'Document'} width={680}
      actions={d && (can.acknowledge || can.submit || can.decide || can.edit || can.retire) ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          {can.decide && <TextField size="small" fullWidth value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (needed to send it back)" />}
          {can.submit && !options?.isApprover && (
            <TextField select size="small" label="Who approves publication" value={approver} onChange={(e) => setApprover(e.target.value)}>
              {(options?.approvers || []).map((a) => <MenuItem key={a.id} value={a.id}>{a.name}{a.jobTitle ? ` — ${a.jobTitle}` : ''}</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.acknowledge && <Button variant="contained" disableElevation disabled={busy} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/acknowledge`, {}, { _silent: true }), 'Thank you — acknowledged')}>I have read and understood it</Button>}
            {can.decide && <Button variant="contained" color="success" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/decide`, { approve: true, note: note || undefined }, { _silent: true }), 'Published — everyone it is for was told')}>Approve and publish</Button>}
            {can.decide && <Button color="error" disabled={busy || !note.trim()} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/decide`, { approve: false, note }, { _silent: true }), 'Sent back')}>Send back</Button>}
            {can.submit && <Button variant="contained" disableElevation disabled={busy || (!options?.isApprover && !approver)} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/submit`, { approverId: approver || undefined }, { _silent: true }), options?.isApprover ? 'Published' : 'Sent for approval')}>{options?.isApprover ? 'Publish' : 'Send for approval'}</Button>}
            {can.edit && <Button variant="outlined" disabled={busy} onClick={() => onVersion?.(d)}>{d.draft ? `Edit version ${d.draft.version}` : 'New version'}</Button>}
            {can.edit && <Button disabled={busy} onClick={() => onEdit?.(d)}>Details</Button>}
            {can.retire && <Button color="error" disabled={busy} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/retire`, {}, { _silent: true }), 'Withdrawn from the library')}>Withdraw</Button>}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!d && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {d && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 20, overflowWrap: 'anywhere' }}>{d.title}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <TonePill style={{ label: KB_CATEGORY[d.category], color: 'info' }} /><KbStatusPill status={d.status} />
              {d.ack && <TonePill style={d.ack.at ? { label: `Acknowledged ${day(d.ack.at)}`, color: 'success' } : { label: 'To acknowledge', color: 'warning' }} />}
              {(d.tags || []).map((t) => <Chip key={t} size="small" label={t} variant="outlined" />)}
            </Stack>
          </Box>
          {can.decide && <Alert severity="info">Version {d.history.find((v) => v.status === 'PENDING_APPROVAL')?.version} is waiting for your approval.</Alert>}
          <PillTabs value={tab} onChange={(t) => { setTab(t); setOld(null); }} tabs={tabs} />
          {tab === 'read' && (
            <Stack spacing={2}>
              {d.summary && <Typography color="text.secondary">{d.summary}</Typography>}
              {old && <Alert severity="warning" action={<Button onClick={() => setOld(null)}>Current</Button>}>You are reading version {old.version} ({KB_STATUS[old.status]?.label.toLowerCase()}).</Alert>}
              {shown ? (
                <>
                  {shown.body && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}>{shown.body}</Typography>}
                  <Box>
                    <Typography variant="body2" fontWeight={800}>Files</Typography>
                    <StoredFiles files={shown.files} urlOf={(f) => `/doc-centre/knowledge/${id}/versions/${shown.version}/files/${f.index}`} onError={setError} />
                  </Box>
                </>
              ) : <Typography color="text.secondary">Not published yet.</Typography>}
              <Facts rows={[
                ['Owner', d.owner?.name], ['Version', d.publishedVersion ? `${d.publishedVersion}` : '—'], ['Takes effect', day(d.effectiveDate)], ['Review by', day(d.reviewDate)], ['Expires', day(d.expiryDate)],
              ]} />
              {!!d.related?.length && (
                <Box>
                  <Typography variant="body2" fontWeight={800}>Related</Typography>
                  {d.related.map((x) => <Button key={x.id} size="small" onClick={() => onOpen?.(x.id)} sx={{ display: 'block', textAlign: 'left', px: 0.5 }}>{x.title} ({x.number})</Button>)}
                </Box>
              )}
            </Stack>
          )}
          {tab === 'versions' && (
            <Stack spacing={1.25}>
              {d.history.map((v) => (
                <Box key={v.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: v.status === 'PUBLISHED' ? 'success.main' : 'divider' }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography fontWeight={800}>Version {v.version}</Typography><KbStatusPill status={v.status} />
                    {v.significant && <Typography variant="caption" color="text.secondary">significant</Typography>}
                  </Stack>
                  <Typography variant="caption" color="text.secondary">{v.author?.name} · {stamp(v.createdAt)}{v.publishedAt ? ` · published ${stamp(v.publishedAt)}` : ''}{v.decidedBy ? ` · decided by ${v.decidedBy.name}${v.decidedFor ? ` for ${v.decidedFor.name}` : ''}` : ''}</Typography>
                  {v.changeNote && <Typography variant="body2">{v.changeNote}</Typography>}
                  {v.decisionNote && <Typography variant="body2" color="text.secondary">Note: {v.decisionNote}</Typography>}
                  <Button size="small" onClick={() => api.get(`/doc-centre/knowledge/${id}/versions/${v.version}`, { _silent: true }).then((r) => { setOld(r.data.data); setTab('read'); }).catch((e) => setError(errorText(e, 'Could not open it.')))}>Read it</Button>
                </Box>
              ))}
            </Stack>
          )}
          {tab === 'register' && (!reg ? <CircularProgress size={20} /> : (
            <Stack spacing={1.5}>
              <Typography>{reg.totals.done ?? 0} of {reg.totals.people ?? 0} acknowledged version {reg.version ?? '—'}.</Typography>
              {reg.totals.pending > 0 && <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => run(() => api.post(`/doc-centre/knowledge/${id}/remind`, {}, { _silent: true }), 'Reminded')}>Remind the {reg.totals.pending} who have not</Button>}
              {reg.people.map((p) => (
                <Stack key={p.id} direction="row" justifyContent="space-between"><Typography variant="body2">{p.name}{p.department ? ` · ${p.department}` : ''}</Typography><Typography variant="body2" color={p.acknowledgedAt ? 'success.main' : 'warning.main'}>{p.acknowledgedAt ? stamp(p.acknowledgedAt) : 'Not yet'}</Typography></Stack>
              ))}
            </Stack>
          ))}
        </Stack>
      )}
    </SidePanel>
  );
}
