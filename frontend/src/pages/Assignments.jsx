import { useEffect, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Box, Button, Stack, DialogContent, Grid, TextField, MenuItem, Autocomplete, IconButton, Tooltip, Typography, List, ListItem, ListItemText, Chip, Alert, Checkbox, FormControlLabel, LinearProgress,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AssignmentIcon from '@mui/icons-material/AssignmentTurnedIn';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { api, downloadFile } from '../api/client.js';
import { StatusChip } from '../components/common/ui.jsx';
import { AttachmentThumb, AttachmentLightbox, isPreviewable } from '../components/common/AttachmentPreview.jsx';
import { AppDatePicker } from '../components/common/DatePickers.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { IctShell, IctMiniCard, IctStatRow, IctDeskTable, ictPanelSx, ictActionBtnSx } from './ict/_ui.jsx';

const apiPath = (u) => (u || '').replace(/^\/api/, '');
const fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 700 };
const tablePanelHeight = { height: 'calc(100vh - 240px)', minHeight: 380, display: 'flex', flexDirection: 'column' };

const assetLabel = (a) => {
  if (!a) return '—';
  const code = a.assetCode || a.code || a.serialNumber || '—';
  return `${code} · ${a.name || 'Asset'}`;
};

export default function Assignments() {
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const { toast } = useToast();
  const canDeleteDoc = hasRole('ICT_ADMIN');

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [assets, setAssets] = useState([]);
  const [users, setUsers] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ assetId: '', employeeId: '', conditionOut: '', assignedAt: new Date().toISOString().slice(0, 10) });
  const [maxPerUser, setMaxPerUser] = useState(5);
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [assignFile, setAssignFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const [docsFor, setDocsFor] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [preview, setPreview] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/assignments');
      setRows(data.data);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const location = useLocation();
  useEffect(() => {
    if (location.state?.assetSerial) {
      openAssign(location.state.assetSerial);
      window.history.replaceState({}, '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const openAssign = async (preselectSerial) => {
    const [a, u] = await Promise.all([
      api.get('/assets', { params: { status: 'IN_STOCK', limit: 100 } }),
      api.get('/assignments/assignable-users'),
    ]);
    setAssets(a.data.data);
    setUsers(u.data.data);
    setMaxPerUser(u.data.meta?.maxPerUser || 5);
    const pre = preselectSerial ? a.data.data.find((x) => x.assetCode === preselectSerial) : null;
    setForm({ assetId: pre?.id || '', employeeId: '', conditionOut: '', assignedAt: new Date().toISOString().slice(0, 10) });
    setAssignFile(null);
    setOpen(true);
  };

  const assign = async () => {
    setSaving(true);
    try {
      const { data } = await api.post('/assignments', { ...form, overrideCapacity }, { _silent: true });
      if (assignFile) {
        const fd = new FormData();
        fd.append('file', assignFile);
        await api.post(`/handovers/${data.data.handover.id}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true })
          .catch(() => toast.error('Device assigned, but the document failed to upload'));
      }
      toast.success('Device assigned and handover generated');
      setOpen(false); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not assign device');
    } finally {
      setSaving(false);
    }
  };

  const doReturn = async (id) => { await api.post(`/assignments/${id}/return`, { conditionIn: 'Returned in good condition' }); toast.success('Device returned'); load(); };

  const openDocs = async (row) => {
    setDocsFor(row);
    setDetailLoading(true);
    try {
      const { data } = await api.get(`/assignments/${row.id}`);
      setDetail(data.data);
    } finally {
      setDetailLoading(false);
    }
  };

  const uploadDoc = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail?.handover) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api.post(`/handovers/${detail.handover.id}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      toast.success('Document attached');
      openDocs(docsFor);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed');
    }
  };

  const deleteDoc = async (att) => {
    try {
      await api.delete(`/attachments/${att.id}`, { _silent: true });
      toast.success('Document removed');
      openDocs(docsFor);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Only an ICT Admin can remove this document');
    }
  };

  const [statusFilter, setStatusFilter] = useState('');
  const shownRows = statusFilter ? rows.filter((r) => r.status === statusFilter) : rows;
  const activeCount = rows.filter((r) => r.status === 'ACTIVE').length;
  const returnedCount = rows.filter((r) => r.status === 'RETURNED').length;
  const selectedUserFull = users.find((u) => u.id === form.employeeId)?.isFull;

  const rowActions = (r) => (
    <Stack direction="row" spacing={0.35} justifyContent="flex-end" alignItems="center">
      <Tooltip title="Documents"><IconButton size="small" onClick={(e) => { e.stopPropagation(); openDocs(r); }} sx={{ borderRadius: '10px' }}><AttachFileIcon fontSize="small" /></IconButton></Tooltip>
      {r.status === 'ACTIVE' && <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); doReturn(r.id); }} sx={ictActionBtnSx}>Return</Button>}
    </Stack>
  );

  return (
    <IctShell
      icon={AssignmentIndIcon}
      title="Asset Assignments"
      subtitle="Who holds which device, with the handover and return documents"
      action={<Button variant="contained" disableElevation size="small" startIcon={<AssignmentIcon />} onClick={() => openAssign()} sx={ictActionBtnSx}>Assign Device</Button>}
    >
      <IctStatRow columns={3}>
        <IctMiniCard label="Active" value={activeCount} icon={AssignmentIcon} color="success" sub="Devices with people now" selected={statusFilter === 'ACTIVE'} onClick={() => setStatusFilter((f) => (f === 'ACTIVE' ? '' : 'ACTIVE'))} />
        <IctMiniCard label="Returned" value={returnedCount} icon={InsertDriveFileIcon} color="info" sub="Handed back" selected={statusFilter === 'RETURNED'} onClick={() => setStatusFilter((f) => (f === 'RETURNED' ? '' : 'RETURNED'))} />
        <IctMiniCard label="All assignments" value={rows.length} icon={AttachFileIcon} color="primary" sub="Every handover" selected={!statusFilter} onClick={() => setStatusFilter('')} />
      </IctStatRow>

      <Box sx={{ ...ictPanelSx, ...tablePanelHeight }}>
        <IctDeskTable
          headers={['Asset', 'Employee', 'Handover', 'Status', 'Assigned', 'Actions']}
          columnWidths={['28%', '18%', '12%', '12%', '12%', '18%']}
          rows={shownRows}
          wrapCells
          maxHeight="100%"
          renderRow={(r) => [
            <Typography variant="body2" sx={{ fontSize: 12.5, lineHeight: 1.45, wordBreak: 'break-word' }}>{assetLabel(r.asset)}</Typography>,
            <Typography variant="body2" sx={{ fontSize: 12.5 }}>{r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : '—'}</Typography>,
            <Typography variant="caption" sx={{ fontFamily: 'monospace', fontSize: 11.5 }}>{r.handover?.documentNo || '—'}</Typography>,
            <StatusChip value={r.status} />,
            <Typography variant="caption" sx={{ fontSize: 11.5 }}>{r.assignedAt ? new Date(r.assignedAt).toLocaleDateString() : '—'}</Typography>,
            rowActions(r),
          ]}
        />
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Assign Device</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}>
              <Autocomplete
                options={assets}
                getOptionLabel={(a) => assetLabel(a)}
                filterOptions={(opts, { inputValue }) => {
                  const q = inputValue.toLowerCase();
                  return opts.filter((a) => `${a.assetCode} ${a.serialNumber || ''} ${a.name} ${a.model || ''}`.toLowerCase().includes(q));
                }}
                value={assets.find((a) => a.id === form.assetId) || null}
                onChange={(_e, val) => setForm({ ...form, assetId: val?.id || '' })}
                noOptionsText="No matching in-stock asset"
                renderInput={(params) => <TextField {...params} label="Asset — search by code, serial, name" required size="small" />}
                renderOption={(props, a) => (
                  <li {...props} key={a.id}>
                    <Box>
                      <Box sx={{ fontWeight: 700, fontFamily: 'monospace', fontSize: 13 }}>{a.assetCode}</Box>
                      <Box sx={{ fontSize: 12, color: 'text.secondary' }}>{a.name}{a.model ? ` · ${a.model}` : ''}</Box>
                    </Box>
                  </li>
                )}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField select label="Assign to" fullWidth size="small" value={form.employeeId} onChange={(e) => { setForm({ ...form, employeeId: e.target.value }); setOverrideCapacity(false); }} required
                helperText="Occupancy shows how many assets each person already holds.">
                {users.map((u) => (
                  <MenuItem key={u.id} value={u.id} disabled={u.isFull && !isSuperAdmin}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 2 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" noWrap>{u.firstName} {u.lastName}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>{u.jobTitle || u.email}</Typography>
                      </Box>
                      <OccupancyChip active={u.activeCount} max={u.maxCount} full={u.isFull} />
                    </Box>
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {selectedUserFull && (
              <Grid item xs={12}>
                <Alert severity={isSuperAdmin ? 'warning' : 'error'} sx={{ borderRadius: '10px' }}>
                  {isSuperAdmin ? (
                    <FormControlLabel
                      control={<Checkbox checked={overrideCapacity} onChange={(e) => setOverrideCapacity(e.target.checked)} />}
                      label={`This person is at full capacity (${maxPerUser}). Override the limit and assign anyway.`}
                    />
                  ) : (
                    `This person already holds the maximum of ${maxPerUser} assets. A Super Admin can override this limit.`
                  )}
                </Alert>
              </Grid>
            )}
            <Grid item xs={12}>
              <AppDatePicker label="Date assigned" value={form.assignedAt} onChange={(v) => setForm({ ...form, assignedAt: v })} />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Condition on handover" fullWidth size="small" multiline rows={2} value={form.conditionOut} onChange={(e) => setForm({ ...form, conditionOut: e.target.value })} />
            </Grid>
            <Grid item xs={12}>
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} fullWidth sx={{ ...btnSx, py: 1, borderStyle: 'dashed' }}>
                {assignFile ? assignFile.name : 'Attach document (optional)'}
                <input type="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" onChange={(e) => setAssignFile(e.target.files?.[0] || null)} />
              </Button>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}>
          <Button onClick={() => setOpen(false)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={assign} disabled={saving || !form.assetId || !form.employeeId} sx={btnSx}>
            {saving ? 'Assigning…' : 'Assign'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!docsFor} onClose={() => { setDocsFor(null); setDetail(null); }} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>
          Documents — {assetLabel(docsFor?.asset)} · {docsFor?.employee?.firstName} {docsFor?.employee?.lastName}
        </DialogTitle>
        <DialogContent>
          {!detailLoading && (
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="caption" color="text.secondary">
                {detail?.handover?.documentNo ? `Handover ${detail.handover.documentNo}` : ''}
              </Typography>
              <Button component="label" size="small" startIcon={<UploadFileIcon />} sx={btnSx}>
                Attach
                <input type="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" onChange={uploadDoc} />
              </Button>
            </Stack>
          )}
          {detailLoading ? (
            <Typography variant="body2" color="text.secondary">Loading…</Typography>
          ) : !detail?.handover?.attachments?.length ? (
            <Typography variant="body2" color="text.secondary">No documents attached yet.</Typography>
          ) : (
            <>
              {detail.handover.attachments.some(isPreviewable) && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                  {detail.handover.attachments.filter(isPreviewable).map((att) => (
                    <AttachmentThumb key={att.id} attachment={att} onOpen={setPreview} />
                  ))}
                </Stack>
              )}
              <List dense disablePadding>
                {detail.handover.attachments.map((att) => (
                  <ListItem key={att.id} disableGutters
                    sx={{ borderRadius: '10px', px: 1, '&:hover': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) } }}
                    secondaryAction={
                      <Stack direction="row">
                        <IconButton size="small" onClick={() => downloadFile(apiPath(att.fileUrl), att.fileName)}><DownloadIcon fontSize="small" /></IconButton>
                        {canDeleteDoc && <IconButton size="small" color="error" onClick={() => deleteDoc(att)}><DeleteIcon fontSize="small" /></IconButton>}
                      </Stack>
                    }>
                    <Box sx={{ width: 30, height: 30, borderRadius: '10px', mr: 1.25, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}><InsertDriveFileIcon sx={{ fontSize: 16 }} /></Box>
                    <ListItemText primary={att.fileName} secondary={fmtSize(att.sizeBytes)} primaryTypographyProps={{ fontSize: 13, fontWeight: 600 }} />
                  </ListItem>
                ))}
              </List>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}>
          <Button onClick={() => { setDocsFor(null); setDetail(null); }} sx={btnSx}>Close</Button>
        </DialogActions>
      </Dialog>

      <AttachmentLightbox attachment={preview} open={!!preview} onClose={() => setPreview(null)} />
    </IctShell>
  );
}

function OccupancyChip({ active, max, full }) {
  const ratio = max ? active / max : 0;
  const color = full ? 'error' : ratio >= 0.7 ? 'warning' : 'success';
  return (
    <Box sx={{ minWidth: 88, flexShrink: 0 }}>
      <Chip size="small" label={full ? 'Full' : `${active}/${max}`}
        sx={{ borderRadius: '8px', fontWeight: 700, height: 20, fontSize: 10.5, bgcolor: (t) => alpha(t.palette[color].main, full ? 0.18 : 0.12), color: `${color}.main` }} />
      <LinearProgress variant="determinate" value={Math.min(100, ratio * 100)} color={color}
        sx={{ mt: 0.35, height: 3, borderRadius: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }} />
    </Box>
  );
}
