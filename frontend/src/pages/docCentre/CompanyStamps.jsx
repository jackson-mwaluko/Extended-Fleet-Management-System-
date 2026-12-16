/*
 * Company stamps (Super Admin and HR Manager): add a stamp from a clean scan,
 * replace or switch it off, and choose who may use it: named people, a role,
 * or a department. Stamps only ever show here as SPECIMEN previews.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { ROLE_LABELS, roleLabel } from '../../utils/roleLadder.js';
import { AuthImage, errorText, pretty } from '../../components/docCentre/docUi.jsx';

const SUBJECT_LABEL = { USER: 'Person', ROLE: 'Role', DEPARTMENT: 'Department' };

export default function CompanyStamps() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [stamps, setStamps] = useState(null);
  const [options, setOptions] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [versions, setVersions] = useState({});

  const load = () => api.get('/doc-centre/stamps', { _silent: true }).then((r) => setStamps(r.data.data)).catch((e) => { setStamps([]); setError(errorText(e, 'Could not load the stamps.')); });
  useEffect(() => {
    load();
    api.get('/doc-centre/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
    api.get('/companies', { params: { view: 'switcher' }, _silent: true }).then((r) => setCompanies(r.data.data || [])).catch(() => null);
    api.get('/departments', { params: { limit: 500 }, _silent: true }).then((r) => setDepartments(Array.isArray(r.data.data) ? r.data.data : r.data.data?.rows || [])).catch(() => null);
  }, []);

  const patch = async (s, body) => {
    try { await api.patch(`/doc-centre/stamps/${s.id}`, body, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not save.')); }
  };
  const replaceImage = async (s, file) => {
    if (!file) return;
    const body = new FormData(); body.append('image', file);
    try { await api.post(`/doc-centre/stamps/${s.id}/image`, body, { _silent: true }); toast.success('Stamp image replaced.'); setVersions((v) => ({ ...v, [s.id]: (v[s.id] || 0) + 1 })); load(); }
    catch (e) { toast.error(errorText(e, 'Could not replace the image.')); }
  };
  const revoke = async (s, p) => {
    try { await api.delete(`/doc-centre/stamps/${s.id}/permissions/${p.id}`, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not remove.')); }
  };

  if (options && !options.canManageStamps) return <Alert severity="info">Only a Super Admin or HR Manager can manage company stamps.</Alert>;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Document Centre</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Company stamps</Typography>
          <Typography color="text.secondary">Stamps are stored encrypted. Only the people, roles or departments you allow can put a stamp on a document.</Typography>
        </Box>
        <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Add a stamp</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {!stamps ? <CircularProgress /> : !stamps.length ? <Alert severity="info">No stamps yet. Add one from a clean scan on white paper.</Alert> : (
        <Grid container spacing={2}>
          {stamps.map((s) => (
            <Grid item xs={12} md={6} key={s.id}>
              <Card variant="outlined" sx={{ borderRadius: 3, opacity: s.isActive ? 1 : 0.65 }}>
                <CardContent>
                  <Stack direction="row" spacing={2}>
                    <Box sx={{ width: 140, flex: 'none', border: 1, borderColor: 'divider', borderRadius: 2, p: 1, bgcolor: '#fff', display: 'grid', placeItems: 'center' }}>
                      <AuthImage path={`/doc-centre/stamps/${s.id}/preview`} version={`${s.version}-${versions[s.id] || 0}`} alt={s.name} />
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography fontWeight={900}>{s.name}</Typography>
                      <Typography variant="body2" color="text.secondary">{pretty(s.type)} · {s.companyName} · version {s.version}</Typography>
                      {s.description && <Typography variant="body2" sx={{ mt: 0.5 }}>{s.description}</Typography>}
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                        <FormControlLabel control={<Switch size="small" checked={s.isActive} onChange={(e) => patch(s, { isActive: e.target.checked })} />} label={<Typography variant="body2">{s.isActive ? 'In use' : 'Switched off'}</Typography>} />
                        <Button size="small" component="label" startIcon={<UploadIcon />} sx={{ textTransform: 'none' }}>
                          Replace image<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => replaceImage(s, e.target.files?.[0])} />
                        </Button>
                      </Stack>
                    </Box>
                  </Stack>
                  <Typography variant="body2" fontWeight={800} sx={{ mt: 2, mb: 1 }}>Who may use it</Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
                    {s.permissions.length ? s.permissions.map((p) => (
                      <Chip key={p.id} size="small" label={`${SUBJECT_LABEL[p.subjectType]}: ${p.subjectType === 'ROLE' ? roleLabel(p.name) : p.name}`} onDelete={() => revoke(s, p)} />
                    )) : <Typography variant="body2" color="text.secondary">Nobody yet.</Typography>}
                  </Stack>
                  <GrantRow stamp={s} departments={departments} onGranted={load} />
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      <NewStampDialog open={creating} onClose={() => setCreating(false)} types={options?.stampTypes || []} companies={companies} departments={departments} onCreated={() => { setCreating(false); load(); }} />
    </Stack>
  );
}

function GrantRow({ stamp, departments, onGranted }) {
  const { toast } = useToast();
  const [type, setType] = useState('USER');
  const [subject, setSubject] = useState(null);
  const [q, setQ] = useState('');
  const [people, setPeople] = useState([]);
  useEffect(() => {
    if (type !== 'USER') return undefined;
    const t = setTimeout(() => api.get('/doc-centre/people', { params: { q: q || undefined, companyId: stamp.companyId }, _silent: true })
      .then((r) => setPeople(r.data.data)).catch(() => setPeople([])), 250);
    return () => clearTimeout(t);
  }, [q, type, stamp.companyId]);
  const choices = type === 'USER' ? people.map((p) => ({ id: p.id, label: `${p.name}${p.jobTitle ? ` · ${p.jobTitle}` : ''}` }))
    : type === 'ROLE' ? Object.keys(ROLE_LABELS).map((r) => ({ id: r, label: roleLabel(r) }))
      : departments.map((d) => ({ id: d.id, label: d.name }));
  const grant = async () => {
    try { await api.post(`/doc-centre/stamps/${stamp.id}/permissions`, { subjectType: type, subjectId: subject.id }, { _silent: true }); setSubject(null); setQ(''); onGranted(); }
    catch (e) { toast.error(errorText(e, 'Could not allow that.')); }
  };
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <TextField select size="small" value={type} onChange={(e) => { setType(e.target.value); setSubject(null); }} sx={{ width: 130 }}>
        {Object.entries(SUBJECT_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
      </TextField>
      <Autocomplete size="small" sx={{ flex: 1 }} options={choices} value={subject} onChange={(_e, v) => setSubject(v)}
        inputValue={q} onInputChange={(_e, v) => setQ(v)} filterOptions={type === 'USER' ? (x) => x : undefined}
        isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} placeholder={`Choose a ${SUBJECT_LABEL[type].toLowerCase()}`} />} />
      <Button size="small" variant="outlined" disabled={!subject} onClick={grant}>Allow</Button>
    </Stack>
  );
}

function NewStampDialog({ open, onClose, onCreated, types, companies, departments }) {
  const [form, setForm] = useState({ name: '', type: 'OFFICIAL', description: '', companyId: '', departmentId: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setForm({ name: '', type: 'OFFICIAL', description: '', companyId: companies.length === 1 ? companies[0].id : '', departmentId: '' }); setFile(null); setError(''); } }, [open, companies]);
  const save = async () => {
    setBusy(true); setError('');
    const body = new FormData();
    body.append('image', file);
    Object.entries(form).forEach(([k, v]) => { if (v) body.append(k, v); });
    try { await api.post('/doc-centre/stamps', body, { _silent: true }); onCreated(); } catch (e) { setError(errorText(e, 'Could not add the stamp.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Add a company stamp</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ textTransform: 'none', py: 2, borderStyle: 'dashed' }}>
            {file ? file.name : 'Choose a clear scan of the stamp (PNG, JPG or WEBP)'}
            <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Button>
          <Typography variant="caption" color="text.secondary">Stamp once on plain white paper and scan or photograph it straight on. The white is removed for you.</Typography>
          <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Official company stamp" inputProps={{ maxLength: 120 }} />
          <Stack direction="row" spacing={1.5}>
            <TextField select fullWidth size="small" label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {types.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}
            </TextField>
            <TextField select fullWidth size="small" label="Company" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
              {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          </Stack>
          {form.type === 'DEPARTMENT' && (
            <TextField select size="small" label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
              {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
          )}
          <TextField size="small" label="Description (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 500 }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={!file || !form.name.trim() || !form.companyId || busy}>Add stamp</Button>
      </DialogActions>
    </Dialog>
  );
}
