import { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../../api/client.js';
import { useToast } from '../../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../../utils/fleetPermissions.js';
import BulkTools from '../../../../components/common/BulkTools.jsx';
import { btnSx, normalizeMasterText, requireCompanyId, softCard } from '../_shared.js';
import CargoDeleteDialog from '../CargoDeleteDialog.jsx';
import CargoMasterRowActions from '../CargoMasterRowActions.jsx';

const empty = { name: '', code: '', phone: '', email: '' };

export default function CargoClientRegister({ embedded = false, onMutate }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const companyId = requireCompanyId();
  const canAdd = can('fleet.trip.create') || can('fleet.cargo.settings') || can('fleet.cargo.master') || can('fleet.cargo.allocate');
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
      const { data } = await api.get('/fleet/cargo/clients');
      setRows(data.data || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setForm(empty);
    setDialog(true);
  };

  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      name: row.name || '',
      code: row.code || '',
      phone: row.phone || '',
      email: row.email || '',
    });
    setDialog(true);
  };

  const save = async () => {
    if (!companyId) return toast.error('Select a company first');
    if (!form.name.trim()) return toast.error('Client name is required');
    setSaving(true);
    try {
      const payload = {
        name: normalizeMasterText(form.name),
        code: form.code ? normalizeMasterText(form.code) : null,
        phone: form.phone?.trim() || null,
        email: form.email?.trim() || null,
      };
      if (editingId) {
        await api.patch(`/fleet/cargo/clients/${editingId}`, payload, { _silent: true });
        toast.success('Client updated');
      } else {
        await api.post('/fleet/cargo/clients', { companyId, ...payload }, { _silent: true });
        toast.success('Client added');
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
    { field: 'name', headerName: 'Name', flex: 1, minWidth: 200 },
    { field: 'code', headerName: 'Code', width: 100 },
    { field: 'phone', headerName: 'Phone', width: 140 },
    { field: 'email', headerName: 'Email', flex: 1, minWidth: 160 },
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
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
          <Chip size="small" label={`${rows.length} client${rows.length === 1 ? '' : 's'}`} variant="outlined" />
          <Typography variant="caption" color="text.secondary">
            Allocate: type <strong>ins</strong> → INSIGHT FREIGHT
          </Typography>
        </Stack>
        {canAdd && (
          <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap">
            <BulkTools
              label="clients"
              templateUrl="/fleet/cargo/clients/import/template"
              importUrl="/fleet/cargo/clients/import"
              canImport={canEditRow}
              onDone={() => { load(); onMutate?.(); }}
            />
            <Button variant="contained" startIcon={<AddIcon />} sx={btnSx} onClick={openCreate}>Add</Button>
          </Stack>
        )}
      </Stack>

      <Box sx={{ ...softCard, height: embedded ? 440 : 480 }}>
        <DataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          onRowClick={(params) => { if (canEditRow) openEdit(params.row); }}
          pageSizeOptions={[25, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          localeText={{ noRowsLabel: 'No clients yet — add one or import from Excel' }}
          sx={{ border: 0, '& .MuiDataGrid-row': { cursor: canEditRow ? 'pointer' : 'default' } }}
        />
      </Box>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 850 }}>{editingId ? 'Edit client' : 'New client'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}>
              <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onBlur={(e) => setForm({ ...form, name: normalizeMasterText(e.target.value) })} fullWidth required placeholder="INSIGHT FREIGHT" />
            </Grid>
            <Grid item xs={12} sm={6}><TextField label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} fullWidth /></Grid>
            <Grid item xs={12} sm={6}><TextField label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} fullWidth /></Grid>
            <Grid item xs={12}><TextField label="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} fullWidth /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>

      <CargoDeleteDialog
        open={!!deleteTarget}
        title="Remove client"
        itemLabel={deleteTarget?.name}
        usageEndpoint={deleteTarget ? `/fleet/cargo/clients/${deleteTarget.id}/usage` : null}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => { toast.success('Removed'); load(); onMutate?.(); }}
      />
    </Box>
  );
}
