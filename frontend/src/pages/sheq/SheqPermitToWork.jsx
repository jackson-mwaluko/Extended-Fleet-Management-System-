import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import ApprovalIcon from '@mui/icons-material/ApprovalOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import PauseCircleIcon from '@mui/icons-material/PauseCircleOutline';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqMiniCard, SheqDeskTable, SheqFormDialog, sheqChipSx, sheqActionBtnSx, sheqDialogTitleSx } from './_ui.jsx';

const TYPES = ['HOT_WORK', 'CONFINED_SPACE', 'WORK_AT_HEIGHT', 'ELECTRICAL', 'EXCAVATION', 'LIFTING', 'LINE_BREAKING', 'GENERAL'];
const STATUS_COLOR = { ACTIVE: 'success', APPROVED: 'info', SHEQ_REVIEW: 'warning', REQUESTED: 'warning', SUSPENDED: 'warning', EXPIRED: 'error', REJECTED: 'error', CLOSED: 'default', CANCELLED: 'default' };
const empty = { type: 'GENERAL', title: '', jobDescription: '', location: '', validFrom: '', validTo: '', isolationRequired: false, isolationDetails: '', gasTestRequired: false, gasTestResult: '', ppeRequirements: '', specialPrecautions: '', emergencyArrangements: '' };

