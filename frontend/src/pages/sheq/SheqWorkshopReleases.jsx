import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, CircularProgress, DialogContent, FormControlLabel, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import ScienceRoundedIcon from '@mui/icons-material/ScienceRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell } from './_ui.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import BuildCircleOutlinedIcon from '@mui/icons-material/BuildCircleOutlined';
import { pretty } from '../fleet/_shared.js';
import { EmptyQueue, Kpi, LeadPicture, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';

const DECIDERS = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'];
const AWAITING = ['COMPLETED', 'TESTING'];
const ago = (d) => {
  if (!d) return '—';
  const h = Math.round((Date.now() - new Date(d).getTime()) / 3600000);
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

/** SHEQ's queue of repaired trucks: test each one, then release it to Fleet or send it back to Workshop. */
export default function SheqWorkshopReleases() {
  const d = useDeck();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canDecide = DECIDERS.includes(user?.role);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('waiting');
  const [dialog, setDialog] = useState(null); // { job, decision }
  const [note, setNote] = useState('');
  const [liftHold, setLiftHold] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data: r } = await api.get('/sheq/workshop-releases'); setData(r.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load workshop releases'); setData({ waiting: [], recent: [] }); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const openDecision = (job, decision) => { setDialog({ job, decision }); setNote(''); setLiftHold(true); };
  const save = async () => {
    const { job, decision } = dialog;
    if (decision === 'SEND_BACK' && !note.trim()) return;
    setSaving(true);
    try {
      const { data: r } = await api.post(`/workshop/jobs/${job.id}/sheq-decision`, { decision, comment: note.trim(), releaseCaseHold: liftHold }, { _silent: true });
      if (decision === 'SEND_BACK') toast.success(`${job.vehicle?.registrationNumber || job.jobNumber} sent back to Workshop`);
      else if (AWAITING.includes(r.data?.status)) toast.success('Level approved. The truck is still waiting for release.');
      else if (r.data?.stillHeldBy?.length) toast.warning(`Released — but ${r.data.stillHeldBy[0]} still holds the truck`);
      else toast.success(`${job.vehicle?.registrationNumber || job.jobNumber} released to Fleet`);
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the decision'); }
    finally { setSaving(false); }
  };

  const waiting = data?.waiting || [];
  const recent = data?.recent || [];
  const released = recent.filter((j) => j.status === 'RELEASED');
  const sentBack = recent.filter((j) => j.status !== 'RELEASED' && !AWAITING.includes(j.status));
  const critical = waiting.filter((j) => j.safetyCritical).length;
  const rows = tab === 'waiting' ? waiting : tab === 'released' ? released : sentBack;
  const sending = dialog?.decision === 'SEND_BACK';
  const intermediate = dialog?.job.approval && dialog.job.approval.done + 1 < dialog.job.approval.total;

  return (
    <SheqShell
        icon={BuildCircleOutlinedIcon} title="Workshop Releases"
        subtitle={waiting.length
          ? `${waiting.length} repaired truck${waiting.length === 1 ? '' : 's'} waiting for your test. Release to Fleet, or send back to Workshop on the same job card.`
          : 'Trucks appear here when Workshop finishes a repair. SHEQ tests them before they go back to Fleet.'}
        status={!loading && <StatusPill label={waiting.length ? `${waiting.length} waiting` : 'All clear'} tone={waiting.length ? 'warning' : 'success'} pulse={waiting.length > 0} />}
        refreshing={loading} onRefresh={load} refreshLabel="Refresh workshop releases"
    >

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        {loading && !data ? [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={118} sx={{ borderRadius: '22px' }} />) : (
          <>
            <Kpi delay={0} icon={ScienceRoundedIcon} tone={waiting.length ? 'warning' : 'success'} label="Waiting for test" value={waiting.length} hint="Repair done by Workshop" selected={tab === 'waiting'} onClick={() => setTab('waiting')} />
            <Kpi delay={45} icon={HealthAndSafetyRoundedIcon} tone={critical ? 'error' : 'success'} label="Safety-critical waiting" value={critical} hint="Test these first" selected={false} onClick={() => setTab('waiting')} />
            <Kpi delay={90} icon={CheckCircleRoundedIcon} tone="success" label="Released · 30 days" value={released.length} hint="Back with Fleet" selected={tab === 'released'} onClick={() => setTab('released')} />
            <Kpi delay={135} icon={ReplayRoundedIcon} tone={sentBack.length ? 'warning' : 'info'} label="Sent back · 30 days" value={sentBack.length} hint="Failed SHEQ testing" selected={tab === 'back'} onClick={() => setTab('back')} />
          </>
        )}
      </Box>

      <Glass>
        <Box sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={tab} onChange={setTab} tabs={[
            { key: 'waiting', label: 'Waiting for SHEQ', count: waiting.length, hot: waiting.length > 0 },
            { key: 'released', label: 'Released', count: released.length },
            { key: 'back', label: 'Sent back', count: sentBack.length },
          ]} />
        </Box>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {loading && !data ? [0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={92} sx={{ borderRadius: '18px' }} />)
            : rows.length ? rows.map((job, i) => {
              const awaiting = AWAITING.includes(job.status);
              const isReleased = job.status === 'RELEASED';
              const accent = awaiting ? (job.safetyCritical ? d.tone('error') : d.tone('warning')) : isReleased ? d.tone('success') : d.tone('secondary');
              return (
                <RecordCard
                  key={job.id}
                  index={i}
                  accent={accent}
                  dim={!awaiting}
                  lead={<LeadPicture src={TRACTOR_PICTURE} contain size={48} />}
                  meta={(
                    <>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{job.vehicle?.registrationNumber || 'Truck'}</Typography>
                      <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: 'text.secondary' }}>{job.jobNumber}</Typography>
                      {job.safetyCritical && <Pill color={d.tone('error')} icon={HealthAndSafetyRoundedIcon}>Safety-critical</Pill>}
                      {!!job.reworkCount && <Pill color={d.tone('warning')} icon={ReplayRoundedIcon}>Rework {job.reworkCount}</Pill>}
                      {job.sourceReport && <Pill color={d.tone('secondary')} icon={ReportProblemRoundedIcon}>Case {job.sourceReport.reportNumber}</Pill>}
                      {awaiting && job.approval?.next && <Typography variant="caption" color="text.secondary">Level {job.approval.done + 1} of {job.approval.total} · {job.approval.next}</Typography>}
                    </>
                  )}
                  title={job.defect || job.description || 'No defect recorded'}
                  body={awaiting
                    ? `Repair done ${ago(job.sentToSheqAt || job.updatedAt)}${job.diagnosis ? ` · ${job.diagnosis}` : ''}`
                    : isReleased
                      ? `Released to Fleet ${ago(job.releasedAt)}${job.releaseNotes ? ` · ${job.releaseNotes}` : ''}`
                      : `Sent back ${ago(job.sheqReturnedAt)}${job.sheqReturnReason ? ` · ${job.sheqReturnReason}` : ''}`}
                  pills={!awaiting && (
                    <Pill color={isReleased ? d.tone('success') : d.tone('warning')} icon={isReleased ? CheckCircleRoundedIcon : BuildRoundedIcon}>
                      {isReleased ? 'Released to Fleet' : `Back in Workshop · ${pretty(job.status)}`}
                    </Pill>
                  )}
                  actions={(
                    <>
                      {awaiting && canDecide && (
                        <>
                          {(job.approval?.canAct ?? true) && <Button variant="contained" color="success" disableElevation startIcon={<CheckCircleRoundedIcon />} onClick={() => openDecision(job, 'RELEASE')} sx={pillBtnSx}>{job.approval && job.approval.done + 1 < job.approval.total ? 'Approve level' : 'Pass & release'}</Button>}
                          <Button variant="outlined" color="error" startIcon={<ReplayRoundedIcon />} onClick={() => openDecision(job, 'SEND_BACK')} sx={pillBtnSx}>Send back</Button>
                        </>
                      )}
                      <Button size="small" color="inherit" endIcon={<OpenInNewRoundedIcon fontSize="small" />} onClick={() => navigate(`/workshop/issues?job=${job.id}`)} sx={pillBtnSx}>Job card</Button>
                    </>
                  )}
                />
              );
            }) : (
              <EmptyQueue
                icon={CheckCircleRoundedIcon}
                title={tab === 'waiting' ? 'No trucks waiting for SHEQ testing' : tab === 'released' ? 'No releases in the last 30 days' : 'Nothing sent back in the last 30 days'}
                text="Trucks appear here as soon as Workshop marks a repair done."
              />
            )}
        </Stack>
      </Glass>

      <Dialog open={!!dialog} onClose={() => !saving && setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        {dialog && (<>
          <DialogTitle sx={{ fontWeight: 800 }}>
            {sending ? 'Send back to Workshop' : intermediate ? 'Approve release level' : 'Pass & release to Fleet'} · {dialog.job.vehicle?.registrationNumber || dialog.job.jobNumber}
          </DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Alert severity={sending ? 'warning' : 'success'} sx={{ borderRadius: '14px' }}>
                {sending
                  ? `${dialog.job.jobNumber} goes back to Workshop as Under repair on the same job card. Workshop sees your reason.`
                  : intermediate ? `${dialog.job.jobNumber} moves to the next reviewer. The truck stays in Workshop control.` : `${dialog.job.jobNumber} closes and the truck becomes available to Fleet for trip allocation.`}
              </Alert>
              <TextField autoFocus multiline minRows={3} required={sending}
                label={sending ? 'What did SHEQ find? (required)' : 'Test findings (optional)'}
                value={note} onChange={(e) => setNote(e.target.value)} />
              {!sending && !intermediate && dialog.job.sourceReport?.dispatchHold && (
                <FormControlLabel control={<Checkbox checked={liftHold} onChange={(e) => setLiftHold(e.target.checked)} />}
                  label={`Also lift the truck hold from SHEQ case ${dialog.job.sourceReport.reportNumber}`} />
              )}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 2.5, py: 1.5 }}>
            <Button onClick={() => setDialog(null)} disabled={saving} sx={pillBtnSx}>Cancel</Button>
            <Button variant="contained" color={sending ? 'error' : 'success'} disableElevation onClick={save} disabled={saving || (sending && !note.trim())}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null} sx={pillBtnSx}>
              {sending ? 'Send back' : intermediate ? 'Approve level' : 'Release to Fleet'}
            </Button>
          </DialogActions>
        </>)}
      </Dialog>
    </SheqShell>
  );
}
