import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Box, Button, Chip, DialogContent, Grid, MenuItem, Stack, TextField,
} from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { Dialog, DialogActions, DialogTitle } from '../../../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../../api/client.js';
import { useToast } from '../../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../../utils/fleetPermissions.js';
import { btnSx, CONTAINER_SIZES, fmtDateInput, money, requireCompanyId, softCard } from '../_shared.js';
import { useCargoMasters } from '../useCargoMasters.js';
import CargoDeleteDialog from '../CargoDeleteDialog.jsx';
import CargoMasterSelect from '../CargoMasterSelect.jsx';
import CargoMasterRowActions from '../CargoMasterRowActions.jsx';
import { BASIS_LABEL, RATE_BASIS_OPTIONS, RateHistoryDialog, RateNotice, RateStatusChip, useRateDecision } from '../../../../components/fleet/RateApproval.jsx';

const key = (t) => String(t || '').trim().replace(/\s+/g, ' ').toUpperCase();
const bare = (t) => { const k = key(t); const i = k.lastIndexOf(', '); return i > 0 ? k.slice(0, i) : k; };

/** Routes as rate choices: each with the two places it runs between (linked, or found by name). */
export function routeChoices(routes = [], locations = []) {
  const byName = new Map();
  for (const l of locations) if (!byName.has(key(l.name))) byName.set(key(l.name), l.id);
  const place = (id, name) => id || byName.get(key(name)) || byName.get(bare(name)) || null;
  return routes
    .map((r) => ({ id: r.id, label: r.name || `${r.origin} → ${r.destination}`, from: place(r.originLocationId, r.origin), to: place(r.destinationLocationId, r.destination) }))
    .filter((r) => r.from && r.to);
}

const empty = {
  clientId: '', cargoTypeId: '', loadingLocationId: '', destinationLocationId: '',
  containerSize: 'LOOSE', rate: '', rateBasis: 'PER_TON', currency: 'USD', effectiveFrom: '', effectiveTo: '', priority: '0',
  minimumCharge: '', changeReason: '',
};

function rowToForm(row) {
  const d = row.effectiveFrom ? fmtDateInput(row.effectiveFrom).slice(0, 10) : '';
  return {
    clientId: row.clientId || row.client?.id || '',
    cargoTypeId: row.cargoTypeId || row.cargoType?.id || '',
    loadingLocationId: row.loadingLocationId || row.loadingLocation?.id || '',
    destinationLocationId: row.destinationLocationId || row.destinationLocation?.id || '',
    containerSize: row.containerSize || 'LOOSE',
    rate: row.rate != null ? String(row.rate) : '',
    rateBasis: row.rateBasis || 'PER_TON',
    currency: row.currency || 'USD',
    effectiveFrom: d,
    effectiveTo: row.effectiveTo ? fmtDateInput(row.effectiveTo).slice(0, 10) : '',
    priority: row.priority != null ? String(row.priority) : '0',
    minimumCharge: row.minimumCharge != null ? String(row.minimumCharge) : '',
    changeReason: '',
  };
}

