/*
 * Letterheads (Super Admin and HR Manager): drawn from the company's logo,
 * address and colours in one of three styles, or the company's own letterhead
 * uploaded as PDF or Word. One is the default for each company.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PdfPages, errorText, pretty } from '../../components/docCentre/docUi.jsx';

const STYLE_HINT = { CLASSIC: 'Logo left, name and address right, coloured rule', MODERN: 'Full-width colour band with the logo', MINIMAL: 'Centred logo and name, quiet footer' };
const BLANK = { name: '', kind: 'GENERATED', style: 'CLASSIC', primaryColour: '', accentColour: '', showLogo: true, showAddress: true, footerText: '', topMargin: 40, bottomMargin: 30, isDefault: false, companyId: '' };

export default function Letterheads() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [canManage, setCanManage] = useState(null);
  const [editing, setEditing] = useState(null); // {} new, or a letterhead
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');

  const load = () => api.get('/doc-centre/letterheads', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load letterheads.')); });
  useEffect(() => {
    load();
    api.get('/doc-centre/builder/options', { _silent: true }).then((r) => setCanManage(r.data.data.canManageLetterheads)).catch(() => setCanManage(false));
    api.get('/companies', { params: { view: 'switcher' }, _silent: true }).then((r) => setCompanies(r.data.data || [])).catch(() => null);
  }, []);
  const companyName = (id) => companies.find((c) => c.id === id)?.name || '';
  const makeDefault = async (lh) => {
    const body = new FormData(); body.append('isDefault', 'true');
    try { await api.patch(`/doc-centre/letterheads/${lh.id}`, body, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not change it.')); }
  };

  if (canManage === false) return <Alert severity="info">Only a Super Admin or HR Manager can manage letterheads.</Alert>;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Document Centre</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Letterheads</Typography>
          <Typography color="text.secondary">Every document written in the Document Centre uses the company's default letterhead, unless another is chosen.</Typography>
        </Box>
        <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setEditing({})} sx={{ textTransform: 'none', fontWeight: 800 }}>Add a letterhead</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {!rows ? <CircularProgress /> : !rows.length ? <Alert severity="info">No letterheads yet. Without one, documents use a Classic letterhead drawn from the company's logo and address.</Alert> : (
        <Grid container spacing={2}>
          {rows.map((lh) => (
            <Grid item xs={12} md={6} key={lh.id}>
              <Card variant="outlined" sx={{ borderRadius: 3, opacity: lh.isActive ? 1 : 0.6 }}>
                <CardContent>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography fontWeight={900} sx={{ flex: 1 }}>{lh.name}</Typography>
                    {lh.isDefault && <Chip size="small" color="primary" label="Default" />}
                    {!lh.isActive && <Chip size="small" label="Switched off" />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {companyName(lh.companyId)} · {lh.kind === 'UPLOADED' ? `Uploaded (${lh.backgroundName || 'PDF'})` : `${pretty(lh.style)} style`} · version {lh.version}
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                    <Button size="small" variant="outlined" onClick={() => setPreview(lh)} sx={{ textTransform: 'none' }}>Preview</Button>
                    <Button size="small" onClick={() => setEditing(lh)} sx={{ textTransform: 'none' }}>Edit</Button>
                    {!lh.isDefault && lh.isActive && <Button size="small" onClick={() => makeDefault(lh)} sx={{ textTransform: 'none' }}>Make default</Button>}
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {editing && <LetterheadDialog value={editing} companies={companies} onClose={() => setEditing(null)} onSaved={(lh) => { setEditing(null); load(); setPreview(lh); }} />}
      <Dialog open={!!preview} onClose={() => setPreview(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{preview?.name}</DialogTitle>
        <DialogContent sx={{ bgcolor: 'action.hover', pt: 2 }}>
          {preview && <PdfPages path={`/doc-centre/letterheads/${preview.id}/preview`} version={preview.version} maxWidth={720} />}
        </DialogContent>
        <DialogActions><Button onClick={() => setPreview(null)}>Close</Button></DialogActions>
      </Dialog>
    </Stack>
  );
}

function LetterheadDialog({ value, companies, onClose, onSaved }) {
  const isNew = !value.id;
  const [form, setForm] = useState(() => ({ ...BLANK, ...value, primaryColour: value.primaryColour || '', accentColour: value.accentColour || '', footerText: value.footerText || '', companyId: value.companyId || (companies.length === 1 ? companies[0].id : '') }));
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    setBusy(true); setError('');
    const body = new FormData();
    for (const k of ['name', 'kind', 'style', 'primaryColour', 'accentColour', 'footerText', 'topMargin', 'bottomMargin', 'showLogo', 'showAddress', 'isDefault', 'isActive', 'companyId']) {
      if (form[k] !== undefined && form[k] !== null && !(k === 'companyId' && !isNew)) body.append(k, String(form[k]));
    }
    if (file) body.append('file', file);
    try {
      const r = isNew ? await api.post('/doc-centre/letterheads', body, { _silent: true, timeout: 180000 }) : await api.patch(`/doc-centre/letterheads/${value.id}`, body, { _silent: true, timeout: 180000 });
      onSaved(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not save the letterhead.')); } finally { setBusy(false); }
  };
  const uploaded = form.kind === 'UPLOADED';
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{isNew ? 'Add a letterhead' : 'Edit letterhead'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField size="small" label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Main letterhead" inputProps={{ maxLength: 120 }} />
          {isNew && (
            <TextField select size="small" label="Company" value={form.companyId} onChange={(e) => set({ companyId: e.target.value })}>
              {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          )}
          <ToggleButtonGroup exclusive size="small" value={form.kind} onChange={(_e, v) => v && set({ kind: v })}>
            <ToggleButton value="GENERATED" sx={{ textTransform: 'none' }}>Drawn from the company's branding</ToggleButton>
            <ToggleButton value="UPLOADED" sx={{ textTransform: 'none' }}>Our own letterhead file</ToggleButton>
          </ToggleButtonGroup>
          {!uploaded ? (
            <>
              <TextField select size="small" label="Style" value={form.style} onChange={(e) => set({ style: e.target.value })} helperText={STYLE_HINT[form.style]}>
                {Object.keys(STYLE_HINT).map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={1.5}>
                <TextField size="small" type="color" label="Main colour" value={form.primaryColour || '#0a3aa9'} onChange={(e) => set({ primaryColour: e.target.value })} sx={{ width: 140 }} InputLabelProps={{ shrink: true }} />
                <TextField size="small" type="color" label="Accent colour" value={form.accentColour || '#cc9006'} onChange={(e) => set({ accentColour: e.target.value })} sx={{ width: 140 }} InputLabelProps={{ shrink: true }} />
                <Button size="small" onClick={() => set({ primaryColour: '', accentColour: '' })} sx={{ textTransform: 'none' }}>Use company colours</Button>
              </Stack>
              <Stack direction="row" spacing={1}>
                <FormControlLabel control={<Checkbox size="small" checked={form.showLogo} onChange={(e) => set({ showLogo: e.target.checked })} />} label={<Typography variant="body2">Logo</Typography>} />
                <FormControlLabel control={<Checkbox size="small" checked={form.showAddress} onChange={(e) => set({ showAddress: e.target.checked })} />} label={<Typography variant="body2">Address and contacts</Typography>} />
              </Stack>
              <TextField size="small" label="Footer text (optional)" value={form.footerText} onChange={(e) => set({ footerText: e.target.value })} helperText="Empty: company name, TIN and VRN." inputProps={{ maxLength: 300 }} />
            </>
          ) : (
            <>
              <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ textTransform: 'none', py: 2, borderStyle: 'dashed' }}>
                {file ? file.name : value.backgroundName ? `Replace ${value.backgroundName}` : 'Choose the letterhead (PDF or Word)'}
                <input hidden type="file" accept=".pdf,.doc,.docx,.odt,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </Button>
              <Typography variant="caption" color="text.secondary">Page 1 is used for the first page; page 2, if there is one, for the pages after. Leave the writing area empty in the file.</Typography>
              <Stack direction="row" spacing={1.5}>
                <TextField size="small" type="number" label="Space at the top (mm)" value={form.topMargin} onChange={(e) => set({ topMargin: e.target.value })} inputProps={{ min: 15, max: 120 }} />
                <TextField size="small" type="number" label="Space at the bottom (mm)" value={form.bottomMargin} onChange={(e) => set({ bottomMargin: e.target.value })} inputProps={{ min: 10, max: 80 }} />
              </Stack>
            </>
          )}
          <Stack direction="row" spacing={1}>
            <FormControlLabel control={<Checkbox size="small" checked={!!form.isDefault} onChange={(e) => set({ isDefault: e.target.checked })} />} label={<Typography variant="body2">Company default</Typography>} />
            {!isNew && <FormControlLabel control={<Checkbox size="small" checked={form.isActive !== false} onChange={(e) => set({ isActive: e.target.checked })} />} label={<Typography variant="body2">In use</Typography>} />}
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.name.trim() || (isNew && !form.companyId) || (uploaded && isNew && !file)}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
