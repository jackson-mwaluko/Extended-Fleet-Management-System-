/*
 * The correspondence register: letters received and sent, internal memos,
 * and what has been circulated to me. "Register" records a new item with its
 * scans; a reply to a letter is registered from that letter's page.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Box, Button, Card, CardActionArea, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  InputAdornment, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DocPageIcon from '@mui/icons-material/MailOutlineRounded';
import { DocumentEmpty, DocumentHeader, DocumentWorkspace, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import SearchIcon from '@mui/icons-material/Search';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PersonPicker, errorText, pretty } from '../../components/docCentre/docUi.jsx';

export const DIRECTION_LABEL = { INCOMING: 'Received', OUTGOING: 'Sent', INTERNAL: 'Memo' };
export const CORR_STATUS = {
  OPEN: { label: 'Open', color: 'default' }, IN_PROGRESS: { label: 'In progress', color: 'warning' },
  ACTIONED: { label: 'Actioned', color: 'success' }, CLOSED: { label: 'Closed', color: 'default' },
};
export const PURPOSE_LABEL = { ACTION: 'For action', INFORMATION: 'For information', ACKNOWLEDGE: 'To acknowledge' };
const CHANNEL_LABEL = { HAND: 'By hand', POST: 'Post', EMAIL: 'Email', COURIER: 'Courier', PORTAL: 'Portal', OTHER: 'Other' };
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const STAGE = {
  REGISTERED: { label: 'Registered', color: 'default' }, ASSIGNED: { label: 'Assigned', color: 'info' }, UNDER_REVIEW: { label: 'Under review', color: 'info' },
  AWAITING_RESPONSE: { label: 'Awaiting response', color: 'warning' }, RESPONSE_PREPARED: { label: 'Response prepared', color: 'secondary' },
  ACTIONED: { label: 'Actioned', color: 'success' }, DISPATCHED: { label: 'Dispatched', color: 'success' }, CLOSED: { label: 'Closed', color: 'default' }, ARCHIVED: { label: 'Archived', color: 'default' },
};
export const CLASSIFICATION_LABEL = { GENERAL: 'General', INTERNAL: 'Internal', CONFIDENTIAL: 'Confidential', RESTRICTED: 'Restricted' };
export const PRIORITY_LABEL = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };

export function StageChip({ stage }) {
  const s = STAGE[stage] || { label: pretty(stage || 'REGISTERED'), color: 'default' };
  return <Chip size="small" color={s.color} variant={s.color === 'default' ? 'outlined' : 'filled'} label={s.label} sx={{ fontWeight: 700 }} />;
}

/** The registry's view: how many items stand at each stage. Clicking a stage lists them. */
function Tracking({ direction, onPick }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    setData(null);
    api.get('/doc-centre/correspondence/tracking', { params: { direction: direction || undefined }, _silent: true }).then((r) => setData(r.data.data)).catch(() => setData({ stages: {}, overdue: 0 }));
  }, [direction]);
  if (!data) return <LinearProgress sx={{ m: 2 }} />;
  return (
    <Box sx={{ p: 2, display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(5, 1fr)' } }}>
      {Object.entries(STAGE).map(([k, st]) => (
        <Card key={k} variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardActionArea onClick={() => onPick({ stage: k })} sx={{ p: 1.5 }}>
            <Typography variant="body2" color="text.secondary">{st.label}</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 24 }}>{data.stages[k] ?? 0}</Typography>
          </CardActionArea>
        </Card>
      ))}
      <Card variant="outlined" sx={{ borderRadius: 2.5, borderColor: 'error.main' }}>
        <CardActionArea onClick={() => onPick({ overdue: '1' })} sx={{ p: 1.5 }}>
          <Typography variant="body2" color="error.main">Overdue</Typography>
          <Typography sx={{ fontWeight: 900, fontSize: 24 }} color="error.main">{data.overdue}</Typography>
        </CardActionArea>
      </Card>
    </Box>
  );
}

export function CorrStatusChip({ status }) {
  const s = CORR_STATUS[status] || { label: pretty(status), color: 'default' };
  return <Chip size="small" color={s.color} variant={s.color === 'default' ? 'outlined' : 'filled'} label={s.label} sx={{ fontWeight: 700 }} />;
}

