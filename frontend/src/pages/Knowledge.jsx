import { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, CardActionArea, Grid, Typography, Stack, Chip, TextField, InputAdornment, Button, DialogContent, MenuItem, Divider, List, ListItemButton, ListItemText, Skeleton,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { IctPageHeader, ictPageSx } from './ict/_ui.jsx';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import { useToast } from '../context/ToastContext.jsx';

export default function Knowledge() {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canWrite = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const [confirmDel, setConfirmDel] = useState(null);
  const [params] = useSearchParams();
  const [articles, setArticles] = useState([]);
  const [facets, setFacets] = useState({ categories: [], tags: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(params.get('q') || '');
  const [category, setCategory] = useState('');
  const [tag, setTag] = useState('');
  const [reader, setReader] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: '', category: '', tags: '', body: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/knowledge', { params: { search: search || undefined, category: category || undefined, tag: tag || undefined } });
      setArticles(data.data);
      setFacets(data.meta);
    } finally {
      setLoading(false);
    }
  }, [search, category, tag]);
  useEffect(() => { load(); }, [load]);

  const openArticle = async (id) => {
    const { data } = await api.get(`/knowledge/${id}`);
    setReader(data.data);
  };

  const openEdit = (a) => {
    setReader(null);
    setForm({ id: a.id, title: a.title, category: a.category, tags: (a.tags || []).join(', '), body: a.body });
    setCreateOpen(true);
  };

  const create = async () => {
    setSaving(true);
    try {
      if (form.id) {
        const { id, ...payload } = form;
        await api.patch(`/knowledge/${id}`, payload, { _silent: true });
        toast.success('Article updated');
      } else {
        await api.post('/knowledge', form, { _silent: true });
        toast.success('Article published');
      }
      setCreateOpen(false); setForm({ title: '', category: '', tags: '', body: '' }); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save article');
    } finally { setSaving(false); }
  };

  const doDelete = async () => {
    try { await api.delete(`/knowledge/${confirmDel.id}`); toast.success('Article deleted'); setConfirmDel(null); setReader(null); load(); }
    catch { setConfirmDel(null); }
  };

  return (
    <Box sx={ictPageSx}>
      <IctPageHeader
        icon={MenuBookIcon}
        title="Knowledge Base"
        subtitle="Searchable solutions and troubleshooting guides, by category and tag"
        action={canWrite && <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({ title: '', category: '', tags: '', body: '' }); setCreateOpen(true); }}>New Article</Button>}
      />

      <Grid container spacing={2.5}>
        {/* Filters */}
        <Grid item xs={12} md={3}>
          <Card><CardContent>
            <TextField size="small" fullWidth placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            <Typography variant="caption" color="text.secondary" sx={{ mt: 2, mb: 0.5, display: 'block', fontWeight: 700 }}>CATEGORIES</Typography>
            <List dense disablePadding>
              <ListItemButton selected={!category} onClick={() => setCategory('')}><ListItemText primary="All" /></ListItemButton>
              {facets.categories.map((c) => (
                <ListItemButton key={c} selected={category === c} onClick={() => setCategory(c)}><ListItemText primary={c} /></ListItemButton>
              ))}
            </List>
            <Divider sx={{ my: 1.5 }} />
            <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block', fontWeight: 700 }}>TAGS</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {facets.tags.map((t) => (
                <Chip key={t} size="small" label={t} variant={tag === t ? 'filled' : 'outlined'} color={tag === t ? 'primary' : 'default'}
                  onClick={() => setTag(tag === t ? '' : t)} />
              ))}
            </Stack>
          </CardContent></Card>
        </Grid>

        {/* Articles */}
        <Grid item xs={12} md={9}>
          {loading ? (
            <Grid container spacing={2}>{[1, 2, 3, 4].map((i) => <Grid item xs={12} sm={6} key={i}><Skeleton variant="rounded" height={140} /></Grid>)}</Grid>
          ) : articles.length === 0 ? (
            <Card><CardContent><Typography color="text.secondary">No articles match your filters.</Typography></CardContent></Card>
          ) : (
            <Grid container spacing={2}>
              {articles.map((a) => (
                <Grid item xs={12} sm={6} key={a.id}>
                  <Card sx={{ height: '100%' }}>
                    <CardActionArea sx={{ height: '100%' }} onClick={() => openArticle(a.id)}>
                      <CardContent>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                          <Chip size="small" label={a.category} color="primary" variant="outlined" />
                          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
                            <VisibilityIcon sx={{ fontSize: 16 }} /><Typography variant="caption">{a.views}</Typography>
                          </Stack>
                        </Stack>
                        <Typography variant="subtitle1" fontWeight={700} gutterBottom>{a.title}</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {a.body}
                        </Typography>
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                          {a.tags.map((t) => <Chip key={t} size="small" label={t} />)}
                        </Stack>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                </Grid>
              ))}
            </Grid>
          )}
        </Grid>
      </Grid>

      {/* Reader */}
      <Dialog open={!!reader} onClose={() => setReader(null)} maxWidth="md" fullWidth>
        {reader && (
          <>
            <DialogTitle>
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip size="small" label={reader.category} color="primary" variant="outlined" />
                <Typography variant="h6">{reader.title}</Typography>
              </Stack>
            </DialogTitle>
            <DialogContent dividers>
              <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>{reader.body}</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 3 }}>
                {reader.tags.map((t) => <Chip key={t} size="small" label={t} />)}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
                By {reader.author?.firstName} {reader.author?.lastName} · {reader.views} views · updated {new Date(reader.updatedAt).toLocaleDateString()}
              </Typography>
            </DialogContent>
            <DialogActions sx={{ justifyContent: 'space-between', px: 3, pb: 2 }}>
              <Stack direction="row" spacing={1}>
                {canWrite && <Button startIcon={<EditIcon />} onClick={() => openEdit(reader)}>Edit</Button>}
                {canDelete && <Button color="error" startIcon={<DeleteIcon />} onClick={() => setConfirmDel(reader)}>Delete</Button>}
              </Stack>
              <Button onClick={() => setReader(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Create */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{form.id ? 'Edit Article' : 'New Article'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            <Stack direction="row" spacing={2}>
              <TextField label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} fullWidth required />
              <TextField label="Tags (comma separated)" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} fullWidth />
            </Stack>
            <TextField label="Body" multiline rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={create} disabled={saving || !form.title || !form.body}>{form.id ? 'Save' : 'Publish'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete article?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{confirmDel?.title}</b>. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
