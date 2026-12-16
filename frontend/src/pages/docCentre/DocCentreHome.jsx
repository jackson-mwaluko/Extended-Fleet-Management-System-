/*
 * Document Centre home: what needs me, what I sent, and the state of each
 * signing request, with "New signing request" (upload a PDF or Word file).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, InputAdornment, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import SearchIcon from '@mui/icons-material/Search';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import ApprovalIcon from '@mui/icons-material/ApprovalOutlined';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import WebIcon from '@mui/icons-material/WebOutlined';
import MailIcon from '@mui/icons-material/MailOutlined';
import ArchiveIcon from '@mui/icons-material/Inventory2Outlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { EVENT_LABEL, IdentityFields, StatusChip, errorText, identityReady, pretty } from '../../components/docCentre/docUi.jsx';

const TILES = [
  { key: 'awaiting', label: 'Awaiting my signature', tone: 'warning.main' },
  { key: 'stamping', label: 'Pending stamping', tone: 'warning.main' },
  { key: 'submitted', label: 'My requests', tone: 'primary.main' },
  { key: 'partial', label: 'Partially signed', tone: 'info.main' },
  { key: 'completed', label: 'Completed', tone: 'success.main' },
  { key: 'returned', label: 'Returned or rejected', tone: 'error.main' },
  { key: 'overdue', label: 'Overdue', tone: 'error.main' },
  { key: 'drafts', label: 'Drafts', tone: 'text.secondary' },
];
const TABS = [['awaiting', 'Needs me'], ['submitted', 'Sent by me'], ['all', 'All mine'], ['completed', 'Completed']];

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export default function DocCentreHome() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'awaiting';
  const [summary, setSummary] = useState(null);
  const [options, setOptions] = useState(null);
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [corrCounts, setCorrCounts] = useState(null);
  const [picked, setPicked] = useState([]);
  const [bulk, setBulk] = useState(false);

  useEffect(() => {
    api.get('/doc-centre/dashboard', { _silent: true }).then((r) => setSummary(r.data.data)).catch((e) => setError(errorText(e, 'The Document Centre could not be opened.')));
    api.get('/doc-centre/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
    api.get('/doc-centre/correspondence/options', { _silent: true }).then((r) => setCorrCounts(r.data.data.counts)).catch(() => null);
  }, []);

  const load = useCallback(() => {
    setList(null);
    setPicked([]);
    api.get('/doc-centre/documents', { params: { box, q: q || undefined, pageSize: 50 }, _silent: true })
      .then((r) => setList(r.data.data)).catch((e) => { setList({ rows: [], total: 0 }); setError(errorText(e, 'The list could not be loaded.')); });
  }, [box, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const tabs = summary?.canSeeCompany ? [...TABS, ['company', 'Company']] : TABS;
  const tabValue = tabs.some(([k]) => k === box) ? box : false;

  return (
    <Stack spacing={2.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1.5}>
        <Box>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Document Centre</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>Send documents for signature and stamping, and keep the signed copies.</Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" startIcon={<DrawIcon />} onClick={() => navigate('/doc-centre/signature')} sx={{ textTransform: 'none', fontWeight: 700 }}>
            My signature{options && !options.hasSignature ? ' (not set up)' : ''}
          </Button>
          {options?.canManageStamps && <Button variant="outlined" startIcon={<ApprovalIcon />} onClick={() => navigate('/doc-centre/stamps')} sx={{ textTransform: 'none', fontWeight: 700 }}>Company stamps</Button>}
          {options?.canManageStamps && <Button variant="outlined" startIcon={<WebIcon />} onClick={() => navigate('/doc-centre/letterheads')} sx={{ textTransform: 'none', fontWeight: 700 }}>Letterheads</Button>}
          <Button variant="outlined" startIcon={<ArticleIcon />} onClick={() => navigate('/doc-centre/compose')} sx={{ textTransform: 'none', fontWeight: 700 }}>Write a document</Button>
          <Button variant="outlined" startIcon={<MailIcon />} onClick={() => navigate('/doc-centre/correspondence')} sx={{ textTransform: 'none', fontWeight: 700 }}>
            Correspondence{corrCounts?.routed ? ` (${corrCounts.routed} for me)` : ''}
          </Button>
          <Button variant="outlined" startIcon={<ArchiveIcon />} onClick={() => navigate('/doc-centre/archive')} sx={{ textTransform: 'none', fontWeight: 700 }}>Archive</Button>
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setUploading(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>New signing request</Button>
        </Stack>
      </Stack>

      {error && <Alert severity="warning" onClose={() => setError('')}>{error}</Alert>}
      {options && !options.hasSignature && (
        <Alert severity="info" action={<Button size="small" onClick={() => navigate('/doc-centre/signature')}>Set up</Button>}>
          Set up your signature once, so you can sign documents sent to you.
        </Alert>
      )}

      <Grid container spacing={1.5}>
        {TILES.map((t) => (
          <Grid item xs={6} sm={3} key={t.key}>
            <Card variant="outlined" sx={{ borderRadius: 3, borderColor: box === t.key ? t.tone : undefined }}>
              <CardActionArea onClick={() => setParams({ box: t.key })} sx={{ p: 1.75 }}>
                <Typography sx={{ fontSize: 28, fontWeight: 900, color: summary?.counts?.[t.key] ? t.tone : 'text.disabled', lineHeight: 1.1 }}>
                  {summary ? summary.counts[t.key] : '·'}
                </Typography>
                <Typography sx={{ fontSize: TYPE.small, fontWeight: 700, color: 'text.secondary' }}>{t.label}</Typography>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} lg={8}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ px: 2, pt: 1 }} spacing={1}>
              <Tabs value={tabValue} onChange={(_e, v) => setParams({ box: v })} variant="scrollable" sx={{ minHeight: 42 }}>
                {tabs.map(([k, label]) => <Tab key={k} value={k} label={label} sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }} />)}
              </Tabs>
              <TextField size="small" placeholder="Search title or number" value={q} onChange={(e) => setQ(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ minWidth: 240 }} />
            </Stack>
            {!tabValue && <Typography sx={{ px: 2, pt: 1, fontWeight: 800 }}>{TILES.find((t) => t.key === box)?.label || pretty(box)}</Typography>}
            {!list ? <LinearProgress sx={{ m: 2 }} /> : !list.rows.length ? (
              <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>Nothing here.</Typography>
            ) : (
              <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />} sx={{ mt: 1 }}>
                {box === 'awaiting' && list.rows.some((d) => d.myTurn && d.myAction === 'SIGN') && (
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 0.75, bgcolor: 'action.hover' }}>
                    <Checkbox size="small" inputProps={{ 'aria-label': 'Choose all I can sign' }}
                      checked={picked.length > 0 && picked.length === list.rows.filter((d) => d.myTurn && d.myAction === 'SIGN').length}
                      onChange={(e) => setPicked(e.target.checked ? list.rows.filter((d) => d.myTurn && d.myAction === 'SIGN').map((d) => d.id) : [])} />
                    <Typography variant="body2" sx={{ flex: 1 }}>{picked.length ? `${picked.length} chosen` : 'Choose documents to sign together'}</Typography>
                    <Button size="small" variant="contained" disableElevation disabled={!picked.length} onClick={() => setBulk(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Sign chosen</Button>
                  </Stack>
                )}
                {list.rows.map((d) => (
                  <CardActionArea key={d.id} onClick={() => navigate(`/doc-centre/documents/${d.id}`)} sx={{ px: 2, py: 1.5 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      {box === 'awaiting' && d.myTurn && d.myAction === 'SIGN' && (
                        <Checkbox size="small" checked={picked.includes(d.id)} inputProps={{ 'aria-label': `Choose ${d.title}` }}
                          onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
                          onChange={(e) => setPicked((p) => (e.target.checked ? [...p, d.id] : p.filter((x) => x !== d.id)))} />
                      )}
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography fontWeight={800} noWrap sx={{ maxWidth: '100%' }}>{d.title}</Typography>
                          {d.myTurn && <Chip size="small" color="warning" label={`Your turn: ${pretty(d.myAction).toLowerCase()}${d.myTurnFor ? ` for ${d.myTurnFor}` : ''}`} sx={{ fontWeight: 700 }} />}
                          {d.priority === 'URGENT' && <Chip size="small" color="error" variant="outlined" label="Urgent" />}
                          {d.overdue && <Chip size="small" color="error" label="Overdue" />}
                          {d.confidential && <Chip size="small" variant="outlined" label="Confidential" />}
                        </Stack>
                        <Typography variant="body2" color="text.secondary" noWrap>
                          {d.number} · {pretty(d.category)} · from {d.requester} · {d.signed}/{d.signers} done
                          {d.waitingOn?.length ? ` · waiting on ${d.waitingOn.join(', ')}` : ''}
                          {d.deadline ? ` · due ${when(d.deadline)}` : ''}
                        </Typography>
                      </Box>
                      <StatusChip status={d.status} />
                    </Stack>
                  </CardActionArea>
                ))}
              </Stack>
            )}
          </Card>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900} gutterBottom>Recent activity</Typography>
              {!summary ? <CircularProgress size={20} /> : !summary.recent.length ? <Typography variant="body2" color="text.secondary">No activity yet.</Typography> : (
                <Stack spacing={1.25}>
                  {summary.recent.map((e) => (
                    <Box key={e.id} onClick={() => navigate(`/doc-centre/documents/${e.document.id}`)} sx={{ cursor: 'pointer' }}>
                      <Typography variant="body2"><b>{e.by}</b> · {(EVENT_LABEL[e.action] || pretty(e.action)).toLowerCase()}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{e.document.title} · {when(e.at)}</Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {bulk && <BulkSignDialog ids={picked} hasPin={!!options?.hasPin} hasSignature={!!options?.hasSignature} onClose={() => setBulk(false)}
        onDone={() => { setBulk(false); load(); api.get('/doc-centre/dashboard', { _silent: true }).then((r) => setSummary(r.data.data)).catch(() => null); }} />}
      <NewRequestDialog open={uploading} options={options} onClose={() => setUploading(false)} onCreated={(doc) => navigate(`/doc-centre/documents/${doc.id}`)} />
    </Stack>
  );
}

function NewRequestDialog({ open, onClose, onCreated, options }) {
  const { toast } = useToast();
  const [file, setFile] = useState(null);
  const [form, setForm] = useState({ title: '', category: 'LETTER', priority: 'NORMAL', confidential: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setFile(null); setForm({ title: '', category: 'LETTER', priority: 'NORMAL', confidential: false }); setError(''); } }, [open]);

  const send = async () => {
    setBusy(true); setError('');
    const body = new FormData();
    body.append('file', file);
    Object.entries(form).forEach(([k, v]) => body.append(k, String(v)));
    try {
      const r = await api.post('/doc-centre/documents', body, { _silent: true, timeout: 180000 });
      toast.success('Uploaded. Now add the signers and place their boxes.');
      onCreated(r.data.data);
    } catch (e) { setError(errorText(e, 'The document could not be uploaded.')); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>New signing request</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ textTransform: 'none', py: 2, borderStyle: 'dashed' }}>
            {file ? file.name : 'Choose a PDF or Word document (25 MB at most)'}
            <input hidden type="file" accept=".pdf,.doc,.docx,.odt,.rtf,application/pdf" onChange={(e) => {
              const f = e.target.files?.[0]; setFile(f || null);
              if (f && !form.title) setForm((x) => ({ ...x, title: f.name.replace(/\.[^.]+$/, '') }));
            }} />
          </Button>
          {file && /\.(docx?|odt|rtf)$/i.test(file.name) && <Typography variant="caption" color="text.secondary">Word files are turned into PDF on the server; check the pages look right before sending.</Typography>}
          <TextField label="Title" size="small" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} inputProps={{ maxLength: 200 }} />
          <Stack direction="row" spacing={1.5}>
            <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {(options?.categories || ['LETTER', 'OTHER']).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
            <TextField select fullWidth size="small" label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {(options?.priorities || ['NORMAL']).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
          </Stack>
          <FormControlLabel control={<Checkbox checked={form.confidential} onChange={(e) => setForm({ ...form, confidential: e.target.checked })} />}
            label={<Typography variant="body2">Confidential: only the people on it can open it, and the public check page hides the title and names.</Typography>} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={send} disabled={!file || !form.title.trim() || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>
          {busy ? 'Uploading…' : 'Upload and continue'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function BulkSignDialog({ ids, hasPin, hasSignature, onClose, onDone }) {
  const { toast } = useToast();
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/doc-centre/bulk-sign', { ids, ...who }, { _silent: true, timeout: 600000 });
      setResults(r.data.data);
      toast.success(`${r.data.data.signed} of ${ids.length} signed.`);
      if (r.data.data.signed === ids.length) onDone();
    } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : (results ? onDone : onClose)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Sign {ids.length} document{ids.length === 1 ? '' : 's'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!hasSignature && <Alert severity="warning">Set up your signature first (My signature).</Alert>}
          {results ? (
            <Stack spacing={0.75}>
              {results.results.map((r) => (
                <Typography key={r.id} variant="body2" color={r.ok ? 'success.main' : 'error'}>{r.ok ? `${r.number}: signed` : `Not signed: ${r.error}`}</Typography>
              ))}
            </Stack>
          ) : (
            <>
              <Typography variant="body2">Your signature goes on each one, in the boxes their senders placed, with today's date and time.</Typography>
              <IdentityFields hasPin={hasPin} value={who} onChange={setWho} onEnter={() => { if (identityReady(who) && !busy) go(); }} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {results ? <Button variant="contained" disableElevation onClick={onDone}>Close</Button> : (
          <>
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="contained" disableElevation onClick={go} disabled={busy || !hasSignature || !identityReady(who)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Sign all</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
