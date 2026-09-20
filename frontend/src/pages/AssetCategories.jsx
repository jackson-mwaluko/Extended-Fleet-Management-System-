import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardActionArea, Button, Stack, Typography, Grid, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Chip, Tooltip,
  InputAdornment, CardContent,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import LockIcon from '@mui/icons-material/LockOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import { api } from '../api/client.js';
import { CATEGORY_SVGS, svgFor } from '../assets/categoryIcons.js';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const ICON_KEYS = Object.keys(CATEGORY_SVGS);
const emptyForm = { name: '', abbr: '', icon: 'other' };

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function AssetCategories() {
  const { toast } = useToast();
  const { hasRole } = useAuth();
  const canManage = hasRole('ICT_ADMIN');

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/asset-categories');
      setRows(data.data);
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setForm(emptyForm); setDialog('create'); };
  const openEdit = (row) => { setForm({ id: row.id, name: row.name, abbr: row.abbr || '', icon: row.icon || 'other' }); setDialog('edit'); };

  // Auto-suggest an abbreviation from the name as the user types (only when empty).
  const onName = (name) => {
    setForm((f) => {
      const autoAbbr = !f.abbr || f.abbr === autoAbbrFrom(f.name)
        ? autoAbbrFrom(name) : f.abbr;
      return { ...f, name, abbr: autoAbbr };
    });
  };

  const save = async () => {
    if (!form.name.trim()) { toast.error('Category name is required.'); return; }
    setSaving(true);
    try {
      const payload = { name: form.name.trim(), abbr: form.abbr.trim().toUpperCase() || null, icon: form.icon };
      if (dialog === 'create') { await api.post('/asset-categories', payload, { _silent: true }); toast.success('Category created.'); }
      else { await api.patch(`/asset-categories/${form.id}`, payload, { _silent: true }); toast.success('Category saved.'); }
      setDialog(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save.');
    } finally { setSaving(false); }
  };

  const doDelete = async () => {
    try {
      await api.delete(`/asset-categories/${confirmDel.id}`, { _silent: true });
      toast.success('Category deleted.');
      setConfirmDel(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not delete (it may have assets linked).');
    }
  };

  const filtered = rows.filter((r) => !search || r.name.toLowerCase().includes(search.toLowerCase()) || (r.abbr || '').toLowerCase().includes(search.toLowerCase()));

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.75} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><CategoryIcon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">Asset Categories</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 580 }}>The kinds of asset you track. Each carries an icon (used as a default image) and a short code used when generating asset codes.</Typography>
              </Box>
            </Stack>
            {canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none', whiteSpace: 'nowrap', bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9) } }}>New Category</Button>}
          </Stack>
        </CardContent>
      </Card>

      <Card sx={{ ...softCard, p: 2, mb: 2.5 }}>
        <TextField size="small" fullWidth placeholder="Search categories…" value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} />
      </Card>

      {loading ? (
        <Grid container spacing={2}>{[...Array(8)].map((_, i) => <Grid item xs={6} sm={4} md={3} lg={2} key={i}><Card sx={{ ...softCard, height: 150 }} /></Grid>)}</Grid>
      ) : (
        <Grid container spacing={2}>
          {filtered.map((c) => (
            <Grid item xs={6} sm={4} md={3} lg={2} key={c.id}>
              <Card sx={{
                ...softCard, height: '100%', position: 'relative', transition: '.22s ease',
                '&:hover .cat-actions': { opacity: 1 },
                '&:hover': { transform: 'translateY(-4px)', borderColor: (t) => alpha(t.palette.primary.main, 0.5), boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette.primary.main, 0.6)}` },
              }}>
                <CardActionArea onClick={() => canManage && openEdit(c)} disabled={!canManage} sx={{ p: 2.5, height: '100%', borderRadius: 4, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 64, height: 64, borderRadius: 3, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
                    <Box sx={{ width: 34, height: 34 }} dangerouslySetInnerHTML={{ __html: svgFor(c) }} />
                  </Box>
                  <Typography fontWeight={800} align="center" noWrap sx={{ width: '100%' }}>{c.name}</Typography>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    {c.abbr && <Chip size="small" label={c.abbr} sx={{ borderRadius: 1.5, fontFamily: 'monospace', fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' }} />}
                    {c.isSystem && <Tooltip title="System category — protected"><LockIcon sx={{ fontSize: 14, color: 'text.disabled' }} /></Tooltip>}
                  </Stack>
                </CardActionArea>
                {canManage && (
                  <Box className="cat-actions" sx={{ position: 'absolute', top: 6, right: 6, opacity: 0, transition: 'opacity .15s' }}>
                    <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(c)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    {!c.isSystem && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(c)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                  </Box>
                )}
              </Card>
            </Grid>
          ))}
          {filtered.length === 0 && (
            <Grid item xs={12}><Card sx={{ ...softCard, p: 6, textAlign: 'center' }}><Typography color="text.secondary">No categories match.</Typography></Card></Grid>
          )}
        </Grid>
      )}

      {/* Create / Edit — sleek, with live icon preview */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{dialog === 'create' ? 'New Category' : `Edit — ${form.name}`}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            {/* Live preview */}
            <Box sx={{ display: 'flex', justifyContent: 'center' }}>
              <Box sx={{ width: 120, height: 120, borderRadius: 4, display: 'grid', placeItems: 'center', color: 'primary.main', background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.light, 0.16)}, ${alpha(t.palette.primary.dark, 0.16)})`, border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2) }}>
                <Box sx={{ width: 64, height: 64 }} dangerouslySetInnerHTML={{ __html: CATEGORY_SVGS[form.icon] || CATEGORY_SVGS.other }} />
              </Box>
            </Box>

            <TextField label="Category name" fullWidth value={form.name} onChange={(e) => onName(e.target.value)} required autoFocus />
            <TextField label="Short code (abbr)" fullWidth value={form.abbr}
              onChange={(e) => setForm({ ...form, abbr: e.target.value.toUpperCase() })}
              inputProps={{ maxLength: 4, style: { fontFamily: 'monospace', letterSpacing: 1 } }}
              helperText="2–4 letters used in asset codes, e.g. LAP → SCG-HQ-LAP-0001" />

            <Box>
              <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mb: 1, display: 'block' }}>Icon</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 1 }}>
                {ICON_KEYS.map((k) => {
                  const selected = form.icon === k;
                  return (
                    <Box key={k} onClick={() => setForm({ ...form, icon: k })}
                      sx={{
                        aspectRatio: '1', borderRadius: 2.5, cursor: 'pointer', display: 'grid', placeItems: 'center', transition: '.15s ease',
                        border: '2px solid', borderColor: (t) => selected ? t.palette.primary.main : alpha(t.palette.divider, 0.7),
                        bgcolor: (t) => selected ? alpha(t.palette.primary.main, 0.12) : 'transparent',
                        color: selected ? 'primary.main' : 'text.secondary',
                        '&:hover': { borderColor: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) },
                      }}>
                      <Box sx={{ width: 22, height: 22 }} dangerouslySetInnerHTML={{ __html: CATEGORY_SVGS[k] }} />
                    </Box>
                  );
                })}
              </Box>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} disabled={saving} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Delete category?</DialogTitle>
        <DialogContent><Typography variant="body2">This removes <b>{confirmDel?.name}</b>. Categories with assets linked can't be deleted.</Typography></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation color="error" onClick={doDelete} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function autoAbbrFrom(name) {
  if (!name) return '';
  const words = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join('').slice(0, 4).toUpperCase();
}