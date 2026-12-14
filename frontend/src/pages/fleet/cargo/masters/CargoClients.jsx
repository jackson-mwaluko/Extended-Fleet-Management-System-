import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, DialogContent, Grid, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../../api/client.js';
import { useToast } from '../../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../../utils/fleetPermissions.js';
import { btnSx, requireCompanyId, softCard } from '../_shared.js';
import { useCargoMasters } from '../useCargoMasters.js';
import CargoMasterSelect from '../CargoMasterSelect.jsx';
import CargoMasterRowActions from '../CargoMasterRowActions.jsx';

const empty = { clientId: '', alias: '', sourceValue: '' };

export default function CargoClients({ embedded = false, onMutate }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const companyId = requireCompanyId();
  const { clients } = useCargoMasters();
  const canEditRow = can('fleet.cargo.settings') || can('fleet.cargo.master');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/client-aliases');
      setRows(data.data || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setEditingId(null); setForm(empty); setDialog(true); };
  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      clientId: row.clientId || row.client?.id || '',
      alias: row.alias || '',
      sourceValue: row.sourceValue || '',
    });
    setDialog(true);
  };

  const save = async () => {
    if (!companyId) return toast.error('Select a company first');
    if (!form.clientId || !form.alias.trim()) return toast.error('Client and alias are required');
    setSaving(true);
    try {
      if (editingId) {
        await api.patch(`/fleet/cargo/client-aliases/${editingId}`, form, { _silent: true });
        toast.success('Updated');
      } else {
        await api.post('/fleet/cargo/client-aliases', { companyId, ...form }, { _silent: true });
        toast.success('Added');
      }
      setDialog(false);
      setEditingId(null);
      setForm(empty);
      load();
      onMutate?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };

  const confirmRemove = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/fleet/cargo/client-aliases/${deleteTarget.id}`, { _silent: true });
      toast.success('Removed');
      setDeleteTarget(null);
      load();
      onMutate?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not delete');
    } finally { setDeleting(false); }
  };

  const columns = [
    { field: 'client', headerName: 'Client', flex: 1, minWidth: 160, valueGetter: (_v, r) => r.client?.name || '—' },
    { field: 'alias', headerName: 'Alias', flex: 1, minWidth: 180 },
    { field: 'sourceValue', headerName: 'Source', flex: 1, minWidth: 160 },
    {
      field: 'actions', headerName: '', width: 88, sortable: false,
      renderCell: ({ row }) => (
        <CargoMasterRowActions
          canEdit={canEditRow}
          canDelete={canEditRow}
          onEdit={(e) => { e.stopPropagation(); openEdit(row); }}
          onDelete={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
        />
      ),
    },
  ];

  return (
    <Box>
      {canEditRow && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1.5 }}>
          <Button variant="contained" startIcon={<AddIcon />} sx={btnSx} onClick={openCreate}>Add</Button>
        </Stack>
      )}
      <Box sx={{ ...softCard, height: embedded ? 420 : 480 }}>
        <DataGrid
          rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id}
          onRowClick={(params) => { if (canEditRow) openEdit(params.row); }}
          pageSizeOptions={[25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          sx={{ border: 0, '& .MuiDataGrid-row': { cursor: canEditRow ? 'pointer' : 'default' } }}
        />
      </Box>
      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 850 }}>{editingId ? 'Edit alias' : 'New alias'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}>
              <CargoMasterSelect label="Client" options={clients} value={form.clientId} onChange={(v) => setForm({ ...form, clientId: v })} required />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Alias" value={form.alias} onChange={(e) => setForm({ ...form, alias: e.target.value })} fullWidth required />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Source value" value={form.sourceValue} onChange={(e) => setForm({ ...form, sourceValue: e.target.value })} fullWidth />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!deleteTarget} onClose={() => !deleting && setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center', gap: 1 }}>
          <WarningAmberOutlinedIcon color="warning" />
          Remove alias
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            <Typography variant="body1">
              Remove <Box component="span" sx={{ fontWeight: 700 }}>{deleteTarget?.alias}</Box>?
            </Typography>
            <Alert severity="info" sx={{ borderRadius: '10px' }}>Import matching for this spelling will stop until re-added.</Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmRemove} disabled={deleting}>{deleting ? 'Removing…' : 'Remove'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
