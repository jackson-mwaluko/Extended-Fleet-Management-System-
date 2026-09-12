import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import CoachingIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { SearchableDriverSelect } from '../../components/fleet/SearchableDriverSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqStatStrip, SheqDeskTable, SheqFormDialog, sheqChipSx, sheqActionBtnSx, sheqDialogTitleSx } from './_ui.jsx';

const REASONS = ['OVERSPEEDING', 'HARSH_BRAKING', 'NIGHT_DRIVING', 'EXCESSIVE_IDLING', 'NO_GO_ZONE', 'ROAD_PATROL', 'INCIDENT', 'NEAR_MISS', 'REPEATED_VIOLATION', 'OTHER'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const empty = { driverId: '', reason: 'REPEATED_VIOLATION', severity: 'MODERATE', title: '', summary: '', actionPlan: '', dueDate: '', followUpDate: '', managementAction: '' };
const statusChip = (s) => ({ COMPLETED: 'success', ESCALATED: 'error', AWAITING_VERIFICATION: 'warning' }[s] || 'default');
const sevChip = (s) => ({ CRITICAL: 'error', SERIOUS: 'warning' }[s] || 'default');

export default function SheqDriverCoaching() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(empty);
  const [filter, setFilter] = useState('');
  const [formDialog, setFormDialog] = useState(null);
  const [formText, setFormText] = useState('');

  const load = useCallback(() => api.get('/sheq/driver-coaching', { params: filter ? { status: filter } : {} }).then((r) => setRows(r.data.data || [])).catch(() => setRows([])), [filter]);
  useEffect(() => { load(); api.get('/fleet/drivers', { _silent: true }).then((r) => setDrivers(r.data.data || [])).catch(() => setDrivers([])); }, [load]);

  const k = useMemo(() => ({
    open: rows.filter((x) => !['COMPLETED', 'CANCELLED'].includes(x.status)).length,
    overdue: rows.filter((x) => !['COMPLETED', 'CANCELLED'].includes(x.status) && x.dueDate && new Date(x.dueDate) < new Date()).length,
    verification: rows.filter((x) => x.status === 'AWAITING_VERIFICATION').length,
    escalated: rows.filter((x) => x.status === 'ESCALATED').length,
  }), [rows]);

  const save = async () => {
    if (!form.driverId || !form.title.trim()) { toast.error('Driver and title are required'); return; }
    try { await api.post('/sheq/driver-coaching', form, { _silent: true }); toast.success('Coaching assigned'); setDialog(false); setForm(empty); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create coaching'); }
  };

  const patch = async (r, data) => {
    try { await api.patch(`/sheq/driver-coaching/${r.id}`, data, { _silent: true }); toast.success('Updated'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update'); }
  };

  const openForm = (kind, row) => { setFormDialog({ kind, row }); setFormText(''); };
  const submitForm = async () => {
    if (!formDialog || !formText.trim()) return;
    const { kind, row } = formDialog;
    if (kind === 'commitment') await patch(row, { status: 'AWAITING_VERIFICATION', driverCommitment: formText.trim() });
    else if (kind === 'verify') await patch(row, { status: 'COMPLETED', verificationNotes: formText.trim() });
    else if (kind === 'escalate') await patch(row, { status: 'ESCALATED', escalationReason: formText.trim() });
    setFormDialog(null); setFormText('');
  };

  const formMeta = {
    commitment: { title: 'Driver commitment', warning: 'Record what the driver agreed to do.', label: 'Commitment / action agreed', submit: 'Send to verify' },
    verify: { title: 'Verify complete', warning: 'Independent verification required.', label: 'Verification notes', submit: 'Verify', color: 'success' },
    escalate: { title: 'Escalate', warning: 'Escalation is recorded on the coaching file.', label: 'Reason', submit: 'Escalate', color: 'warning' },
  };

  const rowActions = (r) => {
    const btns = [];
    if (r.status === 'ASSIGNED') btns.push(<Button key="ack" size="small" onClick={(e) => { e.stopPropagation(); patch(r, { status: 'ACKNOWLEDGED' }); }} sx={sheqActionBtnSx}>Acknowledge</Button>);
    if (r.status === 'ACKNOWLEDGED') btns.push(<Button key="start" size="small" onClick={(e) => { e.stopPropagation(); patch(r, { status: 'IN_PROGRESS' }); }} sx={sheqActionBtnSx}>Start</Button>);
    if (r.status === 'IN_PROGRESS') btns.push(<Button key="verify" size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); openForm('commitment', r); }} sx={sheqActionBtnSx}>Send to Verify</Button>);
    if (r.status === 'AWAITING_VERIFICATION') btns.push(<Button key="done" size="small" variant="contained" disableElevation onClick={(e) => { e.stopPropagation(); openForm('verify', r); }} sx={sheqActionBtnSx}>Verify</Button>);
    if (!['COMPLETED', 'ESCALATED', 'CANCELLED'].includes(r.status)) {
      btns.push(<Button key="esc" size="small" color="warning" onClick={(e) => { e.stopPropagation(); openForm('escalate', r); }} sx={{ ...sheqActionBtnSx, minWidth: 0, px: 0.75 }}><WarningAmberIcon sx={{ fontSize: 16 }} /></Button>);
    }
    return <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center" sx={{ flexWrap: 'nowrap' }}>{btns}</Stack>;
  };

  const meta = formDialog ? formMeta[formDialog.kind] : null;

  return (
    <SheqShell icon={CoachingIcon} title="Driver Safety Coaching" action={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)}>Assign</Button>}>
      <SheqStatStrip
        items={[
          { label: 'Open', value: k.open, icon: CoachingIcon, color: 'primary' },
          { label: 'Overdue', value: k.overdue, icon: WarningAmberIcon, color: k.overdue ? 'error' : 'success', status: k.overdue ? 'warning' : undefined },
          { label: 'Awaiting verify', value: k.verification, icon: VerifiedIcon, color: 'warning', status: k.verification ? 'warning' : undefined },
          { label: 'Escalated', value: k.escalated, icon: WarningAmberIcon, color: 'error', status: k.escalated ? 'critical' : undefined },
        ]}
      />

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <Stack direction="row" justifyContent="flex-end" alignItems="center" sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <TextField size="small" select label="Status" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ minWidth: 180, '& .MuiOutlinedInput-root': { borderRadius: 1 } }}>
            <MenuItem value="">All</MenuItem>
            {['ASSIGNED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'COMPLETED', 'ESCALATED'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}
          </TextField>
        </Stack>
        {!rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No coaching records" subtitle="" /></Box>
        ) : (
          <SheqDeskTable
            headers={['Coaching', 'Driver / Truck', 'Reason', 'Due', 'Status', 'Actions']}
            columnWidths={['22%', '18%', '16%', '10%', '16%', '18%']}
            rows={rows}
            maxHeight={560}
            renderRow={(r) => [
              <Box key="coaching" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.coachingNumber}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2 }}>{r.title}</Typography>
              </Box>,
              <Box key="driver" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.driver?.name || '—'}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2 }}>{r.vehicle?.registrationNumber || '—'}</Typography>
              </Box>,
              <Chip key="reason" size="small" label={pretty(r.reason)} sx={sheqChipSx(sevChip(r.severity))} />,
              <Typography key="due" variant="body2" fontWeight={700} sx={{ fontSize: 12.5, whiteSpace: 'nowrap' }} color={r.dueDate && new Date(r.dueDate) < new Date() && !['COMPLETED', 'CANCELLED'].includes(r.status) ? 'error.main' : 'text.secondary'}>{r.dueDate ? new Date(r.dueDate).toLocaleDateString() : '—'}</Typography>,
              <Chip key="status" size="small" label={pretty(r.status)} sx={sheqChipSx(statusChip(r.status))} />,
              rowActions(r),
            ]}
          />
        )}
      </Card>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Assign Coaching</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12} md={6}>
              <SearchableDriverSelect
                drivers={drivers}
                value={form.driverId}
                onChange={(driverId) => setForm({ ...form, driverId })}
                label="Driver"
                placeholder="Type driver name…"
                helperText="Search by name or truck number"
              />
            </Grid>
            <Grid item xs={6} md={3}><TextField fullWidth select size="small" label="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>{REASONS.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6} md={3}><TextField fullWidth select size="small" label="Severity" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{SEV.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Summary" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Action plan" value={form.actionPlan} onChange={(e) => setForm({ ...form, actionPlan: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Due" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Follow-up" value={form.followUpDate} onChange={(e) => setForm({ ...form, followUpDate: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(false)}>Cancel</Button><Button variant="contained" disableElevation onClick={save}>Assign</Button></DialogActions>
      </Dialog>

      <SheqFormDialog open={!!formDialog} title={meta?.title || ''} warning={meta?.warning} warningSeverity={formDialog?.kind === 'escalate' ? 'warning' : 'info'} onClose={() => { setFormDialog(null); setFormText(''); }} onSubmit={submitForm} submitLabel={meta?.submit || 'Save'} submitColor={meta?.color || 'primary'} disableSubmit={!formText.trim()}>
        <TextField multiline minRows={3} label={meta?.label || 'Notes'} value={formText} onChange={(e) => setFormText(e.target.value)} />
      </SheqFormDialog>
    </SheqShell>
  );
}
