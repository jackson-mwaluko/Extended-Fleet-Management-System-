import { useEffect, useState, useCallback } from 'react';
import {
  Box, Grid, Card, CardContent, Typography, Button, Stack, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, FormControlLabel, Checkbox, Chip, CircularProgress, Divider,
  Stepper, Step, StepLabel, IconButton, Tooltip,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import BeachAccessIcon from '@mui/icons-material/BeachAccessOutlined';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, StatusChip, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const PERIODS = [
  { value: 'FULL_DAY', label: 'Full day' },
  { value: 'FIRST_HALF', label: 'First half' },
  { value: 'SECOND_HALF', label: 'Second half' },
];
const num = (v) => Number(v || 0);

async function downloadBlob(url, filename) {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = filename; document.body.appendChild(a); a.click();
  a.remove(); URL.revokeObjectURL(href);
}

export default function MyLeave() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [balances, setBalances] = useState([]);
  const [requests, setRequests] = useState([]);
  const [types, setTypes] = useState([]);
  const [colleagues, setColleagues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [applyOpen, setApplyOpen] = useState(false);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, r, t] = await Promise.all([
        api.get('/leave/balances/me'),
        api.get('/leave/requests', { params: { limit: 100, mine: 1 } }), // own requests only (a manager's scope covers the team)
        api.get('/leave/types'),
      ]);
      setBalances(b.data.data);
      setRequests((r.data.data || []).filter((x) => x.employee?.userId === user.id));
      setTypes(t.data.data || []);
    } catch { toast.error('Could not load your leave data'); }
    finally { setLoading(false); }
  }, [toast, user.id]);
  useEffect(() => { load(); }, [load]);

  const openApply = async () => {
    setForm({ leaveTypeId: '', startDate: '', endDate: '', startPeriod: 'FULL_DAY', endPeriod: 'FULL_DAY', reason: '', handoverNotes: '', actingEmployeeId: '', supportingDocName: '', supportingDocUrl: '', submit: true });
    setApplyOpen(true);
    if (!colleagues.length) {
      try { setColleagues((await api.get('/hr/employees/lookups/managers')).data.data || []); } catch { /* optional */ }
    }
  };

  const apply = async () => {
    setSaving(true);
    try {
      const payload = { ...form };
      Object.keys(payload).forEach((k) => { if (payload[k] === '') delete payload[k]; });
      await api.post('/leave/requests', payload, { _silent: true });
      toast.success(form.submit ? 'Leave request submitted' : 'Draft saved');
      setApplyOpen(false); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit request'); }
    finally { setSaving(false); }
  };

  const openDetail = async (id) => {
    try { setDetail((await api.get(`/leave/requests/${id}`)).data.data); }
    catch { toast.error('Could not open request'); }
  };

  const cancel = async (id) => {
    try { await api.post(`/leave/requests/${id}/cancel`, { reason: 'Cancelled by employee' }, { _silent: true }); toast.success('Request cancelled'); setDetail(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not cancel'); }
  };

  const submitDraft = async (id) => {
    try { await api.post(`/leave/requests/${id}/submit`, {}, { _silent: true }); toast.success('Submitted'); setDetail(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not submit'); }
  };

  const columns = [
    { field: 'number', headerName: 'Request', width: 110 },
    { field: 'leaveType', headerName: 'Type', flex: 1, minWidth: 130, valueGetter: (_v, row) => row.leaveType?.name },
    { field: 'startDate', headerName: 'From', width: 120, valueGetter: (v) => new Date(v).toLocaleDateString() },
    { field: 'endDate', headerName: 'To', width: 120, valueGetter: (v) => new Date(v).toLocaleDateString() },
    { field: 'totalDays', headerName: 'Days', width: 80 },
    { field: 'status', headerName: 'Status', width: 160, renderCell: (p) => <StatusChip value={p.value} /> },
    { field: '__actions', headerName: '', width: 110, sortable: false, renderCell: (p) => (
      <Stack direction="row">
        <Tooltip title="View / track"><IconButton size="small" onClick={() => openDetail(p.row.id)}><EventBusyIcon fontSize="small" /></IconButton></Tooltip>
        {p.row.status === 'APPROVED' && <Tooltip title="Download form"><IconButton size="small" onClick={() => downloadBlob(`/leave/requests/${p.row.id}/form.xlsx`, `leave-form-${p.row.number}.xlsx`)}><DownloadIcon fontSize="small" /></IconButton></Tooltip>}
      </Stack>
    ) },
  ];

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: 320 }}><CircularProgress /></Box>;

  return (
    <Box>
      <PageHeader title="My Leave" subtitle="Balances, history and applications" action={<Button variant="contained" startIcon={<AddIcon />} onClick={openApply}>Apply for leave</Button>} />

      <Grid container spacing={2} sx={{ mb: 1 }}>
        {balances.length ? balances.map((b) => (
          <Grid item xs={12} sm={6} md={3} key={b.id}>
            <StatCard label={b.leaveType?.name || 'Leave'} value={num(b.available)} icon={BeachAccessIcon} color="primary" hint={`${num(b.takenDays)} taken · ${num(b.approvedDays)} approved`} />
          </Grid>
        )) : (
          <Grid item xs={12}><Card><CardContent><Typography variant="body2" color="text.secondary">No leave balances yet. Once HR grants your entitlement, balances appear here.</Typography></CardContent></Card></Grid>
        )}
      </Grid>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>My requests</Typography>
          {requests.length ? (
            <Box sx={{ height: 460 }}>
              <DataGrid rows={requests} columns={columns} getRowId={(r) => r.id} disableRowSelectionOnClick pageSizeOptions={[10, 25]} sx={{ border: 0 }} />
            </Box>
          ) : <EmptyState icon={BeachAccessIcon} title="No leave requests yet" subtitle="Apply for leave to see it tracked here." />}
        </CardContent>
      </Card>

      {/* Apply dialog */}
      <Dialog open={applyOpen} onClose={() => setApplyOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Apply for leave</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Leave type" size="small" value={form.leaveTypeId || ''} onChange={(e) => setForm((f) => ({ ...f, leaveTypeId: e.target.value }))}>
              <MenuItem value=""><em>Select…</em></MenuItem>
              {types.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField type="date" label="Start" size="small" fullWidth InputLabelProps={{ shrink: true }} value={form.startDate || ''} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
              <TextField select label="Start period" size="small" fullWidth value={form.startPeriod || 'FULL_DAY'} onChange={(e) => setForm((f) => ({ ...f, startPeriod: e.target.value }))}>
                {PERIODS.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
            <Stack direction="row" spacing={2}>
              <TextField type="date" label="End" size="small" fullWidth InputLabelProps={{ shrink: true }} value={form.endDate || ''} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
              <TextField select label="End period" size="small" fullWidth value={form.endPeriod || 'FULL_DAY'} onChange={(e) => setForm((f) => ({ ...f, endPeriod: e.target.value }))}>
                {PERIODS.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
            <TextField label="Reason" size="small" multiline minRows={2} value={form.reason || ''} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
            <TextField label="Handover notes" size="small" multiline minRows={2} value={form.handoverNotes || ''} onChange={(e) => setForm((f) => ({ ...f, handoverNotes: e.target.value }))} />
            <TextField select label="Acting employee (optional)" size="small" value={form.actingEmployeeId || ''} onChange={(e) => setForm((f) => ({ ...f, actingEmployeeId: e.target.value }))}>
              <MenuItem value=""><em>None</em></MenuItem>
              {colleagues.map((c) => <MenuItem key={c.id} value={c.id}>{c.firstName} {c.lastName}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField label="Document name (optional)" size="small" fullWidth value={form.supportingDocName || ''} onChange={(e) => setForm((f) => ({ ...f, supportingDocName: e.target.value }))} />
              <TextField label="Document URL (optional)" size="small" fullWidth value={form.supportingDocUrl || ''} onChange={(e) => setForm((f) => ({ ...f, supportingDocUrl: e.target.value }))} />
            </Stack>
            <FormControlLabel control={<Checkbox checked={form.submit ?? true} onChange={(e) => setForm((f) => ({ ...f, submit: e.target.checked }))} />} label="Submit for approval now (uncheck to save as draft)" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setApplyOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={apply} disabled={saving || !form.leaveTypeId || !form.startDate || !form.endDate}>{saving ? 'Saving…' : (form.submit ? 'Submit' : 'Save draft')}</Button>
        </DialogActions>
      </Dialog>

      {/* Detail / tracking dialog */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="sm" fullWidth>
        {detail && (
          <>
            <DialogTitle>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <span>{detail.number} · {detail.leaveType?.name}</span>
                <StatusChip value={detail.status} />
              </Stack>
            </DialogTitle>
            <DialogContent dividers>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {new Date(detail.startDate).toLocaleDateString()} → {new Date(detail.endDate).toLocaleDateString()} · {num(detail.totalDays)} day(s)
              </Typography>
              {detail.reason && <Typography variant="body2" sx={{ mb: 1 }}><strong>Reason:</strong> {detail.reason}</Typography>}
              {detail.approvals?.length > 0 && (
                <>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>Approval progress</Typography>
                  <Stepper activeStep={detail.approvals.findIndex((a) => a.status === 'PENDING')} alternativeLabel>
                    {detail.approvals.map((a) => (
                      <Step key={a.id} completed={a.status === 'APPROVED'}>
                        <StepLabel error={['REJECTED', 'RETURNED'].includes(a.status)}>{a.stage.replace(/_/g, ' ')}<br /><Chip size="small" label={a.status} sx={{ mt: 0.5 }} /></StepLabel>
                      </Step>
                    ))}
                  </Stepper>
                </>
              )}
            </DialogContent>
            <DialogActions>
              {detail.status === 'APPROVED' && <Button startIcon={<DownloadIcon />} onClick={() => downloadBlob(`/leave/requests/${detail.id}/form.xlsx`, `leave-form-${detail.number}.xlsx`)}>Form</Button>}
              {['DRAFT', 'RETURNED'].includes(detail.status) && <Button variant="contained" onClick={() => submitDraft(detail.id)}>Submit</Button>}
              {!['CANCELLED', 'REJECTED', 'RECALLED', 'COMPLETED'].includes(detail.status) && <Button color="error" onClick={() => cancel(detail.id)}>Cancel request</Button>}
              <Button onClick={() => setDetail(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
