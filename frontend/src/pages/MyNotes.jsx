import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Stack, Button, TextField, Chip, DialogContent, IconButton, Tooltip, Checkbox, Tabs, Tab, Skeleton, InputAdornment,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import PushPinIcon from '@mui/icons-material/PushPin';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import NoteIcon from '@mui/icons-material/StickyNote2Outlined';
import ChecklistIcon from '@mui/icons-material/ChecklistOutlined';
import SearchIcon from '@mui/icons-material/Search';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DownloadIcon from '@mui/icons-material/Download';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { api, downloadFile } from '../api/client.js';
import { AppDateTimePicker } from '../components/common/DatePickers.jsx';
import { AttachmentThumb, AttachmentLightbox, isPreviewable } from '../components/common/AttachmentPreview.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { isModuleEnabled } from '../utils/moduleAccess.js';
import { officeOn, useOfficeFeatures } from '../utils/officeFeatures.js';
import { pageSx } from './fleet/_ui.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';

const emptyForm = { type: 'NOTE', title: '', body: '', reminderAt: '', isPinned: false };

// Personality per item type — a calm blue for notes, a warmer rose for to-dos,
// so the two kinds read apart at a glance without needing separate columns.
const TYPE_META = {
  NOTE: { label: 'Note', color: 'info', icon: NoteIcon },
  TODO: { label: 'To-do', color: 'secondary', icon: ChecklistIcon },
};

function TabCount({ label, count, active }) {
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <span>{label}</span>
      <Box component="span" sx={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 20, height: 20, px: 0.6,
        borderRadius: 999, fontSize: 11, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
        bgcolor: (t) => alpha(t.palette.primary.main, active ? 0.16 : 0.08),
        color: active ? 'primary.main' : 'text.secondary',
      }}>
        {count}
      </Box>
    </Stack>
  );
}

// Formats a Date for a datetime-local input (local time, no timezone math needed).
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function relativeReminder(iso) {
  if (!iso) return null;
  const diffMs = new Date(iso) - new Date();
  const overdue = diffMs < 0;
  const abs = Math.abs(diffMs);
  const mins = Math.round(abs / 60000);
  const label = mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
  return { overdue, label };
}

