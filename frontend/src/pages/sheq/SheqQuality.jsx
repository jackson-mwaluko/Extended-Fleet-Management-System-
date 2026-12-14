import { useCallback, useEffect, useMemo, useState } from 'react';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import { Box, Button, Card, Chip, DialogContent, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { softCard } from '../fleet/_ui.jsx';
import { SheqShell, SheqKpiCard, SheqFormDialog, SheqQueueTabs } from './_ui.jsx';
import SendToWorkshopDialog, { WorkshopJobChip } from '../workshop/SendToWorkshop.jsx';

const TYPES = ['NON_CONFORMITY', 'CUSTOMER_COMPLAINT', 'CARGO_DAMAGE', 'SERVICE_FAILURE', 'SUPPLIER_NONCONFORMITY', 'PROCESS_DEVIATION', 'DOCUMENT_CONTROL', 'OTHER'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const STATUSES = ['OPEN', 'CONTAINED', 'INVESTIGATING', 'ACTION_REQUIRED', 'AWAITING_VERIFICATION', 'CLOSED'];
const NEXT_STATUS = {
  OPEN: ['CONTAINED', 'INVESTIGATING'],
  CONTAINED: ['INVESTIGATING', 'ACTION_REQUIRED'],
  INVESTIGATING: ['ACTION_REQUIRED', 'AWAITING_VERIFICATION'],
  ACTION_REQUIRED: ['AWAITING_VERIFICATION'],
  AWAITING_VERIFICATION: [],
};
const sevColor = (x) => ({ MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' }[x] || 'default');
const statusColor = (x) => ({ CLOSED: 'success', ACTION_REQUIRED: 'warning', AWAITING_VERIFICATION: 'info' }[x] || 'default');
const money = (n) => (n == null ? '—' : Number(n).toLocaleString());
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString() : '—');

function chipSx(color) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };
const headSx = { '& th': { fontWeight: 800, color: 'text.secondary', borderColor: (t) => alpha(t.palette.divider, 0.6) } };
const rowSx = { '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5) } };

const emptyForm = { type: 'NON_CONFORMITY', severity: 'MODERATE', clientName: '', source: '', nonconformity: '', requirementExpected: '', immediateContainment: '', estimatedCost: '', dueDate: '' };

export default function SheqQuality() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState(emptyForm);
  const [closeTarget, setCloseTarget] = useState(null);
  const [closeComment, setCloseComment] = useState('');

  const [toWorkshop, setToWorkshop] = useState(null);
  const [jobs, setJobs] = useState({});
  const load = useCallback(() => api.get('/sheq/quality/ncrs').then((r) => {
    const list = r.data.data || [];
    setRows(list);
    // Which NCRs already have a workshop job card.
    if (list.length) api.get('/workshop/sheq-requests/links', { params: { kind: 'NCR', refs: list.map((x) => x.ncrNumber).join(',') }, _silent: true }).then((l) => setJobs(l.data.data || {})).catch(() => setJobs({}));
  }).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (filter ? rows.filter((x) => x.status === filter) : rows), [rows, filter]);
  const open = useMemo(() => rows.filter((x) => x.status !== 'CLOSED'), [rows]);
  const actionRequired = useMemo(() => rows.filter((x) => x.status === 'ACTION_REQUIRED').length, [rows]);
  const overdue = useMemo(() => open.filter((x) => x.dueDate && new Date(x.dueDate) < new Date()).length, [open]);

  const save = async () => {
    if (!f.nonconformity.trim()) return toast.error('Describe the nonconformity');
    setSaving(true);
    try { await api.post('/sheq/quality/ncrs', f, { _silent: true }); toast.success('Quality NCR recorded'); setDialog(false); setF(emptyForm); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };
  const patch = async (id, data) => {
    try { await api.patch(`/sheq/quality/ncrs/${id}`, data, { _silent: true }); toast.success('NCR updated'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update'); }
  };
  const verifyClose = async () => {
    if (!closeTarget || !closeComment.trim()) return;
    await patch(closeTarget.id, { status: 'CLOSED', disposition: closeComment.trim() });
    setCloseTarget(null);
    setCloseComment('');
  };

  return (
    <SheqShell
      icon={VerifiedIcon}
      title="Quality & NCR"
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog(true)}>New NCR</Button>}
    >
      <Grid container spacing={1.25} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><SheqKpiCard label="Open NCRs" value={open.length} icon={VerifiedIcon} color="primary" /></Grid>
        <Grid item xs={6} md={3}><SheqKpiCard label="Action Required" value={actionRequired} icon={ReportProblemIcon} color={actionRequired ? 'warning' : 'success'} status={actionRequired ? 'warning' : undefined} /></Grid>
        <Grid item xs={6} md={3}><SheqKpiCard label="Overdue" value={overdue} icon={AccessTimeIcon} color={overdue ? 'error' : 'success'} status={overdue ? 'critical' : undefined} /></Grid>
        <Grid item xs={6} md={3}><SheqKpiCard label="Closed" value={rows.filter((x) => x.status === 'CLOSED').length} icon={DoneAllIcon} color="primary" /></Grid>
      </Grid>

      <Card sx={{ ...softCard, mb: 2.5, overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs
          tabs={[{ key: '', label: 'All', count: rows.length }, ...STATUSES.map((x) => ({ key: x, label: pretty(x), count: rows.filter((r) => r.status === x).length }))]}
          value={filter}
          onChange={setFilter}
        />
        {shown.length ? (
          <Box sx={{ overflowX: 'auto' }}><Table size="small">
            <TableHead><TableRow sx={headSx}><TableCell>NCR</TableCell><TableCell>Type</TableCell><TableCell>Severity</TableCell><TableCell>Nonconformity</TableCell><TableCell>Client / Source</TableCell><TableCell>Due</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
            <TableBody>{shown.map((x) => {
              const overdueRow = x.status !== 'CLOSED' && x.dueDate && new Date(x.dueDate) < new Date();
              return (
                <TableRow key={x.id} hover sx={rowSx}>
                  <TableCell><Typography variant="body2" fontWeight={800}>{x.ncrNumber}</Typography><Typography variant="caption" color="text.secondary">{new Date(x.createdAt).toLocaleDateString()}</Typography></TableCell>
                  <TableCell>{pretty(x.type)}</TableCell>
                  <TableCell><Chip size="small" label={pretty(x.severity)} sx={chipSx(sevColor(x.severity))} /></TableCell>
                  <TableCell sx={{ maxWidth: 280 }}><Typography variant="body2">{x.nonconformity}</Typography>{x.estimatedCost != null && <Typography variant="caption" color="text.secondary">Est. cost: {money(x.estimatedCost)}</Typography>}</TableCell>
                  <TableCell>{x.clientName || x.source || '—'}</TableCell>
                  <TableCell><Typography variant="body2" color={overdueRow ? 'error.main' : 'text.primary'} fontWeight={overdueRow ? 800 : 400}>{fmtDate(x.dueDate)}</Typography></TableCell>
                  <TableCell><Chip size="small" label={pretty(x.status)} sx={chipSx(statusColor(x.status))} /></TableCell>
                  <TableCell align="right"><Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                    {(NEXT_STATUS[x.status] || []).map((s) => <Button key={s} size="small" onClick={() => patch(x.id, { status: s })} sx={btnSx}>{pretty(s)}</Button>)}
                    {jobs[x.ncrNumber] ? <WorkshopJobChip job={jobs[x.ncrNumber]} /> : x.status !== 'CLOSED' && <Button size="small" startIcon={<BuildIcon />} onClick={() => setToWorkshop(x)} sx={btnSx}>Send to workshop</Button>}
                    {x.status !== 'CLOSED' && <Button size="small" color="success" startIcon={<TaskAltIcon />} onClick={() => { setCloseTarget(x); setCloseComment(''); }} sx={btnSx}>Close</Button>}
                  </Stack></TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table></Box>
        ) : <EmptyState title="No quality records" subtitle="Nonconformities and customer complaints will appear here." />}
      </Card>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>New quality NCR</DialogTitle>
        <DialogContent dividers><Stack spacing={2}>
          <Grid container spacing={1}>
            <Grid item xs={7}><TextField fullWidth select label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={5}><TextField fullWidth select label="Severity" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{SEV.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          </Grid>
          <TextField multiline minRows={3} label="Nonconformity" placeholder="What went wrong?" value={f.nonconformity} onChange={(e) => setF({ ...f, nonconformity: e.target.value })} />
          <Grid container spacing={1}>
            <Grid item xs={6}><TextField fullWidth label="Client name" value={f.clientName} onChange={(e) => setF({ ...f, clientName: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth label="Source" placeholder="Audit, inspection, complaint…" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Grid>
          </Grid>
          <TextField multiline minRows={2} label="Requirement expected" value={f.requirementExpected} onChange={(e) => setF({ ...f, requirementExpected: e.target.value })} />
          <TextField multiline minRows={2} label="Immediate containment" value={f.immediateContainment} onChange={(e) => setF({ ...f, immediateContainment: e.target.value })} />
          <Grid container spacing={1}>
            <Grid item xs={6}><TextField fullWidth type="number" label="Estimated cost" value={f.estimatedCost} onChange={(e) => setF({ ...f, estimatedCost: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth type="date" InputLabelProps={{ shrink: true }} label="Due date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Grid>
          </Grid>
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setDialog(false)} disabled={saving} sx={btnSx}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={save} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save'}</Button></DialogActions>
      </Dialog>

      {toWorkshop && (
        <SendToWorkshopDialog kind="NCR" recordId={toWorkshop.id} vehicleId={toWorkshop.relatedVehicleId} label={`${toWorkshop.ncrNumber}: ${toWorkshop.nonconformity}`}
          onClose={() => setToWorkshop(null)} onDone={() => { setToWorkshop(null); load(); }} />
      )}

      <SheqFormDialog
        open={!!closeTarget}
        title="Verify & close NCR"
        warning="Confirm the disposition and corrective action are complete. This is recorded as the NCR's disposition."
        onClose={() => { setCloseTarget(null); setCloseComment(''); }}
        onSubmit={verifyClose}
        submitLabel="Close NCR"
        submitColor="success"
        disableSubmit={!closeComment.trim()}
      >
        <TextField multiline minRows={3} label="Disposition / resolution" value={closeComment} onChange={(e) => setCloseComment(e.target.value)} placeholder="How was this nonconformity resolved?" />
      </SheqFormDialog>
    </SheqShell>
  );
}