export default function Correspondence() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'routed';
  const direction = params.get('direction') || '';
  const stage = params.get('stage') || '';
  const overdue = params.get('overdue') === '1';
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [list, setList] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState('');
  const [registering, setRegistering] = useState(false);

  const loadOptions = () => api.get('/doc-centre/correspondence/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
  useEffect(() => { loadOptions(); }, []);
  const load = useCallback(() => {
    if (box === 'tracking') return;
    setList(null);
    api.get('/doc-centre/correspondence', { params: { box, direction: direction || undefined, status: status || undefined, stage: stage || undefined, priority: priority || undefined, overdue: overdue || undefined, q: q || undefined }, _silent: true })
      .then((r) => setList(r.data.data)).catch((e) => { setList({ rows: [], total: 0 }); setError(errorText(e, 'Could not load the register.')); });
  }, [box, direction, status, stage, priority, overdue, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const setParam = (k, v) => { const next = new URLSearchParams(params); if (v) next.set(k, v); else next.delete(k); setParams(next); };

  return (
    <DocumentWorkspace>
      <DocumentHeader icon={DocPageIcon} title="Correspondence"
        onBack={() => navigate('/doc-centre')}
        actions={(
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" onClick={() => navigate('/doc-centre/archive')} sx={{ textTransform: 'none', fontWeight: 700 }}>Archive</Button>
              <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setRegistering(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Register</Button>
            </Stack>
          </>
        )}>
        <Typography color="text.secondary">Letters received and sent, and internal memos, each with its register number, scans and who has it.</Typography>
      </DocumentHeader>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Card variant="outlined" sx={{ borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ px: 2, pt: 1 }} spacing={1}>
          <Tabs aria-label="Correspondence views" value={box} onChange={(_e, v) => setParam('box', v)} variant="scrollable" sx={{ minHeight: 42 }}>
            <Tab value="routed" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }}
              label={<Badge color="warning" badgeContent={options?.counts?.routed || 0} sx={{ pr: 1.5 }}>Waiting for me</Badge>} />
            <Tab value="mine" label="Mine" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }} />
            {options?.isRegistry && <Tab value="all" label="Whole register" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }} />}
            {options?.isRegistry && <Tab value="tracking" label="Tracking" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }} />}
          </Tabs>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <ToggleButtonGroup size="small" exclusive value={direction} onChange={(_e, v) => setParam('direction', v || '')}>
              <ToggleButton value="" sx={{ textTransform: 'none' }}>All</ToggleButton>
              {Object.entries(DIRECTION_LABEL).map(([k, l]) => <ToggleButton key={k} value={k} sx={{ textTransform: 'none' }}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            {box !== 'tracking' && (
              <>
                <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: 130 }}>
                  <MenuItem value="">Any</MenuItem>
                  {Object.entries(CORR_STATUS).map(([k, s]) => <MenuItem key={k} value={k}>{s.label}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Stage" value={stage} onChange={(e) => setParam('stage', e.target.value)} sx={{ width: 170 }}>
                  <MenuItem value="">Any</MenuItem>
                  {Object.entries(STAGE).map(([k, s]) => <MenuItem key={k} value={k}>{s.label}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} sx={{ width: 120 }}>
                  <MenuItem value="">Any</MenuItem>
                  {Object.entries(PRIORITY_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                </TextField>
                <FormControlLabel control={<Checkbox size="small" checked={overdue} onChange={(e) => setParam('overdue', e.target.checked ? '1' : '')} />} label={<Typography variant="body2">Overdue</Typography>} />
              </>
            )}
            <TextField size="small" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          </Stack>
        </Stack>
        {box === 'tracking' ? <Tracking direction={direction} onPick={(f) => { const next = new URLSearchParams(params); next.set('box', 'all'); next.delete('stage'); next.delete('overdue'); Object.entries(f).forEach(([k, v]) => next.set(k, v)); setParams(next); }} />
        : !list ? <LinearProgress sx={{ m: 2 }} /> : !list.rows.length ? (
          <DocumentEmpty icon={DocPageIcon} title={box === 'routed' ? 'Nothing is waiting for you.' : 'No correspondence matches'} />
        ) : list.rows.map((c) => (
          <CardActionArea key={c.id} onClick={() => navigate(`/doc-centre/correspondence/${c.id}`)} sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Chip size="small" variant="outlined" label={DIRECTION_LABEL[c.direction]} sx={{ minWidth: 76 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography fontWeight={800} noWrap sx={{ maxWidth: '100%' }}>{c.subject}</Typography>
                  {c.waitingFor.map((p) => <Chip key={p} size="small" color="warning" label={PURPOSE_LABEL[p]} />)}
                  {c.overdue && <Chip size="small" color="error" label="Overdue" />}
                  {['HIGH', 'URGENT'].includes(c.priority) && <Chip size="small" color={c.priority === 'URGENT' ? 'error' : 'warning'} variant="outlined" label={PRIORITY_LABEL[c.priority]} />}
                  {['CONFIDENTIAL', 'RESTRICTED'].includes(c.classification) ? <Chip size="small" variant="outlined" label={CLASSIFICATION_LABEL[c.classification]} /> : c.confidential && <Chip size="small" variant="outlined" label="Confidential" />}
                </Stack>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {c.number} · {c.partyName || 'Internal'} · {day(c.registeredAt)}{c.owner ? ` · owner ${c.owner}` : ''}{c.dueDate ? ` · reply by ${day(c.dueDate)}` : ''}
                </Typography>
              </Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.5} alignItems="flex-end">
                {c.stage && <StageChip stage={c.stage} />}
                <CorrStatusChip status={c.status} />
              </Stack>
            </Stack>
          </CardActionArea>
        ))}
      </Card>
      {registering && <RegisterDialog onClose={() => setRegistering(false)} onDone={(c) => { setRegistering(false); navigate(`/doc-centre/correspondence/${c.id}`); }} />}
    </DocumentWorkspace>
  );
}

/** Registers a received letter, a sent letter (optionally a signed document, or a reply) or a memo. */
export function RegisterDialog({ onClose, onDone, initial = {} }) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    direction: 'INCOMING', subject: '', partyName: '', partyAddress: '', partyReference: '', letterDate: '', registeredAt: new Date().toISOString().slice(0, 10),
    channel: '', category: 'LETTER', summary: '', replyNeeded: false, dueDate: '', confidential: false, signDocumentId: '', priority: 'NORMAL', classification: 'INTERNAL', sent: true, ...initial,
  });
  const [owner, setOwner] = useState(null);
  const [files, setFiles] = useState([]);
  const [signed, setSigned] = useState([]);
  const [categories, setCategories] = useState(['LETTER']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    api.get('/doc-centre/options', { _silent: true }).then((r) => setCategories(r.data.data.categories)).catch(() => null);
    api.get('/doc-centre/documents', { params: { box: 'completed', pageSize: 100 }, _silent: true }).then((r) => setSigned(r.data.data.rows)).catch(() => null);
  }, []);
  const save = async () => {
    setBusy(true); setError('');
    const body = new FormData();
    Object.entries(form).forEach(([k, v]) => { if (v !== '' && v != null) body.append(k, String(v)); });
    if (owner) body.append('ownerId', owner.id);
    files.forEach((f) => body.append('files', f));
    try {
      const r = await api.post('/doc-centre/correspondence', body, { _silent: true, timeout: 180000 });
      toast.success(`Registered as ${r.data.data.number}.`);
      onDone(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not register it.')); } finally { setBusy(false); }
  };
  const d = form.direction;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{initial.inReplyToId ? 'Register the reply' : 'Register correspondence'}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.75} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!initial.inReplyToId && (
            <ToggleButtonGroup exclusive size="small" value={d} onChange={(_e, v) => v && set({ direction: v })}>
              <ToggleButton value="INCOMING" sx={{ textTransform: 'none' }}>Letter received</ToggleButton>
              <ToggleButton value="OUTGOING" sx={{ textTransform: 'none' }}>Letter sent</ToggleButton>
              <ToggleButton value="INTERNAL" sx={{ textTransform: 'none' }}>Internal memo</ToggleButton>
            </ToggleButtonGroup>
          )}
          <TextField size="small" label="Subject" value={form.subject} onChange={(e) => set({ subject: e.target.value })} inputProps={{ maxLength: 300 }} />
          {d !== 'INTERNAL' && (
            <>
              <TextField size="small" label={d === 'INCOMING' ? 'From (person or organisation)' : 'To (person or organisation)'} value={form.partyName} onChange={(e) => set({ partyName: e.target.value })} inputProps={{ maxLength: 200 }} />
              <TextField size="small" label="Address (optional)" value={form.partyAddress} onChange={(e) => set({ partyAddress: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 500 }} />
              <Stack direction="row" spacing={1}>
                <TextField size="small" fullWidth label="Their reference" value={form.partyReference} onChange={(e) => set({ partyReference: e.target.value })} inputProps={{ maxLength: 120 }} />
                <TextField size="small" fullWidth type="date" label="Date on the letter" InputLabelProps={{ shrink: true }} value={form.letterDate} onChange={(e) => set({ letterDate: e.target.value })} />
              </Stack>
            </>
          )}
          <Stack direction="row" spacing={1}>
            <TextField size="small" fullWidth type="date" label={d === 'INCOMING' ? 'Received on' : d === 'OUTGOING' ? 'Sent on' : 'Issued on'} InputLabelProps={{ shrink: true }} value={form.registeredAt} onChange={(e) => set({ registeredAt: e.target.value })} />
            {d !== 'INTERNAL' && (
              <TextField select size="small" fullWidth label={d === 'INCOMING' ? 'Came by' : 'Sent by'} value={form.channel} onChange={(e) => set({ channel: e.target.value })}>
                <MenuItem value="">—</MenuItem>
                {Object.entries(CHANNEL_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
            )}
            <TextField select size="small" fullWidth label="Category" value={form.category} onChange={(e) => set({ category: e.target.value })}>
              {categories.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
          </Stack>
          {d === 'OUTGOING' && signed.length > 0 && (
            <TextField select size="small" label="The signed document that was sent (optional)" value={form.signDocumentId} onChange={(e) => set({ signDocumentId: e.target.value })}>
              <MenuItem value="">None</MenuItem>
              {signed.map((s) => <MenuItem key={s.id} value={s.id}>{s.number} · {s.title}</MenuItem>)}
            </TextField>
          )}
          <TextField size="small" label="Summary (optional)" value={form.summary} onChange={(e) => set({ summary: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 4000 }} />
          <Box>
            <Typography variant="body2" sx={{ mb: 0.5 }}>Owner (the person responsible){owner ? `: ${owner.name}` : ''}</Typography>
            {owner ? <Button size="small" onClick={() => setOwner(null)}>Change</Button> : <PersonPicker label="Choose the owner (optional)" onPick={setOwner} />}
          </Box>
          {d === 'INCOMING' && (
            <Stack direction="row" spacing={1} alignItems="center">
              <FormControlLabel control={<Checkbox size="small" checked={form.replyNeeded} onChange={(e) => set({ replyNeeded: e.target.checked })} />} label={<Typography variant="body2">Needs a reply</Typography>} />
              {form.replyNeeded && <TextField size="small" type="date" label="Reply by" InputLabelProps={{ shrink: true }} value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />}
            </Stack>
          )}
          <Stack direction="row" spacing={1}>
            <TextField select size="small" fullWidth label="Priority" value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
              {Object.entries(PRIORITY_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
            <TextField select size="small" fullWidth label="Classification" value={form.classification} onChange={(e) => set({ classification: e.target.value, confidential: ['CONFIDENTIAL', 'RESTRICTED'].includes(e.target.value) })}
              helperText={form.classification === 'RESTRICTED' ? 'Only the people on it — not even the registry' : form.classification === 'CONFIDENTIAL' ? 'Only the people it is given to, and the Super Admin' : ' '}>
              {Object.entries(CLASSIFICATION_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          </Stack>
          {d === 'OUTGOING' && (
            <FormControlLabel control={<Checkbox size="small" checked={form.sent} onChange={(e) => set({ sent: e.target.checked })} />}
              label={<Typography variant="body2">Already sent (untick if it still has to go out — record the dispatch later)</Typography>} />
          )}
          <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ textTransform: 'none', borderStyle: 'dashed', py: 1.5 }}>
            {files.length ? files.map((f) => f.name).join(', ') : 'Attach the scan (PDF or photo, up to 10 files)'}
            <input hidden multiple type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFiles([...(e.target.files || [])].slice(0, 10))} />
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.subject.trim() || (d !== 'INTERNAL' && !form.partyName.trim())}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Register</Button>
      </DialogActions>
    </Dialog>
  );
}