export default function CargoRates({ embedded = false, onMutate }) {
  const toast = useToast()?.toast;
  const [params] = useSearchParams();
  const [status, setStatus] = useState(params.get('status') || '');
  const [history, setHistory] = useState(null);
  const [editingRow, setEditingRow] = useState(null);
  const { can } = useFleetPermissions();
  const companyId = requireCompanyId();
  const { clients, cargoTypes, locations, reload: reloadMasters } = useCargoMasters();
  const canEditRow = can('fleet.cargo.settings') || can('fleet.cargo.master');
  const canDeleteRow = can('fleet.cargo.settings');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  // A rate is priced on a route; its two ends are the places the rate stores.
  const [routes, setRoutes] = useState(null);
  useEffect(() => {
    api.get('/fleet/routes', { _silent: true }).then(({ data }) => setRoutes(data.data || [])).catch(() => setRoutes(null));
  }, []);
  const choices = useMemo(() => routeChoices(routes || [], locations), [routes, locations]);
  const pickedRoute = choices.find((c) => c.from === form.loadingLocationId && c.to === form.destinationLocationId) || null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/rates', status ? { params: { status } } : undefined);
      setRows(data.data || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }, [status]);
  const decision = useRateDecision(load);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setEditingId(null); setEditingRow(null); setForm(empty); setDialog(true); };
  const openEdit = (row) => { setEditingId(row.id); setEditingRow(row); setForm(rowToForm(row)); setDialog(true); };
  // Changing an approved rate makes a new version, which needs a reason.
  const versioning = editingRow?.status === 'APPROVED';

  const save = async () => {
    if (!companyId) return toast?.error('Select a company first');
    if (versioning && form.changeReason.trim().length < 5) return toast?.error('Say why the approved rate changes');
    setSaving(true);
    try {
      const payload = {
        ...form,
        rate: Number(form.rate),
        priority: Number(form.priority || 0),
        minimumCharge: form.minimumCharge === '' ? null : Number(form.minimumCharge),
        effectiveFrom: form.effectiveFrom ? new Date(form.effectiveFrom).toISOString() : new Date().toISOString(),
        effectiveTo: form.effectiveTo ? new Date(`${form.effectiveTo}T23:59:59`).toISOString() : null,
        changeReason: form.changeReason.trim() || null,
      };
      const res = editingId
        ? await api.patch(`/fleet/cargo/rates/${editingId}`, payload, { _silent: true })
        : await api.post('/fleet/cargo/rates', { companyId, ...payload }, { _silent: true });
      toast?.success(res?.data?.message || (editingId ? 'Updated' : 'Added'));
      setDialog(false);
      setEditingId(null);
      setForm(empty);
      load();
      reloadMasters();
      onMutate?.();
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Could not save rate');
    } finally { setSaving(false); }
  };

  const columns = [
    { field: 'client', headerName: 'Client', width: 140, valueGetter: (_v, r) => r.client?.name || '—' },
    { field: 'cargoType', headerName: 'Cargo', width: 120, valueGetter: (_v, r) => r.cargoType?.name || '—' },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 200, valueGetter: (_v, r) => `${r.loadingLocation?.name || '?'} → ${r.destinationLocation?.name || '?'}` },
    { field: 'containerSize', headerName: 'Size', width: 80 },
    { field: 'rate', headerName: 'Rate', width: 120, valueGetter: (_v, r) => money(r.rate, r.currency) },
    { field: 'rateBasis', headerName: 'Basis', width: 110, valueGetter: (_v, r) => BASIS_LABEL[r.rateBasis] || r.rateBasis },
    { field: 'minimumCharge', headerName: 'Minimum', width: 110, valueGetter: (_v, r) => (Number(r.minimumCharge) > 0 ? money(r.minimumCharge, r.currency) : '—') },
    { field: 'status', headerName: 'Status', width: 230, sortable: false, renderCell: ({ row }) => <RateStatusChip row={row} /> },
    {
      field: 'actions', headerName: '', width: 250, sortable: false,
      renderCell: ({ row }) => (
        <Stack direction="row" spacing={0.5} alignItems="center" onClick={(e) => e.stopPropagation()}>
          {row.canDecide && (<>
            <Button size="small" color="success" disabled={decision.busy} onClick={() => decision.approve(row)}>Approve</Button>
            <Button size="small" color="error" disabled={decision.busy} onClick={() => decision.reject(row)}>Reject</Button>
          </>)}
          <Button size="small" onClick={() => setHistory(row)}>History</Button>
          <CargoMasterRowActions
            canEdit={canEditRow}
            canDelete={canDeleteRow}
            onEdit={(e) => { e.stopPropagation(); openEdit(row); }}
            onDelete={(e) => { e.stopPropagation(); setDeleteTarget(row); }}
          />
        </Stack>
      ),
    },
  ];

  return (
    <Box>
      <RateNotice />
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        {[['', 'All'], ['PENDING_APPROVAL', 'Waiting for approval'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']].map(([v, l]) => (
          <Chip key={v || 'all'} label={l} color={status === v ? 'primary' : 'default'} variant={status === v ? 'filled' : 'outlined'} onClick={() => setStatus(v)} />
        ))}
        <Box sx={{ flex: 1 }} />
        {canEditRow && <Button variant="contained" startIcon={<AddIcon />} sx={btnSx} onClick={openCreate}>Add</Button>}
      </Stack>
      <Box sx={{ ...softCard, height: embedded ? 420 : 480 }}>
        <DataGrid
          rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id}
          onRowClick={(params) => { if (canEditRow) openEdit(params.row); }}
          pageSizeOptions={[25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          sx={{ border: 0, '& .MuiDataGrid-row': { cursor: canEditRow ? 'pointer' : 'default' } }}
        />
      </Box>
      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 850 }}>{editingId ? (versioning ? 'Change an approved rate' : 'Edit rate') : 'New rate'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12} md={6}>
              <CargoMasterSelect label="Client" options={clients} value={form.clientId} onChange={(v) => setForm({ ...form, clientId: v })} required />
            </Grid>
            <Grid item xs={12} md={6}>
              <CargoMasterSelect label="Cargo type" options={cargoTypes} value={form.cargoTypeId} onChange={(v) => setForm({ ...form, cargoTypeId: v })} required />
            </Grid>
            {routes ? (
              <Grid item xs={12}>
                <Autocomplete
                  options={choices}
                  value={pickedRoute}
                  onChange={(_e, r) => setForm({ ...form, loadingLocationId: r?.from || '', destinationLocationId: r?.to || '' })}
                  getOptionLabel={(o) => o.label}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  noOptionsText="No route yet: add it in Trip Setup → Routes"
                  renderInput={(params) => <TextField {...params} label="Route" required helperText="The rate applies to shipments on this route" />}
                />
              </Grid>
            ) : (
              <>
                <Grid item xs={12} md={6}>
                  <CargoMasterSelect label="Loading" options={locations} value={form.loadingLocationId} onChange={(v) => setForm({ ...form, loadingLocationId: v })} required />
                </Grid>
                <Grid item xs={12} md={6}>
                  <CargoMasterSelect label="Destination" options={locations} value={form.destinationLocationId} onChange={(v) => setForm({ ...form, destinationLocationId: v })} required />
                </Grid>
              </>
            )}
            <Grid item xs={6} md={3}>
              <TextField select label="Container" value={form.containerSize} onChange={(e) => setForm({ ...form, containerSize: e.target.value })} fullWidth>
                {CONTAINER_SIZES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Rate" type="number" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} fullWidth required />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField select label="Basis" value={form.rateBasis} onChange={(e) => setForm({ ...form, rateBasis: e.target.value })} fullWidth>
                {RATE_BASIS_OPTIONS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} fullWidth inputProps={{ maxLength: 3 }} />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Minimum charge" type="number" value={form.minimumCharge} onChange={(e) => setForm({ ...form, minimumCharge: e.target.value })} fullWidth helperText="Optional: never bill less" />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Effective from" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} fullWidth InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Until (optional)" type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} fullWidth InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField label="Priority" type="number" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} fullWidth />
            </Grid>
            {(versioning || !editingId) && (
              <Grid item xs={12}>
                <TextField label={versioning ? 'Why the rate changes' : 'Note for the approver (optional)'} required={versioning} value={form.changeReason} onChange={(e) => setForm({ ...form, changeReason: e.target.value })} fullWidth
                  helperText={versioning ? 'This becomes a new version waiting for Finance. The current rate keeps pricing trips until it is approved.' : 'The rate waits for Finance\'s approval before it prices any trip.'} />
              </Grid>
            )}
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>
      <CargoDeleteDialog
        open={!!deleteTarget}
        title="Deactivate rate"
        itemLabel={deleteTarget ? `${deleteTarget.client?.name || 'Rate'} · ${deleteTarget.loadingLocation?.name || '?'} → ${deleteTarget.destinationLocation?.name || '?'}` : ''}
        usageEndpoint={deleteTarget ? `/fleet/cargo/rates/${deleteTarget.id}/usage` : null}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => { toast?.success('Deactivated'); load(); reloadMasters(); onMutate?.(); }}
      />
      {decision.dialog}
      <RateHistoryDialog rate={history} onClose={() => setHistory(null)} />
    </Box>
  );
}
