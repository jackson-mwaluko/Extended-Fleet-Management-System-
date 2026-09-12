import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Tabs, Tab, Button, Stack, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, MenuItem, FormControlLabel, Checkbox, IconButton, Tooltip, Select, OutlinedInput, Chip, Box as MBox,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
const yesNo = (v) => (v ? 'Yes' : 'No');

// field: { name, label, type: text|number|select|checkbox|date|color|weekdays, options?, source? }
const RESOURCES = [
  {
    key: 'types', endpoint: '/leave/types', label: 'Leave Types',
    columns: [col('name', 'Name'), col('code', 'Code'), colBool('isPaid', 'Paid')],
    fields: [f('name', 'Name', 'text', true), f('code', 'Code'), f('colorHex', 'Colour', 'color'), f('isPaid', 'Paid leave', 'checkbox')],
  },
  {
    key: 'policies', endpoint: '/leave/policies', label: 'Policies',
    columns: [col('name', 'Name'), { field: 'leaveType', headerName: 'Leave Type', flex: 1, minWidth: 120, valueGetter: (_v, r) => r.leaveType?.name }, col('entitledDays', 'Entitled')],
    fields: [
      f('name', 'Name', 'text', true), f('leaveTypeId', 'Leave type', 'select', true, 'leaveTypes'),
      f('entitledDays', 'Entitled days/yr', 'number'), f('accrualFrequency', 'Accrual', 'select', false, null, ['NONE', 'MONTHLY', 'ANNUAL']),
      f('carryForwardLimit', 'Carry-forward limit', 'number'), f('carryForwardExpiryMonths', 'Carry-forward expiry (months)', 'number'),
      f('minNoticeDays', 'Min notice (days)', 'number'), f('maxConsecutiveDays', 'Max consecutive (days)', 'number'), f('minRequestDays', 'Min request (days)', 'number'),
      f('allowHalfDay', 'Allow half-day', 'checkbox'), f('requiresDocument', 'Requires document', 'checkbox'),
      f('probationRestricted', 'Restricted during probation', 'checkbox'),
      f('genderEligibility', 'Gender restriction', 'select', false, null, ['', 'MALE', 'FEMALE']),
      f('includeWeekends', 'Count weekends', 'checkbox'), f('includePublicHolidays', 'Count public holidays', 'checkbox'),
      f('allowNegativeBalance', 'Allow negative balance', 'checkbox'), f('encashable', 'Encashable', 'checkbox'),
      f('requiresManagerApproval', 'Manager approval', 'checkbox'), f('requiresHrApproval', 'HR approval', 'checkbox'), f('requiresFinalApproval', 'Final approval', 'checkbox'),
      f('approvalSlaHours', 'Approval SLA (hours)', 'number'),
    ],
    defaults: { allowHalfDay: true, requiresManagerApproval: true, isPaid: true, accrualFrequency: 'ANNUAL' },
  },
  {
    key: 'work-calendars', endpoint: '/leave/work-calendars', label: 'Work Calendars',
    columns: [col('name', 'Name'), { field: 'workingDays', headerName: 'Working days', flex: 1, minWidth: 160, valueGetter: (v) => (v || []).map((n) => WEEKDAYS.find((w) => w[0] === n)?.[1]).join(', ') }, colBool('isDefault', 'Default')],
    fields: [f('name', 'Name', 'text', true), f('workingDays', 'Working days', 'weekdays'), f('isDefault', 'Default calendar', 'checkbox')],
    defaults: { workingDays: [1, 2, 3, 4, 5] },
  },
  {
    key: 'holidays', endpoint: '/leave/holidays', label: 'Holidays',
    columns: [col('name', 'Name'), { field: 'date', headerName: 'Date', width: 130, valueGetter: (v) => new Date(v).toLocaleDateString() }, col('type', 'Type'), colBool('isRecurring', 'Recurring')],
    fields: [f('name', 'Name', 'text', true), f('date', 'Date', 'date', true), f('type', 'Type', 'select', false, null, ['PUBLIC', 'COMPANY', 'REGIONAL']), f('isRecurring', 'Repeats annually', 'checkbox')],
    defaults: { type: 'PUBLIC' },
  },
  {
    key: 'delegations', endpoint: '/leave/delegations', label: 'Delegations',
    columns: [{ field: 'delegateId', headerName: 'Delegate', flex: 1, minWidth: 160, valueGetter: (_v, r) => r.delegateName || r.delegateId }, { field: 'startDate', headerName: 'From', width: 120, valueGetter: (v) => new Date(v).toLocaleDateString() }, { field: 'endDate', headerName: 'To', width: 120, valueGetter: (v) => new Date(v).toLocaleDateString() }],
    fields: [f('delegateId', 'Delegate to', 'select', true, 'users'), f('startDate', 'From', 'date', true), f('endDate', 'To', 'date', true), f('reason', 'Reason', 'text')],
    noEdit: true,
  },
];

function col(field, headerName) { return { field, headerName, flex: 1, minWidth: 110, valueGetter: (v) => (v ?? '—') }; }
function colBool(field, headerName) { return { field, headerName, width: 90, valueGetter: (v) => yesNo(v) }; }
function f(name, label, type = 'text', required = false, source = null, options = null) { return { name, label, type, required, source, options }; }

