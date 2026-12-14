import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, Chip, DialogContent, Divider, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqMiniCard, SheqQueueTabs, SheqDeskTable, SheqFormDialog, sheqChipSx, sheqActionBtnSx, sheqDialogTitleSx } from './_ui.jsx';

const MTYPES = ['MONTHLY_SHEQ', 'SAFETY_COMMITTEE', 'MANAGEMENT_REVIEW', 'DRIVER_SAFETY', 'WORKSHOP_SAFETY', 'INCIDENT_REVIEW', 'EMERGENCY_REVIEW', 'OTHER'];
const RISK = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const RATINGS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'CRITICAL'];
const mEmpty = { type: 'MONTHLY_SHEQ', title: '', location: '', scheduledFor: '', agenda: '', nextMeetingAt: '', actionDescription: '', actionDueDate: '' };
const cEmpty = { name: '', registrationNo: '', contactPerson: '', phone: '', email: '', scopeOfWork: '', riskLevel: 'MEDIUM', status: 'PENDING_REVIEW', sheqScore: '', approvedTo: '', insuranceExpiry: '', workersCompExpiry: '', licenceExpiry: '' };
const dEmpty = { drillType: 'FIRE', location: '', scheduledFor: '', conductedAt: '', attendeeCount: '', findings: '' };

const meetingStatusChip = (s) => ({ COMPLETED: 'success', IN_PROGRESS: 'info' }[s] || 'default');
const actionStatusChip = (s) => ({ OVERDUE: 'error', VERIFIED: 'success', COMPLETED: 'info' }[s] || 'default');
const contractorStatusChip = (s) => ({ APPROVED: 'success', SUSPENDED: 'error', REJECTED: 'error', EXPIRED: 'error' }[s] || 'warning');
const riskChip = (s) => (['HIGH', 'CRITICAL'].includes(s) ? 'error' : s === 'MEDIUM' ? 'warning' : 'success');
const drillRatingChip = (s) => (['POOR', 'CRITICAL'].includes(s) ? 'error' : s === 'FAIR' ? 'warning' : 'success');

function MeetingActionsCell({ actions, onComplete, onVerify }) {
  if (!actions?.length) {
    return <Typography variant="body2" color="text.disabled" sx={{ fontSize: 12 }}>—</Typography>;
  }

  return (
    <Stack spacing={0.75}>
      {actions.map((a) => (
        <Box
          key={a.id}
          sx={{
            p: 0.85,
            borderRadius: 1,
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: (t) => alpha(t.palette.background.paper, 0.85),
          }}
        >
          <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
            <Chip size="small" label={a.actionNumber} sx={{ ...sheqChipSx('default'), height: 22, fontSize: 11 }} />
            <Chip size="small" label={pretty(a.status)} sx={{ ...sheqChipSx(actionStatusChip(a.status)), height: 22, fontSize: 11 }} />
            {['OPEN', 'IN_PROGRESS', 'OVERDUE'].includes(a.status) && (
              <Button size="small" variant="outlined" onClick={() => onComplete(a)} sx={{ ...sheqActionBtnSx, minHeight: 24, fontSize: 11 }}>Done</Button>
            )}
            {a.status === 'COMPLETED' && (
              <Button size="small" variant="contained" disableElevation color="success" onClick={() => onVerify(a)} sx={{ ...sheqActionBtnSx, minHeight: 24, fontSize: 11 }}>Verify</Button>
            )}
          </Stack>
          <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.5, color: 'text.primary', wordBreak: 'break-word' }}>
            {a.description}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}

function meetingCell(m) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.35 }}>{m.meetingNumber}</Typography>
      <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, mt: 0.25, color: 'text.primary', wordBreak: 'break-word' }}>{m.title}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5, lineHeight: 1.4, display: 'block', mt: 0.35, wordBreak: 'break-word' }}>
        {pretty(m.type)} · {m.location || '—'}
      </Typography>
    </Box>
  );
}

