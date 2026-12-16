/*
 * Editing a template: name, category, letterhead, the fields people fill in,
 * and the wording. Every save is a new version; older versions can be
 * brought back. "Try it" starts a document from the saved template.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { BlockEditor, FieldsEditor, placeholderGroups } from '../../components/docCentre/BlockEditor.jsx';

const when = (d) => new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function TemplateEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [tpl, setTpl] = useState(null);
  const [form, setForm] = useState(null);
  const [options, setOptions] = useState(null);
  const [letterheads, setLetterheads] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);

  const load = () => api.get(`/doc-centre/templates/${id}`, { _silent: true }).then((r) => {
    setTpl(r.data.data);
    const t = r.data.data;
    setForm({ name: t.name, category: t.category, description: t.description || '', letterheadId: t.letterheadId || '', blocks: t.blocks, fields: t.fields });
    setDirty(false);
  }).catch((e) => setError(errorText(e, 'Could not open the template.')));
  useEffect(() => {
    load();
    api.get('/doc-centre/builder/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
    api.get('/doc-centre/letterheads', { _silent: true }).then((r) => setLetterheads(r.data.data)).catch(() => null);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => { setDirty(true); setForm((f) => ({ ...f, ...patch })); };
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.patch(`/doc-centre/templates/${id}`, { ...form, letterheadId: form.letterheadId || null, note }, { _silent: true });
      toast.success('Saved as a new version.'); setNote(''); load();
    } catch (e) { setError(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const restore = async (v) => {
    if (!window.confirm(`Bring back version ${v}? It becomes the newest version; nothing is lost.`)) return;
    try { await api.post(`/doc-centre/templates/${id}/versions/${v}/restore`, {}, { _silent: true }); toast.success(`Version ${v} restored.`); load(); }
    catch (e) { toast.error(errorText(e, 'Could not restore.')); }
  };
  const setStatus = async (status) => {
    try { await api.post(`/doc-centre/templates/${id}/status`, { status }, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not change it.')); }
  };
  const tryIt = async () => {
    try { const r = await api.post('/doc-centre/composed', { templateId: id }, { _silent: true }); navigate(`/doc-centre/compose/${r.data.data.id}`); }
    catch (e) { toast.error(errorText(e, 'Could not start a document.')); }
  };

  if (error && !tpl) return <Alert severity="warning">{error}</Alert>;
  if (!form) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  if (tpl.builtIn) return <Alert severity="info">Ready-made templates cannot be changed. Copy it from the Templates page to make your own.</Alert>;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre/templates')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Templates</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>{form.name || 'Template'}</Typography>
          <Typography variant="caption" color="text.secondary">Version {tpl.version}{tpl.status === 'ARCHIVED' ? ' · archived' : ''}{dirty ? ' · not saved' : ''}</Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" onClick={tryIt} disabled={dirty} sx={{ textTransform: 'none' }}>Try it</Button>
          {tpl.status === 'ACTIVE'
            ? <Button color="inherit" onClick={() => setStatus('ARCHIVED')} sx={{ textTransform: 'none' }}>Archive</Button>
            : <Button onClick={() => setStatus('ACTIVE')} sx={{ textTransform: 'none' }}>Bring back</Button>}
          <Button variant="contained" disableElevation onClick={save} disabled={busy || !dirty || !form.name.trim()} sx={{ textTransform: 'none', fontWeight: 800 }}>Save new version</Button>
        </Stack>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900} gutterBottom>Wording</Typography>
              <BlockEditor blocks={form.blocks} onChange={(blocks) => set({ blocks })} groups={placeholderGroups(options, form.fields)} />
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Stack spacing={2}>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Stack spacing={1.5}>
                  <TextField size="small" label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} inputProps={{ maxLength: 120 }} />
                  <Stack direction="row" spacing={1}>
                    <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => set({ category: e.target.value })}>
                      {(options?.categories || [form.category]).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                    </TextField>
                    <TextField select fullWidth size="small" label="Letterhead" value={form.letterheadId} onChange={(e) => set({ letterheadId: e.target.value })}>
                      <MenuItem value="">Company default</MenuItem>
                      {letterheads.filter((l) => !tpl.companyId || l.companyId === tpl.companyId).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
                    </TextField>
                  </Stack>
                  <TextField size="small" label="Description" value={form.description} onChange={(e) => set({ description: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 500 }} />
                  <TextField size="small" label="What changed (saved with the version)" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 200 }} />
                </Stack>
              </CardContent>
            </Card>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Typography fontWeight={900} gutterBottom>Fields people fill in</Typography>
                <FieldsEditor fields={form.fields} onChange={(fields) => set({ fields })} />
              </CardContent>
            </Card>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Typography fontWeight={900} gutterBottom>Versions</Typography>
                <Stack spacing={1}>
                  {tpl.versions.map((v) => (
                    <Stack key={v.id} direction="row" spacing={1} alignItems="center">
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="body2"><b>Version {v.version}</b>{v.note ? ` · ${v.note}` : ''}</Typography>
                        <Typography variant="caption" color="text.secondary">{when(v.createdAt)}{v.by ? ` · ${v.by}` : ''}</Typography>
                      </Box>
                      {v.version !== tpl.version && <Button size="small" onClick={() => restore(v.version)} sx={{ textTransform: 'none' }}>Restore</Button>}
                    </Stack>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </Grid>
      </Grid>
    </Stack>
  );
}
