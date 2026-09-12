import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Tabs, Tab, Button, Stack, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, IconButton, Tooltip,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

// Each org resource: endpoint under /hr, grid columns, and editable fields.
const RESOURCES = [
  { key: 'branches', label: 'Branches', columns: [c('name', 'Name'), c('code', 'Code'), c('city', 'City')], fields: [f('name', 'Name', true), f('code', 'Code'), f('city', 'City'), f('country', 'Country'), f('phone', 'Phone'), f('email', 'Email')] },
  { key: 'sites', label: 'Sites', columns: [c('name', 'Name'), c('code', 'Code')], fields: [f('name', 'Name', true), f('code', 'Code'), f('address', 'Address')] },
  { key: 'cost-centres', label: 'Cost Centres', columns: [c('name', 'Name'), c('code', 'Code'), c('budget', 'Budget')], fields: [f('name', 'Name', true), f('code', 'Code'), f('budget', 'Budget', false, 'number')] },
  { key: 'job-grades', label: 'Job Grades', columns: [c('name', 'Name'), c('level', 'Level')], fields: [f('name', 'Name', true), f('level', 'Level', false, 'number'), f('minSalary', 'Min salary', false, 'number'), f('maxSalary', 'Max salary', false, 'number')] },
  { key: 'positions', label: 'Positions', columns: [c('title', 'Title'), c('code', 'Code')], fields: [f('title', 'Title', true), f('code', 'Code'), f('description', 'Description')] },
  { key: 'employment-types', label: 'Employment Types', columns: [c('name', 'Name'), c('code', 'Code')], fields: [f('name', 'Name', true), f('code', 'Code'), f('description', 'Description')] },
  { key: 'work-locations', label: 'Work Locations', columns: [c('name', 'Name')], fields: [f('name', 'Name', true), f('address', 'Address')] },
];

function c(field, headerName) { return { field, headerName, flex: 1, minWidth: 120, valueGetter: (v) => v ?? '—' }; }
function f(name, label, required = false, type = 'text') { return { name, label, required, type }; }

function OrgResource({ resource }) {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await api.get(`/hr/${resource.key}`)).data.data); }
    finally { setLoading(false); }
  }, [resource.key]);
  useEffect(() => { load(); }, [load]);

  const openCreate = () => { const init = {}; resource.fields.forEach((fl) => { init[fl.name] = ''; }); setForm(init); setDialog('create'); };
  const openEdit = (row) => { const init = { id: row.id }; resource.fields.forEach((fl) => { init[fl.name] = row[fl.name] ?? ''; }); setForm(init); setDialog('edit'); };

  const buildPayload = () => {
    const p = {};
    for (const fl of resource.fields) {
      let v = form[fl.name];
      if (v === '' || v === null || v === undefined) continue;
      if (fl.type === 'number') v = Number(v);
      p[fl.name] = v;
    }
    return p;
  };

  const save = async () => {
    setSaving(true);
    try {
      if (dialog === 'create') { await api.post(`/hr/${resource.key}`, buildPayload(), { _silent: true }); toast.success('Created'); }
      else { await api.patch(`/hr/${resource.key}/${form.id}`, buildPayload(), { _silent: true }); toast.success('Saved'); }
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const remove = async (row) => {
    try { await api.delete(`/hr/${resource.key}/${row.id}`); toast.success('Archived'); load(); }
    catch { /* ignore */ }
  };

  const columns = [
    ...resource.columns,
    {
      field: '__actions', headerName: '', width: 96, sortable: false, filterable: false,
      renderCell: (p) => (
        <Stack direction="row">
          <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Archive"><IconButton size="small" color="error" onClick={() => remove(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
        </Stack>
      ),
    },
  ];

  return (
    <Box>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>New {resource.label.replace(/s$/, '')}</Button>
      </Stack>
      <Box sx={{ height: 480 }}>
        <DataGrid rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick pageSizeOptions={[25, 50]} sx={{ border: 0 }} />
      </Box>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'create' ? `New ${resource.label.replace(/s$/, '')}` : `Edit ${resource.label.replace(/s$/, '')}`}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {resource.fields.map((fl) => (
              <TextField key={fl.name} label={fl.label} required={fl.required} type={fl.type} size="small"
                InputLabelProps={fl.type === 'number' ? undefined : undefined}
                value={form[fl.name] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.value }))} />
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default function Organization() {
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <PageHeader title="Organization" subtitle="Company structure: branches, sites, positions and grades" />
      <Card sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          {RESOURCES.map((r) => <Tab key={r.key} label={r.label} />)}
        </Tabs>
      </Card>
      <Card sx={{ p: 2 }}>
        <OrgResource resource={RESOURCES[tab]} />
      </Card>
    </Box>
  );
}
