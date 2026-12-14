/*
 * Organisation setup: branches, sites, cost centres, job grades, positions,
 * employment types and work locations, one tab each, in the HR look.
 * Every text size is a plain number from the TYPE scale.
 */
import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Tabs, Tab, Button, Stack, DialogContent, TextField, IconButton, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import OrgIcon from '@mui/icons-material/AccountTreeOutlined';
import BranchIcon from '@mui/icons-material/StoreMallDirectoryOutlined';
import SiteIcon from '@mui/icons-material/PlaceOutlined';
import CostIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import GradeIcon from '@mui/icons-material/LeaderboardOutlined';
import PositionIcon from '@mui/icons-material/WorkOutlineRounded';
import TypeIcon from '@mui/icons-material/BadgeOutlined';
import LocationIcon from '@mui/icons-material/LocationCityOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  HrPageHeader, HrPanel, hrButtonSx, hrCard, hrFieldSx, hrGridSx,
} from '../../components/hr/hrUi.jsx';

// Each org resource: endpoint under /hr, grid columns, and editable fields.
const RESOURCES = [
  { key: 'branches', icon: BranchIcon, label: 'Branches', columns: [c('name', 'Name'), c('code', 'Code'), c('city', 'City')], fields: [f('name', 'Name', true), f('code', 'Code'), f('city', 'City'), f('country', 'Country'), f('phone', 'Phone'), f('email', 'Email')] },
  { key: 'sites', icon: SiteIcon, label: 'Sites', columns: [c('name', 'Name'), c('code', 'Code')], fields: [f('name', 'Name', true), f('code', 'Code'), f('address', 'Address')] },
  { key: 'cost-centres', icon: CostIcon, label: 'Cost Centres', columns: [c('name', 'Name'), c('code', 'Code'), c('budget', 'Budget')], fields: [f('name', 'Name', true), f('code', 'Code'), f('budget', 'Budget', false, 'number')] },
  { key: 'job-grades', icon: GradeIcon, label: 'Job Grades', columns: [c('name', 'Name'), c('level', 'Level')], fields: [f('name', 'Name', true), f('level', 'Level', false, 'number'), f('minSalary', 'Min salary', false, 'number'), f('maxSalary', 'Max salary', false, 'number')] },
  { key: 'positions', icon: PositionIcon, label: 'Positions', columns: [c('title', 'Title'), c('code', 'Code')], fields: [f('title', 'Title', true), f('code', 'Code'), f('description', 'Description')] },
  { key: 'employment-types', icon: TypeIcon, label: 'Employment Types', columns: [c('name', 'Name'), c('code', 'Code')], fields: [f('name', 'Name', true), f('code', 'Code'), f('description', 'Description')] },
  { key: 'work-locations', icon: LocationIcon, label: 'Work Locations', columns: [c('name', 'Name')], fields: [f('name', 'Name', true), f('address', 'Address')] },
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

  const singular = resource.label.replace(/s$/, '');
  return (
    <HrPanel
      icon={resource.icon}
      title={resource.label}
      subtitle={loading ? 'Loading…' : `${rows.length} on file`}
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={openCreate} sx={hrButtonSx}>New {singular}</Button>}
    >
      <Box sx={{ height: 480 }}>
        <DataGrid rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick pageSizeOptions={[25, 50]} sx={hrGridSx} />
      </Box>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{dialog === 'create' ? `New ${singular}` : `Edit ${singular}`}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {resource.fields.map((fl) => (
              <TextField key={fl.name} label={fl.label} required={fl.required} type={fl.type} size="small" sx={hrFieldSx}
                InputLabelProps={{ sx: { fontSize: TYPE.body } }}
                value={form[fl.name] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.value }))} />
            ))}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
          <Button variant="outlined" color="inherit" onClick={() => setDialog(null)} sx={hrButtonSx}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving} sx={hrButtonSx}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </HrPanel>
  );
}

export default function Organization() {
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <HrPageHeader icon={OrgIcon} title="Organization" subtitle="Company structure: branches, sites, positions and grades" />
      <Card sx={{ ...hrCard, mb: 2, px: 1 }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto"
          sx={{ '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, fontSize: TYPE.body, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
          {RESOURCES.map((r) => <Tab key={r.key} label={r.label} icon={<r.icon sx={{ fontSize: 19 }} />} iconPosition="start" />)}
        </Tabs>
      </Card>
      <OrgResource resource={RESOURCES[tab]} />
    </Box>
  );
}
