/*
 * Departmental service desk: the requests my department handles (open queue,
 * mine, overdue, all), the workload, and — for the department's head — the
 * request types with their response and resolution times.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid,
  MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import DeskIcon from '@mui/icons-material/SupportAgentOutlined';
import QueueIcon from '@mui/icons-material/InboxOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Paging, PageHero, Panel, Picker, PillTabs, SearchField, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { PriorityPill } from '../../components/docCentre/officeTasks.jsx';
import { DEPARTMENT_LABEL, RequestPanel, RequestStatusPill } from '../../components/docCentre/officeService.jsx';
import { stamp } from '../../components/docCentre/officeShared.jsx';

const PAGE = 25;
const VIEWS = { OPEN: 'Open queue', MINE: 'Assigned to me', OVERDUE: 'Overdue', ALL: 'All', SETTINGS: 'Request types' };
const ROUTE_LABEL = { '': 'Handled here', ISSUE: 'Report an Issue', PAYMENT: 'Payment Requests', PROCUREMENT: 'Procurement' };

function CategoryDialog({ open, onClose, category, department, onSaved }) {
  const { toast } = useToast();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setError('');
    setForm(category ? { ...category, routeTo: category.routeTo || '', description: category.description || '' }
      : { code: '', department, name: '', description: '', responseHours: 8, resolutionHours: 72, approvalRequired: false, routeTo: '', active: true });
  }, [open, category, department]);
  if (!form) return null;
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.put('/doc-centre/service-desk/categories', { ...form, routeTo: form.routeTo || null, responseHours: Number(form.responseHours), resolutionHours: Number(form.resolutionHours) }, { _silent: true });
      toast.success('Request type saved');
      onSaved?.();
      onClose();
    } catch (e) { setError(errorText(e, 'It could not be saved.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" sx={documentDialogSx}>
      <DialogTitle>{category ? `Change “${category.name}”` : `New ${DEPARTMENT_LABEL[department]} request type`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <TextField label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} multiline minRows={2} />
          <Stack direction="row" spacing={2}>
            <TextField type="number" label="Answer within (hours)" value={form.responseHours} onChange={(e) => setForm({ ...form, responseHours: e.target.value })} inputProps={{ min: 1 }} sx={{ flex: 1 }} />
            <TextField type="number" label="Done within (hours)" value={form.resolutionHours} onChange={(e) => setForm({ ...form, resolutionHours: e.target.value })} inputProps={{ min: 1 }} sx={{ flex: 1 }} />
          </Stack>
          <TextField select label="Where it is handled" value={form.routeTo} onChange={(e) => setForm({ ...form, routeTo: e.target.value })}>
            {Object.entries(ROUTE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <FormControlLabel control={<Checkbox checked={form.approvalRequired} onChange={(e) => setForm({ ...form, approvalRequired: e.target.checked })} />} label="The requester's manager approves first" />
          <FormControlLabel control={<Checkbox checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />} label="People can choose it" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function Settings({ departments }) {
  const manageable = departments.filter((d) => d.canManage);
  const [dept, setDept] = useState(manageable[0]?.key || '');
  const [cats, setCats] = useState(null);
  const [editing, setEditing] = useState(undefined);
  const load = useCallback(() => api.get('/doc-centre/service-desk/categories', { params: { all: true }, _silent: true }).then((r) => setCats(r.data.data.categories)).catch(() => setCats([])), []);
  useEffect(() => { load(); }, [load]);
  if (!manageable.length) return <Alert severity="info">Only the head of a department or a General Manager changes its request types.</Alert>;
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Picker label="Department" value={dept} onChange={setDept} options={Object.fromEntries(manageable.map((d) => [d.key, d.label]))} />
        <Button variant="outlined" onClick={() => setEditing(null)}>Add a request type</Button>
      </Stack>
      <TableCard>
        {!cats ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Request type</TableCell><TableCell>Answer within</TableCell><TableCell>Done within</TableCell><TableCell>Approval</TableCell><TableCell>Handled</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {cats.filter((c) => c.department === dept).map((c) => (
                  <TableRow key={c.code} hover onClick={() => setEditing(c)} sx={{ cursor: 'pointer', opacity: c.active ? 1 : 0.55 }}>
                    <TableCell><Typography fontWeight={800}>{c.name}</Typography><Typography variant="caption" color="text.secondary">{c.description}</Typography></TableCell>
                    <TableCell>{c.routeTo ? '—' : `${c.responseHours} h`}</TableCell>
                    <TableCell>{c.routeTo ? '—' : `${c.resolutionHours} h`}</TableCell>
                    <TableCell>{c.approvalRequired ? 'Manager' : '—'}</TableCell>
                    <TableCell>{ROUTE_LABEL[c.routeTo || '']}</TableCell>
                    <TableCell>{!c.active && <TonePill style={{ label: 'Off', color: 'secondary' }} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>
      <CategoryDialog open={editing !== undefined} category={editing} department={dept} onClose={() => setEditing(undefined)} onSaved={load} />
    </Stack>
  );
}

export default function ServiceDesk() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'OPEN';
  const openId = params.get('open');
  const [opts, setOpts] = useState(null);
  const [department, setDepartment] = useState('ALL');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [load2, setLoad2] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { api.get('/doc-centre/service-desk/categories', { _silent: true }).then((r) => setOpts(r.data.data)).catch(() => setOpts({ departments: [] })); }, []);
  const handles = (opts?.departments || []).filter((d) => d.handler || d.canManage);
  const load = useCallback(() => {
    if (view === 'SETTINGS' || !handles.length) return;
    const dept = department === 'ALL' ? undefined : department;
    const query = view === 'MINE' ? { box: 'assigned', status: 'OPEN' } : { box: 'department', department: dept, status: view === 'OPEN' ? 'OPEN' : undefined, overdue: view === 'OVERDUE' || undefined };
    api.get('/doc-centre/service-requests', { params: { ...query, q: q || undefined, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load the requests.')); });
    api.get('/doc-centre/service-desk/workload', { params: { department: dept }, _silent: true }).then((r) => setLoad2(r.data.data)).catch(() => null);
  }, [view, department, q, page, handles.length]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const setView = (v) => { setPage(1); setData(null); setParams({ view: v }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };

  if (opts && !handles.length) {
    return (
      <Stack spacing={2.5}>
        <PageHero icon={DeskIcon} title="Service desk" subtitle="Requests to your department." art="document" />
        <Alert severity="info">You do not handle service requests. To ask a department for something, use Service requests.</Alert>
      </Stack>
    );
  }
  const openCount = load2 ? Object.values(load2.open || {}).reduce((a, b) => a + b, 0) : null;
  return (
    <Stack spacing={2.5}>
      <PageHero icon={DeskIcon} title="Service desk" subtitle="Requests to your department: take them, work them and resolve them on time." art="document" />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={6} md={3}><StatCard icon={QueueIcon} label="Open" value={openCount ?? '—'} onClick={() => setView('OPEN')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={AlarmIcon} tone="error" label="Overdue" value={load2?.overdue ?? '—'} onClick={() => setView('OVERDUE')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={DoneIcon} tone="success" label="Resolved on time (30 days)" value={load2 ? `${load2.onTime30} / ${load2.resolved30}` : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={SpeedIcon} tone="info" label="Average time to resolve" value={load2?.averageHours == null ? '—' : `${load2.averageHours} h`} /></Grid>
      </Grid>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <PillTabs value={view} onChange={setView} tabs={Object.entries(VIEWS).map(([key, label]) => ({ key, label }))} />
        {view !== 'SETTINGS' && handles.length > 1 && <Picker label="Department" value={department} onChange={(v) => { setPage(1); setDepartment(v); }} options={{ ALL: 'All my departments', ...Object.fromEntries(handles.map((d) => [d.key, d.label])) }} />}
        {view !== 'SETTINGS' && <SearchField value={q} onChange={(v) => { setPage(1); setQ(v); }} placeholder="Search by subject or number" />}
      </Stack>
      {view === 'SETTINGS' ? <Settings departments={opts?.departments || []} /> : (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={9}>
            <TableCard>
              {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
                <DocumentEmpty icon={DeskIcon} title="Nothing here">Requests to your department appear here as soon as they are sent (or approved).</DocumentEmpty>
              ) : (
                <>
                  <TableScroll>
                    <Table size="small">
                      <TableHead><TableRow><TableCell>Request</TableCell><TableCell>From</TableCell><TableCell>Priority</TableCell><TableCell>Status</TableCell><TableCell>Handled by</TableCell><TableCell>Done by</TableCell></TableRow></TableHead>
                      <TableBody>
                        {data.rows.map((r) => (
                          <TableRow key={r.id} hover onClick={() => setOpen(r.id)} sx={{ cursor: 'pointer' }}>
                            <TableCell sx={{ maxWidth: 280 }}><Typography noWrap fontWeight={800}>{r.subject}</Typography><Typography variant="caption" color="text.secondary">{r.number} · {r.categoryName}</Typography></TableCell>
                            <TableCell>{r.requester?.name}</TableCell>
                            <TableCell><PriorityPill value={r.priority} /></TableCell>
                            <TableCell><RequestStatusPill r={r} /></TableCell>
                            <TableCell>{r.assignee?.name || <Typography variant="body2" color="warning.main" fontWeight={700}>Not assigned</Typography>}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{stamp(r.resolutionDueAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableScroll>
                  <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="request" />
                </>
              )}
            </TableCard>
          </Grid>
          <Grid item xs={12} lg={3}>
            <Panel title="Open by person">
              {!load2 ? <CircularProgress size={22} /> : !load2.people.length ? <Typography variant="body2" color="text.secondary">No open requests.</Typography> : (
                <Stack spacing={0.75}>
                  {load2.people.map((p, i) => (
                    <Stack key={p.assignee?.id || `none${i}`} direction="row" justifyContent="space-between">
                      <Typography variant="body2" color={p.assignee ? 'text.primary' : 'warning.main'} fontWeight={p.assignee ? 600 : 800}>{p.assignee?.name || 'Not assigned'}</Typography>
                      <Typography variant="body2" fontWeight={800}>{p.open}</Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Panel>
          </Grid>
        </Grid>
      )}
      <RequestPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
    </Stack>
  );
}