export default function SheqPermitToWork() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [signTarget, setSignTarget] = useState(null);
  const [signComment, setSignComment] = useState('');
  const [closeTarget, setCloseTarget] = useState(null);
  const [handback, setHandback] = useState('');

  const load = useCallback(() => api.get('/sheq/permits', { params: filter ? { status: filter } : {} }).then((r) => setRows(r.data.data || [])).catch(() => setRows([])), [filter]);
  useEffect(() => { load(); }, [load]);

  const k = useMemo(() => ({
    active: rows.filter((x) => x.status === 'ACTIVE').length,
    review: rows.filter((x) => ['REQUESTED', 'SHEQ_REVIEW'].includes(x.status)).length,
    expiring: rows.filter((x) => x.validTo && new Date(x.validTo) >= new Date() && new Date(x.validTo) <= new Date(Date.now() + 7 * 864e5) && !['CLOSED', 'CANCELLED', 'REJECTED'].includes(x.status)).length,
    closed: rows.filter((x) => x.status === 'CLOSED').length,
  }), [rows]);

  const save = async () => {
    if (!form.title.trim() || !form.jobDescription.trim()) { toast.error('Title and job description are required'); return; }
    setBusy(true);
    try {
      await api.post('/sheq/permits', { ...form, ppeRequirements: form.ppeRequirements.split(',').map((x) => x.trim()).filter(Boolean) }, { _silent: true });
      toast.success('Permit created'); setDialog(false); setForm(empty); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create permit'); }
    finally { setBusy(false); }
  };

  const transition = async (row, status, extra = {}) => {
    try { await api.patch(`/sheq/permits/${row.id}/transition`, { status, ...extra }, { _silent: true }); toast.success(`Permit moved to ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update permit'); }
  };

  const submitSign = async () => {
    if (!signTarget) return;
    try {
      await api.post(`/sheq/permits/${signTarget.row.id}/signoffs`, { type: signTarget.type, decision: 'APPROVED', comment: signComment.trim() || null }, { _silent: true });
      toast.success(`${pretty(signTarget.type)} sign-off recorded`);
      setSignTarget(null); setSignComment(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not sign permit'); }
  };

  const submitClose = async () => {
    if (!closeTarget || !handback.trim()) return;
    await transition(closeTarget, 'CLOSED', { handbackCondition: handback.trim() });
    setCloseTarget(null); setHandback('');
  };

  const buttons = (r) => {
    const signed = new Set((r.signoffs || []).filter((x) => x.decision === 'APPROVED').map((x) => x.type));
    const btn = (label, onClick, opts = {}) => (
      <Button key={label} size="small" variant={opts.contained ? 'contained' : opts.outlined ? 'outlined' : 'text'} color={opts.color || 'primary'} disableElevation={opts.contained} onClick={onClick} sx={sheqActionBtnSx}>{label}</Button>
    );
    return (
      <Stack direction="row" spacing={0.35} flexWrap="nowrap" justifyContent="flex-end" alignItems="center" sx={{ overflow: 'hidden' }}>
        {r.status === 'DRAFT' && btn('Submit', () => transition(r, 'REQUESTED'), { outlined: true })}
        {r.status === 'REQUESTED' && btn('Review', () => transition(r, 'SHEQ_REVIEW'), { outlined: true })}
        {['REQUESTED', 'SHEQ_REVIEW'].includes(r.status) && !signed.has('AREA_OWNER') && btn('Area', () => { setSignTarget({ row: r, type: 'AREA_OWNER' }); setSignComment(''); }, { outlined: true })}
        {['REQUESTED', 'SHEQ_REVIEW'].includes(r.status) && !signed.has('SHEQ') && btn('SHEQ', () => { setSignTarget({ row: r, type: 'SHEQ' }); setSignComment(''); }, { outlined: true })}
        {r.status === 'SHEQ_REVIEW' && signed.has('AREA_OWNER') && signed.has('SHEQ') && btn('Approve', () => transition(r, 'APPROVED'), { contained: true })}
        {r.status === 'APPROVED' && !signed.has('ISSUER') && btn('Issuer', () => { setSignTarget({ row: r, type: 'ISSUER' }); setSignComment(''); }, { outlined: true })}
        {r.status === 'APPROVED' && !signed.has('RECEIVER') && btn('Receiver', () => { setSignTarget({ row: r, type: 'RECEIVER' }); setSignComment(''); }, { outlined: true })}
        {r.status === 'APPROVED' && r.gasTestRequired && !signed.has('GAS_TEST') && btn('Gas', () => { setSignTarget({ row: r, type: 'GAS_TEST' }); setSignComment(''); }, { outlined: true, color: 'warning' })}
        {r.status === 'APPROVED' && signed.has('ISSUER') && signed.has('RECEIVER') && (!r.gasTestRequired || signed.has('GAS_TEST')) && btn('Activate', () => transition(r, 'ACTIVE'), { contained: true, color: 'success' })}
        {r.status === 'ACTIVE' && btn('Suspend', () => transition(r, 'SUSPENDED'), { outlined: true, color: 'warning' })}
        {r.status === 'SUSPENDED' && btn('Resume', () => transition(r, 'ACTIVE'), { outlined: true, color: 'success' })}
        {['ACTIVE', 'SUSPENDED', 'EXPIRED'].includes(r.status) && btn('Close', () => { setCloseTarget(r); setHandback(''); }, { contained: true })}
      </Stack>
    );
  };

  return (
    <SheqShell icon={AssignmentIcon} title="Permit to Work" action={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)}>New Permit</Button>}>
      <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><SheqMiniCard label="Active" value={k.active} icon={PlayArrowIcon} color="success" /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Awaiting Review" value={k.review} icon={ApprovalIcon} color={k.review ? 'warning' : 'primary'} alert={!!k.review} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Expiring ≤7d" value={k.expiring} icon={AccessTimeIcon} color={k.expiring ? 'warning' : 'primary'} alert={!!k.expiring} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Closed" value={k.closed} icon={TaskAltIcon} color="primary" /></Grid>
      </Grid>
      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <Stack direction="row" justifyContent="flex-end" sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <TextField select size="small" label="Status" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ minWidth: 180, '& .MuiOutlinedInput-root': { borderRadius: 1 } }}>
            <MenuItem value="">All</MenuItem>
            {['DRAFT', 'REQUESTED', 'SHEQ_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'REJECTED', 'CLOSED'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}
          </TextField>
        </Stack>
        {!rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No permits" subtitle="" /></Box>
        ) : (
          <SheqDeskTable
            headers={['Permit', 'Work', 'Validity', 'Status', 'Controls', 'Workflow']}
            columnWidths={['11%', '20%', '14%', '10%', '10%', '35%']}
            rows={rows}
            maxHeight={560}
            renderRow={(r) => [
              <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={800} noWrap sx={{ fontSize: 13 }}>{r.permitNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{pretty(r.type)}</Typography></Box>,
              <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={700} noWrap sx={{ fontSize: 13 }}>{r.title}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{r.location || '—'}</Typography></Box>,
              <Typography variant="caption" color="text.secondary" display="block">{r.validFrom ? new Date(r.validFrom).toLocaleDateString() : '—'} – {r.validTo ? new Date(r.validTo).toLocaleDateString() : '—'}</Typography>,
              <Chip size="small" label={pretty(r.status)} sx={sheqChipSx(STATUS_COLOR[r.status] || 'default')} />,
              <Stack direction="row" spacing={0.35} flexWrap="wrap" useFlexGap>{r.isolationRequired && <Chip size="small" label="LOTO" sx={sheqChipSx('default')} />}{r.gasTestRequired && <Chip size="small" label="Gas" sx={sheqChipSx('warning')} />}</Stack>,
              buttons(r),
            ]}
          />
        )}
      </Card>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="md"><DialogTitle>New Permit to Work</DialogTitle><DialogContent dividers><Grid container spacing={2}><Grid item xs={12} sm={4}><TextField fullWidth select label="Permit type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid><Grid item xs={12} sm={8}><TextField fullWidth label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Grid><Grid item xs={12}><TextField fullWidth multiline minRows={3} label="Job description" value={form.jobDescription} onChange={(e) => setForm({ ...form, jobDescription: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth type="datetime-local" InputLabelProps={{ shrink: true }} label="Valid from" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth type="datetime-local" InputLabelProps={{ shrink: true }} label="Valid to" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></Grid><Grid item xs={12} sm={6}><FormControlLabel control={<Switch checked={form.isolationRequired} onChange={(e) => setForm({ ...form, isolationRequired: e.target.checked })} />} label="Isolation / LOTO required" /></Grid><Grid item xs={12} sm={6}><FormControlLabel control={<Switch checked={form.gasTestRequired} onChange={(e) => setForm({ ...form, gasTestRequired: e.target.checked })} />} label="Gas test required" /></Grid>{form.isolationRequired && <Grid item xs={12}><TextField fullWidth label="Isolation details" value={form.isolationDetails} onChange={(e) => setForm({ ...form, isolationDetails: e.target.value })} /></Grid>}<Grid item xs={12}><TextField fullWidth label="Required PPE (comma-separated)" value={form.ppeRequirements} onChange={(e) => setForm({ ...form, ppeRequirements: e.target.value })} /></Grid><Grid item xs={12} md={6}><TextField fullWidth multiline minRows={2} label="Special precautions" value={form.specialPrecautions} onChange={(e) => setForm({ ...form, specialPrecautions: e.target.value })} /></Grid><Grid item xs={12} md={6}><TextField fullWidth multiline minRows={2} label="Emergency arrangements" value={form.emergencyArrangements} onChange={(e) => setForm({ ...form, emergencyArrangements: e.target.value })} /></Grid></Grid></DialogContent><DialogActions><Button onClick={() => setDialog(false)}>Cancel</Button><Button disabled={busy} variant="contained" onClick={save}>{busy ? 'Saving…' : 'Create Permit'}</Button></DialogActions></Dialog>

      <SheqFormDialog
        open={!!signTarget}
        title={`${pretty(signTarget?.type || '')} sign-off`}
        warning="Your sign-off is recorded on the permit audit trail."
        onClose={() => { setSignTarget(null); setSignComment(''); }}
        onSubmit={submitSign}
        submitLabel="Sign off"
        disableSubmit={false}
      >
        <TextField multiline minRows={3} label="Comment (optional)" value={signComment} onChange={(e) => setSignComment(e.target.value)} placeholder="Add any conditions or notes…" />
      </SheqFormDialog>

      <SheqFormDialog
        open={!!closeTarget}
        title="Close permit"
        warning="Document site handback and condition before closing. Required for audit."
        onClose={() => { setCloseTarget(null); setHandback(''); }}
        onSubmit={submitClose}
        submitLabel="Close permit"
        submitColor="success"
        disableSubmit={!handback.trim()}
      >
        <TextField multiline minRows={4} label="Handback / site condition" value={handback} onChange={(e) => setHandback(e.target.value)} placeholder="Describe the site condition and any remaining hazards…" />
      </SheqFormDialog>
    </SheqShell>
  );
}
