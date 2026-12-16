/*
 * The archive: completed signed documents and closed correspondence, with
 * how long each is kept. The Super Admin sets the retention rules, puts items
 * on legal hold, and disposes of items past their date (PIN or app password);
 * the register entry and its record always remain.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, InputAdornment, LinearProgress,
  MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SearchIcon from '@mui/icons-material/Search';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { IdentityFields, errorText, identityReady, pretty } from '../../components/docCentre/docUi.jsx';
import { DIRECTION_LABEL } from './Correspondence.jsx';

const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const KIND_LABEL = { SIGNED: 'Signed documents', CORRESPONDENCE: 'Correspondence' };
const YEARS = Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() - i));

export default function Archive() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || 'SIGNED';
  const [q, setQ] = useState('');
  const [year, setYear] = useState('');
  const [category, setCategory] = useState('');
  const [due, setDue] = useState(false);
  const [data, setData] = useState(null);
  const [categories, setCategories] = useState([]);
  const [hasPin, setHasPin] = useState(false);
  const [error, setError] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [acting, setActing] = useState(null); // { row, action: 'hold' | 'release' | 'dispose' }

  useEffect(() => {
    api.get('/doc-centre/options', { _silent: true }).then((r) => { setCategories(r.data.data.categories); setHasPin(r.data.data.hasPin); }).catch(() => null);
  }, []);
  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/archive', { params: { kind, q: q || undefined, year: year || undefined, category: category || undefined, due: due ? 'true' : undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0 }); setError(errorText(e, 'Could not load the archive.')); });
  }, [kind, q, year, category, due]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const open = (r) => navigate(r.kind === 'SIGNED' ? `/doc-centre/documents/${r.id}` : `/doc-centre/correspondence/${r.id}`);

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Document Centre</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Archive</Typography>
          <Typography color="text.secondary">Completed signed documents and closed correspondence, and how long each is kept.</Typography>
        </Box>
        <Button variant="outlined" onClick={() => setRulesOpen(true)} sx={{ textTransform: 'none', fontWeight: 700 }}>Retention rules</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Card variant="outlined" sx={{ borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ px: 2, pt: 1 }} spacing={1}>
          <Tabs value={kind} onChange={(_e, v) => setParams({ kind: v })} sx={{ minHeight: 42 }}>
            {Object.entries(KIND_LABEL).map(([k, l]) => <Tab key={k} value={k} label={l} sx={{ textTransform: 'none', fontWeight: 800, minHeight: 42 }} />)}
          </Tabs>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <TextField select size="small" label="Year" value={year} onChange={(e) => setYear(e.target.value)} sx={{ width: 110 }}>
              <MenuItem value="">Any</MenuItem>{YEARS.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ width: 150 }}>
              <MenuItem value="">Any</MenuItem>{categories.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>
            <TextField size="small" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            {data?.canManage && <FormControlLabel control={<Switch size="small" checked={due} onChange={(e) => setDue(e.target.checked)} />} label={<Typography variant="body2">Due for disposal</Typography>} />}
          </Stack>
        </Stack>
        {!data ? <LinearProgress sx={{ m: 2 }} /> : !data.rows.length ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>Nothing here.</Typography> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ mt: 1 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Number</TableCell><TableCell>Title</TableCell><TableCell>Category</TableCell>
                  <TableCell>{kind === 'SIGNED' ? 'Completed' : 'Date'}</TableCell><TableCell>Keep until</TableCell><TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r)}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.number}</TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={700}>{r.title}</Typography>
                      {r.kind === 'CORRESPONDENCE' && <Typography variant="caption" color="text.secondary">{DIRECTION_LABEL[r.direction]}{r.partyName ? ` · ${r.partyName}` : ''}</Typography>}
                    </TableCell>
                    <TableCell>{pretty(r.category)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(r.date)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {r.disposedAt ? <Chip size="small" color="error" label={`Disposed ${day(r.disposedAt)}`} />
                        : <Stack direction="row" spacing={0.5} alignItems="center">
                          <span>{day(r.keepUntil)}</span>
                          {r.legalHold && <Chip size="small" color="secondary" label="Hold" />}
                          {r.dueForDisposal && <Chip size="small" color="warning" label="Due" />}
                        </Stack>}
                    </TableCell>
                    <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ whiteSpace: 'nowrap' }}>
                      {data.canManage && !r.disposedAt && (
                        <>
                          <Button size="small" onClick={() => setActing({ row: r, action: r.legalHold ? 'release' : 'hold' })} sx={{ textTransform: 'none' }}>{r.legalHold ? 'Release hold' : 'Hold'}</Button>
                          {r.dueForDisposal && <Button size="small" color="error" onClick={() => setActing({ row: r, action: 'dispose' })} sx={{ textTransform: 'none' }}>Dispose</Button>}
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Card>
      {rulesOpen && <RulesDialog categories={categories} onClose={() => { setRulesOpen(false); load(); }} />}
      {acting && <ActDialog {...acting} hasPin={hasPin} onClose={() => setActing(null)} onDone={(msg) => { setActing(null); toast.success(msg); load(); }} />}
    </Stack>
  );
}

function ActDialog({ row, action, hasPin, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try {
      if (action === 'dispose') {
        await api.post(`/doc-centre/archive/${row.kind}/${row.id}/dispose`, { reason, ...who }, { _silent: true });
        onDone(`${row.number} disposed of. Its register entry remains.`);
      } else {
        await api.post(`/doc-centre/archive/${row.kind}/${row.id}/hold`, { hold: action === 'hold', reason }, { _silent: true });
        onDone(action === 'hold' ? `${row.number} is on legal hold.` : 'Hold released.');
      }
    } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  const ready = action === 'release' || (reason.trim() && (action !== 'dispose' || identityReady(who)));
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{action === 'dispose' ? `Dispose of ${row.number}` : action === 'hold' ? 'Put on legal hold' : 'Release the legal hold'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {action === 'dispose' && <Alert severity="warning">Its files are destroyed for good. The register entry, its fingerprint and its record stay.</Alert>}
          {action !== 'release' && <TextField autoFocus label={action === 'dispose' ? 'Reason for disposal' : 'Why (case, audit, request)'} multiline minRows={2} value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 500 }} />}
          {action === 'dispose' && <IdentityFields hasPin={hasPin} value={who} onChange={setWho} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" disableElevation color={action === 'dispose' ? 'error' : 'primary'} disabled={!ready || busy} onClick={go}>
          {action === 'dispose' ? 'Dispose' : action === 'hold' ? 'Put on hold' : 'Release'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RulesDialog({ categories, onClose }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ kind: 'SIGNED', category: '*', years: 10 });
  const load = () => api.get('/doc-centre/retention', { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData({ rules: [], defaults: {}, canManage: false }));
  useEffect(() => { load(); }, []);
  const save = async () => {
    try { await api.put('/doc-centre/retention', { ...form, years: Number(form.years) }, { _silent: true }); toast.success('Rule saved.'); load(); }
    catch (e) { toast.error(errorText(e, 'Could not save the rule.')); }
  };
  const remove = async (id) => {
    try { await api.delete(`/doc-centre/retention/${id}`, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not remove it.')); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Retention rules</DialogTitle>
      <DialogContent>
        {!data ? <CircularProgress size={22} /> : (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Without a rule: signed documents are kept {data.defaults.SIGNED} years from completion, correspondence {data.defaults.CORRESPONDENCE} years from the date it was received, sent or issued.
              Nothing is deleted automatically: items past their date are marked “Due” for the Super Admin to review.
            </Typography>
            {data.rules.length > 0 && (
              <Table size="small">
                <TableBody>
                  {data.rules.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>{KIND_LABEL[r.kind]}</TableCell>
                      <TableCell>{r.category === '*' ? 'Every category' : pretty(r.category)}</TableCell>
                      <TableCell>{r.years} years{r.companyId ? '' : ' (every company)'}</TableCell>
                      <TableCell align="right">{data.canManage && <IconButton size="small" aria-label="Remove rule" onClick={() => remove(r.id)}><DeleteIcon fontSize="inherit" /></IconButton>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {data.canManage && (
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField select size="small" label="Records" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} sx={{ width: 170 }}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} sx={{ width: 150 }}>
                  <MenuItem value="*">Every category</MenuItem>{categories.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                </TextField>
                <TextField size="small" type="number" label="Years" value={form.years} onChange={(e) => setForm({ ...form, years: e.target.value })} inputProps={{ min: 1, max: 100 }} sx={{ width: 90 }} />
                <Button variant="contained" disableElevation onClick={save}>Save</Button>
              </Stack>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
