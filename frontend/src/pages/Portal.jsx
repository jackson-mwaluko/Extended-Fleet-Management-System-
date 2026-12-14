import { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Stack, Button, TextField, InputAdornment, DialogContent, MenuItem, Chip, IconButton, Tooltip, Avatar, Skeleton, Divider,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import SearchIcon from '@mui/icons-material/Search';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import SlideshowIcon from '@mui/icons-material/SlideshowOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import { api, downloadFile } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { IctPageHeader, ictPageSx } from './ict/_ui.jsx';
import { AttachmentLightbox, isPreviewable } from '../components/common/AttachmentPreview.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const CATEGORIES = ['PRESENTATION', 'MEETING_NOTES', 'POLICY', 'TEMPLATE', 'REPORT', 'DIAGRAM', 'OTHER'];
const catLabel = (c) => c.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());
const apiPath = (u) => (/^https?:\/\//i.test(u || '') ? u : (u || '').replace(/^\/api/, ''));

const ext = (name = '') => name.split('.').pop().toLowerCase();
function fileMeta(name) {
  const e = ext(name);
  if (/pptx?|key/.test(e)) return { Icon: SlideshowIcon, color: '#dc2626' };
  if (e === 'pdf') return { Icon: PictureAsPdfIcon, color: '#b91c1c' };
  if (/docx?/.test(e)) return { Icon: DescriptionIcon, color: '#2563eb' };
  if (/xlsx?|csv/.test(e)) return { Icon: TableChartIcon, color: '#16a34a' };
  if (/png|jpe?g|gif|webp/.test(e)) return { Icon: ImageIcon, color: '#7c3aed' };
  return { Icon: FolderIcon, color: '#64748b' };
}
const fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

export default function Portal() {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canDelete = hasRole('ICT_ADMIN');

  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') || '');
  const [category, setCategory] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', category: 'PRESENTATION', file: null });
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [preview, setPreview] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/documents', { params: { search: search || undefined, category: category || undefined } });
      setDocs(data.data);
    } finally {
      setLoading(false);
    }
  }, [search, category]);
  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    if (!form.title.trim() || !form.file) { toast.error('Add a title and choose a file'); return; }
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('file', form.file);
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('category', form.category);
      await api.post('/documents', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      toast.success('Uploaded to the portal');
      setUploadOpen(false); setForm({ title: '', description: '', category: 'PRESENTATION', file: null }); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Upload failed');
    } finally {
      setSaving(false);
    }
  };

  const openPreview = (d) => {
    if (isPreviewable(d)) setPreview(d);
  };

  const doDelete = async () => {
    try { await api.delete(`/documents/${confirmDel.id}`); toast.success('Document deleted'); setConfirmDel(null); load(); }
    catch { setConfirmDel(null); }
  };



  return (
    <Box sx={ictPageSx}>
      <IctPageHeader
        icon={FolderIcon}
        title="ICT Documents"
        subtitle="The ICT team's private space for presentations, notes, policies, templates and reference files"
        action={<Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => setUploadOpen(true)}>Upload</Button>}
      />

      <Card sx={{ p: 2, mb: 2.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField size="small" fullWidth placeholder="Search documents…" value={search} onChange={(e) => setSearch(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">All categories</MenuItem>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{catLabel(c)}</MenuItem>)}
          </TextField>
        </Stack>
      </Card>

      {loading ? (
        <Grid container spacing={2.5}>{[1, 2, 3, 4, 5, 6].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><Skeleton variant="rounded" height={150} /></Grid>)}</Grid>
      ) : docs.length === 0 ? (
        <Card><CardContent>
          <EmptyState icon={FolderIcon} title="The portal is empty"
            subtitle="Upload your first presentation, meeting deck or reference file to get started."
            action={<Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => setUploadOpen(true)}>Upload a file</Button>} />
        </CardContent></Card>
      ) : (
        <Grid container spacing={2.5}>
          {docs.map((d) => {
            const { Icon, color } = fileMeta(d.fileName);
            return (
              <Grid item xs={12} sm={6} md={4} key={d.id}>
                <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <CardContent sx={{ flex: 1 }}>
                    <Stack direction="row" spacing={1.5} sx={{ mb: 1.5 }}>
                      <Avatar variant="rounded" sx={{ bgcolor: `${color}22`, color, width: 44, height: 44 }}><Icon /></Avatar>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="subtitle1" fontWeight={700} noWrap title={d.title}>{d.title}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{d.fileName}</Typography>
                      </Box>
                    </Stack>
                    {d.description && (
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {d.description}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      <Chip size="small" label={catLabel(d.category)} color="primary" variant="outlined" />
                      {d.sizeBytes && <Chip size="small" variant="outlined" label={fmtSize(d.sizeBytes)} />}
                    </Stack>
                  </CardContent>
                  <Divider />
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.5, py: 1 }}>
                    <Typography variant="caption" color="text.secondary" noWrap>
                      {d.uploadedBy ? `${d.uploadedBy.firstName} ${d.uploadedBy.lastName}` : ''} · {new Date(d.createdAt).toLocaleDateString()}
                    </Typography>
                    <Stack direction="row">
                      {isPreviewable(d) && <Tooltip title="Preview"><IconButton size="small" onClick={() => openPreview(d)}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>}
                      <Tooltip title="Download"><IconButton size="small" onClick={() => downloadFile(apiPath(d.fileUrl), d.fileName)}><DownloadIcon fontSize="small" /></IconButton></Tooltip>
                      {canDelete && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(d)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                    </Stack>
                  </Stack>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}

      {/* Upload dialog */}
      <Dialog open={uploadOpen} onClose={() => setUploadOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Upload to ICT Documents</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            <TextField label="Description (optional)" multiline rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{catLabel(c)}</MenuItem>)}
            </TextField>
            <Button component="label" variant="outlined" startIcon={<UploadFileIcon />}>
              {form.file ? form.file.name : 'Choose file (PPT, PDF, DOCX, images…)'}
              <input type="file" hidden accept=".ppt,.pptx,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.gif,.webp,.zip,.mp4,.mov,.key"
                onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })} />
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setUploadOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={saving || !form.title.trim() || !form.file}>{saving ? 'Uploading…' : 'Upload'}</Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete document?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{confirmDel?.title}</b> from the portal. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>

      <AttachmentLightbox attachment={preview} open={!!preview} onClose={() => setPreview(null)} />
    </Box>
  );
}