export default function MyNotes() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { moduleVisibility } = useAuth();
  // With E-Office tasks on, to-dos live in one list (My To-Do); this page keeps notes.
  const documentsOn = isModuleEnabled(moduleVisibility, 'documents');
  const officeFeatures = useOfficeFeatures(documentsOn);
  const notesOnly = documentsOn && officeOn(officeFeatures, 'tasks');
  const [allItems, setItems] = useState([]);
  const items = notesOnly ? allItems.filter((n) => n.type !== 'TODO') : allItems;
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('ALL'); // ALL | NOTE | TODO
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [preview, setPreview] = useState(null);
  const [uploadingId, setUploadingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/notes');
      setItems(data.data);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const [pendingFiles, setPendingFiles] = useState([]);

  const openCreate = (type = 'NOTE') => { setForm({ ...emptyForm, type }); setPendingFiles([]); setDialog('create'); };
  const openEdit = (n) => {
    setForm({ id: n.id, type: n.type, title: n.title, body: n.body || '', reminderAt: toLocalInput(n.reminderAt), isPinned: n.isPinned });
    setPendingFiles([]);
    setDialog('edit');
  };

  const addPendingFiles = (e) => {
    const chosen = Array.from(e.target.files || []);
    e.target.value = '';
    setPendingFiles((prev) => [...prev, ...chosen]);
  };
  const removePendingFile = (idx) => setPendingFiles((prev) => prev.filter((_, i) => i !== idx));

  const save = async () => {
    if (!form.title.trim()) { toast.error('Give it a title'); return; }
    setSaving(true);
    try {
      const payload = { ...form, reminderAt: form.reminderAt ? new Date(form.reminderAt).toISOString() : null };
      let noteId = form.id;
      if (dialog === 'create') {
        const { data } = await api.post('/notes', payload, { _silent: true });
        noteId = data.data.id;
        toast.success(form.type === 'TODO' ? 'To-do added' : 'Note saved');
      } else {
        const { id, ...rest } = payload;
        await api.patch(`/notes/${id}`, rest, { _silent: true });
        toast.success('Saved');
      }

      for (const file of pendingFiles) {
        const fd = new FormData();
        fd.append('file', file);
        await api.post(`/notes/${noteId}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true }).catch(() => {});
      }

      setDialog(null); setPendingFiles([]); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const toggleDone = async (n) => {
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isDone: !x.isDone } : x)));
    await api.patch(`/notes/${n.id}`, { isDone: !n.isDone }, { _silent: true }).catch(() => load());
  };

  const togglePin = async (n) => {
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isPinned: !x.isPinned } : x)));
    await api.patch(`/notes/${n.id}`, { isPinned: !n.isPinned }, { _silent: true }).catch(() => load());
  };

  const doDelete = async () => {
    try { await api.delete(`/notes/${confirmDel.id}`); toast.success('Deleted'); setConfirmDel(null); load(); }
    catch { setConfirmDel(null); }
  };

  const attachFile = async (noteId, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingId(noteId);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post(`/notes/${noteId}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      toast.success('File attached');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed');
    } finally {
      setUploadingId(null);
    }
  };

  const removeAttachment = async (attId) => {
    try { await api.delete(`/attachments/${attId}`, { _silent: true }); toast.success('Attachment removed'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not remove that file'); }
  };

  const filtered = items
    .filter((n) => (tab === 'ALL' ? true : n.type === tab))
    .filter((n) => !search || `${n.title} ${n.body || ''}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));

  const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 };

  return (
    <Box sx={pageSx}>
      <Deck label="My Notes">
      <Hero
        compact
        kicker="Workspace"
        title="My Notes"
        lede={notesOnly ? 'A private space just for you — jot down notes and set a reminder for a specific date and time. Your to-dos are in My To-Do.' : 'A private space just for you — jot down notes or to-dos and set a reminder for a specific date and time.'}
        status={!loading && <StatusPill label="Ready" tone="info" />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh notes"
        actions={(
          <Stack direction="row" spacing={1}>
            {notesOnly
              ? <Button size="small" variant="outlined" startIcon={<ChecklistIcon />} onClick={() => navigate('/doc-centre/tasks?tab=own')} sx={pill}>My To-Do</Button>
              : <Button size="small" variant="outlined" startIcon={<ChecklistIcon />} onClick={() => openCreate('TODO')} sx={pill}>New To-do</Button>}
            <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => openCreate('NOTE')} sx={pill}>New Note</Button>
          </Stack>
        )}
      />

      <Card sx={{ mb: 2.5, overflow: 'hidden' }}>
        <CardContent sx={{ py: '10px !important', '&:last-child': { pb: '10px !important' } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
            {notesOnly ? <Box /> : <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ minHeight: 0 }}>
              <Tab value="ALL" sx={{ minHeight: 0 }} label={<TabCount label="All" count={items.length} active={tab === 'ALL'} />} />
              <Tab value="NOTE" sx={{ minHeight: 0 }} label={<TabCount label="Notes" count={items.filter((n) => n.type === 'NOTE').length} active={tab === 'NOTE'} />} />
              <Tab value="TODO" sx={{ minHeight: 0 }} label={<TabCount label="To-dos" count={items.filter((n) => n.type === 'TODO').length} active={tab === 'TODO'} />} />
            </Tabs>}
            <TextField size="small" placeholder="Search notes and to-dos…" value={search} onChange={(e) => setSearch(e.target.value)}
              sx={{ minWidth: { sm: 240 } }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          </Stack>
        </CardContent>
      </Card>

      {loading ? (
        <Grid container spacing={2}>{[1, 2, 3, 4].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><Skeleton variant="rounded" height={140} /></Grid>)}</Grid>
      ) : filtered.length === 0 ? (
        <Card sx={{ border: '1px dashed', borderColor: 'divider', boxShadow: 'none', bgcolor: 'transparent' }}>
          <CardContent sx={{ textAlign: 'center', py: 7 }}>
            <Box sx={{
              width: 64, height: 64, borderRadius: '50%', mx: 'auto', mb: 2, display: 'grid', placeItems: 'center',
              color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.1 : 0.18),
            }}>
              <NoteIcon sx={{ fontSize: 28 }} />
            </Box>
            <Typography variant="subtitle1" fontWeight={800}>{search || tab !== 'ALL' ? 'Nothing matches' : 'Nothing here yet'}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 360, mx: 'auto' }}>
              {search || tab !== 'ALL' ? 'Try a different search or switch tabs.' : 'Create a note or a to-do — add a reminder if you want a nudge later.'}
            </Typography>
            <Stack direction="row" spacing={1.25} justifyContent="center" sx={{ mt: 2.5 }}>
              {!notesOnly && <Button variant="outlined" startIcon={<ChecklistIcon />} onClick={() => openCreate('TODO')}>New To-do</Button>}
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => openCreate('NOTE')}>New Note</Button>
            </Stack>
          </CardContent>
        </Card>
      ) : (
        <Grid container spacing={2}>
          {filtered.map((n) => {
            const rem = relativeReminder(n.reminderAt);
            const meta = TYPE_META[n.type] || TYPE_META.NOTE;
            const TypeIcon = meta.icon;
            return (
              <Grid item xs={12} sm={6} md={4} key={n.id}>
                <Card sx={{
                  height: '100%', display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden',
                  opacity: n.isDone ? 0.65 : 1,
                  borderTop: '3px solid', borderTopColor: n.isPinned ? 'warning.main' : (t) => alpha(t.palette[meta.color].main, 0.55),
                  transition: 'transform .2s cubic-bezier(.2,.8,.2,1), box-shadow .2s ease',
                  '&:hover': { transform: 'translateY(-3px)', boxShadow: (t) => t.fleetops?.shadow?.medium || `0 16px 32px -16px ${alpha(t.palette[meta.color].main, 0.45)}` },
                }}>
                  <CardContent sx={{ flex: 1 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ minWidth: 0 }}>
                        {n.type === 'TODO'
                          ? <Checkbox size="small" checked={n.isDone} onChange={() => toggleDone(n)} sx={{ p: 0, mt: 0.15 }} />
                          : (
                            <Box sx={{
                              width: 26, height: 26, borderRadius: 1.5, display: 'grid', placeItems: 'center', flexShrink: 0, mt: 0.1,
                              color: `${meta.color}.main`, bgcolor: (t) => alpha(t.palette[meta.color].main, t.palette.mode === 'light' ? 0.12 : 0.2),
                            }}>
                              <TypeIcon sx={{ fontSize: 15 }} />
                            </Box>
                          )}
                        <Typography variant="subtitle1" fontWeight={800} sx={{ minWidth: 0, lineHeight: 1.3, textDecoration: n.isDone ? 'line-through' : 'none' }}>
                          {n.title}
                        </Typography>
                      </Stack>
                      <IconButton size="small" onClick={() => togglePin(n)} sx={{ flexShrink: 0, mt: -0.4, mr: -0.4 }}>
                        {n.isPinned ? <PushPinIcon fontSize="small" color="warning" /> : <PushPinOutlinedIcon fontSize="small" />}
                      </IconButton>
                    </Stack>
                    {n.body && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {n.body}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                      <Chip
                        size="small" icon={<TypeIcon sx={{ fontSize: '15px !important' }} />} label={meta.label}
                        sx={{
                          borderRadius: 999, fontWeight: 700, color: `${meta.color}.main`,
                          bgcolor: (t) => alpha(t.palette[meta.color].main, t.palette.mode === 'light' ? 0.1 : 0.18),
                          '& .MuiChip-icon': { color: 'inherit' },
                        }}
                      />
                      {rem && (
                        <Chip
                          size="small" icon={<AlarmIcon sx={{ fontSize: '15px !important' }} />}
                          label={new Date(n.reminderAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          sx={rem.overdue && !n.isDone ? {
                            borderRadius: 999, fontWeight: 700, color: '#fff', bgcolor: 'error.main', '& .MuiChip-icon': { color: 'inherit' },
                          } : {
                            borderRadius: 999, fontWeight: 700, color: 'text.secondary',
                            bgcolor: (t) => alpha(t.palette.text.primary, 0.06), '& .MuiChip-icon': { color: 'inherit' },
                          }}
                        />
                      )}
                    </Stack>

                    {n.attachments?.length > 0 && (
                      <Box sx={{ mt: 1.5 }}>
                        {n.attachments.some(isPreviewable) && (
                          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                            {n.attachments.filter(isPreviewable).map((att) => (
                              <Box key={att.id} sx={{ position: 'relative' }}>
                                <AttachmentThumb attachment={att} size={56} onOpen={setPreview} />
                                <IconButton size="small" onClick={() => removeAttachment(att.id)}
                                  sx={{ position: 'absolute', top: -8, right: -8, bgcolor: 'background.paper', border: (t) => `1px solid ${t.palette.divider}`, p: 0.25, '&:hover': { bgcolor: 'error.main', color: '#fff' } }}>
                                  <DeleteIcon sx={{ fontSize: 12 }} />
                                </IconButton>
                              </Box>
                            ))}
                          </Stack>
                        )}
                        {n.attachments.filter((a) => !isPreviewable(a)).map((att) => (
                          <Stack key={att.id} direction="row" alignItems="center" spacing={0.75} sx={{ mb: 0.5 }}>
                            <InsertDriveFileIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                            <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0 }}>{att.fileName}</Typography>
                            <IconButton size="small" onClick={() => downloadFile(att.fileUrl.replace(/^\/api/, ''), att.fileName)}><DownloadIcon sx={{ fontSize: 14 }} /></IconButton>
                            <IconButton size="small" onClick={() => removeAttachment(att.id)}><DeleteIcon sx={{ fontSize: 14 }} /></IconButton>
                          </Stack>
                        ))}
                      </Box>
                    )}
                  </CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1, pb: 1 }}>
                    <Tooltip title="Attach a file">
                      <IconButton size="small" component="label" disabled={uploadingId === n.id}>
                        <AttachFileIcon fontSize="small" />
                        <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" onChange={(e) => attachFile(n.id, e)} />
                      </IconButton>
                    </Tooltip>
                    <Stack direction="row">
                      <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(n)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(n)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                    </Stack>
                  </Stack>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      </Deck>

      <AttachmentLightbox attachment={preview} open={!!preview} onClose={() => setPreview(null)} />

      {/* Create / Edit */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Box sx={{
            width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', flexShrink: 0,
            color: `${TYPE_META[form.type].color}.main`, bgcolor: (t) => alpha(t.palette[TYPE_META[form.type].color].main, t.palette.mode === 'light' ? 0.12 : 0.2),
          }}>
            {form.type === 'TODO' ? <ChecklistIcon fontSize="small" /> : <NoteIcon fontSize="small" />}
          </Box>
          {dialog === 'edit' ? `Edit ${TYPE_META[form.type].label.toLowerCase()}` : form.type === 'TODO' ? 'New To-do' : 'New Note'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus />
            <TextField label="Details (optional)" multiline rows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            <AppDateTimePicker
              label="Reminder date & time (optional)" value={form.reminderAt}
              onChange={(v) => setForm({ ...form, reminderAt: v })}
              helperText="You'll get a notification (and email) right at this time."
            />
            <Button component="label" variant="outlined" startIcon={<AttachFileIcon />}>
              Attach a file (image or PDF, optional)
              <input type="file" hidden multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" onChange={addPendingFiles} />
            </Button>
            {pendingFiles.length > 0 && (
              <Stack spacing={0.75}>
                {pendingFiles.map((f, i) => (
                  <Stack key={`${f.name}-${i}`} direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 0.75, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                    <InsertDriveFileIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                    <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0 }}>{f.name}</Typography>
                    <IconButton size="small" onClick={() => removePendingFile(i)}><DeleteIcon fontSize="small" /></IconButton>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.title.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogContent sx={{ pt: 3, textAlign: 'center' }}>
          <Box sx={{
            width: 52, height: 52, borderRadius: '50%', mx: 'auto', mb: 1.5, display: 'grid', placeItems: 'center',
            color: 'error.main', bgcolor: (t) => alpha(t.palette.error.main, t.palette.mode === 'light' ? 0.12 : 0.2),
          }}>
            <DeleteIcon />
          </Box>
          <Typography fontWeight={800}>Delete this {confirmDel?.type === 'TODO' ? 'to-do' : 'note'}?</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>"{confirmDel?.title}" will be permanently removed.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, justifyContent: 'center', gap: 1 }}>
          <Button onClick={() => setConfirmDel(null)} color="inherit">Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