function ConfigResource({ resource, sources }) {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let data = (await api.get(resource.endpoint)).data.data || [];
      if (resource.key === 'delegations') data = data.map((d) => ({ ...d, delegateName: (sources.users || []).find((u) => u.id === d.delegateId)?.name }));
      setRows(data);
    } finally { setLoading(false); }
  }, [resource, sources.users]);
  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setForm({ ...(resource.defaults || {}) }); setDialog('create'); };
  const openEdit = (row) => {
    const init = { id: row.id };
    resource.fields.forEach((fl) => { init[fl.name] = fl.type === 'date' && row[fl.name] ? String(row[fl.name]).slice(0, 10) : row[fl.name] ?? (fl.type === 'checkbox' ? false : ''); });
    setForm(init); setDialog('edit');
  };

  const payload = () => {
    const p = {};
    for (const fl of resource.fields) {
      let v = form[fl.name];
      if (fl.type === 'checkbox') { p[fl.name] = !!v; continue; }
      if (v === '' || v === null || v === undefined) continue;
      if (fl.type === 'number') v = Number(v);
      if (fl.type === 'date') v = new Date(v).toISOString();
      p[fl.name] = v;
    }
    return p;
  };

  const save = async () => {
    setSaving(true);
    try {
      if (dialog === 'create') { await api.post(resource.endpoint, payload(), { _silent: true }); toast.success('Created'); }
      else { await api.patch(`${resource.endpoint}/${form.id}`, payload(), { _silent: true }); toast.success('Saved'); }
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const remove = async (row) => {
    try { await api.delete(`${resource.endpoint}/${row.id}`); toast.success('Removed'); load(); } catch { /* ignore */ }
  };

  const optionsFor = (fl) => (fl.source ? (sources[fl.source] || []).map((o) => ({ value: o.id, label: o.name })) : (fl.options || []).map((o) => ({ value: o, label: o || '—' })));

  const columns = [
    ...resource.columns,
    { field: '__a', headerName: '', width: resource.noEdit ? 56 : 96, sortable: false, renderCell: (p) => (
      <Stack direction="row">
        {!resource.noEdit && <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
        <Tooltip title="Remove"><IconButton size="small" color="error" onClick={() => remove(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>
    ) },
  ];

  return (
    <Box>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>New</Button>
      </Stack>
      <Box sx={{ height: 480 }}>
        <DataGrid rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick density="compact" pageSizeOptions={[25, 50]} sx={{ border: 0 }} />
      </Box>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'create' ? 'New' : 'Edit'} {resource.label.replace(/s$/, '')}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {resource.fields.map((fl) => {
              if (fl.type === 'checkbox') return <FormControlLabel key={fl.name} control={<Checkbox checked={!!form[fl.name]} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.checked }))} />} label={fl.label} />;
              if (fl.type === 'weekdays') return (
                <Box key={fl.name}>
                  <Select multiple fullWidth size="small" value={form[fl.name] || []} input={<OutlinedInput />} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.value }))}
                    renderValue={(sel) => <MBox sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>{sel.map((n) => <Chip key={n} size="small" label={WEEKDAYS.find((w) => w[0] === n)?.[1]} />)}</MBox>}>
                    {WEEKDAYS.map(([n, lbl]) => <MenuItem key={n} value={n}>{lbl}</MenuItem>)}
                  </Select>
                </Box>
              );
              if (fl.type === 'select') return (
                <TextField key={fl.name} select label={fl.label} required={fl.required} size="small" value={form[fl.name] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.value }))}>
                  <MenuItem value=""><em>—</em></MenuItem>
                  {optionsFor(fl).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              );
              return <TextField key={fl.name} label={fl.label} required={fl.required} type={fl.type === 'color' ? 'text' : fl.type} size="small"
                InputLabelProps={fl.type === 'date' ? { shrink: true } : undefined}
                value={form[fl.name] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [fl.name]: e.target.value }))} />;
            })}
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

export default function LeaveConfig() {
  const [tab, setTab] = useState(0);
  const [sources, setSources] = useState({ leaveTypes: [], users: [] });

  useEffect(() => {
    (async () => {
      const next = { leaveTypes: [], users: [] };
      try { next.leaveTypes = ((await api.get('/leave/types')).data.data || []).map((t) => ({ id: t.id, name: t.name })); } catch { /* ignore */ }
      try { next.users = ((await api.get('/users')).data.data || []).map((u) => ({ id: u.id, name: u.name || u.fullName || u.email })); } catch { /* ignore */ }
      setSources(next);
    })();
  }, []);

  return (
    <Box>
      <PageHeader title="Leave Configuration" subtitle="Types, policies, calendars, holidays and delegations" />
      <Card sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          {RESOURCES.map((r) => <Tab key={r.key} label={r.label} />)}
        </Tabs>
      </Card>
      <Card sx={{ p: 2 }}>
        <ConfigResource resource={RESOURCES[tab]} sources={sources} />
      </Card>
    </Box>
  );
}
