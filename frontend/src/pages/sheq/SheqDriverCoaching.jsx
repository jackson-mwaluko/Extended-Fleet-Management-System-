import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, DialogContent, Grid, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/AddRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import RecordVoiceOverRoundedIcon from '@mui/icons-material/RecordVoiceOverRounded';
import AlarmRoundedIcon from '@mui/icons-material/AlarmRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api } from '../../api/client.js';
import { SearchableDriverSelect } from '../../components/fleet/SearchableDriverSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell, SheqFormDialog, sheqDialogTitleSx } from './_ui.jsx';
import { EmptyQueue, Kpi, LeadPicture, Pill, PillTabs, RecordCard, SEV_COLOR, ago, pillBtnSx } from './sheqDeck.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';

const REASONS = ['OVERSPEEDING', 'HARSH_BRAKING', 'NIGHT_DRIVING', 'EXCESSIVE_IDLING', 'NO_GO_ZONE', 'ROAD_PATROL', 'INCIDENT', 'NEAR_MISS', 'REPEATED_VIOLATION', 'OTHER'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const STATUSES = ['ASSIGNED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'COMPLETED', 'ESCALATED'];
const DONE = ['COMPLETED', 'CANCELLED'];
const STATUS_TONE = { ASSIGNED: 'warning', ACKNOWLEDGED: 'info', IN_PROGRESS: 'info', AWAITING_VERIFICATION: 'secondary', COMPLETED: 'success', ESCALATED: 'error' };
const empty = { driverId: '', reason: 'REPEATED_VIOLATION', severity: 'MODERATE', title: '', summary: '', actionPlan: '', dueDate: '', followUpDate: '', managementAction: '' };

export default function SheqDriverCoaching() {
  const d = useDeck();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(empty);
  const [filter, setFilter] = useState('');
  const [view, setView] = useState('');
  const [search, setSearch] = useState('');
  const [formDialog, setFormDialog] = useState(null);
  const [formText, setFormText] = useState('');

  // Load everything once and filter here, so the tile counts never change with the filter.
  const load = useCallback(() => api.get('/sheq/driver-coaching').then((r) => setRows(r.data.data || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); api.get('/fleet/drivers', { params: { includeFormer: 1 }, _silent: true }).then((r) => setDrivers(r.data.data || [])).catch(() => setDrivers([])); }, [load]);

  const isOverdue = (x) => !DONE.includes(x.status) && x.dueDate && new Date(x.dueDate) < new Date();
  const k = useMemo(() => ({
    open: rows.filter((x) => !DONE.includes(x.status)).length,
    overdue: rows.filter(isOverdue).length,
    verification: rows.filter((x) => x.status === 'AWAITING_VERIFICATION').length,
    escalated: rows.filter((x) => x.status === 'ESCALATED').length,
  }), [rows]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((x) => (!filter || x.status === filter)
      && (view !== 'open' || !DONE.includes(x.status))
      && (view !== 'overdue' || isOverdue(x))
      && (!q || [x.coachingNumber, x.title, x.summary, x.reason, x.driver?.name, x.vehicle?.registrationNumber].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [rows, filter, view, search]);
  const filtered = Boolean(filter || view || search.trim());
  const pickView = (v) => { setFilter(''); setView((x) => (x === v ? '' : v)); };
  const pickStatus = (s) => { setView(''); setFilter((x) => (x === s ? '' : s)); };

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
  const meta = formDialog ? formMeta[formDialog.kind] : null;

  const actions = (r) => {
    const next = {
      ASSIGNED: <Button key="ack" size="small" variant="contained" disableElevation onClick={() => patch(r, { status: 'ACKNOWLEDGED' })} sx={pillBtnSx}>Acknowledge</Button>,
      ACKNOWLEDGED: <Button key="start" size="small" variant="contained" disableElevation onClick={() => patch(r, { status: 'IN_PROGRESS' })} sx={pillBtnSx}>Start coaching</Button>,
      IN_PROGRESS: <Button key="commit" size="small" variant="contained" disableElevation onClick={() => openForm('commitment', r)} sx={pillBtnSx}>Send to verify</Button>,
      AWAITING_VERIFICATION: <Button key="verify" size="small" variant="contained" color="success" disableElevation startIcon={<VerifiedRoundedIcon />} onClick={() => openForm('verify', r)} sx={pillBtnSx}>Verify</Button>,
    }[r.status];
    const canEscalate = !['COMPLETED', 'ESCALATED', 'CANCELLED'].includes(r.status);
    if (!next && !canEscalate) return null;
    return (
      <>
        {next}
        {canEscalate && <Button size="small" variant="outlined" color="warning" startIcon={<WarningAmberRoundedIcon />} onClick={() => openForm('escalate', r)} sx={pillBtnSx}>Escalate</Button>}
      </>
    );
  };

  return (
    <SheqShell
      title="Driver Safety Coaching"
      icon={RecordVoiceOverRoundedIcon}
      subtitle={rows.length
        ? `${k.open} open · ${k.overdue} overdue · ${k.verification} waiting for verification · ${k.escalated} escalated`
        : 'Coach drivers after violations, patrol findings or incidents, then verify the change.'}
      status={<StatusPill label={k.overdue ? `${k.overdue} overdue` : 'On track'} tone={k.overdue ? 'error' : 'success'} pulse={!!k.overdue} />}
      action={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ ...pillBtnSx, px: 2, height: 38, fontWeight: 800 }}>Assign coaching</Button>}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={RecordVoiceOverRoundedIcon} tone="info" label="Open coaching" value={k.open} hint="Not completed yet" selected={view === 'open'} onClick={() => pickView('open')} />
        <Kpi delay={45} icon={AlarmRoundedIcon} tone={k.overdue ? 'error' : 'success'} label="Overdue" value={k.overdue} hint="Past the due date" selected={view === 'overdue'} onClick={() => pickView('overdue')} />
        <Kpi delay={90} icon={VerifiedRoundedIcon} tone={k.verification ? 'warning' : 'success'} label="Waiting for verification" value={k.verification} hint="Driver committed · check it" selected={filter === 'AWAITING_VERIFICATION'} onClick={() => pickStatus('AWAITING_VERIFICATION')} />
        <Kpi delay={135} icon={WarningAmberRoundedIcon} tone={k.escalated ? 'error' : 'success'} label="Escalated" value={k.escalated} hint="Handed to management" selected={filter === 'ESCALATED'} onClick={() => pickStatus('ESCALATED')} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={filter} onChange={(v) => { setView(''); setFilter(v); }}
            tabs={[{ key: '', label: 'All', count: rows.length }, ...STATUSES.map((s) => ({ key: s, label: pretty(s), count: rows.filter((r) => r.status === s).length, hot: s === 'ESCALATED' }))]} />
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search driver, truck, title…"
            inputProps={{ 'aria-label': 'Search coaching' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: '12px' } }} />
        </Stack>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {shown.length ? shown.map((r, i) => {
            const late = isOverdue(r);
            return (
              <RecordCard
                key={r.id}
                index={i}
                accent={r.status === 'ESCALATED' || late ? d.tone('error') : SEV_COLOR[r.severity]}
                dim={DONE.includes(r.status)}
                lead={<LeadPicture src={DRIVER_AVATAR} ring={r.status === 'ESCALATED' || late ? d.tone('error') : SEV_COLOR[r.severity]} />}
                meta={(
                  <>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{r.coachingNumber}</Typography>
                    <Pill color={SEV_COLOR[r.severity] || d.navy}>{pretty(r.reason)}</Pill>
                    <Pill color={d.tone(STATUS_TONE[r.status] || 'info')}>{pretty(r.status)}</Pill>
                    <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {ago(r.createdAt)}</Typography>
                  </>
                )}
                title={r.title}
                body={r.summary}
                pills={(
                  <>
                    <Pill color={d.navy} icon={PersonRoundedIcon}>{r.driver?.name || 'Driver'}</Pill>
                    {r.vehicle?.registrationNumber && <Pill color={d.tone('secondary')} icon={LocalShippingRoundedIcon}>{r.vehicle.registrationNumber}</Pill>}
                    {r.dueDate && <Pill color={late ? d.tone('error') : d.t.palette.text.secondary} icon={EventRoundedIcon}>{late ? 'Overdue · ' : 'Due '}{new Date(r.dueDate).toLocaleDateString()}</Pill>}
                  </>
                )}
                actions={actions(r)}
              />
            );
          }) : (
            <EmptyQueue icon={filtered ? SearchRoundedIcon : RecordVoiceOverRoundedIcon}
              title={filtered ? 'No coaching matches' : 'No coaching records yet'}
              text={filtered ? 'Try another filter or search.' : 'Assign coaching when a driver needs to change how they drive.'} />
          )}
        </Stack>
      </Glass>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Assign coaching</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12} md={6}>
              <SearchableDriverSelect drivers={drivers} value={form.driverId} onChange={(driverId) => setForm({ ...form, driverId })}
                label="Driver" placeholder="Type driver name…" helperText="Search by name or truck number" />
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
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setDialog(false)} sx={pillBtnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} sx={{ ...pillBtnSx, px: 2.25 }}>Assign</Button>
        </DialogActions>
      </Dialog>

      <SheqFormDialog open={!!formDialog} title={meta?.title || ''} warning={meta?.warning} warningSeverity={formDialog?.kind === 'escalate' ? 'warning' : 'info'}
        onClose={() => { setFormDialog(null); setFormText(''); }} onSubmit={submitForm} submitLabel={meta?.submit || 'Save'} submitColor={meta?.color || 'primary'} disableSubmit={!formText.trim()}>
        <TextField multiline minRows={3} label={meta?.label || 'Notes'} value={formText} onChange={(e) => setFormText(e.target.value)} />
      </SheqFormDialog>
    </SheqShell>
  );
}