export default function SheqGovernance() {
  const { toast } = useToast();
  const [tab, setTab] = useState('meetings');
  const [meetings, setMeetings] = useState([]);
  const [contractors, setContractors] = useState([]);
  const [drills, setDrills] = useState([]);
  const [summary, setSummary] = useState({});
  const [dialog, setDialog] = useState('');
  const [meeting, setMeeting] = useState(mEmpty);
  const [contractor, setContractor] = useState(cEmpty);
  const [evalForm, setEvalForm] = useState(null);
  const [followUpTarget, setFollowUpTarget] = useState(null);
  const [followUpForm, setFollowUpForm] = useState({ description: '', responsibleUserId: '', dueDate: '' });
  const [minutesTarget, setMinutesTarget] = useState(null);
  const [minutesText, setMinutesText] = useState('');
  const [actionComplete, setActionComplete] = useState(null);
  const [actionComment, setActionComment] = useState('');
  const [suspendTarget, setSuspendTarget] = useState(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [docTarget, setDocTarget] = useState(null);
  const [docForm, setDocForm] = useState({ documentType: '', expiryDate: '' });
  const [drillForm, setDrillForm] = useState(dEmpty);

  const load = useCallback(() => Promise.all([
    api.get('/sheq/governance/meetings').then((r) => setMeetings(r.data.data || [])).catch(() => setMeetings([])),
    api.get('/sheq/contractors').then((r) => setContractors(r.data.data || [])).catch(() => setContractors([])),
    api.get('/sheq/drill-evaluations').then((r) => setDrills(r.data.data || [])).catch(() => setDrills([])),
    api.get('/sheq/control-summary').then((r) => setSummary(r.data.data || {})).catch(() => setSummary({})),
  ]), []);
  useEffect(() => { load(); }, [load]);

  const overdueActions = useMemo(() => meetings.flatMap((m) => m.actions || []).filter((a) => ['OPEN', 'IN_PROGRESS', 'OVERDUE'].includes(a.status) && a.dueDate && new Date(a.dueDate) < new Date()).length, [meetings]);
  const meetingActionsOverdue = summary.meetingActionsOverdue ?? overdueActions;

  const tabs = [
    { key: 'meetings', label: 'Safety Meetings', count: meetings.length },
    { key: 'contractors', label: 'Contractor SHEQ', count: contractors.length },
    { key: 'drills', label: 'Drill Effectiveness', count: drills.length },
  ];

  const tabAction = tab === 'meetings' ? (
    <Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={() => setDialog('meeting')}>New Meeting</Button>
  ) : tab === 'contractors' ? (
    <Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={() => setDialog('contractor')}>Add Contractor</Button>
  ) : tab === 'drills' ? (
    <Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={() => { setDrillForm(dEmpty); setDialog('new-drill'); }}>Schedule Drill</Button>
  ) : null;

  const saveMeeting = async () => {
    if (!meeting.title.trim()) { toast.error('Meeting title is required'); return; }
    try { await api.post('/sheq/governance/meetings', { ...meeting, actions: meeting.actionDescription.trim() ? [{ description: meeting.actionDescription, dueDate: meeting.actionDueDate || null }] : [] }, { _silent: true }); toast.success('SHEQ meeting scheduled'); setDialog(''); setMeeting(mEmpty); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create meeting'); }
  };
  const completeMeeting = async () => {
    if (!minutesTarget || !minutesText.trim()) return;
    try { await api.post(`/sheq/governance/meetings/${minutesTarget.id}/complete`, { minutes: minutesText.trim() }, { _silent: true }); toast.success('Meeting completed'); setMinutesTarget(null); setMinutesText(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not complete meeting'); }
  };
  const actionUpdate = async (a, status) => {
    if (status === 'COMPLETED') { setActionComplete(a); setActionComment(''); return; }
    try { await api.patch(`/sheq/governance/actions/${a.id}`, { status }, { _silent: true }); toast.success('Meeting action updated'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update action'); }
  };
  const submitActionComplete = async () => {
    if (!actionComplete || !actionComment.trim()) return;
    try { await api.patch(`/sheq/governance/actions/${actionComplete.id}`, { status: 'COMPLETED', completionComment: actionComment.trim() }, { _silent: true }); toast.success('Meeting action updated'); setActionComplete(null); setActionComment(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update action'); }
  };
  const saveContractor = async () => {
    if (!contractor.name.trim()) { toast.error('Contractor name is required'); return; }
    try { await api.post('/sheq/contractors', { ...contractor, sheqScore: contractor.sheqScore === '' ? null : Number(contractor.sheqScore) }, { _silent: true }); toast.success('Contractor added'); setDialog(''); setContractor(cEmpty); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create contractor'); }
  };
  const saveDrill = async () => {
    if (!drillForm.drillType || (!drillForm.scheduledFor && !drillForm.conductedAt)) { toast.error('Choose a drill type and schedule or conducted date'); return; }
    try {
      await api.post('/sheq/drills', { ...drillForm, attendeeCount: drillForm.attendeeCount === '' ? null : Number(drillForm.attendeeCount) }, { _silent: true });
      toast.success('Emergency drill added'); setDialog(''); setDrillForm(dEmpty); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add drill'); }
  };
  const contractorStatus = async (c, status) => {
    if (status === 'SUSPENDED') { setSuspendTarget(c); setSuspendReason(''); return; }
    try { await api.patch(`/sheq/contractors/${c.id}`, { status }, { _silent: true }); toast.success(`Contractor ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update contractor'); }
  };
  const submitSuspend = async () => {
    if (!suspendTarget || !suspendReason.trim()) return;
    try { await api.patch(`/sheq/contractors/${suspendTarget.id}`, { status: 'SUSPENDED', suspendedReason: suspendReason.trim() }, { _silent: true }); toast.success('Contractor suspended'); setSuspendTarget(null); setSuspendReason(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update contractor'); }
  };
  const addDoc = (c) => { setDocTarget(c); setDocForm({ documentType: '', expiryDate: '' }); };
  const submitDoc = async () => {
    if (!docTarget || !docForm.documentType.trim()) return;
    try { await api.post(`/sheq/contractors/${docTarget.id}/documents`, { documentType: docForm.documentType.trim(), expiryDate: docForm.expiryDate || null, status: 'VERIFIED' }, { _silent: true }); toast.success('Contractor document added'); setDocTarget(null); setDocForm({ documentType: '', expiryDate: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not add document'); }
  };
  const openEval = (d) => {
    const e = d.evaluation || {};
    setEvalForm({ id: d.id, scenario: e.scenario || pretty(d.drillType), objective: e.objective || '', headcountExpected: e.headcountExpected ?? '', headcountActual: e.headcountActual ?? d.attendeeCount ?? '', responseMinutes: e.responseMinutes ?? '', equipmentWorked: e.equipmentWorked ?? true, communicationEffective: e.communicationEffective ?? true, rating: e.rating || 'GOOD', strengths: e.strengths || '', gaps: e.gaps || d.findings || '', lessonsLearned: e.lessonsLearned || '', followUpRequired: e.followUpRequired ?? false });
    setDialog('drill');
  };
  const saveEval = async () => {
    try { await api.post(`/sheq/drill-evaluations/${evalForm.id}`, evalForm, { _silent: true }); toast.success('Drill evaluation saved'); setDialog(''); setEvalForm(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not evaluate drill'); }
  };
  const approveEval = async (d) => {
    if (!d.evaluation) return;
    try { await api.post(`/sheq/drill-evaluations/${d.evaluation.id}/approve`, {}, { _silent: true }); toast.success('Drill evaluation approved'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not approve evaluation'); }
  };
  const createDrillAction = async (d) => {
    const dueDate = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
    setFollowUpTarget(d);
    setFollowUpForm({ description: d.evaluation.gaps || d.evaluation.lessonsLearned || '', responsibleUserId: '', dueDate });
  };
  const submitDrillAction = async () => {
    if (!followUpTarget || !followUpForm.description.trim()) return;
    try {
      await api.post(`/sheq/drill-evaluations/${followUpTarget.evaluation.id}/follow-up-action`, { ...followUpForm, responsibleUserId: followUpForm.responsibleUserId || undefined }, { _silent: true });
      toast.success('Drill follow-up action created'); setFollowUpTarget(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create drill follow-up action'); }
  };

  const meetingWorkflow = (m) => (
    <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="nowrap">
      {m.status === 'PLANNED' && (
        <Button size="small" variant="outlined" onClick={() => { setMinutesTarget(m); setMinutesText(''); }} sx={sheqActionBtnSx}>Minutes</Button>
      )}
    </Stack>
  );

  const contractorActions = (c) => (
    <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="nowrap">
      <Button size="small" variant="outlined" onClick={() => addDoc(c)} sx={sheqActionBtnSx}>Doc</Button>
      {c.status === 'PENDING_REVIEW' && <Button size="small" variant="contained" disableElevation color="success" onClick={() => contractorStatus(c, 'APPROVED')} sx={sheqActionBtnSx}>Approve</Button>}
      {c.status === 'APPROVED' && <Button size="small" variant="outlined" color="warning" onClick={() => contractorStatus(c, 'SUSPENDED')} sx={sheqActionBtnSx}>Suspend</Button>}
    </Stack>
  );

  const drillActions = (d) => (
    <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="nowrap">
      <Button size="small" variant="outlined" onClick={() => openEval(d)} sx={sheqActionBtnSx}>{d.evaluation ? 'Update' : 'Evaluate'}</Button>
      {d.evaluation?.followUpRequired && <Button size="small" variant="outlined" color="warning" disabled={!!d.evaluation.correctiveActionId} onClick={() => createDrillAction(d)} sx={sheqActionBtnSx}>{d.evaluation.correctiveActionId ? 'Action linked' : 'Create action'}</Button>}
      {d.evaluation && !d.evaluation.approvedAt && <Button size="small" variant="contained" disableElevation color="success" onClick={() => approveEval(d)} sx={sheqActionBtnSx}>Approve</Button>}
    </Stack>
  );

  return (
    <SheqShell icon={GavelIcon} title="SHEQ Governance">
      <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><SheqMiniCard label="Planned Meetings" value={summary.meetingsPlanned ?? meetings.filter((x) => x.status === 'PLANNED').length} icon={GroupsIcon} color="primary" /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Overdue Actions" value={meetingActionsOverdue} icon={TaskAltIcon} color={meetingActionsOverdue ? 'error' : 'success'} alert={!!meetingActionsOverdue} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Contractor Attention" value={summary.contractorAttention ?? 0} icon={EngineeringIcon} color={summary.contractorAttention ? 'warning' : 'success'} alert={!!summary.contractorAttention} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Poor Drills" value={summary.drillsPoor ?? 0} icon={CrisisAlertIcon} color={summary.drillsPoor ? 'error' : 'success'} alert={!!summary.drillsPoor} /></Grid>
      </Grid>

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs tabs={tabs} value={tab} onChange={setTab} action={tabAction} />

        {tab === 'meetings' && (
          !meetings.length ? <Box sx={{ p: 3 }}><EmptyState title="No meetings" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Meeting', 'Schedule', 'Status', 'Actions', 'Workflow']}
              columnWidths={['22%', '13%', '9%', '48%', '8%']}
              rows={meetings}
              wrapCells
              maxHeight={meetings.length > 6 ? 560 : undefined}
              renderRow={(m) => [
                meetingCell(m),
                <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45 }}>{m.scheduledFor ? new Date(m.scheduledFor).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</Typography>,
                <Chip size="small" label={pretty(m.status)} sx={sheqChipSx(meetingStatusChip(m.status))} />,
                <MeetingActionsCell actions={m.actions} onComplete={(a) => actionUpdate(a, 'COMPLETED')} onVerify={(a) => actionUpdate(a, 'VERIFIED')} />,
                meetingWorkflow(m),
              ]}
            />
          )
        )}

        {tab === 'contractors' && (
          !contractors.length ? <Box sx={{ p: 3 }}><EmptyState title="No contractors" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Contractor', 'Scope', 'Risk', 'Docs', 'Status', 'Actions']}
              columnWidths={['20%', '22%', '12%', '12%', '12%', '14%']}
              rows={contractors}
              wrapCells
              maxHeight={contractors.length > 6 ? 560 : undefined}
              renderRow={(c) => [
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.35 }}>{c.contractorCode}</Typography>
                  <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, mt: 0.25, wordBreak: 'break-word' }}>{c.name}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5, lineHeight: 1.4, display: 'block', mt: 0.35, wordBreak: 'break-word' }}>
                    {c.contactPerson || '—'}{c.phone ? ` · ${c.phone}` : ''}
                  </Typography>
                </Box>,
                <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, wordBreak: 'break-word' }}>{c.scopeOfWork || '—'}</Typography>,
                <Box>
                  <Chip size="small" label={pretty(c.riskLevel)} sx={sheqChipSx(riskChip(c.riskLevel))} />
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.35, fontSize: 10.5 }}>Score {c.sheqScore ?? '—'}</Typography>
                </Box>,
                <Typography variant="caption" sx={{ fontSize: 11.5 }}>{c.documents?.length || 0} docs{c.documentAttention ? ` · ${c.documentAttention} attn` : ''}</Typography>,
                <Chip size="small" label={pretty(c.status)} sx={sheqChipSx(contractorStatusChip(c.status))} />,
                contractorActions(c),
              ]}
            />
          )
        )}

        {tab === 'drills' && (
          !drills.length ? <Box sx={{ p: 3 }}><EmptyState title="No drills" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Drill', 'When / Where', 'Attendance', 'Rating', 'Follow-up', 'Actions']}
              columnWidths={['18%', '20%', '12%', '14%', '12%', '14%']}
              rows={drills}
              wrapCells
              maxHeight={drills.length > 6 ? 560 : undefined}
              renderRow={(d) => [
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.35 }}>{pretty(d.drillType)}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12, lineHeight: 1.45, mt: 0.25, wordBreak: 'break-word' }}>
                    {d.evaluation?.scenario || 'Not evaluated'}
                  </Typography>
                </Box>,
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontSize: 12, lineHeight: 1.45, wordBreak: 'break-word' }}>{d.location || '—'}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5, lineHeight: 1.4, display: 'block', mt: 0.35 }}>
                    {d.conductedAt ? new Date(d.conductedAt).toLocaleDateString() : d.scheduledFor ? `Scheduled ${new Date(d.scheduledFor).toLocaleDateString()}` : '—'}
                  </Typography>
                </Box>,
                <Typography variant="body2" sx={{ fontSize: 12 }}>{d.evaluation?.headcountActual ?? d.attendeeCount ?? '—'} / {d.evaluation?.headcountExpected ?? '—'}</Typography>,
                d.evaluation ? (
                  <Box>
                    <Chip size="small" label={pretty(d.evaluation.rating)} sx={sheqChipSx(drillRatingChip(d.evaluation.rating))} />
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.35, fontSize: 10.5 }}>{d.evaluation.responseMinutes ?? '—'} min</Typography>
                  </Box>
                ) : <Chip size="small" label="Pending" sx={sheqChipSx('default')} />,
                d.evaluation?.followUpRequired
                  ? <Chip size="small" label="Required" sx={sheqChipSx('warning')} />
                  : <Typography variant="caption" color="text.disabled">—</Typography>,
                drillActions(d),
              ]}
            />
          )
        )}
      </Card>

      <Dialog open={dialog === 'meeting'} onClose={() => setDialog('')} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Schedule SHEQ Meeting</DialogTitle>
        <DialogContent dividers><Grid container spacing={2} sx={{ pt: 0.5 }}>
          <Grid item xs={12} md={4}><TextField fullWidth select size="small" label="Meeting type" value={meeting.type} onChange={(e) => setMeeting({ ...meeting, type: e.target.value })}>{MTYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} md={8}><TextField fullWidth size="small" label="Title" value={meeting.title} onChange={(e) => setMeeting({ ...meeting, title: e.target.value })} /></Grid>
          <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Location" value={meeting.location} onChange={(e) => setMeeting({ ...meeting, location: e.target.value })} /></Grid>
          <Grid item xs={12} md={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Scheduled for" value={meeting.scheduledFor} onChange={(e) => setMeeting({ ...meeting, scheduledFor: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={3} label="Agenda" value={meeting.agenda} onChange={(e) => setMeeting({ ...meeting, agenda: e.target.value })} /></Grid>
          <Grid item xs={12}><Divider><Typography variant="caption" color="text.secondary">Optional first action</Typography></Divider></Grid>
          <Grid item xs={12} md={8}><TextField fullWidth size="small" label="Action description" value={meeting.actionDescription} onChange={(e) => setMeeting({ ...meeting, actionDescription: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Action due" value={meeting.actionDueDate} onChange={(e) => setMeeting({ ...meeting, actionDueDate: e.target.value })} /></Grid>
        </Grid></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog('')}>Cancel</Button><Button variant="contained" disableElevation onClick={saveMeeting}>Schedule</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'contractor'} onClose={() => setDialog('')} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Add Contractor SHEQ Profile</DialogTitle>
        <DialogContent dividers><Grid container spacing={2} sx={{ pt: 0.5 }}>
          <Grid item xs={12} md={8}><TextField fullWidth size="small" label="Contractor name" value={contractor.name} onChange={(e) => setContractor({ ...contractor, name: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Registration no." value={contractor.registrationNo} onChange={(e) => setContractor({ ...contractor, registrationNo: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Contact person" value={contractor.contactPerson} onChange={(e) => setContractor({ ...contractor, contactPerson: e.target.value })} /></Grid>
          <Grid item xs={6} md={4}><TextField fullWidth size="small" label="Phone" value={contractor.phone} onChange={(e) => setContractor({ ...contractor, phone: e.target.value })} /></Grid>
          <Grid item xs={6} md={4}><TextField fullWidth size="small" label="Email" value={contractor.email} onChange={(e) => setContractor({ ...contractor, email: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Scope of work" value={contractor.scopeOfWork} onChange={(e) => setContractor({ ...contractor, scopeOfWork: e.target.value })} /></Grid>
          <Grid item xs={6} md={3}><TextField fullWidth select size="small" label="Risk level" value={contractor.riskLevel} onChange={(e) => setContractor({ ...contractor, riskLevel: e.target.value })}>{RISK.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6} md={3}><TextField fullWidth size="small" type="number" label="SHEQ score" value={contractor.sheqScore} onChange={(e) => setContractor({ ...contractor, sheqScore: e.target.value })} /></Grid>
          <Grid item xs={6} md={3}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Approval valid to" value={contractor.approvedTo} onChange={(e) => setContractor({ ...contractor, approvedTo: e.target.value })} /></Grid>
          <Grid item xs={6} md={3}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Insurance expiry" value={contractor.insuranceExpiry} onChange={(e) => setContractor({ ...contractor, insuranceExpiry: e.target.value })} /></Grid>
        </Grid></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog('')}>Cancel</Button><Button variant="contained" disableElevation onClick={saveContractor}>Save Contractor</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'drill'} onClose={() => setDialog('')} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Emergency Drill Effectiveness Evaluation</DialogTitle>
        <DialogContent dividers>{evalForm && <Grid container spacing={2} sx={{ pt: 0.5 }}>
          <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Scenario" value={evalForm.scenario} onChange={(e) => setEvalForm({ ...evalForm, scenario: e.target.value })} /></Grid>
          <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Objective" value={evalForm.objective} onChange={(e) => setEvalForm({ ...evalForm, objective: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Expected headcount" value={evalForm.headcountExpected} onChange={(e) => setEvalForm({ ...evalForm, headcountExpected: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Actual headcount" value={evalForm.headcountActual} onChange={(e) => setEvalForm({ ...evalForm, headcountActual: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Response minutes" value={evalForm.responseMinutes} onChange={(e) => setEvalForm({ ...evalForm, responseMinutes: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth select size="small" label="Rating" value={evalForm.rating} onChange={(e) => setEvalForm({ ...evalForm, rating: e.target.value })}>{RATINGS.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth select size="small" label="Equipment worked" value={String(evalForm.equipmentWorked)} onChange={(e) => setEvalForm({ ...evalForm, equipmentWorked: e.target.value === 'true' })}><MenuItem value="true">Yes</MenuItem><MenuItem value="false">No</MenuItem></TextField></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth select size="small" label="Communication effective" value={String(evalForm.communicationEffective)} onChange={(e) => setEvalForm({ ...evalForm, communicationEffective: e.target.value === 'true' })}><MenuItem value="true">Yes</MenuItem><MenuItem value="false">No</MenuItem></TextField></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" multiline minRows={2} label="Strengths" value={evalForm.strengths} onChange={(e) => setEvalForm({ ...evalForm, strengths: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" multiline minRows={2} label="Gaps" value={evalForm.gaps} onChange={(e) => setEvalForm({ ...evalForm, gaps: e.target.value })} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" multiline minRows={2} label="Lessons learned" value={evalForm.lessonsLearned} onChange={(e) => setEvalForm({ ...evalForm, lessonsLearned: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth select size="small" label="Follow-up corrective action required" value={String(evalForm.followUpRequired)} onChange={(e) => setEvalForm({ ...evalForm, followUpRequired: e.target.value === 'true' })}><MenuItem value="false">No</MenuItem><MenuItem value="true">Yes</MenuItem></TextField></Grid>
        </Grid>}</DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog('')}>Cancel</Button><Button variant="contained" disableElevation onClick={saveEval}>Save Evaluation</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'new-drill'} onClose={() => setDialog('')} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Schedule emergency drill</DialogTitle>
        <DialogContent dividers><Grid container spacing={2} sx={{ pt: 0.5 }}>
          <Grid item xs={12}><TextField fullWidth select size="small" label="Drill type" value={drillForm.drillType} onChange={(e) => setDrillForm({ ...drillForm, drillType: e.target.value })}>{['FIRE', 'SPILL_RESPONSE', 'VEHICLE_ACCIDENT', 'MEDICAL_EMERGENCY', 'SECURITY', 'EVACUATION'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Location" value={drillForm.location} onChange={(e) => setDrillForm({ ...drillForm, location: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Scheduled for" value={drillForm.scheduledFor} onChange={(e) => setDrillForm({ ...drillForm, scheduledFor: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Already conducted on (optional)" value={drillForm.conductedAt} onChange={(e) => setDrillForm({ ...drillForm, conductedAt: e.target.value })} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" type="number" label="Attendees (optional)" value={drillForm.attendeeCount} onChange={(e) => setDrillForm({ ...drillForm, attendeeCount: e.target.value })} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" multiline minRows={2} label="Initial findings (optional)" value={drillForm.findings} onChange={(e) => setDrillForm({ ...drillForm, findings: e.target.value })} /></Grid>
        </Grid></DialogContent>
        <DialogActions><Button onClick={() => setDialog('')}>Cancel</Button><Button variant="contained" disableElevation onClick={saveDrill}>Save drill</Button></DialogActions>
      </Dialog>

      <Dialog open={!!followUpTarget} onClose={() => setFollowUpTarget(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={sheqDialogTitleSx}>Create drill follow-up action</DialogTitle>
        <DialogContent dividers><Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <TextField fullWidth size="small" multiline minRows={3} label="Corrective action" value={followUpForm.description} onChange={(e) => setFollowUpForm((f) => ({ ...f, description: e.target.value }))} />
          <TextField fullWidth size="small" label="Owner user ID (leave blank to assign to yourself)" value={followUpForm.responsibleUserId} onChange={(e) => setFollowUpForm((f) => ({ ...f, responsibleUserId: e.target.value }))} />
          <TextField fullWidth size="small" type="date" label="Due date" InputLabelProps={{ shrink: true }} value={followUpForm.dueDate} onChange={(e) => setFollowUpForm((f) => ({ ...f, dueDate: e.target.value }))} />
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setFollowUpTarget(null)}>Cancel</Button><Button variant="contained" onClick={submitDrillAction} disabled={!followUpForm.description.trim()}>Create action</Button></DialogActions>
      </Dialog>

      <SheqFormDialog open={!!minutesTarget} title="Record meeting minutes" warning="Minutes and key decisions are saved on the meeting record." onClose={() => { setMinutesTarget(null); setMinutesText(''); }} onSubmit={completeMeeting} submitLabel="Complete meeting" disableSubmit={!minutesText.trim()}>
        <TextField multiline minRows={5} size="small" label="Minutes / key decisions" value={minutesText} onChange={(e) => setMinutesText(e.target.value)} placeholder="Summarise decisions and assigned actions…" />
      </SheqFormDialog>

      <SheqFormDialog open={!!actionComplete} title="Complete meeting action" warning="Describe evidence that this action is done. Required before verification." onClose={() => { setActionComplete(null); setActionComment(''); }} onSubmit={submitActionComplete} submitLabel="Mark complete" disableSubmit={!actionComment.trim()}>
        <TextField multiline minRows={3} size="small" label="Completion comment / evidence" value={actionComment} onChange={(e) => setActionComment(e.target.value)} />
      </SheqFormDialog>

      <SheqFormDialog open={!!suspendTarget} title="Suspend contractor" warning="The contractor will be blocked from approved work until reinstated. Reason is recorded." warningSeverity="error" onClose={() => { setSuspendTarget(null); setSuspendReason(''); }} onSubmit={submitSuspend} submitLabel="Suspend" submitColor="error" disableSubmit={!suspendReason.trim()}>
        <TextField multiline minRows={3} size="small" label="Suspension reason" value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} />
      </SheqFormDialog>

      <SheqFormDialog open={!!docTarget} title={`Add document · ${docTarget?.name || ''}`} warning="Document details are tracked for contractor SHEQ compliance." onClose={() => { setDocTarget(null); setDocForm({ documentType: '', expiryDate: '' }); }} onSubmit={submitDoc} submitLabel="Add document" disableSubmit={!docForm.documentType.trim()}>
        <Stack spacing={2}>
          <TextField size="small" label="Document type" value={docForm.documentType} onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value })} placeholder="Insurance, Licence, Workers Compensation…" />
          <TextField size="small" type="date" InputLabelProps={{ shrink: true }} label="Expiry date (optional)" value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} />
        </Stack>
      </SheqFormDialog>
    </SheqShell>
  );
}
