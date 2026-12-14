import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Button, Stack, TextField, InputAdornment, DialogContent, Grid, MenuItem, IconButton, Tooltip, Typography, Avatar,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import AddPhotoIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../api/client.js';
import { PageHeader, StatusChip } from '../components/common/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { pageSx } from './fleet/_ui.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';
import { IctMiniCard, IctPageHeader, IctStatRow, ictActionBtnSx, ictPageSx, ictPanelSx } from './ict/_ui.jsx';

/**
 * Drives a standard list + create + edit + delete experience for any CRUD module.
 * Pass a config describing the endpoint, columns, and the form fields.
 * Specialised modules (tickets, assets) have bespoke pages instead.
 */
export default function ResourcePage({ config }) {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canEdit = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const hasForm = (config.formFields || []).length > 0;

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState({});
  const [logoFile, setLogoFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/${config.endpoint}`, { params: { search: search || undefined, limit: 100 } });
      setRows(data.data);
    } finally {
      setLoading(false);
    }
  }, [config.endpoint, search]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    const init = {};
    (config.formFields || []).forEach((f) => { init[f.name] = f.default ?? ''; });
    setForm(init);
    setLogoFile(null);
    setDialog('create');
  };

  const openEdit = (row) => {
    const init = { id: row.id };
    (config.formFields || []).forEach((f) => {
      let v = row[f.name];
      if (f.type === 'date' && v) v = new Date(v).toISOString().slice(0, 10);
      init[f.name] = v ?? '';
    });
    setForm(init);
    setDialog('edit');
  };

  const buildPayload = () => {
    const payload = {};
    for (const f of config.formFields || []) {
      let v = form[f.name];
      if (v === '' || v === undefined || v === null) continue;
      if (f.type === 'number') v = Number(v);
      if (f.type === 'date') v = new Date(v).toISOString();
      payload[f.name] = v;
    }
    return payload;
  };

  const save = async () => {
    setSaving(true);
    try {
      let recordId = form.id;
      if (dialog === 'create') {
        const { data } = await api.post(`/${config.endpoint}`, buildPayload(), { _silent: true });
        recordId = data.data?.id;
        toast.success('Created');
      } else {
        await api.patch(`/${config.endpoint}/${form.id}`, buildPayload(), { _silent: true });
        toast.success('Saved');
      }
      // Optional logo upload (e.g. company logo) once we have a record id.
      if (config.logoUpload && logoFile && recordId) {
        try {
          const fd = new FormData();
          fd.append('logo', logoFile);
          await api.post(`/${config.endpoint}/${recordId}/logo`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        } catch { toast.error('Saved, but the logo upload failed. You can add it from the list.'); }
      }
      setDialog(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    try {
      await api.delete(`/${config.endpoint}/${confirmDel.id}`);
      toast.success('Deleted');
      setConfirmDel(null); load();
    } catch {
      setConfirmDel(null);
    }
  };

  // Append an actions column when the user can edit/delete.
  const showActions = (canEdit && hasForm) || canDelete;
  const columns = showActions
    ? [...config.columns, {
        field: '__actions', headerName: '', width: 100, sortable: false, filterable: false,
        renderCell: (p) => (
          <Stack direction="row">
            {canEdit && hasForm && <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
            {canDelete && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
          </Stack>
        ),
      }]
    : config.columns;

  const label = (row) => row?.name || row?.title || row?.sku || row?.email || 'this record';

  const createButton = canEdit && hasForm ? (
    config.command
      ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>{config.createLabel || 'New'}</Button>
      : <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={config.ict ? ictActionBtnSx : undefined}>{config.createLabel || 'New'}</Button>
  ) : null;

  return (
    <Box sx={config.command ? pageSx : config.ict ? ictPageSx : undefined}>
      {config.ict ? (
        <>
          <IctPageHeader icon={config.icon} title={config.title} subtitle={config.subtitle} action={createButton} />
          {config.tiles && (
            <IctStatRow columns={config.tiles(rows).length}>
              {config.tiles(rows).map((t) => <IctMiniCard key={t.label} {...t} value={loading && !rows.length ? '—' : t.value} />)}
            </IctStatRow>
          )}
        </>
      ) : config.command ? (
        <Deck label={config.title}>
          <Hero
            compact
            kicker={config.kicker || 'Governance'}
            title={config.title}
            lede={config.subtitle}
            status={!loading && <StatusPill label="Ready" tone="info" />}
            refreshing={loading}
            onRefresh={load}
            refreshLabel={`Refresh ${config.title}`}
            actions={createButton}
          />
        </Deck>
      ) : (
      <PageHeader
        title={config.title}
        subtitle={config.subtitle}
        action={createButton}
      />
      )}

      <Card sx={config.ict ? { ...ictPanelSx, p: 1.5, mb: 1.5 } : { p: 2, mb: 2 }}>
        <TextField size="small" placeholder={`Search ${config.title.toLowerCase()}…`} value={search}
          onChange={(e) => setSearch(e.target.value)} fullWidth
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
      </Card>

      <Card sx={config.ict ? { ...ictPanelSx, height: 600 } : { height: 600 }}>
        <DataGrid rows={rows} columns={columns} loading={loading} disableRowSelectionOnClick
          getRowId={(r) => r.id} pageSizeOptions={[10, 25, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} sx={{ border: 0 }} />
      </Card>

      {hasForm && (
        <Dialog open={dialog === 'create' || dialog === 'edit'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
          <DialogTitle>{dialog === 'edit' ? 'Edit record' : (config.createLabel || 'New record')}</DialogTitle>
          <DialogContent>
            <Grid container spacing={2} sx={{ mt: 0 }}>
              {config.formFields.map((f) => (
                <Grid item xs={f.full ? 12 : 6} key={f.name}>
                  <TextField
                    label={f.label} fullWidth select={!!f.options}
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                    InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
                    multiline={f.multiline} rows={f.multiline ? 3 : undefined}
                    value={form[f.name] ?? ''} required={f.required}
                    onChange={(e) => setForm({ ...form, [f.name]: e.target.value })}
                  >
                    {f.options?.map((o) => <MenuItem key={o} value={o}>{String(o).replace(/_/g, ' ')}</MenuItem>)}
                  </TextField>
                </Grid>
              ))}
            </Grid>
            {config.logoUpload && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Logo (optional)</Typography>
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 0.5 }}>
                  <Avatar variant="rounded" src={logoFile ? URL.createObjectURL(logoFile) : (form.logoUrl || undefined)} sx={{ width: 44, height: 44, bgcolor: 'action.hover', '& img': { objectFit: 'contain' } }}>
                    {(form.name || '?').slice(0, 2).toUpperCase()}
                  </Avatar>
                  <Button component="label" variant="outlined" size="small" startIcon={<AddPhotoIcon />}>
                    {logoFile ? 'Change' : 'Upload logo'}
                    <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
                  </Button>
                  {logoFile && <Typography variant="caption" color="text.secondary">{logoFile.name}</Typography>}
                </Stack>
              </Box>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogActions>
        </Dialog>
      )}

      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete record?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{label(confirmDel)}</b>. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
