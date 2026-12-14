import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, DialogContent, Grid, Stack, TextField,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../../api/client.js';
import { useToast } from '../../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../../utils/fleetPermissions.js';
import { btnSx, normalizeMasterText, requireCompanyId, softCard } from '../_shared.js';
import CargoDeleteDialog from '../CargoDeleteDialog.jsx';
import CargoMasterRowActions from '../CargoMasterRowActions.jsx';

const empty = { name: '', code: '', description: '' };

export default function CargoTypes({ embedded = false, onMutate }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const companyId = requireCompanyId();
  const canAdd = can('fleet.cargo.settings') || can('fleet.cargo.master') || can('fleet.cargo.allocate');
  const canEditRow = can('fleet.cargo.settings') || can('fleet.cargo.master');
  const canDeleteRow = can('fleet.cargo.settings');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/cargo-types');
      setRows(data.data || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setEditingId(null); setForm(empty); setDialog(true); };
  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({ name: row.name || '', code: row.code || '', description: row.description || '' });
    setDialog(true);
  };

  const save = async () => {
    if (!companyId) return toast.error('Select a company first');
    if (!form.name.trim()) return toast.error('Name is required');
    setSaving(true);
    try {
      const payload = {
        name: normalizeMasterText(form.name),
        code: form.code ? normalizeMasterText(form.code) : null,
        description: form.description?.trim() || null,
      };
      if (editingId) {
        await api.patch(`/fleet/cargo/cargo-types/${editingId}`, payload, { _silent: true });
        toast.success('Updated');
      } else {
        await api.post('/fleet/cargo/cargo-types', { companyId, ...payload }, { _silent: true });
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

  const columns = [
    { field: 'name', headerName: 'Name', flex: 1, minWidth: 160 },
    { field: 'code', headerName: 'Code', width: 120 },
    { field: 'description', headerName: 'Description', flex: 1, minWidth: 200 },
    {
      field: 'actions', headerName: '', width: 88, sortable: false,
      renderCell: ({ row }) => (
        <CargoMasterRowActions
          canEdit={canEditRow}
          canDelete={canDeleteRow}
          onEdit={(e) => { e.stopPropagation(); openEdit(row); }}
          onDelete={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
        />
      ),
    },
  ];

  return (
    <Box>
      {canAdd && (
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
        <DialogTitle sx={{ fontWeight: 850 }}>{editingId ? 'Edit cargo type' : 'New cargo type'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}><TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onBlur={(e) => setForm({ ...form, name: normalizeMasterText(e.target.value) })} fullWidth required /></Grid>
            <Grid item xs={12} sm={6}><TextField label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} fullWidth /></Grid>
            <Grid item xs={12}><TextField label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} fullWidth multiline rows={2} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>
      <CargoDeleteDialog
        open={!!deleteTarget}
        title="Remove cargo type"
        itemLabel={deleteTarget?.name}
        usageEndpoint={deleteTarget ? `/fleet/cargo/cargo-types/${deleteTarget.id}/usage` : null}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => { toast.success('Removed'); load(); onMutate?.(); }}
      />
    </Box>
  );
}
